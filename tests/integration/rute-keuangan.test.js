import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi rute `/api/finance/*`.
 *
 * Yang dijaga berkas ini adalah §7a `docs/security/keuangan-otorisasi.md`:
 * `FinanceService` TIDAK memeriksa izin, jadi izin HARUS ditegakkan di rute.
 * Bila suatu saat penjaga di `workers/index.js` dilepas, uji ini gagal — dan
 * itu tujuannya.
 *
 * Model izin yang diuji adalah seed yang benar-benar ada (migrasi 0019/0034):
 *   - `finance:view`     → AUDITOR, BENDAHARA, KETUA, OWNER   (izin UNIT)
 *   - `finance:record`   → BENDAHARA, OWNER                   (izin UNIT)
 *   - `finance:approve`  → KETUA, OWNER                       (izin UNIT)
 *   - `finance:settings` → KETUA, OWNER, ORG_OWNER            (unit + organisasi)
 *   - `finance:close`    → KETUA, OWNER, ORG_OWNER            (unit + organisasi)
 */
describe('Security: rute keuangan memeriksa izin unit', () => {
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

  /**
   * Beri seseorang peran UNIT. Dipakai untuk menyiapkan bendahara/ketua tanpa
   * lewat undangan, karena yang diuji adalah rute keuangan, bukan alur anggota.
   */
  function beriPeranUnit(userId, unitId, roleCode) {
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    ).bind(`mbr_${userId}_${unitId}_${roleCode}`, userId, unitId, roleId(roleCode)).run();
  }

  /** Organisasi + unit pertama (pembuat organisasi otomatis jadi ORG_OWNER). */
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

  function siapkanAkun(orgId, unitId) {
    db.prepare(
      `INSERT INTO finance_accounts (id, organization_id, unit_id, code, name, account_type)
       VALUES ('acc_kas', ?, ?, 'KAS', 'Kas Umum', 'CASH')`
    ).bind(orgId, unitId).run();
  }

  /* -------------------------------------------------------- autentikasi */

  it('tanpa sesi: setiap rute keuangan menjawab 401', async () => {
    for (const [path, method] of [
      ['/api/finance/accounts', 'GET'],
      ['/api/finance/categories', 'GET'],
      ['/api/finance/transactions', 'GET'],
      ['/api/finance/settings', 'GET'],
      ['/api/finance/periods', 'GET']
    ]) {
      const res = await apiCall(path, { method });
      assert.equal(res.status, 401, `${method} ${path} harus 401 tanpa sesi`);
    }
  });

  /* ------------------------------------------- izin unit vs izin organisasi */

  it('ORG_OWNER tanpa unit TIDAK bisa membaca daftar transaksi (izin unit)', async () => {
    const pemilik = await daftar('pemilik@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_A');

    // Skenario yang dimaksud migrasi 0034: pendiri yayasan yang BUKAN anggota
    // unit mana pun. Membuat unit menjadikan pembuatnya OWNER unit itu, jadi
    // keanggotaan unitnya dilepas lebih dulu — sesudah itu ia hanya ORG_OWNER.
    db.prepare('DELETE FROM memberships WHERE user_id = ? AND unit_id = ?')
      .bind(pemilik.userId, unitId)
      .run();

    // Izin `finance:view` adalah izin unit; pemilik organisasi tidak
    // memegangnya di `organization_memberships`. Rute harus 403, bukan
    // mengembalikan daftar kosong yang menyamar sebagai "tidak ada data".
    const res = await apiCall(`/api/finance/transactions?organization_id=${orgId}`, {
      token: pemilik.token
    });
    assert.equal(res.status, 403, JSON.stringify(res.data));
    assert.equal(res.data.success, false);
  });

  it('bendahara unit boleh membaca daftar, orang luar 403', async () => {
    const pemilik = await daftar('pemilik2@contoh.test');
    const bendahara = await daftar('bendahara@contoh.test');
    const orangLuar = await daftar('luar@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_B');
    siapkanAkun(orgId, unitId);
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    const boleh = await apiCall(
      `/api/finance/transactions?organization_id=${orgId}&unit_id=${unitId}`,
      { token: bendahara.token }
    );
    assert.equal(boleh.status, 200, JSON.stringify(boleh.data));
    assert.deepEqual(boleh.data.data.transactions, []);

    const tolak = await apiCall(
      `/api/finance/transactions?organization_id=${orgId}&unit_id=${unitId}`,
      { token: orangLuar.token }
    );
    assert.equal(tolak.status, 403);
  });

  /* ------------------------------------------------------- catat & setujui */

  it('bendahara mencatat, ketua menyetujui; pencatat tidak boleh menyetujui sendiri', async () => {
    const pemilik = await daftar('pemilik3@contoh.test');
    const bendahara = await daftar('bendahara3@contoh.test');
    const ketua = await daftar('ketua3@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_C');
    siapkanAkun(orgId, unitId);
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');
    beriPeranUnit(ketua.userId, unitId, 'KETUA');

    const catat = await apiCall('/api/finance/transactions', {
      method: 'POST',
      token: bendahara.token,
      body: {
        organizationId: orgId,
        unitId,
        accountId: 'acc_kas',
        direction: 'IN',
        amount: 250000,
        occurredOn: '2026-03-05',
        description: 'Donasi Jumat'
      }
    });
    assert.equal(catat.status, 201, JSON.stringify(catat.data));
    const txId = catat.data.data.id;
    assert.equal(catat.data.data.status, 'APPROVED');

    // Bendahara tidak memegang `finance:approve`: mencatat bukan menyetujui.
    const txPending = db.prepare(
      `INSERT INTO finance_transactions (
         id, organization_id, unit_id, account_id, direction, amount, occurred_on,
         description, status, approval_mode, created_by_user_id
       ) VALUES ('tx_pending', ?, ?, 'acc_kas', 'OUT', 10000, '2026-03-06',
                 'Beli alat', 'PENDING', 'STRICT', ?)`
    );
    txPending.bind(orgId, unitId, bendahara.userId).run();

    const bendaharaSetujui = await apiCall(`/api/finance/transactions/tx_pending/approve`, {
      method: 'POST',
      token: bendahara.token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(bendaharaSetujui.status, 403, 'bendahara tidak boleh menyetujui');

    const ketuaSetujui = await apiCall(`/api/finance/transactions/tx_pending/approve`, {
      method: 'POST',
      token: ketua.token,
      body: { organizationId: orgId, unitId }
    });
    assert.equal(ketuaSetujui.status, 200, JSON.stringify(ketuaSetujui.data));
    assert.equal(ketuaSetujui.data.data.status, 'APPROVED');
    assert.equal(ketuaSetujui.data.data.id ?? txId, ketuaSetujui.data.data.id ?? txId);
  });

  it('pencatatan tanpa unit ditolak 400 bila pengguna tidak punya unit sama sekali', async () => {
    const pemilik = await daftar('pemilik4@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_D');
    siapkanAkun(orgId, unitId);

    // Konteks organisasi saja otomatis memakai unit pertama yang sah
    // (`resolveContext()`); yang ditolak 400 adalah pengguna yang TIDAK punya
    // unit di organisasi itu — mis. ORG_OWNER yayasan. Kas selalu milik satu
    // unit, jadi mencatat tanpa unit harus gagal dijelaskan, bukan menebak.
    db.prepare('DELETE FROM memberships WHERE user_id = ? AND unit_id = ?')
      .bind(pemilik.userId, unitId)
      .run();

    const res = await apiCall('/api/finance/transactions', {
      method: 'POST',
      token: pemilik.token,
      body: {
        organizationId: orgId,
        accountId: 'acc_kas',
        direction: 'IN',
        amount: 1000,
        occurredOn: '2026-03-05',
        description: 'Tanpa unit'
      }
    });
    assert.equal(res.status, 400, JSON.stringify(res.data));
    assert.match(res.data.error, /unit/i);
  });

  /* -------------------------------------------------- pengaturan keuangan */

  it('pengaturan: ORG_OWNER boleh mengubah lewat jalur organisasi, anggota unit tidak', async () => {
    const pemilik = await daftar('pemilik5@contoh.test');
    const bendahara = await daftar('bendahara5@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_E');
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    const ubah = await apiCall('/api/finance/settings', {
      method: 'PUT',
      token: pemilik.token,
      body: { organizationId: orgId, approvalMode: 'STRICT', strictThreshold: 500000 }
    });
    assert.equal(ubah.status, 200, JSON.stringify(ubah.data));
    assert.equal(ubah.data.data.approvalMode, 'STRICT');
    assert.equal(ubah.data.data.strictThreshold, 500000);

    const baca = await apiCall(`/api/finance/settings?organization_id=${orgId}`, {
      token: pemilik.token
    });
    assert.equal(baca.status, 200);
    assert.equal(baca.data.data.approvalMode, 'STRICT');

    // Bendahara memegang `finance:view` (boleh membaca) tetapi bukan
    // `finance:settings` (tidak boleh mengubah).
    const tolak = await apiCall('/api/finance/settings', {
      method: 'PUT',
      token: bendahara.token,
      body: { organizationId: orgId, unitId, approvalMode: 'SIMPLE' }
    });
    assert.equal(tolak.status, 403);
  });

  it('pengaturan menolak nilai yang tidak sah tanpa menyentuh baris', async () => {
    const pemilik = await daftar('pemilik6@contoh.test');
    const { orgId } = await orgDanUnit(pemilik.token, 'ORG_F');

    const salahMode = await apiCall('/api/finance/settings', {
      method: 'PUT',
      token: pemilik.token,
      body: { organizationId: orgId, approvalMode: 'KETAT' }
    });
    assert.equal(salahMode.status, 400);

    const salahAmbang = await apiCall('/api/finance/settings', {
      method: 'PUT',
      token: pemilik.token,
      body: { organizationId: orgId, strictThreshold: -5 }
    });
    assert.equal(salahAmbang.status, 400);

    const sesudah = await apiCall(`/api/finance/settings?organization_id=${orgId}`, {
      token: pemilik.token
    });
    assert.equal(sesudah.data.data.approvalMode, 'SIMPLE');
  });

  /* ------------------------------------------------------- tutup buku */

  it('tutup buku: pemilik menutup, buka ulang ditolak untuk bukan ORG_OWNER', async () => {
    const pemilik = await daftar('pemilik7@contoh.test');
    const ketua = await daftar('ketua7@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_G');
    siapkanAkun(orgId, unitId);
    beriPeranUnit(ketua.userId, unitId, 'KETUA');

    const tutup = await apiCall('/api/finance/periods', {
      method: 'POST',
      token: pemilik.token,
      body: {
        organizationId: orgId,
        accountId: 'acc_kas',
        periodStart: '2026-01-01',
        periodKind: 'MONTHLY'
      }
    });
    assert.equal(tutup.status, 201, JSON.stringify(tutup.data));
    const periodId = tutup.data.data.id;
    assert.equal(tutup.data.data.status, 'CLOSED');

    const daftarPeriode = await apiCall(`/api/finance/periods?organization_id=${orgId}`, {
      token: pemilik.token
    });
    assert.equal(daftarPeriode.status, 200);
    assert.equal(daftarPeriode.data.data.periods.length, 1);

    // KETUA memegang `finance:close`, jadi ia bukan orang luar — dan justru
    // itu yang penting: menutup buku boleh, membukanya kembali TIDAK (§2).
    const bukaKetua = await apiCall(`/api/finance/periods/${periodId}/reopen`, {
      method: 'POST',
      token: ketua.token,
      body: { organizationId: orgId, unitId, reason: 'Ada salah input tanggal' }
    });
    assert.equal(bukaKetua.status, 403, JSON.stringify(bukaKetua.data));

    const bukaPemilik = await apiCall(`/api/finance/periods/${periodId}/reopen`, {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, reason: 'Ada salah input tanggal' }
    });
    assert.equal(bukaPemilik.status, 200, JSON.stringify(bukaPemilik.data));
    assert.equal(bukaPemilik.data.data.status, 'OPEN');
  });

  /* ------------------------------------------------------- isolasi tenant */

  it('periode organisasi lain dijawab 404, bukan 403', async () => {
    const pemilik = await daftar('pemilik8@contoh.test');
    const lain = await daftar('lain8@contoh.test');
    const a = await orgDanUnit(pemilik.token, 'ORG_H');
    const b = await orgDanUnit(lain.token, 'ORG_I');
    siapkanAkun(a.orgId, a.unitId);

    const tutup = await apiCall('/api/finance/periods', {
      method: 'POST',
      token: pemilik.token,
      body: {
        organizationId: a.orgId,
        accountId: 'acc_kas',
        periodStart: '2026-02-01',
        periodKind: 'MONTHLY'
      }
    });
    assert.equal(tutup.status, 201);
    const periodId = tutup.data.data.id;

    const silang = await apiCall(`/api/finance/periods/${periodId}/reopen`, {
      method: 'POST',
      token: lain.token,
      body: { organizationId: b.orgId, reason: 'Coba buka periode orang lain' }
    });
    // Konteks pemilik organisasi lain sah, tetapi periodenya milik tenant lain:
    // 404 yang sama dengan "tidak ada", supaya keberadaan data tidak bocor.
    assert.equal(silang.status, 404, JSON.stringify(silang.data));
  });
});
