import { generateId } from '../../core/crypto.js';
import { RbacService } from '../rbac/rbacService.js';

/**
 * Pengelolaan organisasi (ADR 0002 Fase 5).
 *
 * Yang dilayani di sini HANYA tiga hal yang dijanjikan ADR 0002 §6 Fase 5:
 *
 *   1. ringkasan organisasi yang dikelola pengguna (`GET /api/organization/me`);
 *   2. daftar anggota + pengelola satu organisasi (`GET /api/organization/members`);
 *   3. pemberian / pencabutan peran pengelola organisasi
 *      (`POST` / `DELETE /api/organization/roles`, audit `ORG_ROLE_ASSIGN`).
 *
 * Aturan yang dijaga di sini dan TIDAK boleh dilonggarkan tanpa mengubah ADR:
 *
 *   - Wewenang tingkat organisasi dibaca dari `organization_memberships` saja
 *     lewat `RbacService.getOrganizationPermissions()`. Menjadi OWNER/KETUA di
 *     satu unit tidak memberi wewenang apa pun di sini — itu justru lubang yang
 *     ditutup Fase 2.
 *   - `organizationId` selalu datang dari pemanggil yang sudah memverifikasinya
 *     (`resolveContext()` di worker), tidak pernah dipercaya dari body.
 *   - Peran yang boleh diberikan lewat endpoint hanya peran ber-scope
 *     `ORGANIZATION` yang tercatat di tabel `roles`. Peran unit tidak bisa
 *     diberikan di sini: itu akan memindahkan keanggotaan unit tanpa audit unit
 *     yang sesuai.
 *   - Organisasi tidak boleh ditinggalkan tanpa satu pun ORG_OWNER `ACTIVE`.
 *     Ini risiko yang diperingatkan ADR 0002 §8: tanpa pemilik, tidak ada yang
 *     bisa menyiarkan pengumuman, membuat unit, atau mencadangkan data.
 */
export class OrganizationService {
  constructor(db) {
    this.db = db;
    this.rbac = new RbacService(db);
  }

  /* ------------------------------------------------------------ bantuan */

  static roleOrgOwner() {
    return 'ORG_OWNER';
  }

  /**
   * Apakah peran dengan kode ini benar-benar peran organisasi?
   * Peran unit (`scope = 'UNIT'`) ditolak walaupun kodenya dikenal.
   */
  findOrganizationRole(roleCode) {
    if (!roleCode || typeof roleCode !== 'string') return null;
    const row = this.db
      .prepare(
        `SELECT id, code, name, scope FROM roles
         WHERE code = ? AND scope = 'ORGANIZATION'`
      )
      .bind(roleCode.trim().toUpperCase())
      .first();
    return row || null;
  }

  /**
   * Daftar peran yang boleh dipakai endpoint peran organisasi.
   * Dipakai juga oleh frontend (lewat endpoint) supaya pilihannya tidak ditebak.
   */
  listAssignableOrganizationRoles() {
    return this.db
      .prepare(
        `SELECT code, name FROM roles
         WHERE scope = 'ORGANIZATION'
         ORDER BY CASE code WHEN 'ORG_OWNER' THEN 1 ELSE 2 END, code ASC`
      )
      .all().results || [];
  }

  /**
   * Organisasi yang boleh dilihat/diubah pengguna. Organisasi yang dipilih
   * pemanggil harus ada di daftar ini, kalau tidak permintaannya ditolak.
   * Melempar 403 (bukan 404) karena organisasinya memang tidak rahasia bagi
   * orang dalam aplikasi; yang salah adalah wewenangnya.
   */
  async requireManagedOrganization(userId, organizationId) {
    if (!organizationId) {
      const err = new Error('organizationId wajib diisi');
      err.status = 400;
      throw err;
    }
    const access = await this.rbac.getOrganizationPermissions(userId, organizationId);
    if (!access || !access.permissions || access.permissions.length === 0) {
      const err = new Error('Anda tidak memiliki wewenang atas organisasi ini');
      err.status = 403;
      throw err;
    }
    const org = this.db
      .prepare('SELECT id, code, name, legal_type, description, is_active FROM organizations WHERE id = ?')
      .bind(organizationId)
      .first();
    if (!org) {
      const err = new Error('Organisasi tidak ditemukan');
      err.status = 404;
      throw err;
    }
    return { org, access };
  }

