import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { InventoryService, InventoryError } from '../../src/modules/inventory/inventoryService.js';

/**
 * Regresi modul inventaris — berpasangan dengan
 * `docs/security/keuangan-otorisasi.md` §5 dan
 * `docs/handoff-keuangan-inventaris.md`.
 *
 * Yang paling mahal bila salah di sini bukan stok, melainkan **berita acara**:
 * angka yang ditandatangani harus sama dengan apa yang benar-benar terjadi.
 * Karena itu uji ini menekankan (a) angka catatan tidak boleh datang dari klien,
 * (b) opname COMPLETED terkunci di database, (c) penyelesaian opname atomik.
 */

const ORG = 'org_utama';
const OTHER_ORG = 'org_lain';

let seq = 0;

function mkUser(db, label) {
  const id = `usr_${label}_${++seq}`;
  db.prepare(
    'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
  ).bind(id, `${id}@contoh.test`, 'x', label).run();
  return id;
}

function mkOrg(db, id, code, ownerId) {
  db.prepare(
    'INSERT INTO organizations (id, code, name, created_by_user_id) VALUES (?, ?, ?, ?)'
  ).bind(id, code, `Org ${code}`, ownerId).run();
}

function mkItem(db, { id, organizationId = ORG, name = null, uom = 'pcs' }) {
  db.prepare(`
    INSERT INTO inventory_items (id, organization_id, sku, name, uom)
    VALUES (?, ?, ?, ?, ?)
  `).bind(id, organizationId, id.toUpperCase(), name || `Barang ${id}`, uom).run();
  return id;
}

/**
 * Movement langsung ke database. `quantity` sengaja boleh negatif untuk
 * membuktikan tanda ditentukan oleh TIPE, bukan oleh nilai kolom.
 */
function mkMovement(db, { id = null, itemId, quantity, type = 'RECEIPT', status = 'APPROVED', organizationId = ORG }) {
  // created_by_user_id NOT NULL di skema; movement buatan uji tidak butuh
  // pengguna sungguhan, cukup satu baris users supaya FK-nya sah.
  const actor = db.prepare('SELECT id FROM users LIMIT 1').first().id;
  db.prepare(`
    INSERT INTO inventory_movements (
      id, organization_id, item_id, movement_type, quantity, occurred_on,
      status, approval_mode, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, '2026-12-01', ?, 'SIMPLE', ?)
  `).bind(id || `imv_${++seq}`, organizationId, itemId, type, quantity, status, actor).run();
}

function world() {
  const db = createTestDatabase();
  const staff = mkUser(db, 'petugas');
  const owner = mkUser(db, 'pemilik');
  const outsider = mkUser(db, 'orangluar');

  mkOrg(db, ORG, 'ORG_UTAMA', owner);
  mkOrg(db, OTHER_ORG, 'ORG_LAIN', outsider);

  mkItem(db, { id: 'itm_beras' });
  mkItem(db, { id: 'itm_tenda' });
  mkItem(db, { id: 'itm_milik_lain', organizationId: OTHER_ORG });

  return { db, svc: new InventoryService(db), staff, owner, outsider };
}

function expectsCode(code, status) {
  return (err) => {
    assert.ok(err instanceof InventoryError, `harus InventoryError, dapat ${err && err.name}`);
    assert.equal(err.code, code);
    if (status) assert.equal(err.status, status);
    return true;
  };
}

function countMovements(db, itemId) {
  return db.prepare(
    'SELECT COUNT(*) AS n FROM inventory_movements WHERE item_id = ?'
  ).bind(itemId).first().n;
}

describe('(inventory) stok tercatat', () => {
  it('hanya menghitung movement APPROVED', () => {
    const { db, svc } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    mkMovement(db, { itemId: 'itm_beras', quantity: 40, status: 'DRAFT' });
    mkMovement(db, { itemId: 'itm_beras', quantity: 7, status: 'PENDING' });
    mkMovement(db, { itemId: 'itm_beras', quantity: 3, status: 'VOID' });

    assert.equal(svc.currentStock({ organizationId: ORG, itemId: 'itm_beras' }), 100);
  });

  it('tanda ditentukan tipe, bukan nilai kolom yang salah input', () => {
    const { db, svc } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 50 });
    // Nilai negatif tersimpan karena salah input, tetapi tipenya keluar:
    // stok tidak boleh bertambah karena kesalahan tanda.
    mkMovement(db, { itemId: 'itm_beras', quantity: -20, type: 'DISTRIBUTION' });
    assert.equal(svc.currentStock({ organizationId: ORG, itemId: 'itm_beras' }), 30);
  });

  it('stok organisasi lain tidak tercampur', () => {
    const { db, svc } = world();
    mkMovement(db, { itemId: 'itm_milik_lain', quantity: 9, organizationId: OTHER_ORG });
    assert.equal(svc.currentStock({ organizationId: ORG, itemId: 'itm_milik_lain' }), 0);
    assert.equal(svc.currentStock({ organizationId: OTHER_ORG, itemId: 'itm_milik_lain' }), 9);
  });
});

