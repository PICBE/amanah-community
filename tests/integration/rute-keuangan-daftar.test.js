import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi daftar keuangan lewat HTTP.
 *
 * `tests/unit/finance-master-data.test.js` sudah menjaga layanannya; berkas ini
 * menjaga sambungannya: kalau sebuah saringan ada di layanan tetapi lupa
 * diteruskan dari `workers/index.js`, klien tidak akan pernah bisa memakainya
 * — dan itu tidak akan terlihat dari uji layanan apa pun.
 *
 * Yang diperiksa:
 *   1. `balance` benar-benar sampai ke jawaban HTTP dan nilainya sesuai uang
 *      yang benar-benar disetujui;
 *   2. `?direction=`, `?category_id=`, `?account_id=`, dan `?offset=` bekerja
 *      dari query string;
 *   3. nilai saringan yang salah dijawab 400 beserta `code`, bukan 500;
 *   4. daftar akun hanya berisi unit konteks pemegang izin.
 */
describe('Integration: daftar keuangan lewat rute HTTP', () => {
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
    assert.equal(reg.status, 201, JSON.stringify(reg.data));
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
      method: 'POST', token, body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(org.status, 201, JSON.stringify(org.data));
    const orgId = org.data.data.id;

    const unit = await apiCall('/api/units', {
      method: 'POST',
      token,
      body: { organizationId: orgId, code: `UNIT-${code}`, name: `Unit ${code}`, institutionType: 'MASJID' }
    });
    assert.equal(unit.status, 201, JSON.stringify(unit.data));
    return { orgId, unitId: unit.data.data.id };
  }

  function siapkanAkun(orgId, unitId, id = 'acc_kas', opening = 0) {
    db.prepare(
      `INSERT INTO finance_accounts (id, organization_id, unit_id, code, name, account_type, opening_balance)
       VALUES (?, ?, ?, ?, ?, 'CASH', ?)`
    ).bind(id, orgId, unitId, id.toUpperCase(), `Kas ${id}`, opening).run();
  }

  /** Bendahara mencatat transaksi lewat rute; jawabannya dipakai sebagai bukti. */
  async function catat(token, orgId, unitId, { amount, direction = 'IN', occurredOn = '2026-11-05', accountId = 'acc_kas', categoryId, description = 'Infaq' }) {
    const res = await apiCall('/api/finance/transactions', {
      method: 'POST',
      token,
      body: { organizationId: orgId, unitId, accountId, direction, amount, occurredOn, description, categoryId }
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.data;
  }

  /* ------------------------------------------------------------- saldo */

  it('daftar akun membawa saldo terkini yang dihitung dari transaksi disetujui', async () => {
    const pemilik = await daftar('pemilik@contoh.test');
    const bendahara = await daftar('bendahara@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_A');
    siapkanAkun(orgId, unitId, 'acc_kas', 100000);
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    await catat(bendahara.token, orgId, unitId, { amount: 50000, direction: 'IN' });
    await catat(bendahara.token, orgId, unitId, { amount: 20000, direction: 'OUT' });

    const res = await apiCall(`/api/finance/accounts?organization_id=${orgId}&unit_id=${unitId}`, {
      token: bendahara.token
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));

    const kas = res.data.data.accounts.find((a) => a.id === 'acc_kas');
    assert.ok(kas, 'akun kas harus ada di daftar');
    assert.equal(kas.openingBalance, 100000);
    assert.equal(kas.balance, 130000, '100000 + 50000 - 20000');
  });

  it('rute detail akun membawa saldo yang sama dengan daftar', async () => {
    const pemilik = await daftar('pemilik2@contoh.test');
    const bendahara = await daftar('bendahara2@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_B');
    siapkanAkun(orgId, unitId, 'acc_kas', 25000);
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');
    await catat(bendahara.token, orgId, unitId, { amount: 5000 });

    const daftarRes = await apiCall(`/api/finance/accounts?organization_id=${orgId}&unit_id=${unitId}`, {
      token: bendahara.token
    });
    const detailRes = await apiCall(`/api/finance/accounts/acc_kas?organization_id=${orgId}&unit_id=${unitId}`, {
      token: bendahara.token
    });
    assert.equal(detailRes.status, 200, JSON.stringify(detailRes.data));
    assert.equal(
      detailRes.data.data.balance,
      daftarRes.data.data.accounts.find((a) => a.id === 'acc_kas').balance
    );
    assert.equal(detailRes.data.data.balance, 30000);
  });

  it('akun unit lain tidak muncul di daftar akun', async () => {
    const pemilik = await daftar('pemilik3@contoh.test');
    const bendahara = await daftar('bendahara3@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_C');
    siapkanAkun(orgId, unitId, 'acc_kas');

    // Unit kedua di organisasi yang sama, dengan kasnya sendiri.
    const unit2 = await apiCall('/api/units', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, code: 'UNIT-C2', name: 'Unit C2', institutionType: 'MASJID' }
    });
    assert.equal(unit2.status, 201, JSON.stringify(unit2.data));
    siapkanAkun(orgId, unit2.data.data.id, 'acc_unit2');

    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');
    const res = await apiCall(`/api/finance/accounts?organization_id=${orgId}&unit_id=${unitId}`, {
      token: bendahara.token
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const ids = res.data.data.accounts.map((a) => a.id);
    assert.ok(ids.includes('acc_kas'));
    assert.ok(!ids.includes('acc_unit2'), 'kas unit lain tidak boleh ikut terhitung');
  });

  /* ---------------------------------------------------------- saringan */

  it('saringan direction, account_id, dan category_id bekerja dari query string', async () => {
    const pemilik = await daftar('pemilik4@contoh.test');
    const bendahara = await daftar('bendahara4@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_D');
    siapkanAkun(orgId, unitId, 'acc_kas');
    siapkanAkun(orgId, unitId, 'acc_bank');
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    const kategori = await apiCall('/api/finance/categories', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, unitId, code: 'INFAQ', name: 'Infaq', direction: 'IN' }
    });
    assert.equal(kategori.status, 201, JSON.stringify(kategori.data));
    const categoryId = kategori.data.data.id;

    const masuk = await catat(bendahara.token, orgId, unitId, { amount: 10000, categoryId });
    const keluar = await catat(bendahara.token, orgId, unitId, { amount: 4000, direction: 'OUT' });
    const diBank = await catat(bendahara.token, orgId, unitId, { amount: 7000, accountId: 'acc_bank' });

    const base = `/api/finance/transactions?organization_id=${orgId}&unit_id=${unitId}`;

    const byDirection = await apiCall(`${base}&direction=OUT`, { token: bendahara.token });
    assert.equal(byDirection.status, 200, JSON.stringify(byDirection.data));
    assert.deepEqual(byDirection.data.data.transactions.map((t) => t.id), [keluar.id]);

    const byCategory = await apiCall(`${base}&category_id=${categoryId}`, { token: bendahara.token });
    assert.deepEqual(byCategory.data.data.transactions.map((t) => t.id), [masuk.id]);

    const byAccount = await apiCall(`${base}&account_id=acc_bank`, { token: bendahara.token });
    assert.deepEqual(byAccount.data.data.transactions.map((t) => t.id), [diBank.id]);

    const semua = await apiCall(base, { token: bendahara.token });
    assert.equal(semua.data.data.transactions.length, 3);
  });

  it('offset memotong halaman dari rute, bukan mengulang halaman pertama', async () => {
    const pemilik = await daftar('pemilik5@contoh.test');
    const bendahara = await daftar('bendahara5@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_E');
    siapkanAkun(orgId, unitId, 'acc_kas');
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    for (let i = 1; i <= 4; i += 1) {
      await catat(bendahara.token, orgId, unitId, { amount: i * 1000, occurredOn: `2026-11-0${i}` });
    }

    const base = `/api/finance/transactions?organization_id=${orgId}&unit_id=${unitId}&limit=2`;
    const page1 = await apiCall(base, { token: bendahara.token });
    const page2 = await apiCall(`${base}&offset=2`, { token: bendahara.token });

    assert.equal(page1.data.data.transactions.length, 2);
    assert.equal(page2.data.data.transactions.length, 2);
    const ids1 = page1.data.data.transactions.map((t) => t.id);
    const ids2 = page2.data.data.transactions.map((t) => t.id);
    assert.equal(new Set([...ids1, ...ids2]).size, 4, 'dua halaman tidak boleh tumpang tindih');
  });

  it('saringan yang salah dijawab 400 beserta code-nya, bukan 500', async () => {
    const pemilik = await daftar('pemilik6@contoh.test');
    const bendahara = await daftar('bendahara6@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_F');
    siapkanAkun(orgId, unitId, 'acc_kas');
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    const base = `/api/finance/transactions?organization_id=${orgId}&unit_id=${unitId}`;

    const arahSalah = await apiCall(`${base}&direction=SANA`, { token: bendahara.token });
    assert.equal(arahSalah.status, 400, JSON.stringify(arahSalah.data));
    assert.equal(arahSalah.data.code, 'INVALID_DIRECTION');

    const statusSalah = await apiCall(`${base}&status=LUNAS`, { token: bendahara.token });
    assert.equal(statusSalah.status, 400, JSON.stringify(statusSalah.data));
    assert.equal(statusSalah.data.code, 'INVALID_STATUS');

    const rentangSalah = await apiCall(`${base}&start=2026-11-10&end=2026-11-01`, {
      token: bendahara.token
    });
    assert.equal(rentangSalah.status, 400, JSON.stringify(rentangSalah.data));
    assert.equal(rentangSalah.data.code, 'INVALID_RANGE');
  });

  it('filter status ganda lewat query bekerja seperti daftar', async () => {
    const pemilik = await daftar('pemilik7@contoh.test');
    const bendahara = await daftar('bendahara7@contoh.test');
    const { orgId, unitId } = await orgDanUnit(pemilik.token, 'ORG_G');
    siapkanAkun(orgId, unitId, 'acc_kas');
    beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA');

    const disetujui = await catat(bendahara.token, orgId, unitId, { amount: 8000 });

    const res = await apiCall(
      `/api/finance/transactions?organization_id=${orgId}&unit_id=${unitId}&status=PENDING&status=APPROVED`,
      { token: bendahara.token }
    );
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual(res.data.data.transactions.map((t) => t.id), [disetujui.id]);
  });
});
