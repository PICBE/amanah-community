import { generateId, hashToken } from '../../core/crypto.js';

/**
 * Pembatas percobaan login berbasis database (D1/SQLite).
 *
 * Kenapa di database, bukan di memori:
 *   Worker Cloudflare hidup di banyak isolate sekaligus dan boleh mati kapan
 *   saja. Penghitung di memori akan hilang setiap isolate berganti, jadi
 *   penyerang cukup mengulang sampai permintaannya mendarat di isolate lain.
 *   Menyimpan penghitung di D1 membuat batas ini berlaku untuk seluruh
 *   deployment.
 *
 * Batas yang dijaga (dua kunci dihitung sendiri-sendiri):
 *   - IDENTIFIER — email/nomor yang dinormalisasi. Mencegah penebakan satu akun.
 *   - IP         — alamat pengirim. Mencegah penyemprotan banyak akun dari satu
 *                  sumber.
 *   Keduanya diperlukan: hanya identifier berarti satu IP bisa mencoba 10.000
 *   akun sekali-sekali tanpa pernah kena; hanya IP berarti penyerang dengan
 *   banyak IP tetap bisa menebak satu akun.
 *
 * Yang TIDAK disimpan: kata sandi (dalam bentuk apa pun), token, user agent,
 * atau email utuh. Kunci disimpan sebagai SHA-256 (`key_hash`) dan petunjuk
 * tersamar (`key_hint`) yang hanya untuk keperluan operator.
 *
 * Yang TIDAK dilakukan: penguncian permanen. `blocked_until` selalu berhingga,
 * batas tertinggi diatur `DEFAULT_MAX_BLOCK_MINUTES`, dan login yang berhasil
 * menghapus baris penghitung sepenuhnya. Pemulihan akun tidak pernah butuh
 * campur tangan operator.
 */

/** Batas percobaan gagal sebelum jeda, bila `LOGIN_MAX_ATTEMPTS` tidak dipakai. */
export const DEFAULT_LOGIN_MAX_ATTEMPTS = 5;

/** Panjang jendela hitung (menit), bila `LOGIN_WINDOW_MINUTES` tidak dipakai. */
export const DEFAULT_LOGIN_WINDOW_MINUTES = 15;

/** Jeda terpanjang (menit) yang boleh diberikan pembatas ini. */
export const DEFAULT_MAX_BLOCK_MINUTES = 60;

/** Batas atas nilai env supaya salah tulis tidak mengunci orang seharian. */
const MAX_ATTEMPTS_CAP = 50;
const MAX_WINDOW_MINUTES_CAP = 1440;

/**
 * Retensi bawaan: berapa lama baris disimpan SETELAH tidak berlaku lagi.
 *
 * `expires_at` adalah jendela/jeda terakhir ditambah angka ini, jadi umur
 * maksimum satu baris adalah `LOGIN_WINDOW_MINUTES` (atau `blocked_until`) +
 * retensi. Dengan bawaan 15 menit + 24 jam, baris terpanjang hidup sekitar satu
 * hari. Setelah itu baris dibuang, karena `key_hint` masih memuat sebagian data
 * pribadi (`b***@contoh.id`, `203.0.x.x`) dan tidak ada gunanya menyimpannya
 * lebih lama daripada masa berlaku jeda.
 *
 * Baris yang masih berlaku SELALU disimpan, apa pun nilai retensinya: kalau
 * retensi di bawah jendela, `expires_at` tetap dihitung dari ujung jendela, jadi
 * penghitung tidak pernah terhapus sebelum jedanya habis.
 */
export const DEFAULT_LOGIN_RETENTION_HOURS = 24;

/** Batas atas retensi (hari) supaya salah tulis env tidak menyimpan PII selamanya. */
const MAX_RETENTION_HOURS_CAP = 24 * 7;

/** Jarak minimal antar pembersihan baris kedaluwarsa. */
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Satu-satunya pesan untuk permintaan yang ditahan.
 *
 * Sama untuk email terdaftar maupun tidak: kalau pesannya berbeda, atau kalau
 * 429 hanya muncul untuk akun yang ada, pembatas ini berubah menjadi alat
 * pemeriksa apakah sebuah email punya akun.
 */
