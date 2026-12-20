import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { RbacService } from '../../src/modules/rbac/rbacService.js';
import worker from '../../workers/index.js';

/**
 * ADR 0002 Fase 2: sumber otorisasi tingkat organisasi.
 *
 * Sebelum Fase 2, `getOrganizationPermissions()` menggabungkan izin dari SELURUH
 * unit yang diikuti pengguna. Akibatnya OWNER satu unit otomatis berwenang atas
 * organisasi penuh — cukup memegang `unit:edit` di unit mana pun untuk menambah
 * unit di seluruh organisasi. Tes di bawah mengunci dua arah kesalahannya:
 *
 *   1. peran unit TIDAK memberi wewenang tingkat organisasi;
 *   2. peran organisasi (`organization_memberships`) memberi wewenang
 *      tingkat organisasi meski pengguna bukan anggota unit mana pun.
 *
 * Yang diuji adalah perilaku endpoint, bukan bentuk SQL, supaya penggantian
 * sumber data di masa depan tidak membuat tes ini lolos diam-diam.
 */
describe('ADR 0002 Fase 2: wewenang tingkat organisasi', () => {
  let env;
  let db;
  let rbac;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
    rbac = new RbacService(db);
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

  /** Organisasi + unit pertama, dibuat oleh pemilik `token`. */
  async function buatOrgDenganUnit(token, code) {
    const orgId = await buatOrg(token, code);
    const unit = await buatUnitApi(token, {
      organizationId: orgId,
      code: `UNIT-${code}`,
      name: `Unit ${code}`,
      institutionType: 'MASJID'
    });
    assert.equal(unit.status, 201, 'unit pertama harus bisa dibuat pembuat organisasi');
    return { orgId, unitId: unit.data.data.id };
  }

  /** Jadikan pengguna anggota unit dengan peran UNIT tertentu. */
  function tandaiAnggotaUnit(userId, unitId, roleCode) {
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran unit ${roleCode} harus ada di seed`);
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    )
      .bind(`mbr_uji_${userId}_${unitId}_${roleCode}`, userId, unitId, role.id)
      .run();
  }

  /** Jadikan pengguna pengelola organisasi (organization_memberships). */
  function tandaiPengelolaOrganisasi(userId, organizationId, roleCode = 'ORG_OWNER') {
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran organisasi ${roleCode} harus ada di seed`);
    db.prepare(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`
    )
      .bind(`omem_uji_${userId}_${organizationId}_${roleCode}`, userId, organizationId, role.id)
      .run();
  }

  function jumlahUnit(orgId) {
    return Number(
      db
        .prepare('SELECT COUNT(*) AS total FROM organization_units WHERE organization_id = ?')
        .bind(orgId)
        .first().total
    );
  }

  /* ---------------------------------------- 1. izin baru dari migrasi 0011 */

  it('migrasi 0011: tiga izin organisasi ada dan hanya dipegang ORG_OWNER', () => {
    const kode = db
      .prepare('SELECT code FROM permissions')
      .all()
      .results.map((r) => r.code);

    for (const izin of [
      'organization:unit:create',
      'organization:member:view',
      'organization:role:assign'
    ]) {
      assert.ok(kode.includes(izin), `${izin} harus terdaftar di seed`);
    }

    // Tidak satu pun peran UNIT yang memegangnya: itu inti pemisahan Fase 2.
    const pemegang = db
      .prepare(
        `SELECT r.code AS role FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE p.code IN ('organization:unit:create', 'organization:member:view',
                          'organization:role:assign')`
      )
      .all()
      .results.map((r) => r.role);

    assert.deepEqual([...new Set(pemegang)], ['ORG_OWNER']);

    // `unit:edit` tetap milik OWNER unit dan tidak ikut pindah.
    const pemegangEdit = db
      .prepare(
        `SELECT r.code AS role FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE p.code = 'unit:edit'`
      )
      .all()
      .results.map((r) => r.role);
    assert.deepEqual([...new Set(pemegangEdit)], ['OWNER']);
  });

  /* ----------------------- 2. peran unit bukan wewenang organisasi (inti) */

  it('OWNER unit tanpa peran organisasi TIDAK dapat menambah unit', async () => {
    const pendiri = await daftar('pendiri-f2@amanah.org');
    const ownerUnit = await daftar('owner-unit-f2@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(pendiri.token, 'YYS-F2');

    // Pemain kedua adalah OWNER sah pada unit pertama: ia memegang `unit:edit`,
    // yaitu izin yang SEBELUM Fase 2 cukup untuk menambah unit di organisasi ini.
    tandaiAnggotaUnit(ownerUnit.userId, unitId, 'OWNER');

    // Bukti bahwa ia benar-benar berwenang DI DALAM unitnya.
    const profil = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: ownerUnit.token,
      body: { region: 'Jawa Tengah' }
    });
    assert.equal(profil.status, 200, 'unit:edit harus tetap berlaku di dalam unit');

    // Tetapi wewenang tingkat organisasi tidak lagi menumpang pada peran unit.
    const buat = await buatUnitApi(ownerUnit.token, {
      organizationId: orgId,
      code: 'TPQ-SELUNDUPAN',
      name: 'TPQ Selundupan',
      institutionType: 'TPQ'
    });
    assert.equal(buat.status, 403, 'peran unit tidak boleh memberi wewenang organisasi');
    assert.equal(jumlahUnit(orgId), 1, 'tidak boleh ada unit baru yang tertulis');
  });

  it('pengelola organisasi tanpa keanggotaan unit tetap berwenang menambah unit', async () => {
    const pendiri = await daftar('pendiri-f2b@amanah.org');
    const pengelola = await daftar('pengelola-f2@amanah.org');
    const { orgId, unitId: unitPendiri } = await buatOrgDenganUnit(pendiri.token, 'YYS-F2B');

    // Pengelola murni: TIDAK punya baris di `memberships` sama sekali.
    tandaiPengelolaOrganisasi(pengelola.userId, orgId);
    assert.equal(
      Number(
        db
          .prepare('SELECT COUNT(*) AS total FROM memberships WHERE user_id = ?')
          .bind(pengelola.userId)
          .first().total
      ),
      0,
      'pengelola ini memang bukan anggota unit mana pun'
    );

    const buat = await buatUnitApi(pengelola.token, {
      organizationId: orgId,
      code: 'MSJ-PENGELOLA',
      name: 'Masjid Pengelola',
      institutionType: 'MASJID'
    });
    assert.equal(buat.status, 201, 'organization_memberships harus cukup sebagai wewenang');
    assert.equal(jumlahUnit(orgId), 2);

    // Dan ia tetap tidak mendapat wewenang DI DALAM unit orang lain. Baris
    // `organization_memberships` tidak boleh ikut terhitung sebagai keanggotaan
    // unit (kalau ikut, Fase 2 hanya memindahkan masalah ke tabel lain).
    const profilUnitLain = await apiCall(`/api/units/${unitPendiri}/profile`, {
      method: 'PUT',
      token: pengelola.token,
      body: { region: 'Sulawesi' }
    });
    assert.equal(
      profilUnitLain.status,
      404,
      'wewenang organisasi bukan wewenang di dalam unit orang lain'
    );

    // Unit yang BARU ia buat justru menjadi miliknya: endpoint pembuatan unit
    // memang menulis keanggotaan OWNER untuk pembuatnya (perilaku lama yang
    // dipertahankan). Jadi 200 di sini benar dan bukan kebocoran Fase 2.
    const unitBaru = buat.data.data.id;
    const profilUnitBaru = await apiCall(`/api/units/${unitBaru}/profile`, {
      method: 'PUT',
      token: pengelola.token,
      body: { region: 'Sulawesi' }
    });
    assert.equal(profilUnitBaru.status, 200, 'pembuat unit menjadi OWNER unit itu');
    assert.deepEqual(
      db
        .prepare(
          `SELECT r.code AS role_code FROM memberships m
           JOIN roles r ON r.id = m.role_id
           WHERE m.user_id = ? AND m.unit_id = ?`
        )
        .bind(pengelola.userId, unitBaru)
        .all()
        .results.map((r) => r.role_code),
      ['OWNER'],
      'hanya unit yang ia buat sendiri yang menambah keanggotaan unit'
    );
  });

  /* ------------------------------ 3. organisasi baru langsung berpengelola */

  it('organisasi yang baru dibuat langsung memiliki ORG_OWNER untuk pembuatnya', async () => {
    const pendiri = await daftar('pendiri-baru@amanah.org');
    const orgId = await buatOrg(pendiri.token, 'YYS-LANGSUNG');

    const baris = db
      .prepare(
        `SELECT r.code AS role_code FROM organization_memberships om
         JOIN roles r ON r.id = om.role_id
         WHERE om.user_id = ? AND om.organization_id = ? AND om.status = 'ACTIVE'`
      )
      .bind(pendiri.userId, orgId)
      .all()
      .results;
    assert.deepEqual(
      baris.map((b) => b.role_code),
      ['ORG_OWNER'],
      'pembuat organisasi harus langsung menjadi ORG_OWNER'
    );

    // Konsekuensi yang bisa diuji: unit KEDUA boleh dibuat tanpa jalur bootstrap.
    const pertama = await buatUnitApi(pendiri.token, {
      organizationId: orgId,
      code: 'MSJ-SATU',
      name: 'Masjid Satu',
      institutionType: 'MASJID'
    });
    assert.equal(pertama.status, 201);
    const kedua = await buatUnitApi(pendiri.token, {
      organizationId: orgId,
      code: 'TPQ-DUA',
      name: 'TPQ Dua',
      institutionType: 'TPQ'
    });
    assert.equal(kedua.status, 201);
    assert.equal(jumlahUnit(orgId), 2);
  });

  /* --------------------------- 4. pemilih konteks tidak kehilangan pengelola */

  it('GET /api/user/organizations memuat organisasi yang dikelola tanpa unit', async () => {
    const pendiri = await daftar('pendiri-konteks@amanah.org');
    const pengelola = await daftar('pengelola-konteks@amanah.org');
    const { orgId } = await buatOrgDenganUnit(pendiri.token, 'YYS-KONTEKS');
    tandaiPengelolaOrganisasi(pengelola.userId, orgId);

    const res = await apiCall('/api/user/organizations', { token: pengelola.token });
    assert.equal(res.status, 200);

    const org = res.data.data.organizations.find((o) => o.organization_id === orgId);
    assert.ok(org, 'organisasi yang dikelola harus muncul meski tanpa unit');
    assert.equal(org.unitCount, 0, 'unitCount 0 sah untuk pengelola tanpa unit');
    assert.deepEqual(org.organizationRoles, ['ORG_OWNER']);
  });

  /* --------------------------------------------- 5. lapisan service langsung */

  it('getOrganizationPermissions hanya membaca organization_memberships', async () => {
    const pendiri = await daftar('pendiri-svc@amanah.org');
    const anggota = await daftar('anggota-svc@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(pendiri.token, 'YYS-SVC');

    // Anggota unit dengan peran tertinggi pun tidak punya izin organisasi.
    tandaiAnggotaUnit(anggota.userId, unitId, 'OWNER');
    assert.equal(await rbac.getOrganizationPermissions(anggota.userId, orgId), null);
    assert.equal(
      await rbac.hasOrganizationPermission(anggota.userId, orgId, 'organization:unit:create'),
      false
    );

    // Pembuat organisasi (ORG_OWNER sejak dibuat) punya izinnya.
    const akses = await rbac.getOrganizationPermissions(pendiri.userId, orgId);
    assert.ok(akses, 'ORG_OWNER harus punya izin organisasi');
    assert.deepEqual(akses.roles, ['ORG_OWNER']);
    assert.ok(akses.permissions.includes('organization:unit:create'));
    assert.equal(
      await rbac.hasOrganizationPermission(pendiri.userId, orgId, 'organization:unit:create'),
      true
    );
  });
});