describe('(inventory) membuat opname', () => {
  it('menolak tanpa aktor', async () => {
    const { svc } = world();
    await assert.rejects(
      () => svc.createStocktake({ organizationId: ORG }),
      expectsCode('NO_ACTOR', 401)
    );
  });

  it('unit milik organisasi lain ditolak 404, bukan dibuat', async () => {
    const { db, svc, staff } = world();
    db.prepare(`
      INSERT INTO organization_units (id, organization_id, code, name, institution_type)
      VALUES ('unit_lain', ?, 'UL', 'Unit Lain', 'MASJID')
    `).bind(OTHER_ORG).run();

    await assert.rejects(
      () => svc.createStocktake({ organizationId: ORG, unitId: 'unit_lain', performedBy: staff }),
      expectsCode('UNIT_NOT_FOUND', 404)
    );
  });

  it('nomor berita acara berurutan per hari: 001 lalu 002', async () => {
    const { svc, staff } = world();
    const now = Date.parse('2026-12-01T03:00:00.000Z');

    const pertama = await svc.createStocktake({ organizationId: ORG, performedBy: staff, now });
    const kedua = await svc.createStocktake({ organizationId: ORG, performedBy: staff, now });

    assert.equal(pertama.stocktakeNo, 'SO-20261201-001');
    assert.equal(kedua.stocktakeNo, 'SO-20261201-002');
    assert.equal(pertama.status, 'DRAFT');
  });
});

describe('(inventory) baris hitung fisik', () => {
  it('angka catatan diambil dari database, bukan dari klien', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    // Klien mencoba "mengarang" angka catatan supaya selisih tampak nol:
    // parameter itu tidak pernah dibaca layanan.
    const hasil = await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras',
      physicalQty: 90, recordedQty: 90, reason: 'karung bocor'
    });

    assert.equal(hasil.lines.length, 1);
    assert.equal(hasil.lines[0].recordedQty, 100);
    assert.equal(hasil.lines[0].difference, -10);
  });

  it('selisih bukan nol tanpa alasan ditolak 400', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    await assert.rejects(
      () => svc.addLine({
        organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras',
        physicalQty: 90, reason: '  x '
      }),
      expectsCode('REASON_REQUIRED', 400)
    );
  });

  it('selisih nol tidak wajib beralasan', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    const hasil = await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: 100
    });
    assert.equal(hasil.lines[0].difference, 0);
    assert.equal(hasil.lines[0].reason, null);
  });

  it('menghitung ulang barang yang sama memperbarui baris, bukan menambah', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras',
      physicalQty: 95, reason: 'salah hitung awal'
    });
    const hasil = await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: 100
    });

    assert.equal(hasil.lines.length, 1);
    assert.equal(hasil.lines[0].physicalQty, 100);
    assert.equal(hasil.lines[0].difference, 0);
    assert.equal(hasil.lines[0].reason, null, 'alasan lama tidak boleh menempel pada baris yang sudah cocok');
  });

  it('barang organisasi lain ditolak 404', async () => {
    const { svc, staff } = world();
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    await assert.rejects(
      () => svc.addLine({
        organizationId: ORG, stocktakeId: st.id, itemId: 'itm_milik_lain', physicalQty: 1
      }),
      expectsCode('ITEM_NOT_FOUND', 404)
    );
  });

  it('kuantitas negatif ditolak 400', async () => {
    const { svc, staff } = world();
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    await assert.rejects(
      () => svc.addLine({
        organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: -3
      }),
      expectsCode('INVALID_QUANTITY', 400)
    );
  });

  it('opname organisasi lain tidak ditemukan (404, bukan 403)', async () => {
    const { svc, staff } = world();
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    assert.throws(
      () => svc.getStocktake({ organizationId: OTHER_ORG, stocktakeId: st.id }),
      expectsCode('STOCKTAKE_NOT_FOUND', 404)
    );
    await assert.rejects(
      () => svc.addLine({
        organizationId: OTHER_ORG, stocktakeId: st.id, itemId: 'itm_milik_lain',
        physicalQty: 1, reason: 'hitung fisik'
      }),
      expectsCode('STOCKTAKE_NOT_FOUND', 404)
    );
  });
});