export const TOO_MANY_ATTEMPTS_MESSAGE =
  'Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.';

export class TooManyLoginAttemptsError extends Error {
  constructor(retryAfterSeconds) {
    super(TOO_MANY_ATTEMPTS_MESSAGE);
    this.name = 'TooManyLoginAttemptsError';
    this.status = 429;
    this.code = 'TOO_MANY_ATTEMPTS';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Ubah `LOGIN_MAX_ATTEMPTS` menjadi jumlah percobaan yang masuk akal.
 *
 * Sumber nilainya berbeda bentuk antar lingkungan (`wrangler.jsonc` angka,
 * `dev.vars` string), jadi semua bentuk yang tidak masuk akal — kosong, bukan
 * angka, nol, negatif, pecahan di bawah 1, `NaN` — jatuh ke nilai bawaan.
 */
export function resolveLoginMaxAttempts(env) {
  return resolvePositiveInt(env && env.LOGIN_MAX_ATTEMPTS, DEFAULT_LOGIN_MAX_ATTEMPTS, MAX_ATTEMPTS_CAP);
}

/**
 * Ubah `LOGIN_WINDOW_MINUTES` menjadi panjang jendela dalam menit.
 */
export function resolveLoginWindowMinutes(env) {
  return resolvePositiveInt(env && env.LOGIN_WINDOW_MINUTES, DEFAULT_LOGIN_WINDOW_MINUTES, MAX_WINDOW_MINUTES_CAP);
}

/**
 * Ubah `LOGIN_ATTEMPT_RETENTION_HOURS` menjadi retensi yang masuk akal.
 *
 * Nilai ini hanya memperpanjang umur baris SETELAH jedanya berakhir; ia tidak
 * pernah memendekkan masa berlaku jeda. Karena itu nilai kecil pun tidak
 * berbahaya, dan nilai aneh cukup jatuh ke bawaan.
 */
export function resolveLoginRetentionHours(env) {
  return resolvePositiveInt(env && env.LOGIN_ATTEMPT_RETENTION_HOURS, DEFAULT_LOGIN_RETENTION_HOURS, MAX_RETENTION_HOURS_CAP);
}

function resolvePositiveInt(raw, fallback, cap) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const parsed = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  const value = Math.floor(parsed);
  if (value < 1) return fallback;
  return Math.min(value, cap);
}

/**
 * Samarkan identifier untuk kolom `key_hint`.
 *
 * Hasilnya hanya untuk dibaca operator saat memeriksa tabel; tidak pernah
 * dipakai mencocokkan. Email utuh dan nomor telepon utuh tidak disimpan.
 */
export function maskIdentifier(identifier) {
  const value = String(identifier || '').trim().toLowerCase();
  if (!value) return null;

  const at = value.indexOf('@');
  if (at > 0) {
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    const head = local.slice(0, 1);
    const stars = '*'.repeat(Math.min(Math.max(local.length - 1, 1), 3));
    return `${head}${stars}@${domain}`;
  }

  const digits = value.replace(/\D/g, '');
  if (digits.length >= 4) return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
  return '****';
}

/**
 * Ambil satu alamat dari header `x-forwarded-for` (boleh berisi daftar).
 */
export function normalizeIp(ipAddress) {
  if (!ipAddress) return null;
  const first = String(ipAddress).split(',')[0].trim();
  return first === '' ? null : first;
}

/**
 * Samarkan IP untuk `key_hint`: bagian jaringan saja, tanpa host.
 */
export function maskIp(ipAddress) {
  const ip = normalizeIp(ipAddress);
  if (!ip) return null;
  if (ip.includes(':')) {
    const parts = ip.split(':').slice(0, 2).join(':');
    return `${parts}::/…`;
  }
  const parts = ip.split('.');
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
  return '…';
}

export class LoginAttemptService {
  /**
   * @param {object} db koneksi D1/SQLite
   * @param {object} [options]
   * @param {object} [options.env] sumber `LOGIN_MAX_ATTEMPTS` dan `LOGIN_WINDOW_MINUTES`
   * @param {() => number} [options.now] jam yang bisa diganti saat pengujian
   */
  constructor(db, { env, now } = {}) {
    this.db = db;
    this.maxAttempts = resolveLoginMaxAttempts(env);
    this.windowMinutes = resolveLoginWindowMinutes(env);
    this.retentionHours = resolveLoginRetentionHours(env);
    this.maxBlockMinutes = DEFAULT_MAX_BLOCK_MINUTES;
    this.clock = typeof now === 'function' ? now : () => Date.now();
    this.lastCleanupAt = 0;
  }

