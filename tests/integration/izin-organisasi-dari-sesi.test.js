import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Uji `organizationPermissions` yang dikirim `/api/auth/me`.
 *
 * Kenapa ini penting: sejak ADR 0002 Fase 4, backup adalah tindakan tingkat
 * ORGANISASI yang hanya dipegang ORG_OWNER (migrasi 0013). Frontend tidak bisa
 * memakai izin per unit untuk memutuskan tombol backup — dulu tombolnya hidup
 * untuk siapa pun yang login dan anggota biasa langsung menabrak 403. Karena
 * itu sesi harus menyatakan izin per organisasi, dan uji ini mengunci bentuk
 * datanya:
 *   1. Pemilik organisasi mendapat `organization:backup:export` + `:import`
 *      untuk organisasinya sendiri.
 *   2. Anggota biasa — sekalipun OWNER di unitnya — tidak mendapatkannya.
 *   3. Izin tidak bocor lintas organisasi.
 *   4. Izin unit (member:view dsb.) tidak ikut tercampur ke daftar organisasi.
 */
describe('/auth/me mengirim izin tingkat organisasi', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
  });

  async function apiCall(path, options = {}) {
    const req = new Request(`http://localhost${path}`, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const res = await worker.fetch(req, env);
    const data = await res.json();
    return { status: res.status, data };
  }

  async function daftarDanMasuk(email, fullName) {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName }
    });
    assert.equal(reg.status, 201, 'registrasi ' + email);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200, 'login ' + email);
    return {
      userId: reg.data.data.id,
      headers: { Authorization: `Bearer ${login.data.data.token}` }
    };
  }

  let urutan = 0;
  async function buatOrganisasi(pemilik, nama) {
    urutan += 1;
    const kode = `ORG${urutan}-${Date.now().toString(36)}`;
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      headers: pemilik.headers,
      body: { code: kode, name: nama }
    });
    assert.equal(org.status, 201, 'buat organisasi ' + nama);
    const unit = await apiCall('/api/units', {
      method: 'POST',
      headers: pemilik.headers,
      body: {
        organizationId: org.data.data.id,
        code: `${kode}-01`,
        name: `Unit ${nama}`,
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201, 'buat unit ' + nama);
    return { organizationId: org.data.data.id, unitId: unit.data.data.id };
  }

  /** Tambahkan pengguna ke unit dengan peran tertentu langsung di database. */
  function tambahAnggota(unitId, userId, roleCode) {
    const unit = db.prepare('SELECT organization_id FROM organization_units WHERE id = ?').bind(unitId).first();
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?)`
    ).bind(`mem_uji_${userId}_${unitId}`, userId, unitId, role.id, unit.organization_id).run();
  }

  async function me(headers) {
    const res = await apiCall('/api/auth/me', { headers });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data.data;
  }

  it('pemilik organisasi mendapat izin backup organisasinya', async () => {
    const pemilik = await daftarDanMasuk('pemilik-izin@contoh.id', 'Pemilik Izin');
    const org = await buatOrganisasi(pemilik, 'Masjid Izin');

    const data = await me(pemilik.headers);
    assert.ok(data.organizationPermissions, 'organizationPermissions wajib ada');
    const izin = data.organizationPermissions[org.organizationId];
    assert.ok(Array.isArray(izin), 'izin organisasi berupa array kode');
    assert.ok(izin.includes('organization:backup:export'), 'boleh ekspor');
    assert.ok(izin.includes('organization:backup:import'), 'boleh impor');
    assert.ok(izin.includes('organization:notify'), 'boleh siaran organisasi');
  });

  it('OWNER unit yang bukan pengelola organisasi tidak mendapat izin backup', async () => {
    const pemilik = await daftarDanMasuk('pemilik-izin2@contoh.id', 'Pemilik Izin 2');
    const ketua = await daftarDanMasuk('ketua-izin@contoh.id', 'Ketua Izin');
    const org = await buatOrganisasi(pemilik, 'Masjid Izin 2');
    tambahAnggota(org.unitId, ketua.userId, 'OWNER');

    const data = await me(ketua.headers);
    const izin = data.organizationPermissions?.[org.organizationId] || [];
    assert.ok(
      !izin.includes('organization:backup:export'),
      'OWNER unit tidak boleh memegang izin backup organisasi'
    );
    // Izin unit tetap ada di jalur per unit, bukan di daftar organisasi.
    assert.ok(!izin.includes('member:view'), 'izin unit tidak dicampur ke izin organisasi');
  });

  it('izin organisasi tidak bocor ke organisasi lain', async () => {
    const pemilikA = await daftarDanMasuk('pemilik-izin3@contoh.id', 'Pemilik Izin 3');
    const pemilikB = await daftarDanMasuk('pemilik-izin4@contoh.id', 'Pemilik Izin 4');
    const orgA = await buatOrganisasi(pemilikA, 'Masjid Izin 3');
    const orgB = await buatOrganisasi(pemilikB, 'Masjid Izin 4');

    const data = await me(pemilikA.headers);
    assert.ok(data.organizationPermissions[orgA.organizationId].includes('organization:backup:export'));
    assert.equal(
      data.organizationPermissions[orgB.organizationId],
      undefined,
      'organisasi yang tidak diikuti tidak boleh punya entri izin'
    );
  });

  it('endpoint ekspor backup menolak OWNER unit (konsisten dengan izin di sesi)', async () => {
    const pemilik = await daftarDanMasuk('pemilik-izin5@contoh.id', 'Pemilik Izin 5');
    const ketua = await daftarDanMasuk('ketua-izin2@contoh.id', 'Ketua Izin 2');
    const org = await buatOrganisasi(pemilik, 'Masjid Izin 5');
    tambahAnggota(org.unitId, ketua.userId, 'OWNER');

    const tolak = await apiCall('/api/user/backup/export', {
      method: 'POST',
      headers: ketua.headers,
      body: { password: 'rahasia123', organizationId: org.organizationId, unitId: org.unitId }
    });
    assert.equal(tolak.status, 403, JSON.stringify(tolak.data));

    const boleh = await apiCall('/api/user/backup/export', {
      method: 'POST',
      headers: pemilik.headers,
      body: { password: 'rahasia123', organizationId: org.organizationId }
    });
    assert.equal(boleh.status, 200, 'pengelola organisasi boleh mengekspor');
  });
});
