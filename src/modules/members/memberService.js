import { generateId, hashToken, generateToken } from '../../core/crypto.js';

/**
 * Role unit yang diizinkan untuk undangan (bukan OWNER, bukan role platform).
 * OWNER tidak boleh diundang — hanya satu OWNER per unit, diturunkan via serah terima.
 */
export const INVITABLE_ROLE_CODES = [
  'KETUA', 'PENGURUS', 'BENDAHARA', 'SEKRETARIS', 'AUDITOR',
  'GURU_USTAZ', 'WALI', 'ANGGOTA'
];

/**
 * Peran yang memiliki izin member:invite (membuat undangan).
 * Terdefinisi di seed 0001: OWNER dan KETUA.
 */
export const MEMBER_INVITE_ROLE_CODES = ['OWNER', 'KETUA'];

/**
 * Peran yang memiliki izin member:remove (mencabut membership).
 * Terdefinisi di seed 0001: OWNER.
 */
export const MEMBER_REMOVE_ROLE_CODES = ['OWNER'];

/**
 * Peran yang memiliki izin role:assign (mengubah role anggota).
 * Terdefinisi di seed 0001: OWNER.
 */
export const ROLE_ASSIGN_ROLE_CODES = ['OWNER'];

/**
 * Masa berlaku default undangan: 7 hari.
 */
export const DEFAULT_INVITATION_TTL_DAYS = 7;

/**
 * Buat undangan baru untuk unit.
 *
 * @param {Object} params
 * @param {Object} params.db - Database adapter
 * @param {string} params.unitId - Unit tujuan
 * @param {string} params.inviterUserId - Pengundang
 * @param {string} params.roleCode - Role unit yang diundang (harus INVITABLE_ROLE_CODES)
 * @param {string} params.email - Email penerima (akan dinormalisasi ke huruf kecil)
 * @param {number} [params.ttlDays=7] - Masa berlaku dalam hari
 * @returns {Promise<{invitationId: string, token: string, expiresAt: string}>}
 */
export async function createInvitation({ db, unitId, inviterUserId, roleCode, email, ttlDays = DEFAULT_INVITATION_TTL_DAYS }) {
  // Validasi role
  if (!INVITABLE_ROLE_CODES.includes(roleCode)) {
    throw new Error(`Role ${roleCode} tidak dapat diundang`);
  }

  const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
  if (!role) throw new Error(`Role ${roleCode} tidak ditemukan`);

  // Validasi unit
  const unit = db.prepare(`
    SELECT u.id, u.organization_id, u.name, u.code
    FROM organization_units u
    WHERE u.id = ?
  `).bind(unitId).first();
  if (!unit) throw new Error('Unit tidak ditemukan');

  // Cek apakah email sudah punya membership AKTIF di unit ini
  const emailNormalized = email.trim().toLowerCase();
  const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').bind(emailNormalized).first();
  if (existingUser) {
    const existingMembership = db.prepare(`
      SELECT m.id, m.status, r.code AS role_code
      FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.unit_id = ? AND m.status = 'ACTIVE'
    `).bind(existingUser.id, unitId).first();
    if (existingMembership) {
      // Tidak bocorkan apakah email terdaftar: kembalikan sukses tapi tidak buat undangan baru
      // Frontend akan menampilkan "Undangan dikirim" tanpa detail
      return { invitationId: null, token: null, expiresAt: null, alreadyMember: true };
    }
  }

  // Cek undangan PENDING yang sudah ada untuk email & unit yang sama
  const pendingInvitation = db.prepare(`
    SELECT id FROM unit_invitations
    WHERE unit_id = ? AND email_normalized = ? AND status = 'PENDING' AND expires_at > ?
  `).bind(unitId, emailNormalized, new Date().toISOString()).first();
  if (pendingInvitation) {
    // Sudah ada undangan aktif: jangan buat duplikat, kembalikan info yang sama
    return { invitationId: pendingInvitation.id, token: null, expiresAt: null, alreadyPending: true };
  }

  // Generate token & hash
  const rawToken = generateToken(); // 32 bytes hex
  const tokenHash = await hashToken(rawToken);

  const invitationId = generateId('inv');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

  db.prepare(`
    INSERT INTO unit_invitations (id, unit_id, organization_id, role_id, email_normalized, token_hash, status, invited_by_user_id, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
  `).bind(invitationId, unitId, unit.organization_id, role.id, emailNormalized, tokenHash, inviterUserId, expiresAt).run();

  // Audit log
  db.prepare(`
    INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
    VALUES (?, ?, ?, 'INVITATION_CREATE', 'INVITATION', ?, ?, ?)
  `).bind(generateId('aud'), unitId, inviterUserId, invitationId, JSON.stringify({ roleCode, email: emailNormalized }), unit.organization_id).run();

  return { invitationId, token: rawToken, expiresAt, alreadyMember: false, alreadyPending: false };
}