  /**
   * Susun kunci yang dipakai untuk satu permintaan login.
   *
   * Normalisasi identifier harus SAMA PERSIS dengan yang dipakai `login()`
   * (`trim` + huruf kecil) supaya `Budi@Contoh.id` dan `budi@contoh.id` jatuh
   * ke penghitung yang sama — kalau tidak, penyerang cukup mengubah besar
   * huruf untuk mengosongkan hitungan.
   */
  async keysFor({ identifier, ipAddress } = {}) {
    const keys = [];

    const value = identifier ? String(identifier).trim().toLowerCase() : '';
    if (value) {
      keys.push({
        type: 'IDENTIFIER',
        hash: await hashToken(value),
        hint: maskIdentifier(value)
      });
    }

    const ip = normalizeIp(ipAddress);
    if (ip) {
      keys.push({
        type: 'IP',
        hash: await hashToken(ip),
        hint: maskIp(ip)
      });
    }

    return keys;
  }

  find(key) {
    return this.db
      .prepare('SELECT * FROM login_attempts WHERE key_type = ? AND key_hash = ?')
      .bind(key.type, key.hash)
      .first();
  }

  /**
   * Apakah permintaan ini harus ditahan?
   *
   * Diperiksa SEBELUM kata sandi diverifikasi, jadi permintaan ke-6 dalam
   * jendela tidak menghabiskan biaya PBKDF2 dan tidak menambah pengetahuan
   * penyerang tentang kata sandi yang dicoba.
   *
   * @returns {{blocked: boolean, retryAfterSeconds: number}}
   */
  check(keys = []) {
    const nowMs = this.clock();
    let retryAfterSeconds = 0;

    for (const key of keys) {
      const row = this.find(key);
      if (!row || !row.blocked_until) continue;
      const until = Date.parse(row.blocked_until);
      if (!Number.isFinite(until) || until <= nowMs) continue;
      retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil((until - nowMs) / 1000));
    }

    return { blocked: retryAfterSeconds > 0, retryAfterSeconds };
  }

  /**
   * Catat satu kegagalan untuk setiap kunci.
   *
   * Jeda bertingkat: tingkat 0 memberi jeda sepanjang satu jendela, tingkat
   * berikutnya menggandakan, dan puncaknya `maxBlockMinutes`. Tingkat TIDAK
   * pernah membuat akun terkunci mati; ia hanya memperpanjang jeda berikutnya.
   * Tingkat kembali ke 0 begitu ada login yang berhasil.
   *
   * @returns {{blocked: boolean, retryAfterSeconds: number}}
   */
  recordFailure(keys = []) {
    const nowMs = this.clock();
    let retryAfterSeconds = 0;

    for (const key of keys) {
      const result = this.recordFailureForKey(key, nowMs);
      retryAfterSeconds = Math.max(retryAfterSeconds, result.retryAfterSeconds);
    }

    this.cleanupIfDue(nowMs);
    return { blocked: retryAfterSeconds > 0, retryAfterSeconds };
  }