  requirePermission(access, code) {
    if (!access.permissions.includes(code)) {
      const err = new Error('Izin Anda tidak mencakup tindakan ini');
      err.status = 403;
      throw err;
    }
  }

  /**
   * Hitung pengelola ACTIVE sebuah organisasi. Dipakai sebagai penjaga
   * "jangan sampai kosong" sebelum pencabutan.
   */
  countActiveOwners(organizationId) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM organization_memberships om
         JOIN roles r ON r.id = om.role_id
         JOIN users u ON u.id = om.user_id
         WHERE om.organization_id = ? AND om.status = 'ACTIVE'
           AND r.code = 'ORG_OWNER' AND u.is_active = 1`
      )
      .bind(organizationId)
      .first();
    return row?.total || 0;
  }

  /* ------------------------------------------------------- endpoint baca */

  /**
   * Ringkasan satu organisasi: data dasar, peran pengguna di tingkat
   * organisasi, unit-unitnya, dan pengelolanya.
   *
   * `organizationsManaged` sengaja ikut dikirim: `/api/auth/me` menyebutkan
   * kebutuhan ini di ADR 0002 §7 dan frontend memakainya untuk memutuskan
   * apakah panel pengelola ditampilkan.
   */
  async getOrganizationSummary(userId, organizationId) {
    const { org, access } = await this.requireManagedOrganization(userId, organizationId);
    this.requirePermission(access, 'organization:member:view');

    const units = this.db
      .prepare(
        `SELECT id, code, name, institution_type, parent_unit_id
         FROM organization_units
         WHERE organization_id = ?
         ORDER BY name ASC`
      )
      .bind(organizationId)
      .all().results || [];

    // Jumlah anggota aktif per unit. Satu query untuk semua unit organisasi
    // (bukan satu query per unit) supaya daftar unit tetap murah walau
    // organisasinya punya puluhan unit.
    const unitCounts = new Map();
    const memberRows = this.db
      .prepare(
        `SELECT ou.id AS unit_id, COUNT(m.id) AS total
         FROM organization_units ou
         LEFT JOIN memberships m ON m.unit_id = ou.id AND m.status = 'ACTIVE'
         WHERE ou.organization_id = ?
         GROUP BY ou.id`
      )
      .bind(organizationId)
      .all().results;
    for (const row of memberRows || []) {
      unitCounts.set(row.unit_id, row.total);
    }

    const managers = await this.listOrganizationMembers(userId, organizationId, { managersOnly: true });

    return {
      organization: org,
      roles: access.roles,
      permissions: access.permissions,
      units: units.map((u) => ({ ...u, memberCount: unitCounts.get(u.id) || 0 })),
      managers: managers.members,
      assignableRoles: this.listAssignableOrganizationRoles(),
      activeOwnerCount: this.countActiveOwners(organizationId)
    };
  }

  /**
   * Daftar anggota organisasi: semua orang yang punya keanggotaan unit AKTIF
   * di organisasi ini, PLUS pengelola organisasi yang bukan anggota unit mana
   * pun. Yang kedua mudah terlewat (ADR 0002 §8): pengelola tanpa unit justru
   * pemegang wewenang backup dan siaran.
   *
   * Hasilnya datar per baris keanggotaan; pengelompokan per orang dilakukan di
   * sini supaya frontend tidak perlu menggabungkan baris sendiri.
   */
  async listOrganizationMembers(userId, organizationId, { managersOnly = false } = {}) {
    const { access } = await this.requireManagedOrganization(userId, organizationId);
    if (!managersOnly) this.requirePermission(access, 'organization:member:view');

    const orgMemberships = this.db
      .prepare(
        `SELECT om.id AS membership_id, om.user_id, om.role_id, om.status,
                om.created_at, r.code AS role_code, r.name AS role_name,
                u.full_name, u.email, u.phone, u.is_active
         FROM organization_memberships om
         JOIN roles r ON r.id = om.role_id
         JOIN users u ON u.id = om.user_id
         WHERE om.organization_id = ? AND om.status <> 'RESIGNED'`
      )
      .bind(organizationId)
      .all().results || [];

    const unitMemberships = this.db
      .prepare(
        `SELECT m.id AS membership_id, m.user_id, m.status, m.created_at,
                r.code AS role_code, r.name AS role_name,
                u.full_name, u.email, u.phone, u.is_active,
                ou.id AS unit_id, ou.name AS unit_name
         FROM memberships m
         JOIN organization_units ou ON ou.id = m.unit_id
         JOIN roles r ON r.id = m.role_id
         JOIN users u ON u.id = m.user_id
         WHERE ou.organization_id = ? AND m.status = 'ACTIVE'`
      )
      .bind(organizationId)
      .all().results || [];

    const byUser = new Map();
    const ensure = (row) => {
      if (!byUser.has(row.user_id)) {
        byUser.set(row.user_id, {
          userId: row.user_id,
          fullName: row.full_name,
          email: row.email || null,
          phone: row.phone || null,
          isActive: Boolean(row.is_active),
          organizationRoles: [],
          units: []
        });
      }
      return byUser.get(row.user_id);
    };

    for (const row of orgMemberships) {
      const entry = ensure(row);
      entry.organizationRoles.push({
        membershipId: row.membership_id,
        roleCode: row.role_code,
        roleName: row.role_name,
        status: row.status
      });
    }

    if (!managersOnly) {
      for (const row of unitMemberships) {
        const entry = ensure(row);
        entry.units.push({
          membershipId: row.membership_id,
          unitId: row.unit_id,
          unitName: row.unit_name,
          roleCode: row.role_code,
          roleName: row.role_name
        });
      }
    }

    // Pengelola lebih dulu, lalu anggota unit saja menurut nama.
    const members = Array.from(byUser.values()).sort((a, b) => {
      const aManager = a.organizationRoles.length > 0 ? 0 : 1;
      const bManager = b.organizationRoles.length > 0 ? 0 : 1;
      if (aManager !== bManager) return aManager - bManager;
      return String(a.fullName || '').localeCompare(String(b.fullName || ''), 'id');
    });

    return {
      members,
      assignableRoles: this.listAssignableOrganizationRoles(),
      activeOwnerCount: this.countActiveOwners(organizationId),
      canAssignRoles: access.permissions.includes('organization:role:assign')
    };
  }

  /* ---------------------------------------------------- endpoint tulis */

  /**
   * Berikan peran organisasi kepada seorang pengguna.
   *
   * - pengguna harus sudah terdaftar (dicari lewat email atau userId);
   * - baris `organization_memberships` yang sudah ada dihidupkan lagi (status
   *   ACTIVE) alih-alih membuat duplikat — ada UNIQUE (user, org, role);
   * - audit `ORG_ROLE_ASSIGN` menyimpan peran lama/baru tanpa data rahasia.
   */
  async assignOrganizationRole({ actorUserId, organizationId, roleCode, targetUserId, email }) {
    const { access } = await this.requireManagedOrganization(actorUserId, organizationId);
    this.requirePermission(access, 'organization:role:assign');

    const role = this.findOrganizationRole(roleCode);
    if (!role) {
      const err = new Error('Peran organisasi tidak dikenal');
      err.status = 400;
      throw err;
    }

    const target = this.findTargetUser({ targetUserId, email });
    if (!target) {
      const err = new Error('Pengguna tidak ditemukan. Minta orang tersebut mendaftar lebih dulu.');
      err.status = 404;
      throw err;
    }
    if (!target.is_active) {
      const err = new Error('Akun pengguna tersebut tidak aktif');
      err.status = 400;
      throw err;
    }

    const existing = this.db
      .prepare(
        `SELECT id, role_id, status FROM organization_memberships
         WHERE user_id = ? AND organization_id = ? AND role_id = ?`
      )
      .bind(target.id, organizationId, role.id)
      .first();

    let membershipId;
    let status;
    if (existing) {
      membershipId = existing.id;
      status = 'EXISTS';
      if (existing.status !== 'ACTIVE') {
        this.db
          .prepare(
            `UPDATE organization_memberships
             SET status = 'ACTIVE', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`
          )
          .bind(membershipId)
          .run();
        status = 'REACTIVATED';
      }
    } else {
      membershipId = generateId('omem');
      this.db
        .prepare(
          `INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
           VALUES (?, ?, ?, ?, 'ACTIVE')`
        )
        .bind(membershipId, target.id, organizationId, role.id)
        .run();
      status = 'CREATED';
    }

    if (status !== 'EXISTS') {
      this.rbac.recordAudit({
        organizationId,
        actorUserId,
        action: 'ORG_ROLE_ASSIGN',
        targetType: 'ORGANIZATION_MEMBERSHIP',
        targetId: membershipId,
        diff: { userId: target.id, roleCode: role.code, status }
      });
    }

    return {
      membershipId,
      status,
      roleCode: role.code,
      userId: target.id,
      activeOwnerCount: this.countActiveOwners(organizationId)
    };
  }

  /**
   * Cabut peran organisasi. Peran yang dimaksud dihapus (barisnya) supaya
   * pemberian ulang tercatat sebagai peristiwa baru, kecuali bila pengguna
   * tidak memegangnya — itu 404 yang jelas, bukan sukses palsu.
   *
   * Penjaga terakhir ADR 0002 §8: organisasi tidak boleh kehilangan ORG_OWNER
   * terakhirnya. Pesannya menyebut jalan keluarnya (berikan dulu ke orang lain)
   * karena 409 yang hanya bilang "ditolak" membuat pemilik terkunci.
   */
  async revokeOrganizationRole({ actorUserId, organizationId, roleCode, targetUserId, email }) {
    const { access } = await this.requireManagedOrganization(actorUserId, organizationId);
    this.requirePermission(access, 'organization:role:assign');

    const role = this.findOrganizationRole(roleCode);
    if (!role) {
      const err = new Error('Peran organisasi tidak dikenal');
      err.status = 400;
      throw err;
    }

    const target = this.findTargetUser({ targetUserId, email });
    if (!target) {
      const err = new Error('Pengguna tidak ditemukan');
      err.status = 404;
      throw err;
    }

    const existing = this.db
      .prepare(
        `SELECT id, status FROM organization_memberships
         WHERE user_id = ? AND organization_id = ? AND role_id = ?`
      )
      .bind(target.id, organizationId, role.id)
      .first();

    if (!existing || existing.status === 'RESIGNED') {
      const err = new Error('Pengguna tersebut tidak memegang peran itu di organisasi ini');
      err.status = 404;
      throw err;
    }

    if (role.code === 'ORG_OWNER' && existing.status === 'ACTIVE') {
      // Yang dihitung hanya pemilik lain; mencabut pemilik terakhir ditolak
      // walaupun pelakunya sedang mencabut perannya sendiri.
      const others = this.db
        .prepare(
          `SELECT COUNT(*) AS total
           FROM organization_memberships om
           JOIN roles r ON r.id = om.role_id
           JOIN users u ON u.id = om.user_id
           WHERE om.organization_id = ? AND om.status = 'ACTIVE'
             AND r.code = 'ORG_OWNER' AND u.is_active = 1
             AND om.user_id <> ?`
        )
        .bind(organizationId, target.id)
        .first();
      if (!others || others.total === 0) {
        const err = new Error(
          'Peran ini tidak bisa dicabut: organisasi harus punya setidaknya satu pengelola (ORG_OWNER). ' +
            'Berikan peran itu kepada orang lain lebih dulu.'
        );
        err.status = 409;
        throw err;
      }
    }

    this.db
      .prepare('DELETE FROM organization_memberships WHERE id = ?')
      .bind(existing.id)
      .run();

    this.rbac.recordAudit({
      organizationId,
      actorUserId,
      action: 'ORG_ROLE_ASSIGN',
      targetType: 'ORGANIZATION_MEMBERSHIP',
      targetId: existing.id,
      diff: { userId: target.id, roleCode: role.code, status: 'REVOKED' }
    });

    return {
      membershipId: existing.id,
      status: 'REVOKED',
      roleCode: role.code,
      userId: target.id,
      activeOwnerCount: this.countActiveOwners(organizationId)
    };
  }

  /**
   * Cari pengguna sasaran lewat `userId` atau `email`. Email dicocokkan tanpa
   * membedakan huruf besar/kecil; tidak ada pencarian samar, supaya salah ketik
   * tidak diam-diam memberikan wewenang kepada orang lain.
   */
  findTargetUser({ targetUserId, email }) {
    if (targetUserId) {
      return this.db
        .prepare('SELECT id, email, full_name, is_active FROM users WHERE id = ?')
        .bind(targetUserId)
        .first();
    }
    if (email && typeof email === 'string' && email.includes('@')) {
      return this.db
        .prepare('SELECT id, email, full_name, is_active FROM users WHERE lower(email) = lower(?)')
        .bind(email.trim())
        .first();
    }
    return null;
  }
}
