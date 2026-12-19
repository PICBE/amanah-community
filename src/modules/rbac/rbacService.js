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

  /**
   * Daftar organisasi tempat pengguna punya keanggotaan AKTIF (paling sedikit
   * satu unit).
   *
   * Berbeda dari `/api/orgs` yang menurunkan daftarnya dari unit, fungsi ini
   * adalah sumber data untuk pemilih konteks: setiap baris membawa jumlah unit
   * dan nama unit yang sah, sehingga frontend tidak perlu menebak. Hanya
   * `memberships.status = 'ACTIVE'` yang dihitung, jadi anggota yang sudah
   * RESIGNED tidak lagi melihat organisasi itu setelah muat ulang.
   */
  async listUserOrganizations(userId) {
    if (!userId) return [];
    const rows = this.db.prepare(`
      SELECT o.id AS organization_id, o.code AS organization_code, o.name AS organization_name,
             u.id AS unit_id, u.code AS unit_code, u.name AS unit_name, u.institution_type,
             r.code AS role_code
      FROM memberships m
      JOIN organization_units u ON u.id = m.unit_id
      JOIN organizations o ON o.id = u.organization_id
      JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ? AND m.status = 'ACTIVE'
      ORDER BY o.name ASC, u.name ASC
    `).bind(userId).all().results;

    const byOrg = new Map();
    for (const row of rows || []) {
      if (!byOrg.has(row.organization_id)) {
        byOrg.set(row.organization_id, {
          organization_id: row.organization_id,
          organization_code: row.organization_code,
          organization_name: row.organization_name,
          units: []
        });
      }
      const org = byOrg.get(row.organization_id);
      // Satu pengguna bisa punya dua peran di unit yang sama; unit cukup sekali.
      if (!org.units.some((u) => u.unit_id === row.unit_id)) {
        org.units.push({
          unit_id: row.unit_id,
          unit_code: row.unit_code,
          unit_name: row.unit_name,
          institution_type: row.institution_type,
          role_code: row.role_code
        });
      }
    }

    return Array.from(byOrg.values()).map((org) => ({
      ...org,
      unitCount: org.units.length
    }));
  }

  /**
   * Tentukan konteks (organisasi + unit) yang sah untuk pengguna.
   *
   * Aturan — dan ini yang membuat `organization_id`/`unit_id` dari browser
   * tidak pernah menjadi bukti izin:
   *   1. Konteks SELALU dibangun ulang dari database pada setiap permintaan.
   *      Daftar `organizations` dari klien hanya dipakai sebagai *preferensi*:
   *      nilai yang tidak ada di daftar sah diabaikan, bukan dipercaya.
   *   2. `unit_id` yang disebut harus unit yang benar-benar diikuti pengguna
   *      dengan keanggotaan AKTIF, dan (bila `organization_id` juga disebut)
   *      harus berada di bawah organisasi itu.
   *   3. Tidak ada tebakan: bila unit yang
   *      diminta tidak sah, hasilnya `{ organizationId: null, unitId: null }`.
   *      Pemanggil tidak boleh menebak "organisasi pertama" darinya.
   *
   * @returns {Promise<{organizationId: string|null, unitId: string|null,
   *   organization: object|null, unit: object|null, organizations: object[],
   *   memberships: object[]}>}
   */
  async resolveContext(userId, { organizationId, unitId } = {}) {
    const organizations = await this.listUserOrganizations(userId);
    const memberships = await this.listUserUnits(userId);

    const wantedOrg = typeof organizationId === 'string' ? organizationId.trim() : null;
    const wantedUnit = typeof unitId === 'string' ? unitId.trim() : null;

    let org = null;
    if (wantedOrg) org = organizations.find((o) => o.organization_id === wantedOrg) || null;

    let unit = null;
    if (wantedUnit) {
      unit = memberships.find((u) => u.unit_id === wantedUnit) || null;
      // Unit sah tetapi berada di organisasi lain dari yang diminta: kombinasi
      // itu tidak pernah berlaku, jadi seluruh konteks ditolak.
      if (unit && org && unit.organization_id !== org.organization_id) unit = null;
      if (!unit) org = null;
    }

    // Organisasi saja (tanpa unit): organisasi yang sah membawa unit-unitnya,
    // dan unit pertama yang sah dipakai sebagai konteks unit bawaan.
    if (org && !unit) {
      const firstUnit = org.units[0] || null;
      unit = firstUnit ? memberships.find((u) => u.unit_id === firstUnit.unit_id) || null : null;
    }

    // Unit saja: organisasinya diturunkan dari unit itu.
    if (unit && !org) {
      org = organizations.find((o) => o.organization_id === unit.organization_id) || null;
    }

    return {
      organizationId: org?.organization_id || null,
      unitId: unit?.unit_id || null,
      organization: org || null,
      unit: unit || null,
      organizations,
      memberships
    };
  }

  /**
   * Apakah pengguna masih anggota AKTIF unit ini?
   *
   * Dipakai endpoint yang menerima `unit_id` dari klien. Jawabannya selalu dari
   * database, bukan dari token: perubahan keanggotaan (mis. RESIGNED) langsung
   * berlaku pada permintaan berikutnya tanpa menunggu sesi kedaluwarsa.
   */
  async isActiveUnitMember(userId, unitId) {
    if (!userId || !unitId) return false;
    const row = this.db
      .prepare(`SELECT id FROM memberships WHERE user_id = ? AND unit_id = ? AND status = 'ACTIVE'`)
      .bind(userId, unitId)
      .first();
    return Boolean(row);
  }

  /**
   * Catat peristiwa audit ke `audit_logs`.
   *
   * `organization_id` TIDAK pernah diambil dari body permintaan. Urutannya:
   *   1. bila ada `unitId`, organisasinya dibaca dari relasi
   *      `organization_units.organization_id` — unit yang dimaksud sudah
   *      diverifikasi server sebelum fungsi ini dipanggil;
   *   2. bila tidak ada unit, `organizationId` eksplisit hanya dipakai kalau
   *      organisasi itu benar-benar ada di tabel `organizations`;
   *   3. selain itu `null` — peristiwa platform tidak dipaksa masuk ke
   *      organisasi mana pun, dan tidak ada tebakan "organisasi pertama".
   *
   * Fungsi ini sinkron dan tetap dipanggil tanpa `await` di beberapa tempat.
   */
  recordAudit({ unitId, organizationId, actorUserId, action, targetType, targetId, diff }) {
    const auditId = generateId('adt');
    const resolvedOrganizationId = this.resolveAuditOrganizationId({ unitId, organizationId });
    this.db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      auditId,
      unitId || null,
      actorUserId || null,
      action,
      targetType,
      targetId,
      diff ? JSON.stringify(diff) : null,
      resolvedOrganizationId
    ).run();
  }

  /**
   * Tentukan organisasi sebuah baris audit. Lihat `recordAudit()`.
   * Mengembalikan `null` bila konteksnya memang tidak menyebut organisasi.
   */
  resolveAuditOrganizationId({ unitId, organizationId } = {}) {
    if (unitId) {
      const unit = this.db
        .prepare('SELECT organization_id FROM organization_units WHERE id = ?')
        .bind(unitId)
        .first();
      return unit?.organization_id || null;
    }
    if (!organizationId) return null;
    const org = this.db
      .prepare('SELECT id FROM organizations WHERE id = ?')
      .bind(organizationId)
      .first();
    return org?.id || null;
  }
}
