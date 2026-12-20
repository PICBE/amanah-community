import { generateId } from '../../core/crypto.js';

/**
 * Pengelolaan staf platform: memberi dan mencabut peran PLATFORM_*.
 *
 * Batas yang dikunci di kelas ini (bukan di rute HTTP), supaya pemanggil baru
 * tidak bisa melewatinya:
 *
 *  1. Dua izin TERPISAH: `platform:staff:grant` dan `platform:staff:revoke`.
 *     Memegang satu tidak memberi yang lain. Keduanya harus ada di
 *     `role_permissions` untuk peran pemanggil — bukan ditebak dari nama peran.
 *  2. `confirm_email` wajib cocok dengan email TARGET. Ini step-up sederhana
 *     tanpa menyimpan apa pun: membuktikan pelaku benar-benar melihat siapa
 *     yang akan diubah, bukan salah tempel ID.
 *  3. `reason` wajib (minimal 10 karakter). Tindakan ini mengubah siapa yang
 *     bisa mengirim notifikasi ke seluruh platform, jadi harus ada alasannya.
 *  4. Tidak ada grant ke diri sendiri dan tidak ada revoke ke diri sendiri.
 *     Pengunduran diri, bila nanti dibutuhkan, harus lewat alur terpisah yang
 *     mencatat persetujuan — bukan diam-diam di endpoint ini.
 *  5. PLATFORM_OWNER terakhir tidak bisa dicabut atau diturunkan. Tanpa owner,
 *     tidak ada yang bisa memberi peran lagi (lihat docs/security/platform-staff.md).
 *  6. Mencabut peran = MENGHAPUS baris `platform_staff`. Tabel itu tidak punya
 *     kolom `is_active`; satu baris berarti satu peran aktif. Jejak historisnya
 *     ada di `platform_audit_log`.
 *  7. Audit ditulis dalam TRANSAKSI yang sama dengan perubahannya, dan untuk
 *     revoke ditulis SEBELUM delete, sehingga jejak tidak bisa hilang karena
 *     kegagalan di tengah jalan.
 *  8. Tidak ada kolom kata sandi, token, atau hash yang pernah dibaca atau
 *     dikembalikan kelas ini.
 */

/** Peran platform yang boleh diberikan lewat endpoint. Sumber: CHECK di migrasi 0004. */
export const PLATFORM_ROLE_CODES = [
  'PLATFORM_OWNER',
  'PLATFORM_SUPPORT',
  'PLATFORM_FINANCE',
  'PLATFORM_AUDITOR'
];

/** Izin terpisah untuk memberi dan mencabut peran. */
export const GRANT_PERMISSION = 'platform:staff:grant';
export const REVOKE_PERMISSION = 'platform:staff:revoke';

/** Panjang minimal alasan yang dicatat. */
export const REASON_MIN = 10;
export const REASON_MAX = 500;

/** Pemetaan kode peran platform -> id peran di tabel `roles`. */
const ROLE_IDS = {
  PLATFORM_OWNER: 'role_platform_owner',
  PLATFORM_SUPPORT: 'role_platform_support',
  PLATFORM_FINANCE: 'role_platform_finance',
  PLATFORM_AUDITOR: 'role_platform_auditor'
};

