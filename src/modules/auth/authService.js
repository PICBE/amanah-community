import { generateId, hashPassword, verifyPassword, generateToken, hashToken } from '../../core/crypto.js';
import { LoginAttemptService, TooManyLoginAttemptsError } from './loginAttemptService.js';

/**
 * Masa berlaku sesi bila `SESSION_TTL_DAYS` tidak dapat dipakai.
 * Nilai ini sama dengan yang tertulis di `wrangler.jsonc`.
 */
export const DEFAULT_SESSION_TTL_DAYS = 30;

/**
 * Batas atas masa berlaku sesi (hari).
 *
 * Proyek ini belum punya kebijakan tertulis soal TTL sesi, jadi batas ini
 * ditetapkan di sini sebagai keputusan fase 1A: sesi tidak boleh hidup lebih
 * dari satu tahun walau konfigurasi menyebut angka lebih besar. Tanpa batas,
 * salah tulis (`3000`) akan membuat token praktis abadi dan pencabutan menjadi
 * satu-satunya jalan keluar.
 */
export const MAX_SESSION_TTL_DAYS = 365;

/**
 * Ubah nilai `SESSION_TTL_DAYS` dari env menjadi jumlah hari yang aman.
 *
 * Sumber nilainya berbeda bentuk: `wrangler.jsonc` menulis angka (`30`),
 * sedangkan `scripts/dev-server.mjs` mengoper string (`'30'`). Selain itu
 * `dev.vars` lokal bisa berisi apa saja, jadi semua jalur yang tidak masuk akal
 * — kosong, bukan angka, nol, negatif, `Infinity`, `NaN` — jatuh ke 30 hari.
 * Pecahan dibulatkan ke bawah namun tidak pernah menjadi 0.
 */
export function resolveSessionTtlDays(env) {
  const raw = env && env.SESSION_TTL_DAYS;
  if (raw === undefined || raw === null) return DEFAULT_SESSION_TTL_DAYS;
  if (typeof raw === 'string' && raw.trim() === '') return DEFAULT_SESSION_TTL_DAYS;

  const parsed = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_SESSION_TTL_DAYS;

  const days = Math.floor(parsed);
  if (days < 1) return DEFAULT_SESSION_TTL_DAYS;
  return Math.min(days, MAX_SESSION_TTL_DAYS);
}

/**
 * Satu-satunya pesan kegagalan login.
 *
 * Dipakai untuk identitas yang tidak dikenal, kata sandi yang salah, dan akun
 * yang dinonaktifkan. Halaman login menampilkannya apa adanya, jadi teks ini
 * harus tetap netral: tidak menyebut apakah email/telepon terdaftar.
 */
export const INVALID_CREDENTIALS_MESSAGE = 'Kredensial tidak valid';

/**
 * Kegagalan kredensial: SELALU 401 dengan pesan yang sama persis.
 *
 * Status HTTP ikut diseragamkan, bukan hanya pesannya. Kalau "email tidak
 * terdaftar" dan "kata sandi salah" berbeda status (mis. 400 vs 401), penyerang
 * cukup melihat kode status untuk memeriksa email mana yang punya akun, walau
 * teks pesannya identik.
 */
export class InvalidCredentialsError extends Error {
  constructor(message = INVALID_CREDENTIALS_MESSAGE) {
    super(message);
    this.name = 'InvalidCredentialsError';
    this.status = 401;
    this.code = 'INVALID_CREDENTIALS';
  }
}

/**
 * Hash tiruan untuk menyamakan biaya PBKDF2 saat pengguna tidak ada.
 *
 * Formatnya sama dengan hash asli (`pbkdf2_sha256$iterasi$salt$hash`) dan
 * jumlah iterasinya sama, sehingga `verifyPassword()` melakukan kerja yang
 * sama. Tidak ada kata sandi yang cocok dengan hash ini.
 */
