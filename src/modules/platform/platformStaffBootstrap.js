import { generateId } from '../../core/crypto.js';

/**
 * Bootstrap PLATFORM_OWNER PERTAMA.
 *
 * Kenapa berkas ini ada (dan kenapa BUKAN endpoint):
 *   Rute `POST /api/platform/staff` hanya bisa dipanggil oleh staf platform yang
 *   sudah ada. Kalau tabel `platform_staff` kosong, tidak ada satu akun pun yang
 *   memegang `platform:staff:grant`, jadi rute itu tidak mungkin dipakai untuk
 *   membuat owner pertama. Ini masalah ayam-dan-telur yang memang harus
 *   diselesaikan di luar API, oleh pemilik infrastruktur, dengan akses ke
 *   database.
 *
 *   Karena itu fungsi ini **tidak** diekspor lewat rute HTTP mana pun. Ia hanya
 *   dipanggil oleh `scripts/bootstrap-owner.mjs`. Modul dipisah dari CLI supaya
 *   aturannya bisa diuji tanpa proses interaktif.
 *
 * Aturan yang dikunci di sini:
 *  1. Hanya berjalan bila `platform_staff` BELUM punya satu pun PLATFORM_OWNER.
 *     Dijaga dua lapis: pemeriksaan awal (pesan galat yang jelas) dan penjaga di
 *     dalam pernyataan INSERT (`WHERE NOT EXISTS ...`), sehingga dua proses yang
 *     berjalan bersamaan tidak bisa menghasilkan dua owner pertama.
 *  2. Konfirmasi wajib: pemanggil harus mengetik ulang email target. Salah ketik
 *     = berhenti, bukan "tetap lanjut".
 *  3. Alasan wajib (minimal 10 karakter), dicatat di audit.
 *  4. Audit ditulis dengan penanda yang membedakannya dari grant biasa:
 *     `action = 'BOOTSTRAP_FIRST_OWNER'`, `actor_user_id` NULL,
 *     `actor_name = 'bootstrap'`, `actor_role = 'BOOTSTRAP'`,
 *     `granted_by` pada baris `platform_staff` juga NULL.
 *     Artinya: setiap baris PLATFORM_OWNER yang `granted_by` NULL dan punya
 *     audit BOOTSTRAP_FIRST_OWNER berasal dari seeder, bukan dari endpoint.
 *  5. Tidak membaca, menulis, atau mencetak kata sandi, hash, atau token apa pun.
 */

/** Panjang minimal alasan bootstrap. */
export const BOOTSTRAP_REASON_MIN = 10;

/** Lingkungan yang diizinkan menjalankan seeder. */
export const ALLOWED_TARGET_ENV = 'production';

/** Penanda audit bootstrap. */
export const BOOTSTRAP_ACTION = 'BOOTSTRAP_FIRST_OWNER';
export const BOOTSTRAP_ACTOR_NAME = 'bootstrap';

/** Galat dengan `code` stabil supaya CLI/uji bisa membedakan sebabnya. */
function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** email dinormalkan sama seperti saat pendaftaran (huruf kecil, tanpa spasi tepi). */
export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Tolak jalan kecuali lingkungan target memang produksi yang diharapkan.
 * `HEFESTO_TARGET_ENV` sengaja dipakai sebagai penanda eksplisit: seeder ini
 * TIDAK boleh "menebak" dan menjalankan dirinya sendiri di mesin pengembang
 * hanya karena variabel lain kebetulan ada.
 *
 * `CI` juga ditolak: seeder tidak boleh jalan sebagai efek samping pipeline.
 */
export function assertTargetEnvironment(env = process.env) {
  const target = String(env.HEFESTO_TARGET_ENV || '').trim().toLowerCase();
  if (target !== ALLOWED_TARGET_ENV) {
    throw fail(
      'ENV_NOT_ALLOWED',
      `Seeder hanya boleh berjalan dengan HEFESTO_TARGET_ENV=${ALLOWED_TARGET_ENV} ` +
        `(sekarang: "${target || '(kosong)'}"). Ini pengaman, bukan formalitas.`
    );
  }
  if (String(env.CI || '').toLowerCase() === 'true' || env.CI === '1') {
    throw fail('ENV_NOT_ALLOWED', 'Seeder tidak boleh dijalankan dari pipeline CI.');
  }
  return { target };
}

/** Jumlah PLATFORM_OWNER saat ini, apa pun alasan keberadaannya. */
export function countPlatformOwners(db) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM platform_staff WHERE role_code = 'PLATFORM_OWNER'").first();
  return Number(row?.n || 0);
}