/**
 * Terima undangan.
 *
 * @param {Object} params
 * @param {Object} params.db - Database adapter
 * @param {string} params.token - Token mentah undangan
 * @param {string} params.acceptingUserId - ID pengguna yang menerima (sudah login/daftar)
 * @returns {Promise<{membershipId: string, unitId: string, roleCode: string}>}
 */
export async function acceptInvitation({ db, token, acceptingUserId }) {
  if (!token) throw new Error('Token undangan wajib diisi');

  const tokenHash = await hashToken(token);
  const nowIso = new Date().toISOString();

  const invitation = db.prepare(`
    SELECT i.*, u.name AS unit_name, u.code AS unit_code, r.code AS role_code
    FROM unit_invitations i
    JOIN organization_units u ON u.id = i.unit_id
    JOIN roles r ON r.id = i.role_id
    WHERE i.token_hash = ?
  `).bind(tokenHash).first();

  if (!invitation) throw new Error('Undangan tidak valid atau sudah kedaluwarsa');

  // Pesan per status dibuat eksplisit: "sudah dicabut" / "sudah diterima"
  // lebih berguna bagi penerima daripada "sudah revoked".
  const STATUS_MESSAGES = {
    REVOKED: 'Undangan sudah dicabut oleh pengundang',
    ACCEPTED: 'Undangan sudah dipakai',
    EXPIRED: 'Undangan sudah kedaluwarsa'
  };
  if (invitation.status !== 'PENDING') {
    throw new Error(STATUS_MESSAGES[invitation.status] || `Undangan sudah ${invitation.status.toLowerCase()}`);
  }

  if (invitation.expires_at <= nowIso) {
    // Tandai EXPIRED
    db.prepare(`
      UPDATE unit_invitations SET status = 'EXPIRED', updated_at = ? WHERE id = ?
    `).bind(nowIso, invitation.id).run();
    throw new Error('Undangan sudah kedaluwarsa');
  }

  // Undangan terikat ke satu email. Tanpa cek ini siapa pun yang memegang
  // tautan undangan bisa masuk ke unit orang lain.
  const acceptingUser = db.prepare('SELECT id, LOWER(email) AS email FROM users WHERE id = ?')
    .bind(acceptingUserId)
    .first();
  if (!acceptingUser) throw new Error('Pengguna tidak ditemukan');
  if (!acceptingUser.email || acceptingUser.email !== invitation.email_normalized) {
    throw new Error('Undangan ini bukan untuk akun Anda');
  }

  // Cek apakah user sudah anggota aktif di unit ini
  const existingMembership = db.prepare(`
    SELECT id, status FROM memberships WHERE user_id = ? AND unit_id = ?
  `).bind(acceptingUserId, invitation.unit_id).first();
  if (existingMembership) {
    if (existingMembership.status === 'ACTIVE') {
      // Sudah anggota: tandai undangan ACCEPTED (idempotent)
      db.prepare(`
        UPDATE unit_invitations SET status = 'ACCEPTED', accepted_by_user_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?
      `).bind(acceptingUserId, nowIso, nowIso, invitation.id).run();
      return { membershipId: existingMembership.id, unitId: invitation.unit_id, roleCode: invitation.role_code, alreadyMember: true };
    }
    // Status lain (INVITED, SUSPENDED, RESIGNED): update ke ACTIVE dengan role undangan
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(invitation.role_code).first();
    db.prepare(`
      UPDATE memberships SET role_id = ?, status = 'ACTIVE', updated_at = ? WHERE id = ?
    `).bind(role.id, nowIso, existingMembership.id).run();
    db.prepare(`
      UPDATE unit_invitations SET status = 'ACCEPTED', accepted_by_user_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?
    `).bind(acceptingUserId, nowIso, nowIso, invitation.id).run();
    // Audit
    db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, 'MEMBERSHIP_UPDATE', 'MEMBERSHIP', ?, ?, ?)
    `).bind(generateId('aud'), invitation.unit_id, acceptingUserId, existingMembership.id, JSON.stringify({ roleCode: invitation.role_code, fromStatus: existingMembership.status, toStatus: 'ACTIVE', viaInvitation: true }), invitation.organization_id).run();
    return { membershipId: existingMembership.id, unitId: invitation.unit_id, roleCode: invitation.role_code, alreadyMember: false };
  }

  // Buat membership baru
  const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(invitation.role_code).first();
  const membershipId = generateId('mbr');
  db.prepare(`
    INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
    VALUES (?, ?, ?, ?, 'ACTIVE', ?)
  `).bind(membershipId, acceptingUserId, invitation.unit_id, role.id, invitation.organization_id).run();

  // Tandai undangan ACCEPTED
  db.prepare(`
    UPDATE unit_invitations SET status = 'ACCEPTED', accepted_by_user_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?
  `).bind(acceptingUserId, nowIso, nowIso, invitation.id).run();

  // Audit log
  db.prepare(`
    INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
    VALUES (?, ?, ?, 'INVITATION_ACCEPT', 'INVITATION', ?, ?, ?)
  `).bind(generateId('aud'), invitation.unit_id, acceptingUserId, invitation.id, JSON.stringify({ roleCode: invitation.role_code }), invitation.organization_id).run();

  db.prepare(`
    INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
    VALUES (?, ?, ?, 'MEMBERSHIP_CREATE', 'MEMBERSHIP', ?, ?, ?)
  `).bind(generateId('aud'), invitation.unit_id, acceptingUserId, membershipId, JSON.stringify({ roleCode: invitation.role_code, viaInvitation: true }), invitation.organization_id).run();

  return { membershipId, unitId: invitation.unit_id, roleCode: invitation.role_code, alreadyMember: false };
}

/**
 * Cabut undangan (oleh pengundang atau OWNER unit).
 */
export async function revokeInvitation({ db, invitationId, revokerUserId }) {
  const nowIso = new Date().toISOString();

  const invitation = db.prepare(`
    SELECT i.*, u.organization_id
    FROM unit_invitations i
    JOIN organization_units u ON u.id = i.unit_id
    WHERE i.id = ?
  `).bind(invitationId).first();

  if (!invitation) throw new Error('Undangan tidak ditemukan');
  if (invitation.status !== 'PENDING') throw new Error(`Undangan sudah ${invitation.status.toLowerCase()}`);

  db.prepare(`
    UPDATE unit_invitations SET status = 'REVOKED', revoked_at = ?, updated_at = ? WHERE id = ?
  `).bind(nowIso, nowIso, invitationId).run();

  db.prepare(`
    INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
    VALUES (?, ?, ?, 'INVITATION_REVOKE', 'INVITATION', ?, ?, ?)
  `).bind(generateId('aud'), invitation.unit_id, revokerUserId, invitationId, JSON.stringify({ email: invitation.email_normalized, roleCode: invitation.role_id }), invitation.organization_id).run();

  return { success: true };
}

/**
 * Daftar undangan untuk unit (hanya yang berizin member:view).
 */
export async function listInvitations({ db, unitId, status }) {
  let sql = `
    SELECT i.id, i.unit_id, i.organization_id, i.role_id, r.code AS role_code,
           i.email_normalized, i.status, i.invited_by_user_id, i.accepted_by_user_id,
           i.expires_at, i.accepted_at, i.revoked_at, i.created_at, i.updated_at,
           u.full_name AS inviter_name
    FROM unit_invitations i
    JOIN roles r ON r.id = i.role_id
    LEFT JOIN users u ON u.id = i.invited_by_user_id
    WHERE i.unit_id = ?
  `;
  const params = [unitId];
  if (status) {
    sql += ` AND i.status = ?`;
    params.push(status);
  }
  sql += ` ORDER BY i.created_at DESC`;
  return db.prepare(sql).bind(...params).all().results || [];
}

/**
 * Daftar anggota unit (hanya yang berizin member:view).
 * Mengembalikan field minim: id, userId, fullName, roleCode, roleName, status, joinedAt.
 *
 * `removeMember()` tidak menghapus baris, hanya menandainya RESIGNED (jejak
 * audit tetap utuh). Anggota yang sudah dicabut karena itu TIDAK ikut
 * ditampilkan: kalau ikut, panel seolah-olah gagal mencabut dan pengelola bisa
 * mencoba mencabut orang yang sama berulang kali. Baris RESIGNED tetap ada di
 * basis data dan akan dipakai lagi bila orang itu diundang kembali.
 */
export async function listMembers({ db, unitId }) {
  return db.prepare(`
    SELECT m.id, m.user_id AS userId, u.full_name AS fullName, r.code AS roleCode, r.name AS roleName,
           m.status, m.created_at AS joinedAt
    FROM memberships m
    JOIN users u ON u.id = m.user_id
    JOIN roles r ON r.id = m.role_id
    WHERE m.unit_id = ? AND m.status <> 'RESIGNED'
    ORDER BY
      CASE r.code WHEN 'OWNER' THEN 1 WHEN 'KETUA' THEN 2 WHEN 'PENGURUS' THEN 3
           WHEN 'BENDAHARA' THEN 4 WHEN 'SEKRETARIS' THEN 5 WHEN 'AUDITOR' THEN 6
           WHEN 'GURU_USTAZ' THEN 7 WHEN 'WALI' THEN 8 WHEN 'ANGGOTA' THEN 9 ELSE 10 END,
      m.created_at
  `).bind(unitId).all().results || [];
}

/**
 * Ubah role anggota (hanya OWNER, role:assign).
 * Tidak boleh mengubah role OWNER atau memberikan role platform.
 */
export async function changeMemberRole({ db, unitId, membershipId, newRoleCode, actorUserId }) {
  // Validasi role baru: harus role unit, bukan platform, dan bukan OWNER
  const allowedRoleCodes = INVITABLE_ROLE_CODES; // sama dengan role yang bisa diundang
  if (!allowedRoleCodes.includes(newRoleCode)) {
    throw new Error(`Role ${newRoleCode} tidak valid atau tidak diizinkan`);
  }

  const membership = db.prepare(`
    SELECT m.*, r.code AS current_role_code, u.organization_id
    FROM memberships m
    JOIN roles r ON r.id = m.role_id
    JOIN organization_units u ON u.id = m.unit_id
    WHERE m.id = ? AND m.unit_id = ?
  `).bind(membershipId, unitId).first();

  if (!membership) throw new Error('Keanggotaan tidak ditemukan');

  if (membership.current_role_code === 'OWNER') {
    throw new Error('Role OWNER tidak dapat diubah lewat endpoint ini (perlu serah terima)');
  }

  if (membership.current_role_code === newRoleCode) {
    return { success: true, unchanged: true };
  }

  const newRole = db.prepare('SELECT id FROM roles WHERE code = ?').bind(newRoleCode).first();
  if (!newRole) throw new Error(`Role ${newRoleCode} tidak ditemukan`);

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE memberships SET role_id = ?, updated_at = ? WHERE id = ?
  `).bind(newRole.id, nowIso, membershipId).run();

  db.prepare(`
    INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
    VALUES (?, ?, ?, 'ROLE_CHANGE', 'MEMBERSHIP', ?, ?, ?)
  `).bind(generateId('aud'), unitId, actorUserId, membershipId, JSON.stringify({ fromRole: membership.current_role_code, toRole: newRoleCode }), membership.organization_id).run();

  return { success: true, fromRole: membership.current_role_code, toRole: newRoleCode };
}

