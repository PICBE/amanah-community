/**
 * PlatformMaintenanceService
 * --------------------------
 * Bagian "Pemeliharaan" di panel developer. Semua yang di sini bersifat
 * diagnostik: membaca keadaan database dan saluran push, plus mengirim satu
 * push uji ke perangkat si pemanggil sendiri.
 *
 * Aturan yang dipegang file ini:
 *  - tidak pernah mengembalikan endpoint langganan atau kunci rahasia;
 *  - pratinjau penerima memakai SQL kelayakan yang SAMA dengan pengiriman
 *    (PlatformNotificationService.eligibilitySql), jadi angka pratinjau tidak
 *    bisa berbeda dari siapa yang benar-benar menerima;
 *  - setiap tindakan pengiriman dicatat di platform_audit_log tanpa data
 *    pribadi penerima.
 */
import { generateId } from '../../core/crypto.js';
import { sendWebPush, vapidConfigFromEnv } from './webpush.js';

/**
 * Sidik jari pendek kunci publik (FNV-1a 32 bit, bukan kriptografi).
 * Tujuannya hanya membantu developer memastikan peramban dan server memakai
 * kunci yang sama; karena itu `node:crypto` sengaja tidak dipakai — modul ini
 * juga berjalan di Cloudflare Workers.
 */
