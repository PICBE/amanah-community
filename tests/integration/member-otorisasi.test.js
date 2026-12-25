import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes regresi keamanan: otorisasi endpoint manajemen anggota.
 *
 * Fokus: `canManageMembers()` di `src/modules/members/memberService.js` TIDAK
 * boleh punya jalan pintas berdasarkan nama peran. Satu-satunya sumber
 * kebenaran adalah tabel `role_permissions` (seed migrasi 0001). Bila sebuah
 * izin dicabut dari perannya, endpoint harus langsung menolak; dan peran yang
 * tidak memegang izin tidak boleh lolos hanya karena namanya OWNER/KETUA.
 *
 * Model izin aktual di seed:
 *   member:invite → OWNER, KETUA
 *   member:view   → BENDAHARA, KETUA, OWNER
 *   member:remove → OWNER
 *   role:assign   → OWNER
 */

describe('Security: otorisasi manajemen anggota', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    // Token undangan mentah hanya dikembalikan di ENVIRONMENT 'development'.
    env = { DB: db, ENVIRONMENT: 'development' };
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
    return { token: login.data.data.token, userId: login.data.data.user.id, email };
  }

  async function buatOrgDenganUnit(token, code) {
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      token,
      body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(org.status, 201, 'pembuatan organisasi harus berhasil');
    const unit = await apiCall('/api/units', {
      method: 'POST',
      token,
      body: {
        organizationId: org.data.data.id,
        code: `UNIT-${code}`,
        name: `Unit ${code}`,
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201, 'unit pertama harus bisa dibuat');
    return { orgId: org.data.data.id, unitId: unit.data.data.id };
  }

  /** Tambahkan anggota dengan peran tertentu langsung di database. */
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

  /** Cabut satu izin dari sebuah peran, persis seperti admin konfigurasi. */
  function cabutIzin(roleCode, permissionCode) {
    db.prepare(
      `DELETE FROM role_permissions
       WHERE role_id = (SELECT id FROM roles WHERE code = ?)
         AND permission_id = (SELECT id FROM permissions WHERE code = ?)`
    )
      .bind(roleCode, permissionCode)
      .run();
  }

  function undang(token, unitId, roleCode, email) {
    return apiCall('/api/units/invite', {
      method: 'POST',
      token,
      body: { unitId, roleCode, email }
    });
  }

  /* ------------------------------------------------------------- ujian */

  it('KETUA dapat mengundang selama izin member:invite masih dipegang perannya', async () => {
    const owner = await daftar('owner-ketua-ok@amanah.org');
    const ketua = await daftar('ketua-ok@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-KETUA-OK');
    tandaiAnggota(ketua.userId, unitId, 'KETUA');

    const res = await undang(ketua.token, unitId, 'ANGGOTA', 'baru@amanah.org');
    assert.equal(res.status, 201);
  });

  it('izin member:invite yang dicabut dari peran KETUA langsung menutup endpoint', async () => {
    const owner = await daftar('owner-ketua-cabut@amanah.org');
    const ketua = await daftar('ketua-cabut@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-KETUA-CABUT');
    tandaiAnggota(ketua.userId, unitId, 'KETUA');

    cabutIzin('KETUA', 'member:invite');

    const res = await undang(ketua.token, unitId, 'ANGGOTA', 'baru2@amanah.org');
    assert.equal(res.status, 403, 'nama peran KETUA tidak boleh menggantikan izin');
    assert.match(res.data.error, /berwenang/i);
  });

  it('OWNER yang izinnya dicabut tidak lagi bisa mencabut anggota atau mengubah role', async () => {
    const owner = await daftar('owner-cabut@amanah.org');
    const korban = await daftar('korban@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-OWNER-CABUT');
    tandaiAnggota(korban.userId, unitId, 'ANGGOTA');

    const membership = db
      .prepare('SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?')
      .bind(korban.userId, unitId)
      .first();

    // OWNER masih bisa sampai izinnya dicabut.
    const sebelum = await apiCall(`/api/units/${unitId}/members/${membership.id}/role`, {
      method: 'PUT',
      token: owner.token,
      body: { roleCode: 'PENGURUS' }
    });
    assert.equal(sebelum.status, 200);

    cabutIzin('OWNER', 'role:assign');
    cabutIzin('OWNER', 'member:remove');

    const ubahRole = await apiCall(`/api/units/${unitId}/members/${membership.id}/role`, {
      method: 'PUT',
      token: owner.token,
      body: { roleCode: 'SEKRETARIS' }
    });
    assert.equal(ubahRole.status, 403, 'role:assign dicabut → 403 meski peran bernama OWNER');

    const cabut = await apiCall(`/api/units/${unitId}/members/${membership.id}`, {
      method: 'DELETE',
      token: owner.token
    });
    assert.equal(cabut.status, 403, 'member:remove dicabut → 403 meski peran bernama OWNER');

    // Tidak ada yang berubah di database karena permintaan ditolak.
    const tetap = db.prepare('SELECT status FROM memberships WHERE id = ?').bind(membership.id).first();
    assert.equal(tetap.status, 'ACTIVE');
  });

  it('anggota biasa (ANGGOTA) tidak dapat melihat daftar anggota maupun mengundang', async () => {
    const owner = await daftar('owner-anggota@amanah.org');
    const anggota = await daftar('anggota-biasa@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-ANGGOTA');
    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');

    // ANGGOTA tidak memegang member:view, tetapi ia anggota AKTIF unit ini.
    // F21b: keanggotaan aktif tanpa izin dijawab 403 (bukan 404) — 404 hanya
    // untuk yang bukan anggota sama sekali, supaya keberadaan unit tidak
    // terbuka bagi orang luar.
    const daftarAnggota = await apiCall(`/api/units/${unitId}/members`, { token: anggota.token });
    assert.equal(daftarAnggota.status, 403);

    const undangan = await undang(anggota.token, unitId, 'ANGGOTA', 'lagi@amanah.org');
    assert.equal(undangan.status, 403);
  });

  it('BENDAHARA boleh melihat daftar anggota tetapi tidak boleh mengundang', async () => {
    const owner = await daftar('owner-bendahara@amanah.org');
    const bendahara = await daftar('bendahara@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-BENDAHARA');
    tandaiAnggota(bendahara.userId, unitId, 'BENDAHARA');

    const daftarAnggota = await apiCall(`/api/units/${unitId}/members`, { token: bendahara.token });
    assert.equal(daftarAnggota.status, 200);
    assert.ok(Array.isArray(daftarAnggota.data.data));

    const undangan = await undang(bendahara.token, unitId, 'ANGGOTA', 'lagi2@amanah.org');
    assert.equal(undangan.status, 403);
  });

  it('pengguna organisasi lain tidak dapat mengubah role atau mencabut anggota unit asing', async () => {
    const ownerA = await daftar('owner-a-asing@amanah.org');
    const ownerB = await daftar('owner-b-asing@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(ownerA.token, 'YYS-ASING-A');
    const { orgId: orgB } = await buatOrgDenganUnit(ownerB.token, 'YYS-ASING-B');

    const anggotaA = await daftar('anggota-a@amanah.org');
    tandaiAnggota(anggotaA.userId, unitA, 'ANGGOTA');
    const membershipA = db
      .prepare('SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?')
      .bind(anggotaA.userId, unitA)
      .first();

    const ubahRole = await apiCall(`/api/units/${unitA}/members/${membershipA.id}/role`, {
      method: 'PUT',
      token: ownerB.token,
      body: { roleCode: 'OWNER' }
    });
    assert.equal(ubahRole.status, 403);

    const cabut = await apiCall(`/api/units/${unitA}/members/${membershipA.id}`, {
      method: 'DELETE',
      token: ownerB.token
    });
    assert.equal(cabut.status, 403);

    // Keanggotaan unit A utuh dan tidak ada jejak perubahan dari organisasi B.
    const tetap = db.prepare('SELECT status FROM memberships WHERE id = ?').bind(membershipA.id).first();
    assert.equal(tetap.status, 'ACTIVE');
    const jejak = db
      .prepare(`SELECT COUNT(*) AS total FROM audit_logs WHERE organization_id = ? AND action IN ('ROLE_CHANGE','MEMBERSHIP_REMOVE')`)
      .bind(orgB)
      .first();
    assert.equal(Number(jejak.total), 0);
  });
});
