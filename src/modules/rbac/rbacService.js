import { generateId } from '../../core/crypto.js';

export class RbacService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Menambahkan pengguna ke unit dengan peran tertentu
   */
  async assignRole({ userId, unitId, roleCode, assignedByUserId }) {
    const user = this.db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
    if (!user) throw new Error('Pengguna tidak ditemukan');

    const unit = this.db.prepare('SELECT id FROM organization_units WHERE id = ?').bind(unitId).first();
    if (!unit) throw new Error('Unit lembaga tidak ditemukan');

    const role = this.db.prepare('SELECT id, code FROM roles WHERE code = ?').bind(roleCode).first();
    if (!role) throw new Error(`Peran ${roleCode} tidak valid`);

    const existing = this.db.prepare(`
      SELECT id FROM memberships WHERE user_id = ? AND unit_id = ? AND role_id = ?
    `).bind(userId, unitId, role.id).first();

    if (existing) {
      return { id: existing.id, status: 'EXISTS' };
    }

    const membershipId = generateId('mbr');
    this.db.prepare(`
      INSERT INTO memberships (id, user_id, unit_id, role_id, status)
      VALUES (?, ?, ?, ?, 'ACTIVE')
    `).bind(membershipId, userId, unitId, role.id).run();

    // Catat audit
    this.recordAudit({
      unitId,
      actorUserId: assignedByUserId,
      action: 'ROLE_ASSIGN',
      targetType: 'MEMBERSHIP',
      targetId: membershipId,
      diff: { userId, roleCode }
    });

    return { id: membershipId, status: 'CREATED', roleCode };
  }

  /**
   * Susun pernyataan keanggotaan tanpa menjalankannya.
   *
   * Dipakai alur yang harus atomik (buat unit + keanggotaan awal): pernyataan
   * dikumpulkan dulu lalu dijalankan lewat `db.batch()` sehingga tidak ada unit
   * tanpa pemilik bila salah satu langkah gagal. Mengembalikan `null` bila
   * keanggotaan itu sudah ada (tidak ada yang perlu ditulis).
   */
  prepareAssignRole({ userId, unitId, roleCode }) {
    const role = this.db.prepare('SELECT id, code FROM roles WHERE code = ?').bind(roleCode).first();
    if (!role) throw new Error(`Peran ${roleCode} tidak valid`);

    const existing = this.db.prepare(`
      SELECT id FROM memberships WHERE user_id = ? AND unit_id = ? AND role_id = ?
    `).bind(userId, unitId, role.id).first();

    if (existing) {
      return { statement: null, membershipId: existing.id, status: 'EXISTS', roleCode };
    }

    const membershipId = generateId('mbr');
    const statement = this.db.prepare(`
      INSERT INTO memberships (id, user_id, unit_id, role_id, status)
      VALUES (?, ?, ?, ?, 'ACTIVE')
    `).bind(membershipId, userId, unitId, role.id);

    return { statement, membershipId, status: 'CREATED', roleCode };
  }

  /**
   * Daftar peran + izin seorang pengguna pada SATU organisasi, digabung dari
   * seluruh unit aktif di organisasi itu.
   *
   * `getUserPermissions()` bekerja per unit; endpoint tingkat organisasi (buat
   * unit, ubah wilayah/profil unit) butuh jawaban "apakah orang ini berwenang di
   * organisasi ini". Keanggotaan hanya berlaku pada unitnya sendiri, jadi izin
   * organisasi adalah gabungan izin seluruh unit yang diikuti pengguna.
   * Mengembalikan `null` bila pengguna tidak punya keanggotaan aktif di sana.
   */
  async getOrganizationPermissions(userId, organizationId) {
    if (!userId || !organizationId) return null;

    const rows = this.db.prepare(`
      SELECT r.code AS role_code, p.code AS permission_code,
             m.unit_id AS unit_id, u.organization_id AS organization_id
      FROM memberships m
      JOIN organization_units u ON u.id = m.unit_id
      JOIN roles r ON r.id = m.role_id
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE m.user_id = ? AND m.status = 'ACTIVE' AND u.organization_id = ?
    `).bind(userId, organizationId).all().results;

    if (!rows || rows.length === 0) return null;

    const roles = new Set();
    const permissions = new Set();
    const qualifiedUnits = new Set();

    for (const row of rows) {
      if (row.role_code) roles.add(row.role_code);
      if (row.unit_id) qualifiedUnits.add(row.unit_id);
      if (row.permission_code) permissions.add(row.permission_code);
    }

    return {
      userId,
      organizationId,
      roles: Array.from(roles),
      permissions: Array.from(permissions),
      memberOfUnits: Array.from(qualifiedUnits)
    };
  }

  /**
   * Apakah pengguna punya salah satu izin pada organisasi tersebut?
   * Tidak ada jalan pintas lewat nama peran: hanya izin yang terdaftar di
   * `role_permissions` yang dihitung.
   */
  async hasOrganizationPermission(userId, organizationId, permissionCodes) {
    const wanted = Array.isArray(permissionCodes) ? permissionCodes : [permissionCodes];
    const access = await this.getOrganizationPermissions(userId, organizationId);
    if (!access) return false;
    return wanted.some((code) => access.permissions.includes(code));
  }

  /**
   * Ambil daftar peran dan izin aktif seorang pengguna pada unit tertentu
   */
  async getUserPermissions(userId, unitId) {
    // unitId null berarti "di semua unit pengguna ini" (dipakai endpoint tingkat
    // organisasi seperti backup). `m.unit_id = NULL` tidak pernah cocok di SQL,
    // jadi tanpa cabang ini daftar izin selalu kosong dan semua jadi 403.
    const rows = unitId
      ? this.db.prepare(`
          SELECT r.code AS role_code, p.code AS permission_code
          FROM memberships m
          JOIN roles r ON r.id = m.role_id
          LEFT JOIN role_permissions rp ON rp.role_id = r.id
          LEFT JOIN permissions p ON p.id = rp.permission_id
          WHERE m.user_id = ? AND m.unit_id = ? AND m.status = 'ACTIVE'
        `).bind(userId, unitId).all().results
      : this.db.prepare(`
          SELECT r.code AS role_code, p.code AS permission_code
          FROM memberships m
          JOIN roles r ON r.id = m.role_id
          LEFT JOIN role_permissions rp ON rp.role_id = r.id
          LEFT JOIN permissions p ON p.id = rp.permission_id
          WHERE m.user_id = ? AND m.status = 'ACTIVE'
        `).bind(userId).all().results;

    const roles = new Set();
    const permissions = new Set();

    for (const row of rows) {
      if (row.role_code) roles.add(row.role_code);
      if (row.permission_code) permissions.add(row.permission_code);
    }

    return {
      userId,
      unitId,
      roles: Array.from(roles),
      permissions: Array.from(permissions)
    };
  }

  /**
   * Pengecekan otorisasi apakah user punya izin tertentu di unit
   */
  async hasPermission(userId, unitId, permissionCode) {
    const { permissions } = await this.getUserPermissions(userId, unitId);
    return permissions.includes(permissionCode);
  }

  /**
   * Daftar seluruh keanggotaan unit milik seorang pengguna
   */
  async listUserUnits(userId) {
    return this.db.prepare(`
      SELECT u.id AS unit_id, u.code AS unit_code, u.name AS unit_name,
             u.institution_type, o.id AS organization_id, o.name AS organization_name,
             r.code AS role_code, r.name AS role_name,
             p.region AS unit_region
      FROM memberships m
      JOIN organization_units u ON u.id = m.unit_id
      JOIN organizations o ON o.id = u.organization_id
      JOIN roles r ON r.id = m.role_id
      LEFT JOIN institution_profiles p ON p.unit_id = u.id
      WHERE m.user_id = ? AND m.status = 'ACTIVE'
      ORDER BY u.name ASC
    `).bind(userId).all().results;
  }

  recordAudit({ unitId, actorUserId, action, targetType, targetId, diff }) {
    const auditId = generateId('adt');
    this.db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      auditId,
      unitId || null,
      actorUserId || null,
      action,
      targetType,
      targetId,
      diff ? JSON.stringify(diff) : null
    ).run();
  }
}