const DUMMY_PASSWORD_HASH =
  'pbkdf2_sha256$600000$00000000000000000000000000000000$' + '0'.repeat(64);

export class AuthService {
  /**
   * @param {object} db koneksi D1
   * @param {object} [options]
   * @param {object} [options.env] env Worker/dev server yang memuat `SESSION_TTL_DAYS`,
   *   `LOGIN_MAX_ATTEMPTS`, dan `LOGIN_WINDOW_MINUTES`
   * @param {() => number} [options.now] jam yang bisa diganti saat pengujian
   */
  constructor(db, { env, now } = {}) {
    this.db = db;
    this.sessionTtlDays = resolveSessionTtlDays(env);
    this.loginAttempts = new LoginAttemptService(db, { env, now });
  }

  /**
   * Registrasi pengguna baru
   */
  async register({ email, phone, password, fullName }) {
    if (!email && !phone) {
      throw new Error('Email atau nomor telepon wajib diisi');
    }
    if (!password || password.length < 8) {
      throw new Error('Password minimal 8 karakter');
    }
    if (!fullName || fullName.trim().length === 0) {
      throw new Error('Nama lengkap wajib diisi');
    }

    const cleanEmail = email ? email.trim().toLowerCase() : null;
    const cleanPhone = phone ? phone.trim() : null;

    // Cek duplikasi
    if (cleanEmail) {
      const existing = this.db.prepare('SELECT id FROM users WHERE email = ?').bind(cleanEmail).first();
      if (existing) throw new Error('Email sudah terdaftar');
    }
    if (cleanPhone) {
      const existing = this.db.prepare('SELECT id FROM users WHERE phone = ?').bind(cleanPhone).first();
      if (existing) throw new Error('Nomor telepon sudah terdaftar');
    }

    const userId = generateId('usr');
    const pwdHash = await hashPassword(password);

    this.db.prepare(`
      INSERT INTO users (id, email, phone, password_hash, full_name, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `).bind(userId, cleanEmail, cleanPhone, pwdHash, fullName.trim()).run();

    return {
      id: userId,
      email: cleanEmail,
      phone: cleanPhone,
      fullName: fullName.trim()
    };
  }

