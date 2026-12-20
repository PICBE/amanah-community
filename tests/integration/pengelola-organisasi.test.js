import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * ADR 0002 Fase 5: panel pengelola organisasi.
 *
 * Yang dikunci di sini adalah BATAS wewenangnya, bukan bentuk JSON-nya:
 *
 *   1. wewenang baca (`organization:member:view`) dan tulis
 *      (`organization:role:assign`) hanya milik pengelola organisasi menurut
 *      `organization_memberships`; pemegang `OWNER` di satu unit TIDAK dapat;
 *   2. pemberian peran hanya untuk peran ber-scope ORGANIZATION — peran unit
 *      tidak bisa diselipkan lewat endpoint ini;
 *   3. organisasi tidak bisa kehilangan ORG_OWNER terakhirnya (ADR 0002 §8);
 *   4. setiap pemberian/pencabutan meninggalkan audit `ORG_ROLE_ASSIGN` yang
 *      membawa `organization_id`, sehingga jejaknya bisa ditelusuri per
 *      organisasi (bukan per unit).
 */
describe('ADR 0002 Fase 5: panel pengelola organisasi', () => {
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
    assert.equal(reg.status, 201, `registrasi ${email} harus berhasil`);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200);
    return { token: login.data.data.token, userId: login.data.data.user.id, email };
  }

  async function buatOrgDenganUnit(token, code) {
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
    assert.equal(unit.status, 201, 'unit pertama harus bisa dibuat pembuat organisasi');
    return { orgId, unitId: unit.data.data.id };
  }

  function tandaiAnggotaUnit(userId, unitId, roleCode) {
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran unit ${roleCode} harus ada di seed`);
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    )
      .bind(`mbr_f5_${userId}_${roleCode}`, userId, unitId, role.id)
      .run();
  }

  function barisPengelola(organizationId) {
    return db
      .prepare(
        `SELECT om.id, om.user_id, om.status, r.code AS role_code
         FROM organization_memberships om
         JOIN roles r ON r.id = om.role_id
         WHERE om.organization_id = ?
         ORDER BY om.user_id`
      )
      .bind(organizationId)
      .all().results;
  }

  function auditPeran(organizationId) {
    return db
      .prepare(
        `SELECT action, organization_id, target_type, diff_json
         FROM audit_logs
         WHERE action = 'ORG_ROLE_ASSIGN' AND organization_id = ?
         ORDER BY created_at`
      )
      .bind(organizationId)
      .all().results;
  }

  /* --------------------------------------------------- 1. akses baca */

  it('pengelola organisasi tanpa unit sama sekali tetap bisa membaca ringkasannya', async () => {
    const pemilik = await daftar('pemilik@uji.id');
    const lain = await daftar('lain@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'BACA');
    // `lain` bukan anggota unit mana pun dan tidak punya baris organisasi:
    // harus ditolak, walaupun organisasinya ada.
    const ditolak = await apiCall(`/api/organization/me?organization_id=${orgId}`, {
      token: lain.token
    });
    assert.equal(ditolak.status, 403);

    const res = await apiCall(`/api/organization/me?organization_id=${orgId}`, {
      token: pemilik.token
    });
    assert.equal(res.status, 200);
    const data = res.data.data;
    assert.equal(data.organization.id, orgId);
    assert.ok(data.units.length >= 1, 'ringkasan harus memuat unit organisasi');
    assert.equal(data.units[0].memberCount, 1, 'pemilik unit terhitung satu anggota');
    assert.deepEqual(data.roles, ['ORG_OWNER']);
    assert.ok(
      data.permissions.includes('organization:member:view'),
      'pengelola harus membawa izin baca'
    );
    assert.ok(
      data.assignableRoles.some((r) => r.code === 'ORG_OWNER'),
      'ORG_OWNER harus termasuk peran yang bisa diberikan'
    );
    assert.equal(data.activeOwnerCount, 1);
  });

  it('tanpa organization_id permintaan ditolak 400, bukan memilih organisasi pertama', async () => {
    const pemilik = await daftar('tanpaorg@uji.id');
    await buatOrgDenganUnit(pemilik.token, 'NOORG');
    const res = await apiCall('/api/organization/me', { token: pemilik.token });
    assert.equal(res.status, 400);
  });

  /* ------------------------------------ 2. peran unit bukan wewenang org */

  it('OWNER unit tanpa ORG_OWNER ditolak di semua rute pengelola organisasi', async () => {
    const pemilik = await daftar('bos@uji.id');
    const { orgId, unitId } = await buatOrgDenganUnit(pemilik.token, 'UNITSAJA');
    const orangUnit = await daftar('ownerunit@uji.id');
    tandaiAnggotaUnit(orangUnit.userId, unitId, 'OWNER');

    const baca = await apiCall(`/api/organization/me?organization_id=${orgId}`, {
      token: orangUnit.token
    });
    assert.equal(baca.status, 403, 'OWNER unit tidak boleh membaca ringkasan organisasi');

    const anggota = await apiCall(`/api/organization/members?organization_id=${orgId}`, {
      token: orangUnit.token
    });
    assert.equal(anggota.status, 403, 'OWNER unit tidak boleh membaca daftar anggota organisasi');

    const beri = await apiCall('/api/organization/roles', {
      method: 'POST',
      token: orangUnit.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: orangUnit.email }
    });
    assert.equal(beri.status, 403, 'OWNER unit tidak boleh memberikan peran organisasi');

    assert.equal(barisPengelola(orgId).length, 1, 'tidak ada baris pengelola baru yang tertulis');
  });

  /* ------------------------------------------------ 3. pemberian peran */

  it('pengelola bisa memberi ORG_OWNER lewat email dan jejaknya tercatat di audit', async () => {
    const pemilik = await daftar('pemberi@uji.id');
    const calon = await daftar('calon@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'BERI');

    const res = await apiCall('/api/organization/roles', {
      method: 'POST',
      token: pemilik.token,
      // Huruf besar/kecil tidak boleh jadi penghalang.
      body: { organizationId: orgId, roleCode: 'org_owner', email: 'CALON@uji.id' }
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.data.status, 'CREATED');
    assert.equal(res.data.data.userId, calon.userId);
    assert.equal(res.data.data.roleCode, 'ORG_OWNER');
    assert.equal(res.data.data.activeOwnerCount, 2);

    const baris = barisPengelola(orgId);
    assert.equal(baris.length, 2);
    assert.ok(baris.some((b) => b.user_id === calon.userId && b.role_code === 'ORG_OWNER'));

    const audit = auditPeran(orgId);
    assert.equal(audit.length, 1, 'satu peristiwa audit untuk satu pemberian');
    assert.equal(audit[0].target_type, 'ORGANIZATION_MEMBERSHIP');
    assert.equal(JSON.parse(audit[0].diff_json).roleCode, 'ORG_OWNER');

    // Penerima peran benar-benar bisa memakai wewenangnya.
    const sesudah = await apiCall(`/api/organization/me?organization_id=${orgId}`, {
      token: calon.token
    });
    assert.equal(sesudah.status, 200, 'pemegang ORG_OWNER baru harus bisa membaca ringkasan');
    assert.equal(sesudah.data.data.activeOwnerCount, 2);
  });

  it('pemberian yang sama dua kali tidak membuat baris ganda dan tidak menulis audit palsu', async () => {
    const pemilik = await daftar('ganda@uji.id');
    const calon = await daftar('gandacalon@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'GANDA');
    const body = { organizationId: orgId, roleCode: 'ORG_OWNER', email: calon.email };

    const pertama = await apiCall('/api/organization/roles', { method: 'POST', token: pemilik.token, body });
    assert.equal(pertama.status, 201);
    assert.equal(pertama.data.data.status, 'CREATED');

    const kedua = await apiCall('/api/organization/roles', { method: 'POST', token: pemilik.token, body });
    assert.equal(kedua.status, 201);
    assert.equal(kedua.data.data.status, 'EXISTS');
    assert.equal(barisPengelola(orgId).length, 2, 'UNIQUE (user, org, role) tetap terjaga');
    assert.equal(auditPeran(orgId).length, 1, 'percobaan idempoten tidak menulis audit baru');
  });

  it('peran unit tidak bisa diberikan lewat endpoint peran organisasi', async () => {
    const pemilik = await daftar('salahperan@uji.id');
    const calon = await daftar('salahcalon@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'SALAH');

    const res = await apiCall('/api/organization/roles', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'OWNER', email: calon.email }
    });
    assert.equal(res.status, 400);
    assert.equal(barisPengelola(orgId).length, 1, 'tidak ada keanggotaan organisasi yang tertulis');
  });

  it('pengguna yang belum terdaftar tidak bisa diberi peran', async () => {
    const pemilik = await daftar('belumada@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'BELUM');
    const res = await apiCall('/api/organization/roles', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: 'tidak-ada@uji.id' }
    });
    assert.equal(res.status, 404);
  });

  /* ------------------------------------------------ 4. pencabutan peran */

  it('ORG_OWNER terakhir tidak bisa dicabut, termasuk oleh dirinya sendiri', async () => {
    const pemilik = await daftar('terakhir@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'TERAKHIR');

    const res = await apiCall('/api/organization/roles', {
      method: 'DELETE',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: pemilik.email }
    });
    assert.equal(res.status, 409, 'organisasi tidak boleh kosong dari pengelola');
    assert.match(res.data.error, /ORG_OWNER/);
    assert.equal(barisPengelola(orgId).length, 1, 'baris pengelola tidak terhapus');
    assert.equal(auditPeran(orgId).length, 0, 'penolakan tidak menulis audit pencabutan');
  });

  it('setelah ada pengelola kedua, pencabutan berhasil dan dihitung ulang', async () => {
    const pemilik = await daftar('cabut@uji.id');
    const kedua = await daftar('kedua@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'CABUT');

    await apiCall('/api/organization/roles', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: kedua.email }
    });

    const res = await apiCall('/api/organization/roles', {
      method: 'DELETE',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: kedua.email }
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.data.status, 'REVOKED');
    assert.equal(res.data.data.activeOwnerCount, 1);
    assert.equal(barisPengelola(orgId).length, 1);

    const audit = auditPeran(orgId);
    assert.equal(audit.length, 2, 'pemberian dan pencabutan sama-sama tercatat');
    assert.equal(JSON.parse(audit[1].diff_json).status, 'REVOKED');

    // Yang dicabut langsung kehilangan akses pada permintaan berikutnya.
    const sesudah = await apiCall(`/api/organization/me?organization_id=${orgId}`, {
      token: kedua.token
    });
    assert.equal(sesudah.status, 403);
  });

  it('peran yang tidak dipegang tidak bisa dicabut (404, bukan sukses palsu)', async () => {
    const pemilik = await daftar('takkosong@uji.id');
    const orang = await daftar('bukanpengelola@uji.id');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'TAKADA');
    const res = await apiCall('/api/organization/roles', {
      method: 'DELETE',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: orang.email }
    });
    assert.equal(res.status, 404);
  });

  /* ------------------------------------------- 5. daftar anggota gabungan */

  it('daftar anggota memuat pengelola tanpa unit dan anggota unit sekaligus', async () => {
    const pemilik = await daftar('gabung@uji.id');
    const anggota = await daftar('anggotabiasa@uji.id');
    const pengelolaTanpaUnit = await daftar('pengelolatanpaunit@uji.id');
    const { orgId, unitId } = await buatOrgDenganUnit(pemilik.token, 'GABUNG');

    tandaiAnggotaUnit(anggota.userId, unitId, 'ANGGOTA');
    await apiCall('/api/organization/roles', {
      method: 'POST',
      token: pemilik.token,
      body: { organizationId: orgId, roleCode: 'ORG_OWNER', email: pengelolaTanpaUnit.email }
    });

    const res = await apiCall(`/api/organization/members?organization_id=${orgId}`, {
      token: pemilik.token
    });
    assert.equal(res.status, 200);
    const data = res.data.data;
    assert.equal(data.canAssignRoles, true);

    const id = new Set(data.members.map((m) => m.userId));
    assert.ok(id.has(anggota.userId), 'anggota unit harus muncul');
    assert.ok(id.has(pengelolaTanpaUnit.userId), 'pengelola tanpa unit harus muncul');

    const barisAnggota = data.members.find((m) => m.userId === anggota.userId);
    assert.equal(barisAnggota.organizationRoles.length, 0);
    assert.equal(barisAnggota.units[0].unitId, unitId);
    assert.equal(barisAnggota.units[0].roleCode, 'ANGGOTA');

    const barisPengelolaTanpaUnit = data.members.find((m) => m.userId === pengelolaTanpaUnit.userId);
    assert.equal(barisPengelolaTanpaUnit.organizationRoles[0].roleCode, 'ORG_OWNER');
    assert.deepEqual(barisPengelolaTanpaUnit.units, []);

    // Pengelola tampil lebih dulu supaya jelas siapa yang memegang wewenang.
    assert.ok(data.members[0].organizationRoles.length > 0);
  });

  it('anggota unit biasa tidak bisa membaca daftar anggota organisasi', async () => {
    const pemilik = await daftar('privasi@uji.id');
    const anggota = await daftar('anggotaunit@uji.id');
    const { orgId, unitId } = await buatOrgDenganUnit(pemilik.token, 'PRIVASI');
    tandaiAnggotaUnit(anggota.userId, unitId, 'ANGGOTA');

    const res = await apiCall(`/api/organization/members?organization_id=${orgId}`, {
      token: anggota.token
    });
    assert.equal(res.status, 403);
  });

  it('organisasi milik orang lain menghasilkan 403 walau pengguna mengelola organisasinya sendiri', async () => {
    const satu = await daftar('satuorg@uji.id');
    const dua = await daftar('duaorg@uji.id');
    const { orgId: orgSatu } = await buatOrgDenganUnit(satu.token, 'SATU');
    await buatOrgDenganUnit(dua.token, 'DUA');

    const res = await apiCall(`/api/organization/me?organization_id=${orgSatu}`, {
      token: dua.token
    });
    assert.equal(res.status, 403, 'wewenang satu organisasi tidak bocor ke organisasi lain');
  });
});
