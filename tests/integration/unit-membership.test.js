import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi: Manajemen Keanggotaan Unit (Undangan, Daftar, Role, Pencabutan)
 *
 * Model perizinan yang diuji adalah yang benar-benar ada di seed
 * `migrations/0001_sprint1_foundation.sql`:
 *   - unit:view  → hanya OWNER, BENDAHARA, KETUA, ANGGOTA (0001:178, 191, 199,
 *     208 — satu-satunya grant `p_unit_view` di seluruh migrations/). PENGURUS,
 *     SEKRETARIS, AUDITOR, GURU_USTAZ, dan WALI TIDAK memegangnya (F21a)
 *   - unit:edit  → hanya OWNER
 *   - member:invite → OWNER, KETUA
 *   - member:view → BENDAHARA, KETUA, OWNER
 *   - member:remove → OWNER
 *   - role:assign → OWNER
 *   - tidak ada `unit:update`, `unit:manage`, `org:manage`, dan tidak ada peran `ADMIN`
 */

describe('Integration: Manajemen Keanggotaan Unit', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    // ENVIRONMENT 'development': endpoint /api/units/invite hanya mengembalikan
    // token undangan mentah di lingkungan ini, dan uji di bawah memakainya.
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

  async function buatOrg(token, code) {
    const res = await apiCall('/api/orgs', {
      method: 'POST',
      token,
      body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(res.status, 201, 'pembuatan organisasi harus berhasil');
    return res.data.data.id;
  }

  async function buatOrgDenganUnit(token, code) {
    const orgId = await buatOrg(token, code);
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
    assert.equal(unit.status, 201, 'unit pertama harus bisa dibuat oleh pembuat organisasi');
    return { orgId, unitId: unit.data.data.id };
  }

  /** Tambahkan anggota dengan peran tertentu pada sebuah unit (langsung DB untuk setup tes). */
  function tandaiAnggota(userId, unitId, roleCode) {
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran ${roleCode} harus ada di seed`);
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
       VALUES (?, ?, ?, ?, 'ACTIVE', (SELECT organization_id FROM organization_units WHERE id = ?))`
    )
      .bind(`mbr_test_${userId}_${unitId}_${roleCode}`, userId, unitId, role.id, unitId)
      .run();
  }

  /* ------------------------------------------------------------ 1. OWNER sah mengundang */

  it('OWNER yang sah dapat mengundang anggota ke unitnya', async () => {
    const owner = await daftar('owner-invite@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-INV');

    // OWNER undang KETUA
    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'KETUA', email: 'ketua-baru@amanah.org' }
    });
    assert.equal(invite.status, 201);
    assert.ok(invite.data.data.invitationId);
    assert.ok(invite.data.data.expiresAt);
    // Di development token dikembalikan untuk uji lokal
    assert.ok(invite.data.data.token);
  });

  /* ------------------------------------------------------------ 2. User lain tidak bisa undang */

  it('Pengguna organisasi/unit lain tidak dapat membuat undangan', async () => {
    const ownerA = await daftar('owner-a@amanah.org');
    const ownerB = await daftar('owner-b@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(ownerA.token, 'YYS-AA');
    await buatOrgDenganUnit(ownerB.token, 'YYS-BB');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: ownerB.token,
      body: { unitId: unitA, roleCode: 'ANGGOTA', email: 'target@amanah.org' }
    });
    assert.equal(invite.status, 403);
    assert.ok(invite.data.error.includes('berwenang'));
  });

  /* ------------------------------------------------------------ 3. Tanpa izin member:invite */

  it('Pengguna tanpa izin member:invite tidak dapat membuat undangan', async () => {
    const owner = await daftar('owner-perm@amanah.org');
    const bendahara = await daftar('bendahara-perm@amanah.org');
    const { unitId, orgId } = await buatOrgDenganUnit(owner.token, 'YYS-PERM');

    // Tambahkan bendahara sebagai BENDAHARA (punya member:view tapi TIDAK member:invite)
    tandaiAnggota(bendahara.userId, unitId, 'BENDAHARA');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: bendahara.token,
      body: { unitId, roleCode: 'ANGGOTA', email: 'target@amanah.org' }
    });
    assert.equal(invite.status, 403);
    assert.ok(invite.data.error.includes('berwenang'));
  });

  /* ------------------------------------------------------------ 4. KETUA bisa undang (punya member:invite) */

  it('KETUA yang sah dapat mengundang anggota ke unitnya', async () => {
    const owner = await daftar('owner-ketua@amanah.org');
    const ketua = await daftar('ketua-invite@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-KET');

    // Tambahkan ketua
    tandaiAnggota(ketua.userId, unitId, 'KETUA');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: ketua.token,
      body: { unitId, roleCode: 'ANGGOTA', email: 'anggota-baru@amanah.org' }
    });
    assert.equal(invite.status, 201);
    assert.ok(invite.data.data.invitationId);
  });

  /* ------------------------------------------------------------ 5. Daftar anggota butuh member:view */

  it('Pengguna tanpa member:view tidak dapat melihat daftar anggota', async () => {
    const owner = await daftar('owner-mv@amanah.org');
    const outsider = await daftar('outsider-mv@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-MV');

    const list = await apiCall(`/api/units/${unitId}/members`, { token: outsider.token });
    assert.equal(list.status, 404); // sama seperti unit tidak ditemukan
  });

  it('Anggota dengan member:view (BENDAHARA) bisa melihat daftar anggota', async () => {
    const owner = await daftar('owner-mv2@amanah.org');
    const bendahara = await daftar('bendahara-mv2@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-MV2');

    tandaiAnggota(bendahara.userId, unitId, 'BENDAHARA');

    const list = await apiCall(`/api/units/${unitId}/members`, { token: bendahara.token });
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.data.data));
    // Harus ada minimal OWNER dan BENDAHARA
    assert.ok(list.data.data.length >= 2);
    const roles = list.data.data.map(m => m.roleCode);
    assert.ok(roles.includes('OWNER'));
    assert.ok(roles.includes('BENDAHARA'));
    // Field yang dikembalikan: id, userId, fullName, roleCode, roleName, status, joinedAt
    const first = list.data.data[0];
    assert.ok(first.id);
    assert.ok(first.userId);
    assert.ok(first.fullName);
    assert.ok(first.roleCode);
    assert.ok(first.roleName);
    assert.ok(first.status);
    assert.ok(first.joinedAt);
  });

  /* ------------------------------------------------------------ 6. Undangan tidak bisa dipakai 2x */

  it('Undangan tidak dapat dipakai dua kali', async () => {
    const owner = await daftar('owner-double@amanah.org');
    const invitee = await daftar('invitee-double@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-DBL');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: invitee.email }
    });
    assert.equal(invite.status, 201);
    const token = invite.data.data.token;

    // Terima pertama
    const accept1 = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: invitee.token,
      body: { token }
    });
    assert.equal(accept1.status, 200);
    assert.ok(accept1.data.data.membershipId);

    // Terima kedua → ditolak
    const accept2 = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: invitee.token,
      body: { token }
    });
    assert.equal(accept2.status, 400);
    assert.ok(accept2.data.error.includes('sudah'));
  });

  /* ------------------------------------------------------------ 7. Undangan kedaluwarsa ditolak */

  it('Undangan kedaluwarsa ditolak', async () => {
    const owner = await daftar('owner-exp@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-EXP');

    // Buat undangan dengan TTL 0 hari (langsung kedaluwarsa)
    // Kita manipulasi DB langsung karena API tidak expose TTL < 1
    const token = 'token-kedaluwarsa-test';
    const tokenHash = await import('../../src/core/crypto.js').then(m => m.hashToken(token));
    const invitationId = 'inv_exp_test';
    const now = new Date().toISOString();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind('ANGGOTA').first();

    db.prepare(`
      INSERT INTO unit_invitations (id, unit_id, organization_id, role_id, email_normalized, token_hash, status, invited_by_user_id, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)
    `).bind(invitationId, unitId, (await db.prepare('SELECT organization_id FROM organization_units WHERE id = ?').bind(unitId).first()).organization_id, role.id, 'expired@test.org', tokenHash, owner.userId, yesterday, now, now).run();

    const invitee = await daftar('invitee-exp@amanah.org');
    const accept = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: invitee.token,
      body: { token }
    });
    assert.equal(accept.status, 400);
    assert.ok(accept.data.error.includes('kedaluwarsa'));
  });

  /* ------------------------------------------------------------ 8. Undangan dicabut ditolak */

  it('Undangan yang dicabut ditolak', async () => {
    const owner = await daftar('owner-rev@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-REV');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: 'revoked@test.org' }
    });
    assert.equal(invite.status, 201);
    const invitationId = invite.data.data.invitationId;

    // Cabut undangan
    const revoke = await apiCall(`/api/invitations/${invitationId}/revoke`, {
      method: 'POST',
      token: owner.token
    });
    assert.equal(revoke.status, 200);

    const invitee = await daftar('invitee-rev@amanah.org');
    const accept = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: invitee.token,
      body: { token: invite.data.data.token }
    });
    assert.equal(accept.status, 400);
    assert.ok(accept.data.error.includes('dicabut'));
  });

  /* ------------------------------------------------------------ 9. Role platform tidak bisa diundang */

  it('Role platform (PLATFORM_OWNER) tidak dapat diberikan lewat undangan', async () => {
    const owner = await daftar('owner-platform@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-PLTF');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'PLATFORM_OWNER', email: 'platform@test.org' }
    });
    assert.equal(invite.status, 400);
    assert.ok(invite.data.error.includes('tidak dapat diundang'));
  });

  /* ------------------------------------------------------------ 10. Tidak ada membership ganda (sama user, unit, role) */

  it('Tidak ada membership ganda untuk user dan unit yang sama', async () => {
    const owner = await daftar('owner-dup@amanah.org');
    const user = await daftar('user-dup@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-DUP');

    // Undang 2x email yang sama
    const invite1 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: user.email }
    });
    assert.equal(invite1.status, 201);
    const invite2 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: user.email }
    });
    // Kedua undangan harusnya tidak duplikat (sudah pending)
    assert.equal(invite2.status, 201);
    assert.ok(invite2.data.data.alreadyPending === true);

    // Terima undangan. Undangan kedua tidak membawa token (sudah pending), jadi
    // dipakai token mentah dari undangan pertama; yang tersimpan di DB hanya hash.
    const accept = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: user.token,
      body: { token: invite1.data.data.token }
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.data.data.unitId, unitId);

    // Coba undang lagi setelah sudah jadi anggota → alreadyMember
    const invite3 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'KETUA', email: user.email }
    });
    assert.equal(invite3.status, 201);
    assert.ok(invite3.data.data.alreadyMember === true);
  });

  /* ------------------------------------------------------------ 11. User tidak cocok tidak bisa ambil undangan */

  it('Pengguna yang tidak cocok dengan undangan tidak dapat mengambilnya', async () => {
    const owner = await daftar('owner-mismatch@amanah.org');
    const userA = await daftar('usera-mismatch@amanah.org');
    const userB = await daftar('userb-mismatch@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-MM');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: userA.email }
    });
    assert.equal(invite.status, 201);
    const token = invite.data.data.token;

    // UserB coba terima undangan untuk UserA
    const accept = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: userB.token,
      body: { token }
    });
    assert.equal(accept.status, 400);
    assert.ok(accept.data.error.includes('bukan untuk akun'));

    // Tidak ada membership yang lahir dari percobaan itu...
    const membershipB = db.prepare('SELECT COUNT(*) AS c FROM memberships WHERE user_id = ? AND unit_id = ?')
      .bind(userB.userId, unitId).first();
    assert.equal(Number(membershipB.c), 0);

    // ...dan undangan tetap PENDING, masih bisa dipakai pemilik emailnya.
    const invitation = db.prepare('SELECT status FROM unit_invitations WHERE unit_id = ? AND email_normalized = ?')
      .bind(unitId, userA.email).first();
    assert.equal(invitation.status, 'PENDING');

    const acceptA = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: userA.token,
      body: { token }
    });
    assert.equal(acceptA.status, 200);
    assert.equal(acceptA.data.data.unitId, unitId);
  });

  /* ------------------------------------------------------------ 12. Pencabutan membership langsung hentikan akses */

  it('Pencabutan membership langsung menghentikan akses unit', async () => {
    const owner = await daftar('owner-remove@amanah.org');
    const member = await daftar('member-remove@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-RMV');

    tandaiAnggota(member.userId, unitId, 'ANGGOTA');

    // Member bisa akses unit (unit:view)
    const before = await apiCall(`/api/units/${unitId}`, { token: member.token });
    assert.equal(before.status, 200);

    // OWNER cabut membership
    const membership = db.prepare(`
      SELECT m.id FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND r.code = 'ANGGOTA'
    `).bind(member.userId, unitId).first();

    const remove = await apiCall(`/api/units/${unitId}/members/${membership.id}`, {
      method: 'DELETE',
      token: owner.token
    });
    assert.equal(remove.status, 200);

    // Member tidak bisa akses unit lagi. removeMember() hanya mengubah status
    // keanggotaan menjadi RESIGNED, jadi sesinya MASIH sah: permintaan berikutnya
    // lolos autentikasi (bukan 401) tetapi ditolak saat pemeriksaan
    // keanggotaan unit → 404, seolah unit itu tidak ada baginya.
    const after = await apiCall(`/api/units/${unitId}`, { token: member.token });
    assert.equal(after.status, 404, 'akses unit yang dicabut harus ditolak seketika');

    // Sesi tetap hidup: ini yang membedakan perilaku baru dari yang lama.
    assert.equal((await apiCall('/api/auth/me', { token: member.token })).status, 200,
      'sesi anggota yang dicabut TIDAK boleh ikut dimatikan');

    // Baris keanggotaan tidak dihapus, hanya ditandai RESIGNED (riwayat utuh).
    const baris = db.prepare('SELECT status FROM memberships WHERE id = ?').bind(membership.id).first();
    assert.ok(baris, 'baris keanggotaan tidak boleh dihapus');
    assert.equal(baris.status, 'RESIGNED');
  });

  /* ------------------------------------------------------------ 13. OWNER terakhir tidak bisa dicabut */

  it('OWNER terakhir tidak dapat dicabut atau diturunkan tanpa serah terima', async () => {
    const owner = await daftar('owner-last@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-LAST');

    // Coba cabut OWNER (hanya satu OWNER di unit)
    const membership = db.prepare(`
      SELECT m.id FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND r.code = 'OWNER'
    `).bind(owner.userId, unitId).first();

    const remove = await apiCall(`/api/units/${unitId}/members/${membership.id}`, {
      method: 'DELETE',
      token: owner.token
    });
    assert.equal(remove.status, 400);
    assert.ok(remove.data.error.includes('serah terima'));
  });

  /* ------------------------------------------------------------ 14. Role OWNER tidak bisa diubah via change role */

  it('Role OWNER tidak dapat diubah lewat endpoint ubah role', async () => {
    const owner = await daftar('owner-role@amanah.org');
    const member = await daftar('member-role@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-ROL');

    tandaiAnggota(member.userId, unitId, 'ANGGOTA');

    // Coba ubah role OWNER jadi KETUA
    const ownerMembership = db.prepare(`
      SELECT m.id FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND r.code = 'OWNER'
    `).bind(owner.userId, unitId).first();

    const change = await apiCall(`/api/units/${unitId}/members/${ownerMembership.id}/role`, {
      method: 'PUT',
      token: owner.token,
      body: { roleCode: 'KETUA' }
    });
    assert.equal(change.status, 400);
    assert.ok(change.data.error.includes('OWNER tidak dapat diubah'));
  });

  /* ------------------------------------------------------------ 15. Perubahan role hanya berlaku pada unit yang dimaksud */

  it('Perubahan role hanya berlaku pada unit yang dimaksud', async () => {
    const owner = await daftar('owner-multirole@amanah.org');
    const member = await daftar('member-multirole@amanah.org');
    const { unitId: unitA, orgId } = await buatOrgDenganUnit(owner.token, 'YYS-MR1');

    // Buat unit kedua di organisasi sama
    const unitB = await apiCall('/api/units', {
      method: 'POST',
      token: owner.token,
      body: {
        organizationId: orgId,
        code: 'UNIT-MR2',
        name: 'Unit MR2',
        institutionType: 'MUSHOLA'
      }
    });
    assert.equal(unitB.status, 201);
    const unitBId = unitB.data.data.id;

    // Tambah member ke kedua unit dengan role berbeda
    tandaiAnggota(member.userId, unitA, 'ANGGOTA');
    tandaiAnggota(member.userId, unitBId, 'BENDAHARA');

    // Ubah role di unitA jadi KETUA
    const membershipA = db.prepare(`
      SELECT m.id FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND r.code = 'ANGGOTA'
    `).bind(member.userId, unitA).first();

    const change = await apiCall(`/api/units/${unitA}/members/${membershipA.id}/role`, {
      method: 'PUT',
      token: owner.token,
      body: { roleCode: 'KETUA' }
    });
    assert.equal(change.status, 200);

    // Cek role di unitA berubah
    const membersA = await apiCall(`/api/units/${unitA}/members`, { token: owner.token });
    const mA = membersA.data.data.find(m => m.userId === member.userId);
    assert.equal(mA.roleCode, 'KETUA');

    // Cek role di unitB TIDAK berubah (tetap BENDAHARA)
    const membersB = await apiCall(`/api/units/${unitBId}/members`, { token: owner.token });
    const mB = membersB.data.data.find(m => m.userId === member.userId);
    assert.equal(mB.roleCode, 'BENDAHARA');
  });

  /* ------------------------------------------------------------ 16. Token undangan mentah tidak tersimpan di DB */

  it('Token undangan mentah tidak tersimpan di database atau audit log', async () => {
    const owner = await daftar('owner-token@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-TOK');

    const invite = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: 'token@test.org' }
    });
    assert.equal(invite.status, 201);
    const rawToken = invite.data.data.token;

    // Cek DB: hanya hash yang tersimpan
    const row = db.prepare('SELECT token_hash FROM unit_invitations WHERE id = ?').bind(invite.data.data.invitationId).first();
    assert.ok(row.token_hash);
    assert.notEqual(row.token_hash, rawToken);

    // Cek audit_logs: diff_json tidak boleh mengandung token mentah
    const audit = db.prepare(`
      SELECT diff_json FROM audit_logs
      WHERE target_type = 'INVITATION' AND target_id = ?
    `).bind(invite.data.data.invitationId).first();
    assert.ok(audit);
    const diff = JSON.parse(audit.diff_json);
    assert.ok(!JSON.stringify(diff).includes(rawToken));
    assert.ok(diff.roleCode);
    assert.ok(diff.email);
  });

  /* ------------------------------------------------------------ 17. Bootstrap unit pertama tetap jalan */

  it('Alur pembuatan unit pertama yang sudah ada tetap berjalan', async () => {
    const owner = await daftar('owner-bootstrap@amanah.org');
    const orgId = await buatOrg(owner.token, 'YYS-BS');

    // Buat unit pertama tanpa keanggotaan sebelumnya (jalur bootstrap)
    const unit = await apiCall('/api/units', {
      method: 'POST',
      token: owner.token,
      body: {
        organizationId: orgId,
        code: 'UNIT-BS',
        name: 'Unit Bootstrap',
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201);

    // Owner harus jadi OWNER unit
    const members = await apiCall(`/api/units/${unit.data.data.id}/members`, { token: owner.token });
    const ownerMember = members.data.data.find(m => m.userId === owner.userId);
    assert.equal(ownerMember.roleCode, 'OWNER');
  });

  /* ------------------------------------------------------------ 18. Daftar undangan (filter status) */

  it('Daftar undangan mendukung filter status', async () => {
    const owner = await daftar('owner-invlist@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-IL');

    // Buat beberapa undangan
    await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: 'p1@test.org' }
    });
    const inv2 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'KETUA', email: 'p2@test.org' }
    });
    const inv3 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'SEKRETARIS', email: 'p3@test.org' }
    });

    // Cabut satu
    await apiCall(`/api/invitations/${inv2.data.data.invitationId}/revoke`, {
      method: 'POST',
      token: owner.token
    });

    // Filter PENDING
    const pending = await apiCall(`/api/units/${unitId}/invitations?status=PENDING`, { token: owner.token });
    assert.equal(pending.status, 200);
    assert.equal(pending.data.data.length, 2);

    // Filter REVOKED
    const revoked = await apiCall(`/api/units/${unitId}/invitations?status=REVOKED`, { token: owner.token });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.data.length, 1);

    // Tanpa filter (semua)
    const all = await apiCall(`/api/units/${unitId}/invitations`, { token: owner.token });
    assert.equal(all.status, 200);
    assert.equal(all.data.data.length, 3);
  });

  /* ------------------------------------------------------------ 19. Undangan tidak bocorkan info email terdaftar */

  it('Respons undangan tidak membocorkan apakah email sudah terdaftar', async () => {
    const owner = await daftar('owner-leak@amanah.org');
    const existing = await daftar('existing-leak@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-LK');

    // Undang email yang sudah punya akun TAPI belum anggota unit
    const invite1 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'ANGGOTA', email: existing.email }
    });
    assert.equal(invite1.status, 201);
    assert.ok(invite1.data.data.invitationId); // sukses, tidak error "sudah terdaftar"

    // Undang email yang sudah jadi anggota unit
    tandaiAnggota(existing.userId, unitId, 'ANGGOTA');
    const invite2 = await apiCall('/api/units/invite', {
      method: 'POST',
      token: owner.token,
      body: { unitId, roleCode: 'KETUA', email: existing.email }
    });
    assert.equal(invite2.status, 201);
    assert.ok(invite2.data.data.alreadyMember === true); // tapi tidak error, field khusus
  });

  /* ------------------------------------------------------------ 20. Ubah role butuh role:assign */

  it('Hanya pemegang role:assign (OWNER) yang bisa ubah role', async () => {
    const owner = await daftar('owner-assign@amanah.org');
    const ketua = await daftar('ketua-assign@amanah.org');
    const member = await daftar('member-assign@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-ASN');

    tandaiAnggota(ketua.userId, unitId, 'KETUA');
    tandaiAnggota(member.userId, unitId, 'ANGGOTA');

    const membership = db.prepare(`
      SELECT m.id FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND r.code = 'ANGGOTA'
    `).bind(member.userId, unitId).first();

    // KETUA coba ubah role (KETUA TIDAK punya role:assign)
    const change = await apiCall(`/api/units/${unitId}/members/${membership.id}/role`, {
      method: 'PUT',
      token: ketua.token,
      body: { roleCode: 'BENDAHARA' }
    });
    assert.equal(change.status, 403);
    assert.ok(change.data.error.includes('berwenang'));
  });

  /* ------------------------------------------------------------ 21. Cabut membership butuh member:remove */

  it('Hanya pemegang member:remove (OWNER) yang bisa cabut membership', async () => {
    const owner = await daftar('owner-remove2@amanah.org');
    const ketua = await daftar('ketua-remove2@amanah.org');
    const member = await daftar('member-remove2@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-RM2');

    tandaiAnggota(ketua.userId, unitId, 'KETUA');
    tandaiAnggota(member.userId, unitId, 'ANGGOTA');

    const membership = db.prepare(`
      SELECT m.id FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND r.code = 'ANGGOTA'
    `).bind(member.userId, unitId).first();

    // KETUA coba cabut (KETUA TIDAK punya member:remove)
    const remove = await apiCall(`/api/units/${unitId}/members/${membership.id}`, {
      method: 'DELETE',
      token: ketua.token
    });
    assert.equal(remove.status, 403);
    assert.ok(remove.data.error.includes('berwenang'));
  });
});