  recordFailureForKey(key, nowMs) {
    const windowMs = this.windowMinutes * 60 * 1000;
    const row = this.find(key);

    let attemptCount = 1;
    let lockoutLevel = 0;
    let windowStartedMs = nowMs;

    if (row) {
      const startedMs = Date.parse(row.window_started_at);
      // Tingkat eskalasi dibawa lintas jendela: penyerang yang sabar menunggu
      // jendela habis tetap mendapat jeda yang makin panjang. Yang direset
      // hanya hitungan dalam jendela.
      lockoutLevel = Number(row.lockout_level) || 0;
      const masihDalamJendela = Number.isFinite(startedMs) && nowMs - startedMs < windowMs;
      if (masihDalamJendela) {
        attemptCount = (Number(row.attempt_count) || 0) + 1;
        windowStartedMs = startedMs;
      }
    }

    let blockedUntilMs = null;
    let retryAfterSeconds = 0;
    if (attemptCount >= this.maxAttempts) {
      const blockMs = Math.min(
        windowMs * Math.pow(2, Math.min(lockoutLevel, 10)),
        this.maxBlockMinutes * 60 * 1000
      );
      blockedUntilMs = nowMs + blockMs;
      retryAfterSeconds = Math.ceil(blockMs / 1000);
      lockoutLevel += 1;
    }

    // Masa berlaku baris = ujung paling akhir antara jeda dan jendela, ditambah
    // retensi. Ujung jendela SELALU ikut dihitung, jadi retensi sekecil apa pun
    // tidak bisa menghapus penghitung yang masih dipakai.
    const expiresMs =
      Math.max(blockedUntilMs || 0, windowStartedMs + windowMs) + this.retentionHours * 60 * 60 * 1000;

    const values = [
      key.type,
      key.hash,
      key.hint || null,
      attemptCount,
      lockoutLevel,
      new Date(windowStartedMs).toISOString(),
      new Date(nowMs).toISOString(),
      blockedUntilMs ? new Date(blockedUntilMs).toISOString() : null,
      new Date(expiresMs).toISOString()
    ];

    if (row) {
      this.db
        .prepare(`
          UPDATE login_attempts
          SET key_hint = ?, attempt_count = ?, lockout_level = ?, window_started_at = ?,
              last_attempt_at = ?, blocked_until = ?, expires_at = ?
          WHERE key_type = ? AND key_hash = ?
        `)
        .bind(values[2], values[3], values[4], values[5], values[6], values[7], values[8], key.type, key.hash)
        .run();
    } else {
      this.db
        .prepare(`
          INSERT INTO login_attempts
            (id, key_type, key_hash, key_hint, attempt_count, lockout_level,
             window_started_at, last_attempt_at, blocked_until, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(generateId('lat'), ...values)
        .run();
    }

    return { blocked: retryAfterSeconds > 0, retryAfterSeconds };
  }

  /**
   * Hapus penghitung setelah login berhasil.
   *
   * Ini yang membuat pembatas ini tidak pernah menjadi penguncian permanen:
   * pemilik akun yang akhirnya mengetik kata sandi yang benar langsung
   * memulihkan aksesnya.
   */
  clear(keys = []) {
    for (const key of keys) {
      try {
        this.db
          .prepare('DELETE FROM login_attempts WHERE key_type = ? AND key_hash = ?')
          .bind(key.type, key.hash)
          .run();
      } catch {
        // Baris sudah tidak ada atau tabel belum terpasang: tidak ada yang
        // perlu dilakukan, dan kegagalan pembersihan tidak boleh menggagalkan
        // login yang sah.
      }
    }
  }

  /**
   * Buang baris yang sudah lewat `expires_at`.
   *
   * Dijalankan paling sering sekali per `CLEANUP_INTERVAL_MS` per isolate:
   * cukup untuk menjaga tabel tetap kecil tanpa menambah satu DELETE di setiap
   * permintaan login.
   */
  cleanupIfDue(nowMs = this.clock()) {
    if (nowMs - this.lastCleanupAt < CLEANUP_INTERVAL_MS) return 0;
    this.lastCleanupAt = nowMs;
    return this.cleanup(nowMs);
  }

  cleanup(nowMs = this.clock()) {
    try {
      const result = this.db
        .prepare('DELETE FROM login_attempts WHERE expires_at < ?')
        .bind(new Date(nowMs).toISOString())
        .run();
      return result && result.meta ? result.meta.changes : 0;
    } catch {
      return 0;
    }
  }
}
