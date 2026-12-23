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

  /* ================================================== rute DETAIL (matriks) */
  /*
   * Tiga rute detail — `GET /items/:id`, `GET /stocktakes/:id`,
   * `POST /stocktakes/:id/complete` — punya satu urutan yang sama dan diuji
   * bersama di sini:
   *
   *   1. baris sumber daya diambil lebih dulu;
   *   2. tidak ada → 404;
   *   3. konteks tenant diturunkan dari PEMILIK baris, bukan dari parameter
   *      klien;
   *   4. penjaga izin dinilai pada unit pemilik;
   *   5. baru 409 bila klien mengirim konteks yang bertentangan — SESUDAH izin
   *      lolos, jadi penanya tanpa hak tidak pernah sampai ke 409.
   *
   * Konsekuensi yang diuji di sini: penanya yang bukan anggota unit pemilik
   * jatuh di `NO_CONTEXT`, dan rute detail menerjemahkannya menjadi 404 —
   * bukan 403 — supaya keberadaan id tidak bisa ditebak. Yang diperiksa karena
   * itu bukan «status yang saya harapkan», melainkan: bukan sukses, tanpa
   * kebocoran, dan tanpa perubahan data.
   */

  /**
   * Sidik jari keadaan inventaris: stok tercatat, kepala opname, dan barisnya.
   *
   * Dipakai untuk membuktikan bahwa permintaan yang DITOLAK tidak mengubah
   * apa pun. Stok sengaja dihitung dari movement APPROVED — sumber yang sama
   * dengan yang dibaca `currentStock()` — bukan dari kolom yang bisa di-cache.
   */
  function potret(orgId, itemId, stocktakeId) {
    const mov = db.prepare(`
      SELECT COUNT(*) AS baris, COALESCE(SUM(quantity), 0) AS total
        FROM inventory_movements
       WHERE organization_id = ? AND item_id = ? AND status = 'APPROVED'
    `).bind(orgId, itemId).first();
    const kepala = db.prepare(`
      SELECT status, completed_at, approved_by, total_difference
        FROM inventory_stocktakes WHERE id = ? AND organization_id = ?
    `).bind(stocktakeId, orgId).first();
    const baris = db.prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(physical_qty), 0) AS fisik
        FROM inventory_stocktake_lines WHERE stocktake_id = ?
    `).bind(stocktakeId).first();
    // `kepala` boleh null: uji rute BARANG tidak menyertakan opname, dan
    // potretnya tetap sah sebagai pembanding "sebelum vs sesudah" — yang
    // dibandingkan adalah ketiadaan yang sama, bukan nilai yang dilewati.
    return {
      movements: Number(mov.baris),
      totalQty: Number(mov.total),
      status: kepala ? kepala.status : null,
      completedAt: kepala ? kepala.completed_at : null,
      approvedBy: kepala ? kepala.approved_by : null,
      totalDifference: kepala ? Number(kepala.total_difference) : null,
      lines: Number(baris.total),
      physicalQty: Number(baris.fisik)
    };
  }

  /**
   * Unit KEDUA di dalam organisasi yang sama, diisi langsung ke database.
   *
   * Sengaja tidak lewat `POST /api/units`: endpoint itu tidak sedang diuji di
   * sini, jadi kegagalannya tidak boleh menyamar menjadi hasil uji otorisasi.
   * Yang penting hanya bentuk akhirnya — unit 2 berisi barang dan opname DRAFT
   * yang nyata, dan BENDAHARA **bukan** anggotanya.
   */
  function unitKedua({ orgId, code, pemilikUserId }) {
    const slug = code.toLowerCase();
    const unit2Id = `unit2_${slug}`;
    const item2Id = `itm2_${slug}`;
    const stocktake2Id = `stk2_${slug}`;

    db.prepare(`
      INSERT INTO organization_units (id, organization_id, code, name, institution_type)
      VALUES (?, ?, ?, ?, 'MUSHOLA')
    `).bind(unit2Id, orgId, `UNIT2-${code}`, `Unit Kedua ${code}`).run();

    db.prepare(`
      INSERT INTO inventory_items (id, organization_id, unit_id, sku, name, uom)
      VALUES (?, ?, ?, 'GENSET', 'Genset Cadangan', 'unit')
    `).bind(item2Id, orgId, unit2Id).run();
    stokAwal(orgId, item2Id, pemilikUserId, 10);

    db.prepare(`
      INSERT INTO inventory_stocktakes (
        id, organization_id, unit_id, stocktake_no, period_label,
        status, performed_by
      ) VALUES (?, ?, ?, ?, 'Maret 2026', 'DRAFT', ?)
    `).bind(stocktake2Id, orgId, unit2Id, `STK2-${code}`, pemilikUserId).run();

    // recorded 10 → fisik 7: selisih -3 wajib beralasan (CHECK di skema).
    db.prepare(`
      INSERT INTO inventory_stocktake_lines (
        id, stocktake_id, organization_id, item_id,
        recorded_qty, physical_qty, difference, reason
      ) VALUES (?, ?, ?, ?, 10, 7, -3, 'rusak saat dipindahkan')
    `).bind(`stkl2_${slug}`, stocktake2Id, orgId, item2Id).run();

    return { unit2Id, item2Id, stocktake2Id };
  }

  /** `dunia()` + unit kedua di organisasi yang sama. */
  async function duniaDuaUnit(code) {
    const dasar = await dunia(code);
    const kedua = unitKedua({
      orgId: dasar.orgId,
      code,
      pemilikUserId: dasar.pemilik.userId
    });

    // Prasyarat kasus lintas unit: BENDAHARA memang TIDAK punya keanggotaan
    // di unit kedua. Kalau fixture ini berubah, seluruh matriks di bawah
    // kehilangan maknanya — jadi diperiksa, bukan diasumsikan.
    const anggota = db.prepare(
      'SELECT COUNT(*) AS total FROM memberships WHERE user_id = ? AND unit_id = ?'
    ).bind(dasar.bendahara.userId, kedua.unit2Id).first();
    assert.equal(Number(anggota.total), 0, 'BENDAHARA tidak boleh anggota unit kedua');

    return { ...dasar, ...kedua };
  }

  /** Opname DRAFT di unit utama, dibuat lewat rute oleh BENDAHARA. */
  async function opnameDraft({ token, orgId, unitId }) {
    const res = await apiCall('/api/inventory/stocktakes', {
      method: 'POST',
      token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.data.id;
  }

  /** Jawaban penolakan tidak boleh membawa isi sumber dayanya. */
  function tidakMembocorkan(res, rahasia) {
    assert.equal(res.data.success, false, 'penolakan tidak boleh sukses');
    assert.equal(res.data.data, undefined, 'penolakan tidak boleh membawa data');
    const teks = JSON.stringify(res.data);
    for (const kata of rahasia) {
      assert.ok(!teks.includes(kata), `jawaban membocorkan «${kata}»: ${teks}`);
    }
  }

  /* ------------------------------------------------- detail barang */

  it('barang: anggota unit membaca tanpa parameter konteks', async () => {
    const { bendahara, orgId, unitId, itemId } = await dunia('ORG_K1');

    // Tanpa `organization_id`/`unit_id` sama sekali: konteks dari sesi.
    const res = await apiCall(`/api/inventory/items/${itemId}`, { token: bendahara.token });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.data.id, itemId);
    assert.equal(res.data.data.unitId, unitId);
    assert.equal(res.data.data.organizationId, orgId);
    assert.equal(res.data.data.stockQty, 100);
  });

  it('barang: organisasi lain dijawab 404 tanpa membocorkan barang', async () => {
    const a = await dunia('ORG_K2');
    const b = await dunia('ORG_K3');

    const res = await apiCall(`/api/inventory/items/${a.itemId}`, { token: b.bendahara.token });
    assert.equal(res.status, 404, JSON.stringify(res.data));
    tidakMembocorkan(res, ['Beras', a.itemId, a.orgId, a.unitId]);
  });

  it('barang: unit lain dalam organisasi yang sama ditolak tanpa membocorkan barang', async () => {
    const { bendahara, orgId, item2Id, unit2Id } = await duniaDuaUnit('ORG_K4');

    // BENDAHARA anggota unit 1; barang ini hidup di unit 2 organisasi yang
    // SAMA. Izinnya dinilai di unit pemilik barang (unit 2), tempat ia tidak
    // punya keanggotaan → `NO_CONTEXT` → 404 menurut kebijakan rute detail.
    const res = await apiCall(`/api/inventory/items/${item2Id}`, { token: bendahara.token });
    assert.equal(res.status, 404, JSON.stringify(res.data));
    assert.ok(res.status >= 400, 'lintas unit tidak boleh sukses');
    tidakMembocorkan(res, ['Genset', item2Id, unit2Id, orgId]);
  });

  it('barang: konteks klien yang bertentangan dijawab 409 setelah izin lolos', async () => {
    const { ketua, orgId, unitId, itemId } = await dunia('ORG_K5');
    const lain = await dunia('ORG_K6');

    const sebelum = potret(orgId, itemId, `stk_tidak_ada_${itemId}`);

    // KETUA memegang `inventory:view` di unit pemilik, jadi penjaga lolos —
    // dan barulah parameter klien yang menyebut unit lain dijawab 409.
    const salahUnit = await apiCall(
      `/api/inventory/items/${itemId}?organization_id=${orgId}&unit_id=${lain.unitId}`,
      { token: ketua.token }
    );
    assert.equal(salahUnit.status, 409, JSON.stringify(salahUnit.data));
    tidakMembocorkan(salahUnit, ['Beras']);

    const salahOrg = await apiCall(
      `/api/inventory/items/${itemId}?organization_id=${lain.orgId}`,
      { token: ketua.token }
    );
    assert.equal(salahOrg.status, 409, JSON.stringify(salahOrg.data));

    // Konteks yang SAMA dengan pemilik tetap dilayani: 409 hanya untuk
    // pertentangan, bukan untuk semua parameter.
    const cocok = await apiCall(
      `/api/inventory/items/${itemId}?organization_id=${orgId}&unit_id=${unitId}`,
      { token: ketua.token }
    );
    assert.equal(cocok.status, 200, JSON.stringify(cocok.data));

    assert.deepEqual(potret(orgId, itemId, `stk_tidak_ada_${itemId}`), sebelum);
  });

  it('barang: id yang tidak ada dijawab 404 yang sama untuk semua penanya', async () => {
    const { bendahara, orgId } = await dunia('ORG_K7');

    const hilang = await apiCall('/api/inventory/items/itm_tidak_ada', { token: bendahara.token });
    assert.equal(hilang.status, 404);
    tidakMembocorkan(hilang, [orgId]);
    assert.match(hilang.data.error, /tidak ditemukan/i);
  });

  it('barang: tanpa sesi dijawab 401', async () => {
    const { itemId } = await dunia('ORG_K8');
    const res = await apiCall(`/api/inventory/items/${itemId}`);
    assert.equal(res.status, 401);
    assert.equal(res.data.success, false);
  });

  /* ------------------------------------------------ detail opname */

  it('opname: anggota unit membaca tanpa parameter konteks', async () => {
    const { bendahara, orgId, unitId } = await dunia('ORG_L1');
    const stocktakeId = await opnameDraft({ token: bendahara.token, orgId, unitId });

    const res = await apiCall(`/api/inventory/stocktakes/${stocktakeId}`, { token: bendahara.token });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.data.id, stocktakeId);
    assert.equal(res.data.data.status, 'DRAFT');
    assert.equal(res.data.data.unitId, unitId);
  });

  it('opname: organisasi lain dijawab 404 tanpa membocorkan opname', async () => {
    const a = await dunia('ORG_L2');
    const b = await dunia('ORG_L3');
    const stocktakeId = await opnameDraft({ token: a.bendahara.token, orgId: a.orgId, unitId: a.unitId });

    const res = await apiCall(`/api/inventory/stocktakes/${stocktakeId}`, { token: b.bendahara.token });
    assert.equal(res.status, 404, JSON.stringify(res.data));
    tidakMembocorkan(res, [stocktakeId, a.orgId, a.unitId]);
  });

  it('opname: unit lain dalam organisasi yang sama ditolak tanpa membocorkan opname', async () => {
    const { bendahara, orgId, stocktake2Id, unit2Id } = await duniaDuaUnit('ORG_L4');

    const res = await apiCall(`/api/inventory/stocktakes/${stocktake2Id}`, { token: bendahara.token });
    assert.equal(res.status, 404, JSON.stringify(res.data));
    assert.ok(res.status >= 400, 'lintas unit tidak boleh sukses');
    tidakMembocorkan(res, [stocktake2Id, unit2Id, orgId]);
  });

  it('opname: konteks klien yang bertentangan dijawab 409, data tidak berubah', async () => {
    const { ketua, orgId, unitId } = await dunia('ORG_L5');
    const lain = await dunia('ORG_L6');
    const stocktakeId = await opnameDraft({ token: ketua.token, orgId, unitId });

    const sebelum = potret(orgId, 'itm_tidak_ada', stocktakeId);

    const res = await apiCall(
      `/api/inventory/stocktakes/${stocktakeId}?organization_id=${lain.orgId}`,
      { token: ketua.token }
    );
    assert.equal(res.status, 409, JSON.stringify(res.data));
    tidakMembocorkan(res, [stocktakeId]);

    assert.deepEqual(potret(orgId, 'itm_tidak_ada', stocktakeId), sebelum);
  });

  it('opname: id yang tidak ada dan tanpa sesi dijawab 404/401', async () => {
    const { bendahara } = await dunia('ORG_L7');

    const hilang = await apiCall('/api/inventory/stocktakes/stk_tidak_ada', { token: bendahara.token });
    assert.equal(hilang.status, 404);
    assert.match(hilang.data.error, /tidak ditemukan/i);

    const tanpaSesi = await apiCall('/api/inventory/stocktakes/stk_tidak_ada');
    assert.equal(tanpaSesi.status, 401);
  });

  /* ---------------------------------------------- menyelesaikan opname */

  it('complete: BENDAHARA ditolak 403 dan tidak mengubah opname maupun stok', async () => {
    const { bendahara, orgId, unitId, itemId } = await dunia('ORG_M1');
    const stocktakeId = await opnameDraft({ token: bendahara.token, orgId, unitId });

    // Satu baris dengan selisih, supaya bila penjaga bocor, mutasinya terlihat
    // di potret: status, movement ADJUSTMENT, dan total selisih.
    await apiCall(`/api/inventory/stocktakes/${stocktakeId}/lines`, {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, itemId, physicalQty: 90, reason: 'sepuluh karung rusak' }
    });

    const sebelum = potret(orgId, itemId, stocktakeId);

    const res = await apiCall(`/api/inventory/stocktakes/${stocktakeId}/complete`, {
      method: 'POST',
      token: bendahara.token,
      body: {}
    });
    assert.equal(res.status, 403, JSON.stringify(res.data));
    assert.match(res.data.error, /izin/i);

    // Yang menghitung tidak boleh mengesahkan angkanya sendiri: tidak ada
    // status COMPLETED, tidak ada movement ADJUSTMENT, baris tetap satu.
    assert.deepEqual(potret(orgId, itemId, stocktakeId), sebelum);
    assert.equal(sebelum.status, 'DRAFT');
    assert.equal(sebelum.movements, 1, 'hanya movement RECEIPT awal');
  });

  it('complete: konteks klien yang bertentangan dijawab 409 tanpa mutasi', async () => {
    const { ketua, orgId, unitId, itemId, unit2Id } = await duniaDuaUnit('ORG_M2');
    const stocktakeId = await opnameDraft({ token: ketua.token, orgId, unitId });
    await apiCall(`/api/inventory/stocktakes/${stocktakeId}/lines`, {
      method: 'POST',
      token: ketua.token,
      body: { organizationId: orgId, unitId, itemId, physicalQty: 100 }
    });

    const sebelum = potret(orgId, itemId, stocktakeId);

    // KETUA memegang `inventory:stocktake:approve` di unit pemilik, jadi
    // penjaga lolos; permintaan baru ditolak karena klien mengaku berkonteks
    // unit lain.
    const res = await apiCall(`/api/inventory/stocktakes/${stocktakeId}/complete`, {
      method: 'POST',
      token: ketua.token,
      body: { organizationId: orgId, unitId: unit2Id }
    });
    assert.equal(res.status, 409, JSON.stringify(res.data));
    assert.deepEqual(potret(orgId, itemId, stocktakeId), sebelum);
    assert.equal(sebelum.status, 'DRAFT');
  });

  it('complete: lintas unit dan organisasi lain ditolak tanpa mutasi', async () => {
    const a = await duniaDuaUnit('ORG_M3');
    const b = await dunia('ORG_M4');

    const sebelum = potret(a.orgId, a.item2Id, a.stocktake2Id);

    // Opname yang hidup di unit 2, dikirim BENDAHARA unit 1 (organisasi sama).
    const lintasUnit = await apiCall(`/api/inventory/stocktakes/${a.stocktake2Id}/complete`, {
      method: 'POST',
      token: a.bendahara.token,
      body: {}
    });
    assert.equal(lintasUnit.status, 404, JSON.stringify(lintasUnit.data));
    assert.ok(lintasUnit.status >= 400);
    tidakMembocorkan(lintasUnit, [a.stocktake2Id, a.unit2Id]);

    // Opname lain organisasi, dikirim KETUA yang berwenang di organisasinya
    // sendiri — wewenang di tempat lain tidak ikut terbawa.
    const lintasOrg = await apiCall(`/api/inventory/stocktakes/${a.stocktake2Id}/complete`, {
      method: 'POST',
      token: b.ketua.token,
      body: {}
    });
    assert.equal(lintasOrg.status, 404, JSON.stringify(lintasOrg.data));
    tidakMembocorkan(lintasOrg, [a.stocktake2Id, a.unit2Id]);

    const tanpaSesi = await apiCall(`/api/inventory/stocktakes/${a.stocktake2Id}/complete`, {
      method: 'POST',
      body: {}
    });
    assert.equal(tanpaSesi.status, 401);

    assert.deepEqual(potret(a.orgId, a.item2Id, a.stocktake2Id), sebelum);
    assert.equal(sebelum.status, 'DRAFT');
  });

  it('complete: KETUA dan OWNER yang berwenang berhasil; stok menyesuaikan', async () => {
    // KETUA menyelesaikan.
    const a = await dunia('ORG_M5');
    const stkA = await opnameDraft({ token: a.bendahara.token, orgId: a.orgId, unitId: a.unitId });
    await apiCall(`/api/inventory/stocktakes/${stkA}/lines`, {
      method: 'POST',
      token: a.bendahara.token,
      body: { organizationId: a.orgId, unitId: a.unitId, itemId: a.itemId, physicalQty: 95, reason: 'lima karung susut' }
    });

    const olehKetua = await apiCall(`/api/inventory/stocktakes/${stkA}/complete`, {
      method: 'POST',
      token: a.ketua.token,
      body: { organizationId: a.orgId, unitId: a.unitId }
    });
    assert.equal(olehKetua.status, 200, JSON.stringify(olehKetua.data));
    assert.equal(olehKetua.data.data.status, 'COMPLETED');
    assert.equal(olehKetua.data.data.approvedBy, a.ketua.userId);

    const setelahKetua = potret(a.orgId, a.itemId, stkA);
    assert.equal(setelahKetua.status, 'COMPLETED');
    assert.equal(setelahKetua.totalDifference, -5);
    assert.equal(setelahKetua.movements, 2, 'RECEIPT awal + satu ADJUSTMENT');

    // OWNER menyelesaikan pada organisasi lain: peran lain, jalur sama.
    const b = await dunia('ORG_M6');
    const stkB = await opnameDraft({ token: b.bendahara.token, orgId: b.orgId, unitId: b.unitId });
    await apiCall(`/api/inventory/stocktakes/${stkB}/lines`, {
      method: 'POST',
      token: b.bendahara.token,
      body: { organizationId: b.orgId, unitId: b.unitId, itemId: b.itemId, physicalQty: 100 }
    });

    const olehOwner = await apiCall(`/api/inventory/stocktakes/${stkB}/complete`, {
      method: 'POST',
      token: b.pemilik.token,
      body: {}
    });
    assert.equal(olehOwner.status, 200, JSON.stringify(olehOwner.data));
    assert.equal(olehOwner.data.data.status, 'COMPLETED');
    assert.equal(olehOwner.data.data.approvedBy, b.pemilik.userId);

    // Selisih nol: tidak ada movement baru, hanya tanda «sudah dihitung».
    const setelahOwner = potret(b.orgId, b.itemId, stkB);
    assert.equal(setelahOwner.status, 'COMPLETED');
    assert.equal(setelahOwner.totalDifference, 0);
    assert.equal(setelahOwner.movements, 1, 'selisih nol tidak membuat ADJUSTMENT');
  });
});
