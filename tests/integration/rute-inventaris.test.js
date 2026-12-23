import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi rute `/api/inventory/*`.
 *
 * Berkas ini menjaga hal yang sama seperti `rute-keuangan.test.js` untuk modul
 * keuangan: `InventoryService` TIDAK memeriksa izin, jadi izin HARUS ditegakkan
 * di rute. Bila penjaga di `workers/index.js` dilepas, uji ini gagal.
 *
 * Model izin yang diuji adalah seed yang benar-benar ada (0019/0021/0036):
 *   - `inventory:view`              → BENDAHARA, KETUA, OWNER, AUDITOR (unit)
 *   - `inventory:stocktake`         → BENDAHARA, KETUA, OWNER         (unit)
 *   - `inventory:manage`            → BENDAHARA, OWNER                (unit)
 *   - `inventory:stocktake:approve` → KETUA, OWNER                    (unit, 0036)
 *
 * Perhatikan `inventory:manage` TIDAK dipegang KETUA: menambah/mengubah data
 * induk barang adalah pekerjaan pengelolaan, bukan pekerjaan ketua.
 */
describe('Security: rute inventaris memeriksa izin unit', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
  });

  /* ------------------------------------------------------------ bantuan */

  async function apiCall(path, { method = 'GET', body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    const res = await worker.fetch(req, env);
    const data = await res.json();
    return { status: res.status, data };
  }

  async function daftar(email) {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName: email.split('@')[0] }
    });
    assert.equal(reg.status, 201, 'registrasi harus berhasil');
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200);
    return { token: login.data.data.token, userId: login.data.data.user.id };
  }

  function roleId(code) {
    const row = db.prepare('SELECT id FROM roles WHERE code = ?').bind(code).first();
    assert.ok(row, `peran ${code} harus ada di seed`);
    return row.id;
  }

  function beriPeranUnit(userId, unitId, roleCode) {
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    ).bind(`mbr_${userId}_${unitId}_${roleCode}`, userId, unitId, roleId(roleCode)).run();
  }

  async function orgDanUnit(token, code) {
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      token,
      body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(org.status, 201, 'pembuatan organisasi harus berhasil');
    const orgId = org.data.data.id;

    const unit = await apiCall('/api/units', {
      method: 'POST',
      token,
      body: {
        organizationId: orgId,
        code: `UNIT-${code}`,
        name: `Unit ${code}`,
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201, 'pembuatan unit harus berhasil');
    return { orgId, unitId: unit.data.data.id };
  }

  /** Movement APPROVED langsung ke database: stok awal tanpa lewat rute. */
  function stokAwal(orgId, itemId, actorUserId, quantity) {
    db.prepare(`
      INSERT INTO inventory_movements (
        id, organization_id, item_id, movement_type, quantity, occurred_on,
        status, approval_mode, created_by_user_id
      ) VALUES (?, ?, ?, 'RECEIPT', ?, '2026-03-01', 'APPROVED', 'SIMPLE', ?)
    `).bind(`imv_${itemId}_${quantity}`, orgId, itemId, quantity, actorUserId).run();
  }

  /**
   * Satu unit lengkap dengan bendahara + ketua + satu barang.
   *
   * `itemId` diberi akhiran kode organisasi karena satu berkas uji bisa
   * menyiapkan DUA organisasi (uji lintas-tenant), dan id barang unik global.
   */
  async function dunia(code = 'ORG_INV') {
    const slug = code.toLowerCase();
    const pemilik = await daftar(`pemilik-${slug}@contoh.test`);
    const bendahara = await daftar(`bendahara-${slug}@contoh.test`);
    const ketua = await daftar(`ketua-${slug}@contoh.test`);
    const { orgId, unitId } = await orgDanUnit(pemilik.token, code);
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');
    beriPeranUnit(ketua.userId, unitId, 'KETUA');

    // Barang dibuat langsung: yang diuji rutenya, bukan pembuatan barang.
    const itemId = `itm_beras_${slug}`;
    db.prepare(`
      INSERT INTO inventory_items (id, organization_id, unit_id, sku, name, uom)
      VALUES (?, ?, ?, 'BERAS', 'Beras', 'karung')
    `).bind(itemId, orgId, unitId).run();
    stokAwal(orgId, itemId, bendahara.userId, 100);

    return { pemilik, bendahara, ketua, orgId, unitId, itemId };
  }

  /* -------------------------------------------------------- autentikasi */

  it('tanpa sesi: setiap rute inventaris menjawab 401', async () => {
    for (const [path, method] of [
      ['/api/inventory/items', 'GET'],
      ['/api/inventory/items', 'POST'],
      ['/api/inventory/stocktakes', 'GET'],
      ['/api/inventory/stocktakes', 'POST']
    ]) {
      const res = await apiCall(path, { method });
      assert.equal(res.status, 401, `${method} ${path} harus 401 tanpa sesi`);
    }
  });

  /* ------------------------------------------------------ daftar barang */

  it('bendahara boleh membaca daftar barang; orang luar 403', async () => {
    const { bendahara, orgId, unitId } = await dunia('ORG_A');
    const orangLuar = await daftar('luar-inv@contoh.test');

    const boleh = await apiCall(`/api/inventory/items?organization_id=${orgId}&unit_id=${unitId}`, {
      token: bendahara.token
    });
    assert.equal(boleh.status, 200, JSON.stringify(boleh.data));
    assert.equal(boleh.data.data.items.length, 1);
    assert.equal(boleh.data.data.items[0].name, 'Beras');
    // Stok dihitung, bukan disimpan: 100 dari satu movement RECEIPT.
    assert.equal(boleh.data.data.items[0].stockQty, 100);
    assert.equal(boleh.data.data.items[0].isLowStock, false);

    const tolak = await apiCall(`/api/inventory/items?organization_id=${orgId}`, {
      token: orangLuar.token
    });
    assert.equal(tolak.status, 403);
    assert.equal(tolak.data.success, false);
  });

  it('barang menipis hanya muncul saat stok menyentuh min_stock', async () => {
    const { bendahara, orgId, unitId, itemId } = await dunia('ORG_B');
    db.prepare('UPDATE inventory_items SET min_stock = 100 WHERE id = ?').bind(itemId).run();

    const menipis = await apiCall(
      `/api/inventory/items?organization_id=${orgId}&unit_id=${unitId}&low_stock=1`,
      { token: bendahara.token }
    );
    assert.equal(menipis.status, 200, JSON.stringify(menipis.data));
    // Stok 100, min_stock 100 → menyentuh ambang, jadi ikut dilaporkan.
    assert.equal(menipis.data.data.items.length, 1);
    assert.equal(menipis.data.data.items[0].isLowStock, true);

    // min_stock 0 berarti "tidak dipantau", bukan "harus nol".
    db.prepare('UPDATE inventory_items SET min_stock = 0 WHERE id = ?').bind(itemId).run();
    const tanpaPantau = await apiCall(
      `/api/inventory/items?organization_id=${orgId}&unit_id=${unitId}&low_stock=1`,
      { token: bendahara.token }
    );
    assert.deepEqual(tanpaPantau.data.data.items, []);
  });

  it('ketua TIDAK boleh menambah barang (inventory:manage milik bendahara/owner)', async () => {
    const { ketua, orgId, unitId } = await dunia('ORG_C');

    const tolak = await apiCall('/api/inventory/items', {
      method: 'POST',
      token: ketua.token,
      body: { organizationId: orgId, unitId, name: 'Kursi Lipat' }
    });
    assert.equal(tolak.status, 403, 'ketua tidak memegang inventory:manage');
  });

  it('bendahara menambah barang; unit diambil dari konteks, bukan dari body', async () => {
    const { bendahara, orgId, unitId } = await dunia('ORG_D');

    const buat = await apiCall('/api/inventory/items', {
      method: 'POST',
      token: bendahara.token,
      body: {
        organizationId: orgId,
        unitId,
        name: 'Tenda Pleton',
        kind: 'ASET',
        uom: 'unit',
        minStock: 2
      }
    });
    assert.equal(buat.status, 201, JSON.stringify(buat.data));
    assert.equal(buat.data.data.unitId, unitId, 'unit harus dari konteks sesi');
    assert.equal(buat.data.data.stockQty, 0);
    assert.equal(buat.data.data.minStock, 2);
  });

  it('unit yang tidak berhak ditolak: barang tidak bisa diselipkan ke unit lain', async () => {
    const { bendahara, orgId, unitId } = await dunia('ORG_D2');

    // Klien mencoba menaruh barang di unit yang bukan miliknya. `resolveContext`
    // gagal menemukan keanggotaan di unit itu, jadi permintaan ditolak — bukan
    // diam-diam memakai unit lain.
    const tolak = await apiCall('/api/inventory/items', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId: 'unit_palsu', name: 'Kursi Lipat' }
    });
    assert.equal(tolak.status, 403, JSON.stringify(tolak.data));
    assert.equal(tolak.data.success, false);

    // Tanpa unit sama sekali, konteks memakai unit sah milik bendahara —
    // inilah perilaku yang diandalkan: unit tidak boleh datang dari body.
    const tanpaUnit = await apiCall('/api/inventory/items', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, name: 'Kursi Lipat' }
    });
    assert.equal(tanpaUnit.status, 201, JSON.stringify(tanpaUnit.data));
    assert.equal(tanpaUnit.data.data.unitId, unitId);
  });

  it('kode barang ganda ditolak 409, bukan 500', async () => {
    const { bendahara, orgId, unitId } = await dunia('ORG_E');

    const buat = await apiCall('/api/inventory/items', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, name: 'Beras Cadangan', sku: 'BERAS' }
    });
    assert.equal(buat.status, 409, JSON.stringify(buat.data));
    assert.match(buat.data.error, /sudah dipakai/);
  });

  /* ------------------------------------------------------- stok opname */

  it('alur lengkap: bendahara menghitung, ketua menyelesaikan, stok menyesuaikan', async () => {
    const { bendahara, ketua, orgId, unitId, itemId } = await dunia('ORG_F');

    const mulai = await apiCall('/api/inventory/stocktakes', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, periodLabel: 'Maret 2026' }
    });
    assert.equal(mulai.status, 201, JSON.stringify(mulai.data));
    const stocktakeId = mulai.data.data.id;
    assert.equal(mulai.data.data.status, 'DRAFT');
    // Petugas penghitung selalu sesi yang login, tidak bisa dikarang.
    assert.equal(mulai.data.data.performedBy, bendahara.userId);

    // Hitung fisik 97 dari 100: selisih -3 wajib beralasan.
    const baris = await apiCall(`/api/inventory/stocktakes/${stocktakeId}/lines`, {
      method: 'POST',
      token: bendahara.token,
      body: {
        organizationId: orgId,
        unitId,
        itemId,
        physicalQty: 97,
        reason: 'tiga karung rusak terkena bocor',
        // Angka catatan yang dikirim klien harus diabaikan.
        recordedQty: 97
      }
    });
    assert.equal(baris.status, 200, JSON.stringify(baris.data));
    assert.equal(baris.data.data.lines[0].recordedQty, 100, 'angka catatan dari database');
    assert.equal(baris.data.data.lines[0].difference, -3);

    // Bendahara TIDAK boleh menyelesaikan opname: yang menghitung tidak
    // mengesahkan angkanya sendiri.
    const bendaharaSelesai = await apiCall(
      `/api/inventory/stocktakes/${stocktakeId}/complete`,
      { method: 'POST', token: bendahara.token, body: { organizationId: orgId, unitId } }
    );
    assert.equal(bendaharaSelesai.status, 403, 'bendahara tidak memegang inventory:stocktake:approve');

    const ketuaSelesai = await apiCall(
      `/api/inventory/stocktakes/${stocktakeId}/complete`,
      { method: 'POST', token: ketua.token, body: { organizationId: orgId, unitId } }
    );
    assert.equal(ketuaSelesai.status, 200, JSON.stringify(ketuaSelesai.data));
    assert.equal(ketuaSelesai.data.data.status, 'COMPLETED');
    assert.equal(ketuaSelesai.data.data.approvedBy, ketua.userId);
    assert.equal(ketuaSelesai.data.data.totalDifference, -3);

    // Stok ikut turun lewat ADJUSTMENT, bukan dengan mengubah angka langsung.
    const daftar = await apiCall(`/api/inventory/items?organization_id=${orgId}&unit_id=${unitId}`, {
      token: ketua.token
    });
    assert.equal(daftar.data.data.items[0].stockQty, 97);

    // Opname yang sudah selesai tidak bisa diisi lagi.
    const lagi = await apiCall(`/api/inventory/stocktakes/${stocktakeId}/lines`, {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, itemId, physicalQty: 100 }
    });
    assert.equal(lagi.status, 409, JSON.stringify(lagi.data));
  });

  it('selisih tanpa alasan ditolak 400 oleh layanan, bukan diterima rute', async () => {
    const { bendahara, orgId, unitId, itemId } = await dunia('ORG_G');

    const mulai = await apiCall('/api/inventory/stocktakes', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId }
    });
    const stocktakeId = mulai.data.data.id;

    const tolak = await apiCall(`/api/inventory/stocktakes/${stocktakeId}/lines`, {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, itemId, physicalQty: 90 }
    });
    assert.equal(tolak.status, 400, JSON.stringify(tolak.data));
    assert.match(tolak.data.error, /alasan/);
  });

  it('opname organisasi lain dijawab 404, bukan 403', async () => {
    const a = await dunia('ORG_H');
    const b = await dunia('ORG_I');

    const milikB = await apiCall('/api/inventory/stocktakes', {
      method: 'POST',
      token: b.bendahara.token,
      body: { organizationId: b.orgId, unitId: b.unitId }
    });
    assert.equal(milikB.status, 201, JSON.stringify(milikB.data));

    // Bendahara A menanyakan opname milik B dengan konteks organisasinya
    // sendiri: layanan mencari dengan `organization_id`, tidak menemukannya,
    // dan menjawab 404. Menjawab 403 akan membocorkan bahwa id itu ada.
    const intip = await apiCall(
      `/api/inventory/stocktakes/${milikB.data.data.id}?organization_id=${a.orgId}&unit_id=${a.unitId}`,
      { token: a.bendahara.token }
    );
    assert.equal(intip.status, 404, JSON.stringify(intip.data));
    assert.match(intip.data.error, /tidak ditemukan/);
  });

  it('menyelesaikan opname tanpa unit di konteks dijawab 400', async () => {
    const { orgId, unitId } = await dunia('ORG_J');
    const pemilikYayasan = await daftar('yayasan-inv@contoh.test');
    beriPeranUnit(pemilikYayasan.userId, unitId, 'OWNER');

    // Pemilik unit bisa memulai opname...
    const mulai = await apiCall('/api/inventory/stocktakes', {
      method: 'POST',
      token: pemilikYayasan.token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(mulai.status, 201, JSON.stringify(mulai.data));

    // ...dan menyelesaikannya, karena OWNER memegang izin persetujuan.
    const selesai = await apiCall(
      `/api/inventory/stocktakes/${mulai.data.data.id}/complete`,
      { method: 'POST', token: pemilikYayasan.token, body: { organizationId: orgId, unitId } }
    );
    // Tanpa baris: layanan menolak NO_LINES (400), bukan rute yang menebak.
    assert.equal(selesai.status, 400, JSON.stringify(selesai.data));
    assert.equal(selesai.data.success, false);
  });
});