/** Baris audit khusus bootstrap (dipakai laporan & uji). */
export function lastBootstrapAudit(db) {
  return (
    db
      .prepare(
        `SELECT id, actor_user_id, actor_name, actor_role, action, summary,
                target_user_id, target_role, reason, created_at
         FROM platform_audit_log
         WHERE action = ?
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .bind(BOOTSTRAP_ACTION)
      .first() || null
  );
}

/**
 * Jadikan satu akun sebagai PLATFORM_OWNER pertama.
 *
 * @param {object} db        D1DatabaseAdapter (atau DB D1 sungguhan)
 * @param {object} options
 * @param {string} options.email        email akun target
 * @param {string} options.confirmEmail email yang diketik ulang pemanggil
 * @param {string} options.reason       alasan, minimal 10 karakter
 * @param {string} [options.runBy]      penanda lingkungan, dicatat di summary
 * @param {Function} [options.now]      jam, bisa diganti untuk uji
 * @returns {{ userId: string, email: string, auditId: string, roleCode: string }}
 */
export function bootstrapFirstOwner(db, { email, confirmEmail, reason, runBy = null, now = () => new Date().toISOString() } = {}) {
  const target = normalizeEmail(email);
  const typed = normalizeEmail(confirmEmail);

  if (!target || !target.includes('@')) {
    throw fail('EMAIL_INVALID', 'Email target tidak valid.');
  }
  if (typed !== target) {
    throw fail(
      'CONFIRM_MISMATCH',
      'Konfirmasi tidak cocok dengan email target. Ketik ulang email yang persis sama.'
    );
  }

  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < BOOTSTRAP_REASON_MIN) {
    throw fail(
      'REASON_TOO_SHORT',
      `Alasan wajib diisi, minimal ${BOOTSTRAP_REASON_MIN} karakter.`
    );
  }

  const user = db
    .prepare('SELECT id, email, full_name FROM users WHERE lower(email) = ?')
    .bind(target)
    .first();
  if (!user) {
    throw fail('USER_NOT_FOUND', `Tidak ada akun dengan email ${target} di database ini.`);
  }

  const existingOwners = countPlatformOwners(db);
  if (existingOwners > 0) {
    throw fail(
      'OWNER_ALREADY_EXISTS',
      `Database ini sudah punya ${existingOwners} PLATFORM_OWNER. Seeder hanya untuk owner pertama; ` +
        'pemberian peran berikutnya lewat panel pengelola platform.'
    );
  }

  const alreadyStaff = db
    .prepare('SELECT role_code FROM platform_staff WHERE user_id = ?')
    .bind(user.id)
    .first();
  if (alreadyStaff) {
    throw fail(
      'ALREADY_STAFF',
      `Akun itu sudah punya peran ${alreadyStaff.role_code}. Seeder hanya untuk akun tanpa peran platform.`
    );
  }

  const auditId = generateId('aud');
  const createdAt = now();
  const summary = runBy ? `bootstrap owner pertama (${runBy})` : 'bootstrap owner pertama';

  // Penjaga di dalam pernyataan: bila di antara pemeriksaan di atas dan penulisan
  // ini ada proses lain yang menyisipkan owner, INSERT tidak menghasilkan baris.
  const insertStaff = db
    .prepare(
      `INSERT INTO platform_staff (user_id, role_code, granted_by, created_at)
       SELECT ?, 'PLATFORM_OWNER', NULL, ?
       WHERE NOT EXISTS (SELECT 1 FROM platform_staff WHERE role_code = 'PLATFORM_OWNER')`
    )
    .bind(user.id, createdAt);

  const insertAudit = db
    .prepare(
      `INSERT INTO platform_audit_log
         (id, actor_user_id, actor_name, actor_role, action, summary,
          target_user_id, target_role, reason, ip_address, user_agent, created_at)
       VALUES (?, NULL, ?, 'BOOTSTRAP', ?, ?, ?, 'PLATFORM_OWNER', ?, NULL, ?, ?)`
    )
    .bind(auditId, BOOTSTRAP_ACTOR_NAME, BOOTSTRAP_ACTION, summary, user.id, cleanReason, 'scripts/bootstrap-owner.mjs', createdAt);

  db.batch([insertStaff, insertAudit]);

  // Batch tidak memberi tahu berapa baris berubah di semua adapter, jadi
  // hasilnya diperiksa ulang: kalau baris tidak ada, penjaga tadi yang menang.
  const confirmed = db
    .prepare("SELECT role_code FROM platform_staff WHERE user_id = ? AND role_code = 'PLATFORM_OWNER'")
    .bind(user.id)
    .first();
  if (!confirmed) {
    throw fail(
      'OWNER_ALREADY_EXISTS',
      'Owner pertama tidak jadi diberikan: proses lain lebih dulu membuat PLATFORM_OWNER.'
    );
  }

  return {
    userId: user.id,
    email: user.email,
    roleCode: 'PLATFORM_OWNER',
    auditId
  };
}