describe('(inventory) menyelesaikan opname', () => {
  it('opname tanpa baris ditolak 400', async () => {
    const { svc, staff } = world();
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    await assert.rejects(
      () => svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff }),
      expectsCode('NO_LINES', 400)
    );
  });

  it('selisih nol tidak menghasilkan movement; selisih bukan nol menghasilkan ADJUSTMENT', async () => {
    const { db, svc, staff, owner } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    mkMovement(db, { itemId: 'itm_tenda', quantity: 5 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    await svc.addLine({ organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: 100 });
    await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_tenda',
      physicalQty: 4, reason: 'tenda rusak dimakan rayap'
    });

    const hasil = await svc.completeStocktake({
      organizationId: ORG, stocktakeId: st.id, approvedBy: owner
    });

    assert.equal(hasil.status, 'COMPLETED');
    assert.equal(hasil.totalItems, 2);
    assert.equal(hasil.totalDifference, -1);
    assert.equal(hasil.adjustments, 1);

    // Cocok: tidak ada movement tambahan. Selisih: satu ADJUSTMENT.
    assert.equal(countMovements(db, 'itm_beras'), 1);
    assert.equal(countMovements(db, 'itm_tenda'), 2);

    const adj = db.prepare(`
      SELECT movement_type, quantity, status, stocktake_id, note
      FROM inventory_movements WHERE item_id = 'itm_tenda' AND movement_type = 'ADJUSTMENT'
    `).first();
    assert.equal(adj.status, 'APPROVED');
    assert.equal(adj.quantity, -1);
    assert.equal(adj.stocktake_id, st.id);

    // Dan stok sekarang sama dengan angka fisik yang ditandatangani.
    assert.equal(svc.currentStock({ organizationId: ORG, itemId: 'itm_tenda' }), 4);
  });

  it('kelebihan hitung menambah stok, kekurangan mengurangi (regresi tanda ADJUSTMENT)', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    mkMovement(db, { itemId: 'itm_tenda', quantity: 5 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });

    // fisik lebih banyak dari catatan → surplus
    await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras',
      physicalQty: 120, reason: 'karung belum tercatat'
    });
    // fisik lebih sedikit dari catatan → kekurangan
    await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_tenda',
      physicalQty: 2, reason: 'dua tenda hilang'
    });

    await svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff });

    // Aturan inti modul: stok setelah opname = angka fisik yang ditandatangani.
    assert.equal(svc.currentStock({ organizationId: ORG, itemId: 'itm_beras' }), 120);
    assert.equal(svc.currentStock({ organizationId: ORG, itemId: 'itm_tenda' }), 2);
  });

  it('menyelesaikan dua kali ditolak 409', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 10 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });
    await svc.addLine({ organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: 10 });
    await svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff });

    await assert.rejects(
      () => svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff }),
      expectsCode('STOCKTAKE_COMPLETED', 409)
    );
  });

  it('opname COMPLETED tidak bisa diubah lagi, bahkan lewat SQL langsung', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 10 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });
    await svc.addLine({ organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: 10 });
    await svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff });

    assert.throws(
      () => db.prepare("UPDATE inventory_stocktakes SET status = 'DRAFT' WHERE id = ?").bind(st.id).run(),
      /COMPLETED|tidak bisa|locked/i
    );
    assert.throws(
      () => db.prepare('DELETE FROM inventory_stocktake_lines WHERE stocktake_id = ?').bind(st.id).run(),
      /COMPLETED|tidak bisa|locked/i
    );
    await assert.rejects(
      () => svc.addLine({ organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras', physicalQty: 1 }),
      expectsCode('STOCKTAKE_COMPLETED', 409)
    );
  });

  it('gagal di tengah jalan: tidak ada adjustment atau status setengah jadi', async () => {
    const { db, svc, staff } = world();
    mkMovement(db, { itemId: 'itm_beras', quantity: 100 });
    mkMovement(db, { itemId: 'itm_tenda', quantity: 5 });
    const st = await svc.createStocktake({ organizationId: ORG, performedBy: staff });
    await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_beras',
      physicalQty: 90, reason: 'karung bocor'
    });
    await svc.addLine({
      organizationId: ORG, stocktakeId: st.id, itemId: 'itm_tenda',
      physicalQty: 4, reason: 'rusak'
    });

    // Paksa baris kedua gagal di tengah transaksi, setelah baris pertama masuk.
    db.exec(`
      CREATE TRIGGER uji_gagal_di_tengah BEFORE INSERT ON inventory_movements
      WHEN NEW.item_id = 'itm_tenda'
      BEGIN SELECT RAISE(ABORT, 'gagal buatan untuk uji'); END;
    `);

    await assert.rejects(
      () => svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff }),
      /gagal buatan/
    );

    db.exec('DROP TRIGGER uji_gagal_di_tengah');

    const head = db.prepare('SELECT status, completed_at FROM inventory_stocktakes WHERE id = ?')
      .bind(st.id).first();
    assert.equal(head.status, 'DRAFT', 'kepala opname harus tetap DRAFT');
    assert.equal(head.completed_at, null);
    assert.equal(countMovements(db, 'itm_beras'), 1, 'adjustment baris pertama harus ikut dibatalkan');
    assert.equal(countMovements(db, 'itm_tenda'), 1);
    const audit = db.prepare(
      "SELECT COUNT(*) AS n FROM finance_audit_events WHERE entity_id = ? AND action = 'APPROVE'"
    ).bind(st.id).first().n;
    assert.equal(audit, 0, 'jejak audit tidak boleh tertinggal untuk opname yang gagal');

    // Setelah gangguan hilang, opname yang sama tetap bisa diselesaikan.
    const hasil = await svc.completeStocktake({ organizationId: ORG, stocktakeId: st.id, approvedBy: staff });
    assert.equal(hasil.status, 'COMPLETED');
    assert.equal(hasil.adjustments, 2);
  });
});
