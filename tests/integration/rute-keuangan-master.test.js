import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi rute keuangan pelengkap: data induk (akun, kategori),
 * pengajuan transaksi DRAFT, dan pemberian `finance:record` kepada KETUA.
 *
 * Berkas ini menjaga dua hal yang mudah rusak tanpa terlihat:
 *
 *   1. **Izin data induk** — POST akun/kategori memakai `finance:settings`
 *      (pengelola pembukuan), bukan `finance:record`. Bendahara boleh mencatat
 *      kas tetapi tidak menata bagan akun.
 *   2. **Migrasi 0037** — 0035 bermaksud memberi KETUA `finance:record` tetapi
 *      menyaring `roles.code = 'role_unit_leader'` (itu `roles.id`), sehingga
 *      tidak menyisipkan apa pun. Uji "KETUA mencatat" di bawah akan gagal bila
 *      perbaikan itu hilang.
 */
describe('Rute keuangan: data induk, pengajuan, dan izin KETUA', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
  });

  /* ------------------------------------------------------------ bantuan */

  /**
   * GET tidak membawa body, jadi konteks untuk rute baca HARUS lewat query
   * (`?organization_id=...&unit_id=...`) — sama seperti klien sungguhan.
   * Helper ini memindahkannya otomatis supaya uji tidak menulis URL panjang.
   */
  async function apiCall(path, { method = 'GET', body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    let finalPath = path;
    if ((method === 'GET' || method === 'DELETE') && body) {
      const qs = new URLSearchParams();
      for (const key of ['organizationId', 'organization_id', 'unitId', 'unit_id']) {
        const value = body[key];
        if (value) qs.set(key, value);
      }
      const query = qs.toString();
      if (query) finalPath += (path.includes('?') ? '&' : '?') + query;
    }

    const req = new Request(`http://localhost${finalPath}`, {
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
    assert.equal(org.status, 201, JSON.stringify(org.data));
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
    assert.equal(unit.status, 201, JSON.stringify(unit.data));
    return { orgId, unitId: unit.data.data.id };
  }

  function siapkanAkun(orgId, unitId) {
    db.prepare(
      `INSERT INTO finance_accounts (id, organization_id, unit_id, code, name, account_type)
       VALUES ('acc_kas', ?, ?, 'KAS', 'Kas Umum', 'CASH')`
    ).bind(orgId, unitId).run();
  }

  /* --------------------------------------------- izin KETUA (migrasi 0037) */

  it('KETUA memegang finance:record berkat migrasi 0037, BENDAHARA tidak memegang finance:settings', () => {
    const izin = (roleCode) => db.prepare(`
      SELECT p.code AS code
      FROM role_permissions rp
      JOIN roles r ON r.id = rp.role_id
      JOIN permissions p ON p.id = rp.permission_id
      WHERE r.code = ? AND p.code LIKE 'finance:%'
    `).bind(roleCode).all().results.map((r) => r.code);

    assert.ok(izin('KETUA').includes('finance:record'), 'KETUA harus bisa mencatat kas (0037)');
    assert.ok(izin('KETUA').includes('finance:approve'), 'KETUA tetap penyetuju');
    assert.ok(izin('KETUA').includes('finance:settings'), 'KETUA menata data induk');
    assert.ok(!izin('BENDAHARA').includes('finance:settings'), 'BENDAHARA tidak menata bagan akun');
    assert.ok(!izin('BENDAHARA').includes('finance:approve'), 'BENDAHARA tidak menyetujui');
    assert.ok(!izin('AUDITOR').includes('finance:record'), 'AUDITOR hanya membaca');
  });

  it('KETUA benar-benar bisa mencatat transaksi lewat rute', async () => {
    const pemilik = await daftar('kepemilikan@contoh.test');
    const ketua = await daftar('ketua-baru@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_K');
    siapkanAkun(orgId, unitId);
    beriPeranUnit(ketua.userId, unitId, 'KETUA');

    const res = await apiCall('/api/finance/transactions', {
      method: 'POST',
      token: ketua.token,
      body: {
        organizationId: orgId,
        unitId,
        accountId: 'acc_kas',
        direction: 'IN',
        amount: 75000,
        occurredOn: '2026-04-01',
        description: 'Infaq kotak amal'
      }
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.data.status, 'APPROVED');
    assert.equal(res.data.data.amount, 75000);
  });

  /* --------------------------------------------------------- akun kas */

  it('akun: KETUA membuat akun, saldo awal tersimpan, kode ganda 409', async () => {
    const pemilik = await daftar('pemilik-akun@contoh.test');
    const ketua = await daftar('ketua-akun@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_A');
    beriPeranUnit(ketua.userId, unitId, 'KETUA');

    const buat = await apiCall('/api/finance/accounts', {
      method: 'POST',
      token: ketua.token,
      body: {
        organizationId: orgId,
        unitId,
        code: 'BANK-BSI',
        name: 'Rekening BSI Masjid',
        accountType: 'BANK',
        bankName: 'BSI',
        accountNumber: '1234567890',
        openingBalance: 500000
      }
    });
    assert.equal(buat.status, 201, JSON.stringify(buat.data));
    // `unitId` diambil dari konteks, bukan dari body — nilainya tetap unit yang
    // izinnya benar-benar diperiksa.
    assert.equal(buat.data.data.unitId, unitId);
    assert.equal(buat.data.data.openingBalance, 500000);
    assert.equal(buat.data.data.accountType, 'BANK');

    const daftarAkun = await apiCall(`/api/finance/accounts?organization_id=${orgId}`, { token: ketua.token });
    assert.equal(daftarAkun.status, 200);
    assert.equal(daftarAkun.data.data.accounts.length, 1);
    assert.equal(daftarAkun.data.data.accounts[0].code, 'BANK-BSI');

    const ganda = await apiCall('/api/finance/accounts', {
      method: 'POST',
      token: ketua.token,
      body: { organizationId: orgId, unitId, code: 'BANK-BSI', name: 'Duplikat', accountType: 'BANK' }
    });
    assert.equal(ganda.status, 409, JSON.stringify(ganda.data));
    assert.equal(ganda.data.code, 'ACCOUNT_CODE_TAKEN');
  });

  it('akun: BENDAHARA ditolak 403 (mencatat bukan menata akun)', async () => {
    const pemilik = await daftar('pemilik-akun2@contoh.test');
    const bendahara = await daftar('bendahara-akun2@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_A2');
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    const res = await apiCall('/api/finance/accounts', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, code: 'KAS2', name: 'Kas Kecil', accountType: 'CASH' }
    });
    assert.equal(res.status, 403, JSON.stringify(res.data));

    // Tetapi ia tetap boleh MEMBACA daftar akun: `finance:view` dimilikinya.
    const baca = await apiCall(`/api/finance/accounts?organization_id=${orgId}`, { token: bendahara.token });
    assert.equal(baca.status, 200);
  });

  it('akun: dana terbatas tanpa peruntukan ditolak 400, jenis akun asing ditolak 400', async () => {
    const pemilik = await daftar('pemilik-akun3@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_A3');

    const tanpaPeruntukan = await apiCall('/api/finance/accounts', {
      method: 'POST',
      token: pemilik.token,
      body: {
        organizationId: orgId,
        unitId,
        code: 'ZAKAT',
        name: 'Kas Zakat',
        accountType: 'CASH',
        fundRestriction: 'RESTRICTED'
      }
    });
    assert.equal(tanpaPeruntukan.status, 400, JSON.stringify(tanpaPeruntukan.data));
    assert.equal(tanpaPeruntukan.data.code, 'FUND_PURPOSE_REQUIRED');

    const jenisAsing = await apiCall('/api/finance/accounts', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'X', name: 'Akun X', accountType: 'BITCOIN' }
    });
    assert.equal(jenisAsing.status, 400, JSON.stringify(jenisAsing.data));
    assert.equal(jenisAsing.data.code, 'INVALID_ACCOUNT_TYPE');
  });

  it('akun: detail organisasi lain dijawab 404, bukan 403', async () => {
    const a = await daftar('pemilik-a@contoh.test');
    const b = await daftar('pemilik-b@contoh.test');
    const { orgId, unitId } = await orgDanUnit(a.token, 'ORG_AA');
    siapkanAkun(orgId, unitId);
    const { orgId: orgB } = await orgDanUnit(b.token, 'ORG_BB');

    // Penanya menyebut organisasinya sendiri, supaya `resolveContext` berhasil
    // dan yang menjawab adalah pencarian akun (404) — bukan penjaga konteks.
    const res = await apiCall(`/api/finance/accounts/acc_kas?organization_id=${orgB}`, {
      token: b.token
    });
    assert.equal(res.status, 404, JSON.stringify(res.data));
    assert.equal(res.data.code, 'ACCOUNT_NOT_FOUND');
  });

  /* ------------------------------------------------------- kategori */

  it('kategori: dibuat, arah wajib, induk harus searah, kode ganda 409', async () => {
    const pemilik = await daftar('pemilik-kat@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_KAT');

    const masuk = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'INFAQ', name: 'Infaq', direction: 'IN' }
    });
    assert.equal(masuk.status, 201, JSON.stringify(masuk.data));
    const indukId = masuk.data.data.id;

    const anak = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: {
        organizationId: orgId, unitId, code: 'INFAQ-JUMAT', name: 'Infaq Jumat',
        direction: 'IN', parentId: indukId
      }
    });
    assert.equal(anak.status, 201, JSON.stringify(anak.data));
    assert.equal(anak.data.data.parentId, indukId);

    const bedaArah = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: {
        organizationId: orgId, unitId, code: 'LISTRIK', name: 'Listrik',
        direction: 'OUT', parentId: indukId
      }
    });
    assert.equal(bedaArah.status, 400, JSON.stringify(bedaArah.data));
    assert.equal(bedaArah.data.code, 'CATEGORY_PARENT_DIRECTION');

    const arahSalah = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'X', name: 'Kategori X', direction: 'TRANSFER' }
    });
    assert.equal(arahSalah.status, 400, JSON.stringify(arahSalah.data));
    assert.equal(arahSalah.data.code, 'INVALID_DIRECTION');

    const ganda = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'INFAQ', name: 'Infaq lagi', direction: 'IN' }
    });
    assert.equal(ganda.status, 409, JSON.stringify(ganda.data));

    // Arah berbeda dengan kode sama DIPERBOLEHKAN: kuncinya (org, arah, kode).
    const arahLain = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'INFAQ', name: 'Infaq keluar', direction: 'OUT' }
    });
    assert.equal(arahLain.status, 201, JSON.stringify(arahLain.data));
  });

  it('kategori: menonaktifkan menyembunyikannya dari daftar biasa, include_inactive menampilkannya', async () => {
    const pemilik = await daftar('pemilik-kat2@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_KAT2');

    const buat = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'LAIN', name: 'Lain-lain', direction: 'OUT' }
    });
    const id = buat.data.data.id;

    const nonaktif = await apiCall(`/api/finance/categories/${id}`, {
      method: 'PUT',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, isActive: false }
    });
    assert.equal(nonaktif.status, 200, JSON.stringify(nonaktif.data));
    assert.equal(nonaktif.data.data.isActive, false);

    const biasa = await apiCall(`/api/finance/categories?organization_id=${orgId}`, { token: pemilik.token });
    assert.equal(biasa.data.data.categories.length, 0);

    const semua = await apiCall(`/api/finance/categories?include_inactive=true&organization_id=${orgId}`, { token: pemilik.token });
    assert.equal(semua.data.data.categories.length, 1);
    assert.equal(semua.data.data.categories[0].isActive, false);

    const balik = await apiCall(`/api/finance/categories/${id}`, {
      method: 'PUT',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, isActive: true }
    });
    assert.equal(balik.status, 200, JSON.stringify(balik.data));
  });

  /* ------------------------------------------------ ajukan transaksi */

  it('ajukan: DRAFT menjadi PENDING dan belum mengubah saldo; bukan DRAFT dijawab 409', async () => {
    const pemilik = await daftar('pemilik-aju@contoh.test');
    const bendahara = await daftar('bendahara-aju@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_AJU');
    siapkanAkun(orgId, unitId);
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    db.prepare(
      `INSERT INTO finance_transactions (
         id, organization_id, unit_id, account_id, direction, amount, occurred_on,
         description, status, approval_mode, created_by_user_id
       ) VALUES ('tx_draft', ?, ?, 'acc_kas', 'OUT', 40000, '2026-05-02',
                 'Beli lampu', 'DRAFT', 'SIMPLE', ?)`
    ).bind(orgId, unitId, bendahara.userId).run();

    const ajukan = await apiCall('/api/finance/transactions/tx_draft/submit', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(ajukan.status, 200, JSON.stringify(ajukan.data));
    assert.equal(ajukan.data.data.status, 'PENDING');
    // PENDING belum masuk hitungan saldo.
    assert.equal(ajukan.data.data.affectsBalance, false);

    const baris = db.prepare(
      'SELECT status FROM finance_transactions WHERE id = ?'
    ).bind('tx_draft').first();
    assert.equal(baris.status, 'PENDING');

    const jejak = db.prepare(
      `SELECT action FROM finance_audit_events WHERE entity_id = 'tx_draft' AND action = 'SUBMIT'`
    ).first();
    assert.ok(jejak, 'pengajuan harus meninggalkan jejak audit SUBMIT');

    const ulang = await apiCall('/api/finance/transactions/tx_draft/submit', {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(ulang.status, 409, JSON.stringify(ulang.data));
    assert.equal(ulang.data.code, 'TRANSACTION_NOT_DRAFT');
  });

  it('ajukan: pengguna tanpa izin mencatat ditolak 403, transaksi organisasi lain 404', async () => {
    const pemilik = await daftar('pemilik-aju2@contoh.test');
    const auditor = await daftar('auditor-aju2@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_AJU2');
    siapkanAkun(orgId, unitId);
    beriPeranUnit(auditor.userId, unitId, 'AUDITOR');

    db.prepare(
      `INSERT INTO finance_transactions (
         id, organization_id, unit_id, account_id, direction, amount, occurred_on,
         description, status, approval_mode, created_by_user_id
       ) VALUES ('tx_draft2', ?, ?, 'acc_kas', 'OUT', 5000, '2026-05-03',
                 'ATK', 'DRAFT', 'SIMPLE', ?)`
    ).bind(orgId, unitId, pemilik.userId).run();

    const auditorCoba = await apiCall('/api/finance/transactions/tx_draft2/submit', {
      method: 'POST',
      token: auditor.token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(auditorCoba.status, 403, JSON.stringify(auditorCoba.data));

    const pemilikOrgLain = await daftar('pemilik-aju3@contoh.test');
    const { orgId: orgLain, unitId: unitLain } = await orgDanUnit(pemilikOrgLain.token, 'ORG_AJU3');
    const lintas = await apiCall('/api/finance/transactions/tx_draft2/submit', {
      method: 'POST',
      token: pemilikOrgLain.token,
      body: { organizationId: orgLain, unitId: unitLain }
    });
    assert.equal(lintas.status, 404, JSON.stringify(lintas.data));
    assert.equal(lintas.data.code, 'TRANSACTION_NOT_FOUND');
  });

  /* ------------------------------------------------- jejak pengaturan */

  it('mengubah pengaturan meninggalkan jejak di audit_logs, bukan di tabel keuangan', async () => {
    const pemilik = await daftar('pemilik-set@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_SET');

    const ubah = await apiCall('/api/finance/settings', {
      method: 'PUT',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, approvalMode: 'STRICT', strictThreshold: 250000 }
    });
    assert.equal(ubah.status, 200, JSON.stringify(ubah.data));

    const jejak = db.prepare(
      `SELECT action, diff_json, organization_id FROM audit_logs
       WHERE action = 'FINANCE_SETTINGS_UPDATE' AND organization_id = ?`
    ).bind(orgId).first();
    assert.ok(jejak, 'perubahan pengaturan harus tercatat');
    const diff = JSON.parse(jejak.diff_json);
    assert.equal(diff.after.approvalMode, 'STRICT');
    assert.equal(diff.after.strictThreshold, 250000);
    assert.equal(diff.before.approvalMode, 'SIMPLE');

    // Tabel jejak keuangan memang tidak dipakai untuk peristiwa pengaturan:
    // CHECK `entity_table`/`action` di sana tidak memuatnya.
    const diTabelKeuangan = db.prepare(
      `SELECT id FROM finance_audit_events WHERE action LIKE 'SETTINGS%'`
    ).first();
    assert.equal(diTabelKeuangan, null);
  });
});