  /**
   * Login pengguna & penerbitan token sesi
   *
   * Enumerasi akun: ketiga kegagalan — identitas tidak dikenal, kata sandi
   * salah, akun dinonaktifkan — dijawab dengan pesan yang PERSIS sama dan
   * status HTTP yang sama. Statusnya 401, bukan 400: `InvalidCredentialsError`
   * membawa `status = 401` dan penangkap di workers/index.js memakai
   * `err.status`. Yang penting keduanya seragam; 401 juga yang sesuai makna
   * HTTP untuk otentikasi gagal.
   * Sebelumnya akun nonaktif menjawab 'Akun dinonaktifkan', sehingga satu
   * percobaan login cukup untuk memastikan sebuah email terdaftar.
   *
   * Waktu jawaban juga disamakan: bila pengguna tidak ada, jalur ini tetap
   * menjalankan PBKDF2 terhadap hash tiruan dengan jumlah iterasi yang sama
   * (`DUMMY_PASSWORD_HASH`). Tanpa itu, "email tidak dikenal" kembali jauh
   * lebih cepat daripada "kata sandi salah" dan selisih waktunya sendiri sudah
   * menjadi penanda. Komentar ini sengaja tidak menyebut siapa pun: tidak ada
   * jalur yang memberi tahu pemanggil apakah akunnya ada.
   */
  async login({ identifier, password, deviceName, userAgent, ipAddress }) {
    if (!identifier || !password) {
      // Permintaan yang tidak lengkap adalah kesalahan pemanggil, bukan
      // kesalahan server: diberi status 400 supaya workers/index.js tidak
      // mengubahnya menjadi 500 «kesalahan tak terduga» dengan ID kejadian.
      // Pesannya tetap netral dan tidak menyebut akun mana pun.
      const err = new Error('Identitas login dan password wajib diisi');
      err.status = 400;
      throw err;
    }

    // Pembatas percobaan (migrasi 0015).
    //
    // Diperiksa SEBELUM kata sandi diverifikasi dan sebelum pengguna dicari:
    // permintaan yang sudah melewati batas tidak menghabiskan biaya PBKDF2,
    // tidak menyentuh tabel `users`, dan — yang penting — tidak memberi tahu
    // apakah identifier itu punya akun. Alasannya karena pemeriksaan ini tidak
    // bergantung pada hasil pencarian pengguna sama sekali: kunci penghitungnya
    // hanya berisi hash identifier dan IP, bukan hasil `SELECT`.
    const keys = await this.loginAttempts.keysFor({ identifier, ipAddress });
    const gate = this.loginAttempts.check(keys);
    if (gate.blocked) {
      throw new TooManyLoginAttemptsError(gate.retryAfterSeconds);
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const user = this.db.prepare(`
      SELECT id, email, phone, password_hash, full_name, is_active
      FROM users
      WHERE email = ? OR phone = ?
    `).bind(cleanIdentifier, identifier.trim()).first();

    // Selalu verifikasi, termasuk saat pengguna tidak ada: biayanya sama dan
    // hasilnya tidak pernah dipakai untuk membedakan kedua kasus.
    const hashToCheck = user ? user.password_hash : DUMMY_PASSWORD_HASH;
    const isValid = await verifyPassword(password, hashToCheck);

    if (!user || !isValid || !user.is_active) {
      // Satu kegagalan dicatat untuk setiap kunci. Identifier yang tidak
      // terdaftar ikut dihitung persis seperti yang terdaftar: kalau tidak,
      // penyerang bisa membedakan keduanya dari kenyataan bahwa salah satunya
      // bisa dicoba tanpa batas.
      this.loginAttempts.recordFailure(keys);
      throw new InvalidCredentialsError();
    }

    // Login berhasil: penghitung dibersihkan, termasuk tingkat jeda
    // bertingkatnya. Inilah yang menjamin tidak ada penguncian permanen.
    this.loginAttempts.clear(keys);

    const token = generateToken();
    const tokenDigest = await hashToken(token);
    const sessionId = generateId('ses');
    const expiresAt = new Date(Date.now() + this.sessionTtlDays * 24 * 60 * 60 * 1000).toISOString();

    this.db.prepare(`
      INSERT INTO user_sessions (id, user_id, token_hash, device_name, user_agent, ip_address, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(sessionId, user.id, tokenDigest, deviceName || 'Perangkat Web', userAgent || null, ipAddress || null, expiresAt).run();

    return {
      token,
      sessionId,
      expiresAt,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        fullName: user.full_name
      }
    };
  }

  /**
   * Verifikasi token sesi
   */
  async validateSession(token) {
    if (!token) return null;
    const tokenDigest = await hashToken(token);
    const nowIso = new Date().toISOString();

    const row = this.db.prepare(`
      SELECT s.id AS session_id, s.expires_at, s.revoked_at,
             u.id AS user_id, u.email, u.phone, u.full_name, u.is_active
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active = 1
    `).bind(tokenDigest, nowIso).first();

    if (!row) return null;

    return {
      sessionId: row.session_id,
      user: {
        id: row.user_id,
        email: row.email,
        phone: row.phone,
        fullName: row.full_name
      }
    };
  }

  /**
   * Logout (cabut sesi aktif)
   */
  async logout(token) {
    if (!token) return false;
    const tokenDigest = await hashToken(token);
    const nowIso = new Date().toISOString();
    const res = this.db.prepare(`
      UPDATE user_sessions
      SET revoked_at = ?
      WHERE token_hash = ? AND revoked_at IS NULL
    `).bind(nowIso, tokenDigest).run();
    return res.meta.changes > 0;
  }

  /**
   * Cabut seluruh sesi pengguna (misal reset kredensial)
   */
  async revokeAllSessions(userId) {
    const nowIso = new Date().toISOString();
    this.db.prepare(`
      UPDATE user_sessions
      SET revoked_at = ?
      WHERE user_id = ? AND revoked_at IS NULL
    `).bind(nowIso, userId).run();
  }

  /**
   * Ubah password pengguna yang sedang login.
   *
   * Kontrak:
   *  - `currentPassword` wajib dan harus cocok dengan hash tersimpan. Kesalahan
   *    di sini dijawab dengan pesan umum yang sama seperti login gagal, sehingga
   *    endpoint tidak bisa dipakai menebak password.
   *  - `newPassword` minimal 8 karakter, sama dengan aturan `register()`.
   *  - `confirmPassword` harus identik dengan `newPassword`; perbandingan
   *    dilakukan di server karena klien tidak boleh menjadi satu-satunya
   *    penjaga.
   *  - `newPassword` tidak boleh sama dengan password lama.
   *
   * Kebijakan sesi: SETELAH password berubah, semua sesi lain dicabut
   * (`revoked_at` diisi), sedangkan sesi yang dipakai melakukan perubahan
   * dipertahankan lewat `keepSessionId` — pengguna tidak terlempar keluar dari
   * perangkatnya sendiri, tetapi perangkat lain yang mungkin dikuasai orang
   * lain langsung kehilangan akses. Ini yang membuat ubah password berguna
   * sebagai tindakan pemulihan saat akun diduga dipakai orang lain.
   *
   * Yang dikembalikan hanya jumlah sesi yang dicabut. Password lama, password
   * baru, maupun hash-nya tidak pernah masuk ke respons, log, atau audit.
   *
   * @returns {Promise<{revokedSessions: number}>}
   */
  async changePassword(userId, { currentPassword, newPassword, confirmPassword, keepSessionId } = {}) {
    if (!userId) {
      const err = new Error('Unauthorized');
      err.status = 401;
      throw err;
    }

    const current = typeof currentPassword === 'string' ? currentPassword : '';
    const next = typeof newPassword === 'string' ? newPassword : '';
    const confirm = typeof confirmPassword === 'string' ? confirmPassword : '';

    if (!current || !next || !confirm) {
      const err = new Error('Password lama, password baru, dan konfirmasi wajib diisi');
      err.status = 400;
      throw err;
    }
    if (next.length < 8) {
      const err = new Error('Password baru minimal 8 karakter');
      err.status = 400;
      throw err;
    }
    if (next !== confirm) {
      const err = new Error('Konfirmasi password tidak sama dengan password baru');
      err.status = 400;
      throw err;
    }

    const user = this.db
      .prepare('SELECT id, password_hash, is_active FROM users WHERE id = ?')
      .bind(userId)
      .first();
    if (!user || !user.is_active) {
      const err = new Error('Unauthorized');
      err.status = 401;
      throw err;
    }

    const matches = await verifyPassword(current, user.password_hash);
    if (!matches) {
      const err = new Error('Password lama tidak sesuai');
      err.status = 400;
      throw err;
    }

    // Cek ulang dengan hash: membandingkan teks biasa tidak cukup karena user
    // bisa "mengubah" password ke nilai yang sama tanpa perubahan apa pun.
    const sameAsOld = await verifyPassword(next, user.password_hash);
    if (sameAsOld) {
      const err = new Error('Password baru harus berbeda dari password lama');
      err.status = 400;
      throw err;
    }

    const newHash = await hashPassword(next);
    const nowIso = new Date().toISOString();

    this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .bind(newHash, nowIso, userId)
      .run();

    const revoke = this.db
      .prepare(`
        UPDATE user_sessions
        SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL AND id IS NOT ?
      `)
      .bind(nowIso, userId, keepSessionId || null)
      .run();

    return { revokedSessions: revoke?.meta?.changes || 0 };
  }
}