function shortFingerprint(value) {
  if (!value) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Keadaan saluran push, dipakai di diagnostik. */
function channelState(config) {
  return {
    configured: Boolean(config.publicKey && config.privateKey),
    publicKeyPreview: config.publicKey
      ? `${config.publicKey.slice(0, 12)}…${config.publicKey.slice(-6)}`
      : null,
    // Kunci privat TIDAK pernah ikut keluar, hanya sidik jari kunci publik.
    publicKeyFingerprint: shortFingerprint(config.publicKey),
    subject: config.subject || null
  };
}

export class PlatformMaintenanceService {
  constructor(db, { env = {}, notifService, fetchImpl } = {}) {
    this.db = db;
    this.env = env;
    this.notifService = notifService;
    this.fetchImpl = fetchImpl;
  }

  now() {
    return new Date().toISOString();
  }

  count(sql, params = []) {
    const stmt = this.db.prepare(sql);
    const bound = params.length ? stmt.bind(...params) : stmt;
    const row = bound.first();
    return Number(row?.n || 0);
  }

  /* ------------------------------------------------------------ diagnostik */

  /**
   * Satu panggilan untuk seluruh tab Pemeliharaan: keadaan server, push,
   * data, migrasi, dan cakupan penerima.
   */
  summary() {
    const config = vapidConfigFromEnv(this.env);
    const coverage = this.coverage();

    const migrations = this.schemaMigrations();
    const vapid = channelState(config);

    const warnings = [];
    if (!vapid.configured) {
      warnings.push(
        'Kunci VAPID belum disetel: notifikasi tetap tersimpan dan tampil di aplikasi, tetapi tidak ada push yang dikirim.'
      );
    }
    if (coverage.pushRecipients === 0) {
      warnings.push(
        'Belum ada perangkat yang berlangganan push. Pengguna perlu menekan “Aktifkan Push” di panel notifikasi.'
      );
    }
    if (coverage.usersWithoutBirthDate > 0) {
      warnings.push(
        `${coverage.usersWithoutBirthDate} anggota belum mengisi tanggal lahir, sehingga tidak menerima notifikasi yang dibatasi rentang usia.`
      );
    }

    return {
      server: {
        environment: this.env.ENVIRONMENT || 'unknown',
        now: this.now(),
        dateHeader: new Date().toUTCString()
      },
      push: {
        ...vapid,
        subscriptionsActive: coverage.subscriptionsActive,
        subscriptionsInactive: coverage.subscriptionsInactive,
        subscriptionsWithFailures: coverage.subscriptionsWithFailures,
        lastSuccessAt: this.lastSuccessAt()
      },
      data: {
        users: this.count('SELECT COUNT(*) AS n FROM users'),
        usersActive: this.count('SELECT COUNT(*) AS n FROM users WHERE is_active = 1'),
        units: this.count('SELECT COUNT(*) AS n FROM organization_units'),
        unitsWithRegion: this.count(
          // Kutip tunggal di dalam SQL: SQLite membaca "" sebagai nama kolom
          // kosong dan menggagalkan seluruh diagnostik dengan
          // `no such column: ""`.
          "SELECT COUNT(*) AS n FROM institution_profiles WHERE region IS NOT NULL AND TRIM(region) <> ''"
        ),
        notificationsActive: this.count(
          "SELECT COUNT(*) AS n FROM platform_notifications WHERE status = 'AKTIF'"
        ),
        notificationsTotal: this.count('SELECT COUNT(*) AS n FROM platform_notifications'),
        sentLast24h: this.count(
          `SELECT COUNT(*) AS n FROM notification_logs
           WHERE status = 'SENT' AND created_at >= ?`,
          [new Date(Date.now() - 86_400_000).toISOString()]
        ),
        failedLast24h: this.count(
          `SELECT COUNT(*) AS n FROM notification_logs
           WHERE status = 'FAILED' AND created_at >= ?`,
          [new Date(Date.now() - 86_400_000).toISOString()]
        ),
        // Pembatas percobaan login (migrasi 0015): berapa penghitung yang
        // sedang menyimpan jeda, dan berapa yang benar-benar tertahan SEKARANG.
        // Hanya angka — tidak ada email, IP, atau sidik jari di sini.
        loginAttemptsTracked: this.count('SELECT COUNT(*) AS n FROM login_attempts'),
        loginAttemptsBlocked: this.count(
          'SELECT COUNT(*) AS n FROM login_attempts WHERE blocked_until IS NOT NULL AND blocked_until > ?',
          [new Date().toISOString()]
        )
      },
      migrations,
      coverage,
      warnings
    };
  }

  /** Daftar migrasi yang tercatat beserta jumlah berkas di folder migrations/. */
  schemaMigrations() {
    let applied = [];
    try {
      applied = this.db
        .prepare('SELECT file_name, applied_at FROM schema_migrations ORDER BY file_name ASC')
        .all().results;
    } catch {
      applied = [];
    }
    return { applied };
  }

  lastSuccessAt() {
    const row = this.db
      .prepare('SELECT MAX(last_success_at) AS ts FROM push_subscriptions')
      .first();
    return row?.ts || null;
  }

  /**
   * Cakupan penerima: berapa akun yang benar-benar bisa dijangkau lewat push
   * dan lewat daftar di aplikasi (preferensi notifikasi dihormati).
   */
  coverage() {
    const subscriptions = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive,
           SUM(CASE WHEN is_active = 0 AND fail_count > 0 THEN 1 ELSE 0 END) AS with_failures
         FROM push_subscriptions`
      )
      .first();

    const pushRecipients = this.count(
      `SELECT COUNT(DISTINCT u.id) AS n
       FROM users u
       JOIN push_subscriptions s ON s.user_id = u.id AND s.is_active = 1
       LEFT JOIN notification_preferences p ON p.user_id = u.id
       WHERE u.is_active = 1 AND COALESCE(p.platform_notifications, 1) = 1`
    );

    const appRecipients = this.count(
      `SELECT COUNT(*) AS n
       FROM users u
       LEFT JOIN notification_preferences p ON p.user_id = u.id
       WHERE u.is_active = 1 AND COALESCE(p.platform_notifications, 1) = 1`
    );

    const withOptOut = this.count(
      `SELECT COUNT(*) AS n
       FROM notification_preferences p
       JOIN users u ON u.id = p.user_id
       WHERE u.is_active = 1 AND p.platform_notifications = 0`
    );

    const usersWithoutBirthDate = this.count(
      `SELECT COUNT(*) AS n
       FROM users u
       LEFT JOIN member_profiles mp ON mp.user_id = u.id
       WHERE u.is_active = 1 AND (mp.birth_date IS NULL OR TRIM(mp.birth_date) = '')`
    );

    return {
      pushRecipients,
      appRecipients,
      optedOut: withOptOut,
      usersWithoutBirthDate,
      subscriptionsActive: Number(subscriptions?.active || 0),
      subscriptionsInactive: Number(subscriptions?.inactive || 0),
      subscriptionsWithFailures: Number(subscriptions?.with_failures || 0)
    };
  }

  /* -------------------------------------------------------- pratinjau target */

  /**
   * Hitung siapa yang akan menerima untuk kombinasi filter tertentu, tanpa
   * menyimpan atau mengirim apa pun.
   *
   * Mengembalikan angka push (perangkat aktif + preferensi) dan angka
   * "tampil di aplikasi" supaya developer melihat jangkauan sebenarnya:
   * pengguna tanpa tanggal lahir memang tidak ikut bila ada batas usia.
   */
  previewRecipients(rawFilters = {}) {
    // Validasi memakai normalisasi milik notifikasi: pratinjau menolak input
    // yang sama dengan yang akan ditolak saat pengiriman.
    const input = this.notifService.normalizeInput({
      title: rawFilters.title || 'Pratinjau',
      body: rawFilters.body || 'Pratinjau penerima',
      target_region: rawFilters.target_region,
      target_institution_types: rawFilters.target_institution_types,
      min_age: rawFilters.min_age,
      max_age: rawFilters.max_age
    });

    if (input.targetRegion) {
      const known = this.notifService.listRegions();
      if (
        known.length > 0 &&
        !known.some((r) => r.toLowerCase() === input.targetRegion.toLowerCase())
      ) {
        this.notifService.badRequest(
          `Wilayah "${input.targetRegion}" belum terdaftar. Pilihan: ${known.join(', ')}`
        );
      }
    }

    const typesJson = input.targetInstitutionTypes
      ? JSON.stringify(input.targetInstitutionTypes)
      : null;

    const eligibility = this.notifService.eligibilitySql('n', 'u.id');

    // Satu baris semu berisi filter, lalu SQL kelayakan yang sama dipakai
    // untuk menghitung penerima push dan penerima daftar aplikasi.
    const pushRecipients = this.count(
      // CTE `n` harus di-JOIN: SQLite tidak mengizinkan rujukan terkorelasi
      // seperti `n.target_region` tanpa FROM, dan eligibilitySql memakai alias
      // itu. Keempat kolomnya wajib ada karena eligibilitySql membaca
      // target_region, target_institution_types, min_age, dan max_age.
      `WITH n(target_region, target_institution_types, min_age, max_age) AS (SELECT ?, ?, ?, ?)
       SELECT COUNT(DISTINCT u.id) AS n
       FROM users u
       CROSS JOIN n
       JOIN push_subscriptions s ON s.user_id = u.id AND s.is_active = 1
       LEFT JOIN notification_preferences p ON p.user_id = u.id
       WHERE u.is_active = 1
         AND COALESCE(p.platform_notifications, 1) = 1
         AND ${eligibility}`,
      [input.targetRegion, typesJson, input.minAge, input.maxAge]
    );

    const appRecipients = this.count(
      `WITH n(target_region, target_institution_types, min_age, max_age) AS (SELECT ?, ?, ?, ?)
       SELECT COUNT(*) AS n
       FROM users u
       CROSS JOIN n
       LEFT JOIN notification_preferences p ON p.user_id = u.id
       WHERE u.is_active = 1
         AND COALESCE(p.platform_notifications, 1) = 1
         AND ${eligibility}`,
      [input.targetRegion, typesJson, input.minAge, input.maxAge]
    );

    // Usia ikut menentukan: pengguna tanpa tanggal lahir tidak terhitung bila
    // ada batas usia, karena eligibilitySql mensyaratkan tanggal lahir terisi.
    const ageFiltered = input.minAge !== null || input.maxAge !== null;

    return {
      filters: {
        targetRegion: input.targetRegion,
        targetInstitutionTypes: input.targetInstitutionTypes,
        minAge: input.minAge,
        maxAge: input.maxAge,
        ageFiltered
      },
      pushRecipients,
      appRecipients,
      note:
        pushRecipients === 0
          ? 'Tidak ada perangkat aktif yang cocok. Pesan tetap bisa tampil di aplikasi bila appRecipients > 0.'
          : null
    };
  }

  /* ------------------------------------------------------------- push uji */

  /**
   * Kirim satu push uji ke perangkat milik si pemanggil saja.
   * Tidak menyentuh platform_notifications: tujuannya memverifikasi
   * kunci VAPID, izin peramban, dan service worker bekerja.
   */
  async sendTestPush(actorUserId, { title, body } = {}) {
    const config = vapidConfigFromEnv(this.env);
    if (!config.publicKey || !config.privateKey) {
      const err = new Error(
        'Kunci VAPID belum disetel. Untuk lokal, isi .local/dev.vars; untuk produksi jalankan `npx wrangler secret put VAPID_PRIVATE_KEY`.'
      );
      err.status = 400;
      throw err;
    }

    const subscriptions = this.db
      .prepare(
        `SELECT id, endpoint, p256dh, auth
         FROM push_subscriptions
         WHERE user_id = ? AND is_active = 1
         ORDER BY id ASC`
      )
      .bind(actorUserId)
      .all().results;

    if (subscriptions.length === 0) {
      const err = new Error(
        'Akun Anda belum punya perangkat berlangganan push. Aktifkan push dulu di panel notifikasi, lalu coba lagi.'
      );
      err.status = 400;
      throw err;
    }

    const cleanTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Uji push Amanah';
    const cleanBody =
      typeof body === 'string' && body.trim()
        ? body.trim().slice(0, 600)
        : 'Jika pesan ini muncul, saluran push Anda sudah berfungsi.';

    const payload = {
      type: 'platform',
      notificationId: 'test-' + generateId('tst'),
      title: cleanTitle,
      body: cleanBody,
      url: null,
      image: null,
      targetRegion: null,
      minAge: null,
      maxAge: null,
      hideAfterMinutes: 0,
      isTest: true,
      sentAt: this.now()
    };

    const result = { targeted: subscriptions.length, sent: 0, failed: 0, invalidated: 0, errors: [] };

    for (const sub of subscriptions) {
      let outcome;
      try {
        outcome = await sendWebPush(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          config,
          this.fetchImpl
        );
      } catch (err) {
        outcome = { ok: false, reason: err.message };
      }

      if (outcome.ok) {
        result.sent += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET last_success_at = ?, fail_count = 0 WHERE id = ?')
          .bind(this.now(), sub.id)
          .run();
      } else if (outcome.gone) {
        result.invalidated += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET is_active = 0, updated_at = ? WHERE id = ?')
          .bind(this.now(), sub.id)
          .run();
      } else {
        result.failed += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?')
          .bind(sub.id)
          .run();
        if (outcome.reason) result.errors.push(String(outcome.reason).slice(0, 200));
      }
    }

    this.recordAudit(actorUserId, {
      action: 'SEND_TEST_PUSH',
      summary: 'Push uji ke perangkat sendiri',
      delivery: result
    });

    if (result.sent === 0) {
      result.warning =
        'Push uji tidak sampai. Periksa izin notifikasi peramban, lalu matikan-aktifkan push agar langganan diperbarui.';
    }

    return result;
  }

  /* --------------------------------------------------------------- riwayat */

  /** Catat tindakan developer. Tidak menyimpan identitas penerima. */
  recordAudit(actorUserId, { action, summary, delivery } = {}) {
    const actor = this.db
      .prepare('SELECT u.full_name AS name, s.role_code AS role FROM users u LEFT JOIN platform_staff s ON s.user_id = u.id WHERE u.id = ?')
      .bind(actorUserId)
      .first();

    try {
      this.db
        .prepare(
          `INSERT INTO platform_audit_log
             (id, actor_user_id, actor_name, actor_role, action, summary,
              result_sent, result_failed, result_skipped, result_invalidated, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          generateId('aud'),
          actorUserId || null,
          actor?.name || null,
          actor?.role || null,
          action,
          summary || null,
          Number(delivery?.sent || 0),
          Number(delivery?.failed || 0),
          Number(delivery?.skipped || 0),
          Number(delivery?.invalidated || 0),
          this.now()
        )
        .run();
    } catch {
      // Riwayat bersifat tambahan: kegagalan mencatat tidak boleh membatalkan
      // pengiriman yang sudah terjadi.
    }
  }

  listAudit({ limit = 30 } = {}) {
    return this.db
      .prepare(
        `SELECT id, actor_user_id, actor_name, actor_role, action, summary,
                result_sent, result_failed, result_skipped, result_invalidated, created_at
         FROM platform_audit_log
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .bind(Math.min(Math.max(Number(limit) || 30, 1), 100))
      .all().results;
  }
}