/**
 * Cabut membership dari satu unit (hanya pemegang member:remove).
 *
 * Perilaku yang disengaja:
 *  - Baris membership ditandai `RESIGNED`, TIDAK dihapus. Riwayat transaksi,
 *    kegiatan, dan audit yang menunjuk keanggotaan ini tetap utuh.
 *  - Sesi pengguna TIDAK dicabut. Keputusan ini diambil karena setiap request
 *    yang menyentuh unit sudah memeriksa keanggotaan terkini di basis data
 *    (tanpa cache), jadi pencabutan langsung berlaku pada request berikutnya.
 *    Mencabut semua sesi berarti mengeluarkan orang itu juga dari unit dan
 *    organisasi lain yang masih sah — hukuman yang jauh lebih besar daripada
 *    kehilangan satu unit. Pencabutan sesi global tetap ada untuk alasan
 *    keamanan akun (ganti kata sandi, akun dinonaktifkan), bukan untuk
 *    perubahan keanggotaan.
 *  - OWNER terakhir tidak dapat dicabut tanpa serah terima kepemilikan.
 *  - Setiap pencabutan dicatat ke `audit_logs` beserta `organization_id`.
 */
export async function removeMember({ db, unitId, membershipId, actorUserId }) {
  const membership = db.prepare(`
    SELECT m.*, r.code AS role_code, u.organization_id
    FROM memberships m
    JOIN roles r ON r.id = m.role_id
    JOIN organization_units u ON u.id = m.unit_id
    WHERE m.id = ? AND m.unit_id = ?
  `).bind(membershipId, unitId).first();

  if (!membership) throw new Error('Keanggotaan tidak ditemukan');

  if (membership.role_code === 'OWNER') {
    // Cek apakah ini OWNER terakhir di unit ini
    const otherOwners = db.prepare(`
      SELECT COUNT(*) AS c FROM memberships m
      JOIN roles r ON r.id = m.role_id
      WHERE m.unit_id = ? AND r.code = 'OWNER' AND m.status = 'ACTIVE' AND m.id != ?
    `).bind(unitId, membershipId).first();
    if (Number(otherOwners.c) === 0) {
      throw new Error('Tidak dapat mencabut OWNER terakhir tanpa proses serah terima kepemilikan');
    }
  }

  const nowIso = new Date().toISOString();
  const diubah = db.prepare(`
    UPDATE memberships SET status = 'RESIGNED', updated_at = ?
    WHERE id = ? AND status = 'ACTIVE'
  `).bind(nowIso, membershipId).run();

  // Penjaga balapan: kalau dua pemanggil mencabut bersamaan, hanya satu yang
  // benar-benar mengubah. Yang kedua diberi tahu alih-alih diam-diam "sukses".
  const perubahan = diubah && diubah.meta ? Number(diubah.meta.changes || 0) : 1;
  if (perubahan === 0) {
    return { success: true, unchanged: true, status: 'RESIGNED' };
  }

  // Sesi TIDAK dicabut di sini: lihat catatan di atas fungsi. Akses ke unit ini
  // berhenti karena pemeriksaan keanggotaan per request, bukan karena token mati.

  db.prepare(`
    INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
    VALUES (?, ?, ?, 'MEMBERSHIP_REMOVE', 'MEMBERSHIP', ?, ?, ?)
  `).bind(
    generateId('aud'),
    unitId,
    actorUserId,
    membershipId,
    JSON.stringify({
      action: 'RESIGNED',
      targetUserId: membership.user_id,
      targetRole: membership.role_code,
      previousStatus: membership.status,
      // Dicatat supaya jelas di jejak audit bahwa ini bukan penghapusan data
      // dan bukan pencabutan sesi.
      rowDeleted: false,
      sessionsRevoked: 0
    }),
    membership.organization_id
  ).run();

  return { success: true, unchanged: false, status: 'RESIGNED' };
}

