import { generateId } from '../../core/crypto.js';

export const INSTITUTION_TYPES = [
  'MASJID', 'MUSHOLA', 'TPQ', 'TPA', 'LPQ_OTHER',
  'MADRASAH_FORMAL_MI', 'MADRASAH_FORMAL_MTS', 'MADRASAH_FORMAL_MA',
  'MADRASAH_DINIYAH_ULA', 'MADRASAH_DINIYAH_WUSTHA', 'MADRASAH_DINIYAH_ULYA',
  'PESANTREN', 'COMMUNITY', 'RT_RW', 'SOCIAL_ORGANIZATION', 'OTHER'
];

export class OrgService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Membuat organisasi induk baru (Yayasan/Induk)
   */
  async createOrganization({ code, name, legalType, description, createdByUserId }) {
    if (!code || !name) {
      throw new Error('Kode dan nama organisasi wajib diisi');
    }
    const cleanCode = code.trim().toUpperCase();

    const existing = this.db.prepare('SELECT id FROM organizations WHERE code = ?').bind(cleanCode).first();
    if (existing) {
      throw new Error(`Organisasi dengan kode ${cleanCode} sudah ada`);
    }

    const orgId = generateId('org');
    const statements = [
      this.db.prepare(`
        INSERT INTO organizations (id, code, name, legal_type, description, created_by_user_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(orgId, cleanCode, name.trim(), legalType || null, description || null, createdByUserId)
    ];

    // ADR 0002 Fase 2: wewenang tingkat organisasi hanya dibaca dari
    // `organization_memberships`. Tanpa baris ini, organisasi yang dibuat
    // SETELAH migrasi 0010 lahir tanpa pengelola — pembuatnya sendiri tidak
    // bisa menambah unit kedua karena `isBootstrap` hanya berlaku untuk unit
    // pertama. Karena itu pemberian ORG_OWNER ikut ditulis dalam transaksi yang
    // sama dengan organisasinya (satu batch), bukan dua tulisan terpisah.
    if (createdByUserId) {
      statements.push(
        this.db.prepare(`
          INSERT OR IGNORE INTO organization_memberships
            (id, user_id, organization_id, role_id, status)
          SELECT ?, ?, ?, 'role_org_owner', 'ACTIVE'
          WHERE EXISTS (SELECT 1 FROM roles WHERE id = 'role_org_owner')
        `).bind(generateId('omem'), createdByUserId, orgId)
      );
    }

    if (typeof this.db.batch === 'function') {
      this.db.batch(statements);
    } else {
      for (const statement of statements) statement.run();
    }

    return {
      id: orgId,
      code: cleanCode,
      name: name.trim(),
      legalType,
      createdByUserId
    };
  }

  /**
   * Mendaftarkan unit lembaga di bawah organisasi induk
   */
  async createUnit({ organizationId, code, name, institutionType, parentUnitId }) {
    if (!organizationId || !code || !name || !institutionType) {
      throw new Error('Semua data wajib unit harus diisi');
    }

    if (!INSTITUTION_TYPES.includes(institutionType)) {
      throw new Error(`Jenis lembaga tidak valid: ${institutionType}`);
    }

    const cleanCode = code.trim().toUpperCase();
    const org = this.db.prepare('SELECT id FROM organizations WHERE id = ?').bind(organizationId).first();
    if (!org) {
      throw new Error('Organisasi induk tidak ditemukan');
    }

    const existing = this.db.prepare(`
      SELECT id FROM organization_units WHERE organization_id = ? AND code = ?
    `).bind(organizationId, cleanCode).first();

    if (existing) {
      throw new Error(`Unit dengan kode ${cleanCode} sudah ada pada organisasi ini`);
    }

    const unitId = generateId('unt');
    this.db.prepare(`
      INSERT INTO organization_units (id, organization_id, code, name, institution_type, parent_unit_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(unitId, organizationId, cleanCode, name.trim(), institutionType, parentUnitId || null).run();

    return {
      id: unitId,
      organizationId,
      code: cleanCode,
      name: name.trim(),
      institutionType,
      parentUnitId: parentUnitId || null
    };
  }

  /**
   * Buat unit + keanggotaan awal dalam SATU transaksi.
   *
   * Dipakai endpoint `POST /api/units`. Bila pembuatan keanggotaan gagal
   * (peran tidak ada, pelanggaran FOREIGN KEY, dsb), unit ikut dibatalkan
   * sehingga tidak ada unit tanpa pemilik yang tertinggal di database.
   *
   * `initialMembership` adalah fungsi yang menerima `unitId` hasil generator dan
   * mengembalikan `{ statement, membershipId }` (lihat
   * `RbacService.prepareAssignRole()`). Service ini tidak perlu tahu soal peran.
   */
  async createUnitWithMembership({ unit, initialMembership }) {
    const { organizationId, code, name, institutionType, parentUnitId } = unit;

    if (!organizationId || !code || !name || !institutionType) {
      throw new Error('Semua data wajib unit harus diisi');
    }
    if (!INSTITUTION_TYPES.includes(institutionType)) {
      throw new Error(`Jenis lembaga tidak valid: ${institutionType}`);
    }

    const cleanCode = code.trim().toUpperCase();
    const org = this.db.prepare('SELECT id FROM organizations WHERE id = ?').bind(organizationId).first();
    if (!org) {
      const err = new Error('Organisasi induk tidak ditemukan');
      err.status = 404;
      throw err;
    }

    const existing = this.db.prepare(`
      SELECT id FROM organization_units WHERE organization_id = ? AND code = ?
    `).bind(organizationId, cleanCode).first();
    if (existing) {
      const err = new Error(`Unit dengan kode ${cleanCode} sudah ada pada organisasi ini`);
      err.status = 409;
      throw err;
    }

    const unitId = generateId('unt');
    const unitRow = {
      id: unitId,
      organizationId,
      code: cleanCode,
      name: name.trim(),
      institutionType,
      parentUnitId: parentUnitId || null
    };

    const statements = [
      this.db.prepare(`
        INSERT INTO organization_units (id, organization_id, code, name, institution_type, parent_unit_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(unitId, organizationId, cleanCode, name.trim(), institutionType, parentUnitId || null)
    ];

    // Keanggotaan awal disiapkan di sini (setelah unitId diketahui) tetapi baru
    // dijalankan di dalam transaksi yang sama dengan INSERT unit.
    let membershipId = null;
    if (typeof initialMembership === 'function') {
      const membership = initialMembership(unitId);
      if (membership?.statement) statements.push(membership.statement);
      membershipId = membership?.membershipId || null;
    }

    // Membutuhkan `batch()` (D1 asli maupun adapter di src/core/db.js). Adapter
    // lain tanpa transaksi ditolak dengan jelas daripada menulis separuh data.
    if (typeof this.db.batch !== 'function') {
      throw new Error('Database tidak mendukung transaksi batch');
    }
    this.db.batch(statements);

    return {
      unit: unitRow,
      membershipId,
      organizationCreatorUserId: org.created_by_user_id || null
    };
  }

  /**
   * Apakah organisasi ini dibuat oleh pengguna tersebut?
   * Dipakai untuk membalas dengan jelas ketika pembuat organisasi belum punya
   * akses karena keanggotaannya belum ada.
   */
  isOrganizationCreator(organizationId, userId) {
    const row = this.db
      .prepare('SELECT created_by_user_id FROM organizations WHERE id = ?')
      .bind(organizationId)
      .first();
    return Boolean(row && userId && row.created_by_user_id === userId);
  }

  /**
   * Daftar unit di bawah organisasi
   */
  async listUnitsByOrg(organizationId) {
    return this.db.prepare(`
      SELECT id, organization_id, code, name, institution_type, parent_unit_id, is_active, created_at
      FROM organization_units
      WHERE organization_id = ?
      ORDER BY name ASC
    `).bind(organizationId).all().results;
  }

  /**
   * Ambil detail satu unit
   */
  async getUnit(unitId) {
    return this.db.prepare(`
      SELECT u.id, u.organization_id, u.code, u.name, u.institution_type, u.parent_unit_id, u.is_active,
             o.name AS organization_name, o.code AS organization_code
      FROM organization_units u
      JOIN organizations o ON o.id = u.organization_id
      WHERE u.id = ?
    `).bind(unitId).first();
  }
}
