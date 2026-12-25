import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes regresi keamanan: otorisasi endpoint unit dan kode permission.
 *
 * Model perizinan yang diuji adalah yang benar-benar ada di seed
 * `migrations/0001_sprint1_foundation.sql`:
 *   - izin unit: `unit:view` (hanya OWNER, BENDAHARA, KETUA, ANGGOTA) dan
 *     `unit:edit` (hanya OWNER)
 *   - peran unit yang DIDEFINISIKAN: OWNER, KETUA, PENGURUS, BENDAHARA,
 *     SEKRETARIS, AUDITOR, GURU_USTAZ, WALI, ANGGOTA — tetapi PENGURUS,
 *     SEKRETARIS, AUDITOR, GURU_USTAZ, dan WALI tidak memegang `unit:view`
 *     (satu-satunya grant `p_unit_view` ada di 0001:178, 191, 199, 208)
 *   - tidak ada `unit:update`, `unit:manage`, `org:manage`, dan tidak ada peran
 *     `ADMIN`
 */
describe('Security: otorisasi unit dan kode permission', () => {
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

  /** Daftar + login; mengembalikan token dan id pengguna. */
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

  async function buatOrg(token, code) {
    const res = await apiCall('/api/orgs', {
      method: 'POST',
      token,
      body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(res.status, 201, 'pembuatan organisasi harus berhasil');
    return res.data.data.id;
  }

  function buatUnitApi(token, body) {
    return apiCall('/api/units', { method: 'POST', token, body });
  }

  /** Organisasi + unit pertama (jalur bootstrap pembuat organisasi). */
  async function buatOrgDenganUnit(token, code) {
    const orgId = await buatOrg(token, code);
    const unit = await buatUnitApi(token, {
      organizationId: orgId,
      code: `UNIT-${code}`,
      name: `Unit ${code}`,
      institutionType: 'MASJID'
    });
    assert.equal(unit.status, 201, 'unit pertama harus bisa dibuat oleh pembuat organisasi');
    return { orgId, unitId: unit.data.data.id };
  }

  function jumlahUnit(orgId) {
    return Number(
      db
        .prepare('SELECT COUNT(*) AS total FROM organization_units WHERE organization_id = ?')
        .bind(orgId)
        .first().total
    );
  }

  function jumlahMembershipDiOrg(userId, orgId) {
    return Number(
      db
        .prepare(
          `SELECT COUNT(*) AS total FROM memberships m
           JOIN organization_units u ON u.id = m.unit_id
           WHERE m.user_id = ? AND u.organization_id = ?`
        )
        .bind(userId, orgId)
        .first().total
    );
  }

  /** Tambahkan anggota dengan peran tertentu pada sebuah unit. */
  function tandaiAnggota(userId, unitId, roleCode) {
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran ${roleCode} harus ada di seed`);
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    )
      .bind(`mbr_test_${userId}_${unitId}_${roleCode}`, userId, unitId, role.id)
      .run();
  }

  /* ------------------------------------------- 3. kode permission aktual */

  it('kode izin yang dipakai endpoint unit memang terdaftar di seed', () => {
    const codes = db
      .prepare('SELECT code FROM permissions')
      .all()
      .results.map((r) => r.code);

    assert.ok(codes.includes('unit:view'), 'unit:view harus ada di seed');
    assert.ok(codes.includes('unit:edit'), 'unit:edit harus ada di seed');

    // Laporan audit memakai nama-nama ini; memastikan memang tidak ada supaya
    // tidak ada yang "memperbaiki" kode menjadi nama yang tidak ditegakkan.
    for (const hantu of ['unit:update', 'unit:manage', 'org:manage']) {
      assert.ok(!codes.includes(hantu), `${hantu} tidak boleh dipakai: tidak ada di seed`);
    }

    // unit:edit hanya untuk OWNER — dasar aturan "siapa boleh mengubah unit".
    const pemegangEdit = db
      .prepare(
        `SELECT r.code AS role FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE p.code = 'unit:edit'`
      )
      .all()
      .results.map((r) => r.role);
    assert.deepEqual(pemegangEdit, ['OWNER']);

    // Peran ADMIN tidak dikenal model ini.
    const roles = db
      .prepare('SELECT code FROM roles')
      .all()
      .results.map((r) => r.code);
    assert.ok(!roles.includes('ADMIN'), 'peran ADMIN tidak ada di seed');
  });

  /* ------------------------- 1. POST /api/units: hak atas organisasi */

  it('POST /api/units: pengguna organisasi A tidak dapat membuat unit di organisasi B', async () => {
    const a = await daftar('a@amanah.org');
    const b = await daftar('b@amanah.org');

    const orgA = await buatOrgDenganUnit(a.token, 'YYS-A');
    const { orgId: orgB } = await buatOrgDenganUnit(b.token, 'YYS-B');

    const res = await buatUnitApi(a.token, {
      organizationId: orgB,
      code: 'MSJ-SELUNDUPAN',
      name: 'Masjid Selundupan',
      institutionType: 'MASJID'
    });

    assert.equal(res.status, 403);
    assert.equal(res.data.success, false);
    assert.equal(jumlahUnit(orgB), 1, 'organisasi B tidak boleh bertambah unitnya');
    assert.equal(
      jumlahMembershipDiOrg(a.userId, orgB),
      0,
      'penyusup tidak boleh mendapat OWNER/keanggotaan pada unit organisasi lain'
    );
    // Organisasi A tetap utuh.
    assert.equal(jumlahUnit(orgA.orgId), 1);
  });

  it('POST /api/units: pengguna tanpa membership tidak dapat menebak organizationId', async () => {
    const pemilik = await daftar('pemilik@amanah.org');
    const penyusup = await daftar('penyusup@amanah.org');
    const { orgId } = await buatOrgDenganUnit(pemilik.token, 'YYS-RAHASIA');

    // ID nyata milik tenant lain.
    const tebakanNyata = await buatUnitApi(penyusup.token, {
      organizationId: orgId,
      code: 'CURANG',
      name: 'Unit Curang',
      institutionType: 'TPQ'
    });
    assert.equal(tebakanNyata.status, 403);

    // ID karangan: jawaban aman, tanpa membocorkan apa pun.
    const tebakanKarangan = await buatUnitApi(penyusup.token, {
      organizationId: 'org_tidak_ada_123',
      code: 'CURANG2',
      name: 'Unit Curang 2',
      institutionType: 'TPQ'
    });
    assert.equal(tebakanKarangan.status, 404);

    // organizationId kosong juga ditolak rapi.
    const tanpaOrg = await buatUnitApi(penyusup.token, {
      code: 'CURANG3',
      name: 'Unit Curang 3',
      institutionType: 'TPQ'
    });
    assert.equal(tanpaOrg.status, 404);

    assert.equal(jumlahUnit(orgId), 1);
    assert.equal(jumlahMembershipDiOrg(penyusup.userId, orgId), 0);
  });

  it('POST /api/units: pengguna sah dapat membuat unit sesuai izin yang dimiliki', async () => {
    const owner = await daftar('owner@amanah.org');
    const ketua = await daftar('ketua@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(owner.token, 'YYS-IJIN');

    // OWNER (punya unit:edit) boleh menambah unit pada organisasi yang sama.
    const olehOwner = await buatUnitApi(owner.token, {
      organizationId: orgId,
      code: 'TPQ-OWNER',
      name: 'TPQ Baru',
      institutionType: 'TPQ'
    });
    assert.equal(olehOwner.status, 201);
    assert.equal(olehOwner.data.data.organizationId, orgId);
    assert.equal(jumlahUnit(orgId), 2);

    // KETUA hanya punya unit:view → tidak boleh menambah unit.
    tandaiAnggota(ketua.userId, unitId, 'KETUA');
    const olehKetua = await buatUnitApi(ketua.token, {
      organizationId: orgId,
      code: 'TPQ-KETUA',
      name: 'TPQ Ketua',
      institutionType: 'TPQ'
    });
    assert.equal(olehKetua.status, 403);
    assert.equal(jumlahUnit(orgId), 2);

    // Anggota baru hasil buatan OWNER mendapat OWNER pada unit barunya.
    const me = await apiCall('/api/auth/me', { token: owner.token });
    assert.equal(me.status, 200);
    assert.equal(me.data.data.units.length, 2);
    assert.ok(me.data.data.units.every((u) => u.role_code === 'OWNER'));
  });

  it('POST /api/units atomik: tidak ada unit separuh jadi bila keanggotaan gagal', async () => {
    const owner = await daftar('atomik@amanah.org');
    const orgId = await buatOrg(owner.token, 'YYS-ATOMIK');

    // Gagalkan HANYA penulisan keanggotaan (meniru pelanggaran FOREIGN KEY /
    // peran hilang) lewat env.DB sementara, tanpa menyentuh adapter asli.
    const asli = db;
    let res;
    try {
      env.DB = {
        prepare: (sql, params) => {
          if (sql.includes('INSERT INTO memberships')) {
            return {
              bind: () => ({
                run: () => {
                  throw new Error('FOREIGN KEY constraint failed');
                }
              })
            };
          }
          return asli.prepare(sql, params);
        },
        batch: (statements) => asli.batch(statements)
      };

      res = await buatUnitApi(owner.token, {
        organizationId: orgId,
        code: 'UNIT-GAGAL',
        name: 'Unit Gagal',
        institutionType: 'MASJID'
      });
    } finally {
      env.DB = asli;
    }

    assert.notEqual(res.status, 201, 'permintaan harus gagal, bukan 201');
    assert.equal(jumlahUnit(orgId), 0, 'INSERT unit harus ikut dibatalkan oleh transaksi');
    const unitTersisa = db
      .prepare('SELECT COUNT(*) AS total FROM organization_units WHERE code = ?')
      .bind('UNIT-GAGAL')
      .first();
    assert.equal(Number(unitTersisa.total), 0);
  });

  /* --------------------- 2. GET /api/units/:id: pemeriksaan akses */

  it('GET /api/units/:id: pengguna tanpa membership tidak dapat membaca detail unit', async () => {
    const pemilik = await daftar('pemilik2@amanah.org');
    const asing = await daftar('asing@amanah.org');
    const { unitId } = await buatOrgDenganUnit(pemilik.token, 'YYS-TERTUTUP');

    const res = await apiCall(`/api/units/${unitId}`, { token: asing.token });
    assert.equal(res.status, 404);
    assert.equal(res.data.success, false);
    assert.equal(res.data.data, undefined, 'tidak boleh ada payload unit maupun userAccess');

    // Waude: unit yang tidak ada dijawab persis sama → tidak bisa membedakan
    // "tidak ada" dari "milik tenant lain".
    const tidakAda = await apiCall('/api/units/unt_tidak_ada', { token: asing.token });
    assert.equal(tidakAda.status, 404);
    assert.deepEqual(tidakAda.data, res.data);

    // Tanpa token: 401, bukan 404.
    const tanpaToken = await apiCall(`/api/units/${unitId}`);
    assert.equal(tanpaToken.status, 401);
  });

  it('GET /api/units/:id: anggota organisasi lain tidak melihat detail maupun izin unit', async () => {
    const a = await daftar('anggota-a@amanah.org');
    const b = await daftar('anggota-b@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(a.token, 'YYS-AA');
    await buatOrgDenganUnit(b.token, 'YYS-BB');

    const res = await apiCall(`/api/units/${unitA}`, { token: b.token });
    assert.equal(res.status, 404);
    assert.ok(!JSON.stringify(res.data).includes('unit:'), 'daftar izin unit tidak boleh bocor');
    assert.ok(!JSON.stringify(res.data).includes('organization_name'));

    // Pemilik tetap bisa membaca detail + izinnya sendiri.
    const ok = await apiCall(`/api/units/${unitA}`, { token: a.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.data.unit.id, unitA);
    assert.ok(ok.data.data.userAccess.permissions.includes('unit:view'));
  });

  /* ------------------- 3. perubahan profil unit sesuai izin terdaftar */

  it('PUT /api/units/:id/profile: hanya pemegang unit:edit pada unit itu', async () => {
    const owner = await daftar('owner-profil@amanah.org');
    const ketua = await daftar('ketua-profil@amanah.org');
    const lain = await daftar('lain-profil@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-PROFIL');

    // OWNER (unit:edit) boleh.
    const olehOwner = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: owner.token,
      body: { region: 'Jawa Timur', address: 'Jl. Merdeka 1' }
    });
    assert.equal(olehOwner.status, 200);
    assert.equal(olehOwner.data.data.region, 'Jawa Timur');

    // KETUA (hanya unit:view) tidak boleh.
    tandaiAnggota(ketua.userId, unitId, 'KETUA');
    const olehKetua = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: ketua.token,
      body: { region: 'Jawa Barat' }
    });
    assert.equal(olehKetua.status, 403);

    // Anggota playground: BENDAHARA (unit:view) juga tidak boleh.
    tandaiAnggota(lain.userId, unitId, 'BENDAHARA');
    const olehBendahara = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: lain.token,
      body: { region: 'Bali' }
    });
    assert.equal(olehBendahara.status, 403);

    // Wilayah tidak berubah karena percobaan yang ditolak.
    const cek = db
      .prepare('SELECT region FROM institution_profiles WHERE unit_id = ?')
      .bind(unitId)
      .first();
    assert.equal(cek.region, 'Jawa Timur');

    // Bukan anggota sama sekali → 404, sama seperti unit yang tidak ada.
    const asing = await daftar('asing-profil@amanah.org');
    const olehAsing = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: asing.token,
      body: { region: 'Aceh' }
    });
    assert.equal(olehAsing.status, 404);
  });

  it('peran ADMIN yang tidak dikenal tidak memberi akses apa pun', async () => {
    const owner = await daftar('owner-admin@amanah.org');
    const biasa = await daftar('biasa@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-ADMIN');

    // Peran "ADMIN" tidak ada di seed; bila ditambahkan manual ia tetap tanpa
    // izin (role_permissions kosong) dan tidak boleh menjadi jalan pintas.
    db.prepare('INSERT INTO roles (id, code, name, scope) VALUES (?, ?, ?, ?)')
      .bind('rol_admin_palsu', 'ADMIN', 'Admin (tidak dikenal)', 'UNIT')
      .run();
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind('ADMIN').first();
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    )
      .bind('mbr_admin_palsu', biasa.userId, unitId, role.id)
      .run();

    const profil = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: biasa.token,
      body: { region: 'Sumatra' }
    });
    assert.equal(profil.status, 403, 'nama peran tidak boleh menggantikan izin');

    // Tanpa unit:view, detail unit pun tidak terbuka. F21b: baris keanggotaan
    // ACTIVE menunjuk peran tanpa izin → 403; 404 hanya untuk bukan anggota.
    const detail = await apiCall(`/api/units/${unitId}`, { token: biasa.token });
    assert.equal(detail.status, 403);

    // Membuat unit juga tetap ditolak.
    const orgId = db
      .prepare('SELECT organization_id FROM organization_units WHERE id = ?')
      .bind(unitId)
      .first().organization_id;
    const buat = await buatUnitApi(biasa.token, {
      organizationId: orgId,
      code: 'UNIT-ADMIN',
      name: 'Unit Admin',
      institutionType: 'MASJID'
    });
    assert.equal(buat.status, 403);
  });

  /* ------------------------- jalur pembuatan organisasi/unit pertama */

  it('alur organisasi baru + unit pertama tetap berfungsi, tanpa melemahkan aturan', async () => {
    const pendiri = await daftar('pendiri@amanah.org');
    const orgId = await buatOrg(pendiri.token, 'YYS-BARU');

    const pertama = await buatUnitApi(pendiri.token, {
      organizationId: orgId,
      code: 'MSJ-PERTAMA',
      name: 'Masjid Pertama',
      institutionType: 'MASJID'
    });
    assert.equal(pertama.status, 201, 'pembuat organisasi boleh membuat unit pertama');
    assert.equal(pertama.data.data.organizationId, orgId);

    // Setelah unit pertama ada, jalur bootstrap tertutup: pengguna lain tanpa
    // keanggotaan tidak bisa ikut menumpang.
    const lain = await daftar('lain-baru@amanah.org');
    const olehLain = await buatUnitApi(lain.token, {
      organizationId: orgId,
      code: 'MSJ-TUMPANGAN',
      name: 'Masjid Tumpangan',
      institutionType: 'MASJID'
    });
    assert.equal(olehLain.status, 403);
    assert.equal(jumlahUnit(orgId), 1);

    // OWNER unit pertama masih bisa menambah unit berikutnya (punya unit:edit).
    const kedua = await buatUnitApi(pendiri.token, {
      organizationId: orgId,
      code: 'TPQ-KEDUA',
      name: 'TPQ Kedua',
      institutionType: 'TPQ'
    });
    assert.equal(kedua.status, 201);
    assert.equal(jumlahUnit(orgId), 2);
  });

  it('anggota biasa (unit:view) tetap bisa melihat unitnya sendiri', async () => {
    const owner = await daftar('owner-lihat@amanah.org');
    const anggota = await daftar('anggota-lihat@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-LIHAT');
    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');

    const res = await apiCall(`/api/units/${unitId}`, { token: anggota.token });
    assert.equal(res.status, 200);
    assert.equal(res.data.data.unit.id, unitId);
    assert.deepEqual(res.data.data.userAccess.roles, ['ANGGOTA']);
    assert.ok(res.data.data.userAccess.permissions.includes('unit:view'));
    assert.ok(!res.data.data.userAccess.permissions.includes('unit:edit'));
  });
});