/**
 * Cek apakah user berhak mengelola anggota di unit (member:invite / member:remove / role:assign).
 */
export async function canManageMembers({ db, rbacService, userId, unitId, permission }) {
  // Satu-satunya sumber kebenaran adalah izin yang terdaftar di
  // `role_permissions` (seed migrasi 0001). Dulu ada jalan pintas berdasarkan
  // nama peran (OWNER/KETUA) sebagai "fallback kompatibilitas"; jalan pintas itu
  // dihapus karena membuat pemeriksaan ini lebih longgar daripada RBAC: izin
  // yang dicabut dari sebuah peran tetap lolos, dan cabang `member:view`
  // mengembalikan true untuk SEMUA anggota unit padahal seed hanya memberikannya
  // ke OWNER, KETUA, dan BENDAHARA.
  return rbacService.hasPermission(userId, unitId, permission);
}

/**
 * Apakah pengguna ini anggota AKTIF unit tersebut (peran apa pun)?
 *
 * Catatan penting: endpoint anggota SENGAJA tidak memakai ini sebagai gerbang
 * 404, karena uji integrasi menuntut 403 yang jujur ("tidak berwenang") ketika
 * pengguna dari organisasi lain mencoba mengundang ke unit yang bukan miliknya.
 * Jangan ubah jawaban itu menjadi 404 tanpa mengubah uji dan kontrak API.
 */
export async function isActiveUnitMember({ rbacService, userId, unitId }) {
  const perms = await rbacService.getUserPermissions(userId, unitId);
  return Boolean(perms && perms.roles.length > 0);
}