/** Galat dengan status HTTP; ditangkap handler di workers/index.js. */
function fail(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export class PlatformStaffService {
  constructor(db, { now = () => new Date().toISOString() } = {}) {
    this.db = db;
    this.now = now;
  }

  /* ---------------------------------------------------------- otorisasi */

  /** Baris platform_staff milik satu akun, atau null. */
  getStaff(userId) {
    if (!userId) return null;
    return (
      this.db
        .prepare('SELECT user_id, role_code, granted_by, created_at FROM platform_staff WHERE user_id = ?')
        .bind(userId)
        .first() || null
    );
  }

  /**
   * Apakah peran platform akun ini memegang izin tertentu?
   * Butuh DUA hal: akun itu staf platform, dan perannya tercatat memegang izin
   * tersebut di `role_permissions`. Izin dicabut cukup dengan DELETE di tabel
   * itu — tidak ada daftar peran yang ditulis ulang di kode.
   */
  hasPermission(userId, permissionCode) {
    if (!userId) return false;
    const staff = this.getStaff(userId);
    if (!staff) return false;
    const roleId = ROLE_IDS[staff.role_code];
    if (!roleId) return false;
    const row = this.db
      .prepare(
        `SELECT 1 AS ok
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role_id = ? AND p.code = ?
         LIMIT 1`
      )
      .bind(roleId, permissionCode)
      .first();
    return Boolean(row);
  }

  canGrant(userId) {
    return this.hasPermission(userId, GRANT_PERMISSION);
  }

  canRevoke(userId) {
    return this.hasPermission(userId, REVOKE_PERMISSION);
  }

  assertGrant(userId) {
    if (!this.getStaff(userId)) {
      throw fail('Hanya staf platform yang dapat memberi peran platform', 403);
    }
    if (!this.canGrant(userId)) {
      throw fail(`Izin "${GRANT_PERMISSION}" tidak dimiliki akun ini`, 403);
    }
    return this.getStaff(userId);
  }

  assertRevoke(userId) {
    if (!this.getStaff(userId)) {
      throw fail('Hanya staf platform yang dapat mencabut peran platform', 403);
    }
    if (!this.canRevoke(userId)) {
      throw fail(`Izin "${REVOKE_PERMISSION}" tidak dimiliki akun ini`, 403);
    }
    return this.getStaff(userId);
  }

  /* ------------------------------------------------------------ pencarian */

  /**
   * Cari SATU akun berdasarkan email, untuk mengisi `userId` di formulir
   * grant/revoke. Tanpa ini panel harus menyuruh pengelola menempel UUID.
   *
   * Batas yang dijaga:
   *  - hanya email, nama, dan peran platform saat ini yang dikembalikan;
   *    TIDAK ADA kata sandi, hash, token, atau nomor telepon;
   *  - pencocokan persis (setelah trim + huruf kecil), bukan LIKE: pencarian
   *    samar bisa membocorkan daftar akun lewat tebakan berturut-turut;
   *  - pemanggil tetap harus lolos `assertGrant`/`assertRevoke` di rute.
   *
   * @returns {null | {userId:string, email:string|null, fullName:string|null, roleCode:string|null}}
   */
  findUserByEmail(email) {
    const wanted = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!wanted) return null;

    const row =
      this.db
        .prepare(
          `SELECT u.id, u.email, u.full_name, s.role_code
           FROM users u
           LEFT JOIN platform_staff s ON s.user_id = u.id
           WHERE lower(u.email) = ?
           LIMIT 1`
        )
        .bind(wanted)
        .first() || null;

    if (!row) return null;
    return {
      userId: row.id,
      email: row.email || null,
      fullName: row.full_name || null,
      roleCode: row.role_code || null
    };
  }

  /* ------------------------------------------------------------- daftar */

  /** Jumlah PLATFORM_OWNER saat ini (dipakai peringatan owner tunggal). */
  countOwners() {
    const row = this.db
      .prepare("SELECT COUNT(*) AS n FROM platform_staff WHERE role_code = 'PLATFORM_OWNER'")
      .first();
    return Number(row?.n || 0);
  }

  /**
   * Daftar staf platform untuk panel pengelola.
   * Tidak menyertakan hash kata sandi, token, atau nomor telepon: panel ini
   * hanya perlu tahu SIAPA dan SEJAK KAPAN.
   */
  list() {
    const rows =
      this.db
        .prepare(
          `SELECT s.user_id, s.role_code, s.granted_by, s.created_at,
                  u.email, u.full_name
           FROM platform_staff s
           JOIN users u ON u.id = s.user_id
           ORDER BY CASE s.role_code
                      WHEN 'PLATFORM_OWNER' THEN 0
                      WHEN 'PLATFORM_SUPPORT' THEN 1
                      WHEN 'PLATFORM_FINANCE' THEN 2
                      ELSE 3
                    END,
                    s.created_at ASC`
        )
        .all()?.results || [];

    return {
      staff: rows.map((r) => ({
        userId: r.user_id,
        email: r.email || null,
        fullName: r.full_name || null,
        roleCode: r.role_code,
        grantedBy: r.granted_by || null,
        createdAt: r.created_at
      })),
      ownerCount: rows.filter((r) => r.role_code === 'PLATFORM_OWNER').length
    };
  }

  /* ------------------------------------------------------ catatan audit */

  /**
   * Tulis satu baris `platform_audit_log` untuk grant/revoke.
   * Mengembalikan pernyataan siap-jalankan (belum dieksekusi) supaya pemanggil
   * bisa memasukkannya ke transaksi yang sama dengan perubahan datanya.
   */
  #auditStatement({ actor, action, targetUserId, targetRole, reason, ip, ua, summary }) {
    return this.db
      .prepare(
        `INSERT INTO platform_audit_log
           (id, actor_user_id, actor_name, actor_role, action, summary,
            target_user_id, target_role, reason, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        generateId('aud'),
        actor.user_id,
        actor.full_name || null,
        actor.role_code,
        action,
        summary || null,
        targetUserId,
        targetRole,
        reason,
        ip ? String(ip).slice(0, 64) : null,
        ua ? String(ua).slice(0, 300) : null,
        this.now()
      );
  }

  /**
   * Pemeriksaan alasan bersama untuk grant dan revoke.
   * Dipotong pada REASON_MAX agar satu baris tidak bisa dipakai menyimpan
   * isi berkas besar.
   */
  #cleanReason(reason) {
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < REASON_MIN) {
      throw fail(`Alasan wajib diisi, minimal ${REASON_MIN} karakter`, 400);
    }
    if (text.length > REASON_MAX) {
      return text.slice(0, REASON_MAX);
    }
    return text;
  }

  /* -------------------------------------------------------------- grant */

  /**
   * Beri (atau ubah) peran platform untuk satu akun.
   *
   * @param {string} actorUserId pelaku (dari sesi, BUKAN dari body)
   * @param {string} targetUserId akun yang diubah
   * @param {{roleCode:string, confirmEmail:string, reason:string, ip?:string, ua?:string}} input
   */
  grant(actorUserId, targetUserId, input = {}) {
    const actor = this.assertGrant(actorUserId);
    const roleCode = String(input.roleCode || '').trim().toUpperCase();
    const reason = this.#cleanReason(input.reason);

    if (!PLATFORM_ROLE_CODES.includes(roleCode)) {
      throw fail('Peran platform tidak dikenal', 400);
    }
    if (!targetUserId) {
      throw fail('Akun target wajib disebutkan', 400);
    }
    if (targetUserId === actorUserId) {
      throw fail('Tidak bisa memberi peran platform kepada diri sendiri', 400);
    }

    const target =
      this.db
        .prepare('SELECT id, email, full_name FROM users WHERE id = ?')
        .bind(targetUserId)
        .first() || null;

    if (!target) {
      throw fail('Akun target tidak ditemukan', 404);
    }

    const confirmEmail = String(input.confirmEmail || '').trim().toLowerCase();
    if (!confirmEmail) {
      throw fail('Email konfirmasi target wajib diisi', 400);
    }
    if (!target.email) {
      throw fail('Akun target tidak punya email, konfirmasi tidak bisa diverifikasi', 400);
    }
    if (confirmEmail !== String(target.email).trim().toLowerCase()) {
      throw fail('Email konfirmasi tidak cocok dengan email akun target', 400);
    }

    const existing = this.getStaff(targetUserId);
    if (existing && existing.role_code === roleCode) {
      throw fail('Akun itu sudah memegang peran tersebut', 409);
    }
    // Turunkan owner terakhir = platform tanpa pemilik.
    if (existing && existing.role_code === 'PLATFORM_OWNER' && roleCode !== 'PLATFORM_OWNER' && this.countOwners() <= 1) {
      throw fail('PLATFORM_OWNER terakhir tidak bisa diturunkan ke peran lain', 409);
    }

    const summary = existing
      ? `Ubah peran platform ${existing.role_code} -> ${roleCode}`
      : `Beri peran platform ${roleCode}`;

    const audit = this.#auditStatement({
      actor,
      action: existing ? 'GRANT_PLATFORM_ROLE' : 'GRANT_PLATFORM_ROLE',
      targetUserId,
      targetRole: roleCode,
      reason,
      ip: input.ip,
      ua: input.ua,
      summary
    });

    const write = this.db
      .prepare(
        `INSERT INTO platform_staff (user_id, role_code, granted_by, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           role_code = excluded.role_code,
           granted_by = excluded.granted_by`
      )
      .bind(targetUserId, roleCode, actorUserId, this.now());

    // Satu transaksi: jejak dan perubahan masuk bersama atau tidak sama sekali.
    this.db.batch([audit, write]);

    return {
      userId: targetUserId,
      roleCode,
      previousRoleCode: existing ? existing.role_code : null,
      ownerCount: this.countOwners()
    };
  }

  /* ------------------------------------------------------------- revoke */

  /**
   * Cabut peran platform satu akun (menghapus baris `platform_staff`).
   * Pengguna TIDAK dihapus; hanya peran platformnya.
   *
   * @param {string} actorUserId pelaku (dari sesi)
   * @param {string} targetUserId akun yang dicabut perannya
   * @param {string} roleCode peran yang dicabut (harus peran yang memang dipegang)
   */
  revoke(actorUserId, targetUserId, roleCode, input = {}) {
    const actor = this.assertRevoke(actorUserId);
    const reason = this.#cleanReason(input.reason);
    const wanted = String(roleCode || '').trim().toUpperCase();

    if (!PLATFORM_ROLE_CODES.includes(wanted)) {
      throw fail('Peran platform tidak dikenal', 400);
    }
    if (!targetUserId) {
      throw fail('Akun target wajib disebutkan', 400);
    }
    if (targetUserId === actorUserId) {
      throw fail('Tidak bisa mencabut peran platform diri sendiri; gunakan alur pengunduran diri', 400);
    }

    const existing = this.getStaff(targetUserId);
    if (!existing || existing.role_code !== wanted) {
      throw fail('Akun target tidak memegang peran tersebut', 404);
    }
    if (wanted === 'PLATFORM_OWNER' && this.countOwners() <= 1) {
      throw fail('PLATFORM_OWNER terakhir tidak bisa dicabut', 409);
    }

    // Audit DULU, lalu delete — keduanya dalam satu transaksi. Kalau delete
    // gagal, audit batal bersama; kalau delete berhasil, jejaknya sudah ada.
    const audit = this.#auditStatement({
      actor,
      action: 'REVOKE_PLATFORM_ROLE',
      targetUserId,
      targetRole: wanted,
      reason,
      ip: input.ip,
      ua: input.ua,
      summary: `Cabut peran platform ${wanted}`
    });

    const hapus = this.db
      .prepare('DELETE FROM platform_staff WHERE user_id = ? AND role_code = ?')
      .bind(targetUserId, wanted);

    this.db.batch([audit, hapus]);

    return {
      userId: targetUserId,
      roleCode: wanted,
      ownerCount: this.countOwners()
    };
  }
}
