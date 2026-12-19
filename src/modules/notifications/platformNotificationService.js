import { generateId } from '../../core/crypto.js';
import { sendWebPush, vapidConfigFromEnv } from './webpush.js';
import { INSTITUTION_TYPES } from '../orgs/orgService.js';

/** Batas pengiriman: maksimal sekian notifikasi per jam per staf platform. */
export const RATE_LIMIT_PER_HOUR = 10;

/** Peran platform yang boleh mengirim notifikasi ke seluruh platform. */
export const NOTIFIER_ROLES = ['PLATFORM_OWNER', 'PLATFORM_SUPPORT'];

export const NOTIFICATION_STATUS = ['AKTIF', 'NONAKTIF', 'ARSIP'];

/** Kode izin yang wajib dimiliki untuk memakai endpoint /api/platform/*. */
export const NOTIFY_PERMISSION = 'platform:notify';

/**
 * Izin terpisah untuk tab "Pemeliharaan" (diagnostik, pratinjau penerima,
 * riwayat tindakan). Sengaja dipisah dari `platform:notify` supaya memegang
 * satu izin tidak otomatis memberi yang lain; server memeriksa keduanya
 * sendiri-sendiri (lihat workers/index.js).
 */
export const MAINTENANCE_PERMISSION = 'platform:maintenance';

/** Izin lama (migrasi 0002) tetap diterima agar akses tidak putus saat migrasi. */
const LEGACY_NOTIFY_PERMISSION = 'platform:notification:manage';

const MAX_TITLE = 120;
const MAX_BODY = 600;
const MAX_URL = 500;
const MAX_REGION = 80;
const MAX_AGE = 130;

/** Batas durasi sembunyi otomatis setelah dibaca (menit). */
export const HIDE_MINUTES_MIN = 1;
export const HIDE_MINUTES_MAX = 1440;
export const HIDE_MINUTES_DEFAULT = 5;

/**
 * Ekspresi SQL usia (tahun penuh) dari kolom tanggal lahir.
 * NULL bila tanggal kosong atau formatnya bukan YYYY-MM-DD.
 * Tidak butuh fungsi kustom, jadi aman di Cloudflare D1 maupun SQLite lokal.
 */
export const AGE_SQL = `(CASE
  WHEN %s IS NULL OR date(%s) IS NULL THEN NULL
  ELSE CAST(strftime('%Y','now') AS INTEGER) - CAST(strftime('%Y',%s) AS INTEGER)
       - (strftime('%m-%d','now') < strftime('%m-%d',%s))
END)`;

/** `ageOf(col)` siap pakai untuk potongan SQL. */
export function sqlAge(column) {
  return `(${AGE_SQL.replace(/%s/g, column)})`;
}

/**
 * Baca `target_institution_types` (JSON array atau teks dipisah koma) menjadi array.
 * Selalu mengembalikan array — kosong berarti "tanpa filter kategori".
 */
export function parseInstitutionTypes(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim().toUpperCase()).filter(Boolean);
  const raw = String(value).trim();
  if (!raw) return [];
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map((v) => String(v).trim().toUpperCase()).filter(Boolean)
        : [];
    } catch {
      return [];
    }
  }
  return raw.split(',').map((v) => v.trim().toUpperCase()).filter(Boolean);
}

/** Notifikasi dari developer/pengelola platform (platform-wide push). */
export class PlatformNotificationService {
  constructor(db, options = {}) {
    this.db = db;
    this.env = options.env || {};
    this.fetchImpl = options.fetchImpl || fetch;
    this.now = options.now || (() => new Date().toISOString());
    this.rateLimitPerHour = options.rateLimitPerHour || RATE_LIMIT_PER_HOUR;
  }

  /**
   * Batas laju pengiriman per staf platform: mencegah salah tekan atau skrip
   * nakal membanjiri seluruh pengguna. Dihitung dari notifikasi yang dibuat
   * dalam 60 menit terakhir oleh akun yang sama.
   */
  assertBelowRateLimit(userId) {
    const since = new Date(Date.parse(this.now()) - 60 * 60 * 1000).toISOString();
    const row = this.db
      .prepare(
        'SELECT COUNT(*) AS total FROM platform_notifications WHERE created_by = ? AND created_at > ?'
      )
      .bind(userId, since)
      .first();
    const total = Number(row?.total || 0);
    if (total >= this.rateLimitPerHour) {
      const err = new Error(
        `Batas pengiriman tercapai: maksimal ${this.rateLimitPerHour} notifikasi per jam per akun. ` +
          'Tunggu sebentar sebelum mengirim lagi.'
      );
      err.status = 429;
      throw err;
    }
  }

  /* ------------------------------------------------------------ otorisasi */

  /** Kembalikan baris platform_staff atau null. */
  getStaff(userId) {
    if (!userId) return null;
    return (
      this.db
        .prepare('SELECT user_id, role_code FROM platform_staff WHERE user_id = ?')
        .bind(userId)
        .first() || null
    );
  }

  /**
   * Apakah akun ini punya izin `platform:notify`?
   * Harus (a) staf platform dengan peran notifier, dan (b) perannya memiliki
   * izin tersebut pada tabel role_permissions.
   */
  hasNotifyPermission(userId) {
    if (!userId) return false;
    const staff = this.getStaff(userId);
    if (!staff || !NOTIFIER_ROLES.includes(staff.role_code)) return false;

    const roleId =
      staff.role_code === 'PLATFORM_OWNER' ? 'role_platform_owner' : 'role_platform_support';

    const row = this.db
      .prepare(
        `SELECT 1 AS ok
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role_id = ? AND p.code IN (?, ?)
         LIMIT 1`
      )
      .bind(roleId, NOTIFY_PERMISSION, LEGACY_NOTIFY_PERMISSION)
      .first();
    return Boolean(row);
  }

  isNotifier(userId) {
    return this.hasNotifyPermission(userId);
  }

  /**
   * Apakah akun ini punya izin `platform:maintenance`?
   * Sama seperti notifikasi: harus staf platform dengan peran yang sah DAN
   * perannya memiliki izin itu di tabel role_permissions.
   */
  hasMaintenancePermission(userId) {
    if (!userId) return false;
    const staff = this.getStaff(userId);
    if (!staff || !NOTIFIER_ROLES.includes(staff.role_code)) return false;

    const roleId =
      staff.role_code === 'PLATFORM_OWNER' ? 'role_platform_owner' : 'role_platform_support';

    const row = this.db
      .prepare(
        `SELECT 1 AS ok
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role_id = ? AND p.code = ?
         LIMIT 1`
      )
      .bind(roleId, MAINTENANCE_PERMISSION)
      .first();
    return Boolean(row);
  }

  /** Ringkasan izin platform milik satu akun (dipakai /api/platform/me). */
  permissionsOf(userId) {
    const list = [];
    if (this.hasNotifyPermission(userId)) list.push(NOTIFY_PERMISSION);
    if (this.hasMaintenancePermission(userId)) list.push(MAINTENANCE_PERMISSION);
    return list;
  }

  assertMaintenance(userId) {
    const staff = this.getStaff(userId);
    if (!staff) {
      const err = new Error('Hanya developer/pengelola platform yang dapat membuka Pemeliharaan');
      err.status = 403;
      throw err;
    }
    if (!NOTIFIER_ROLES.includes(staff.role_code)) {
      const err = new Error('Peran platform Anda tidak berwenang membuka Pemeliharaan');
      err.status = 403;
      throw err;
    }
    if (!this.hasMaintenancePermission(userId)) {
      const err = new Error(`Izin "${MAINTENANCE_PERMISSION}" tidak dimiliki akun ini`);
      err.status = 403;
      throw err;
    }
    return staff;
  }

  assertNotifier(userId) {
    const staff = this.getStaff(userId);
    if (!staff) {
      const err = new Error('Hanya developer/pengelola platform yang dapat mengirim notifikasi');
      err.status = 403;
      throw err;
    }
    if (!NOTIFIER_ROLES.includes(staff.role_code)) {
      const err = new Error('Peran platform Anda tidak berwenang mengirim notifikasi');
      err.status = 403;
      throw err;
    }
    if (!this.hasNotifyPermission(userId)) {
      const err = new Error(`Izin "${NOTIFY_PERMISSION}" tidak dimiliki akun ini`);
      err.status = 403;
      throw err;
    }
    return staff;
  }

  /* -------------------------------------------------------------- validasi */

  normalizeInput({
    title,
    body,
    url,
    image_url,
    target_region,
    expires_at,
    min_age,
    max_age,
    target_institution_types,
    hide_after_minutes
  }) {
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanBody = typeof body === 'string' ? body.trim() : '';

    if (!cleanTitle) this.badRequest('Judul notifikasi wajib diisi');
    if (!cleanBody) this.badRequest('Isi notifikasi wajib diisi');
    if (cleanTitle.length > MAX_TITLE) this.badRequest(`Judul maksimal ${MAX_TITLE} karakter`);
    if (cleanBody.length > MAX_BODY) this.badRequest(`Isi maksimal ${MAX_BODY} karakter`);

    const cleanUrl = this.normalizeUrl(url, 'url');
    const cleanImage = this.normalizeUrl(image_url, 'image_url');

    let cleanRegion = null;
    if (typeof target_region === 'string' && target_region.trim()) {
      cleanRegion = target_region.trim();
      if (cleanRegion.length > MAX_REGION) this.badRequest('Nama wilayah terlalu panjang');
    }

    let cleanExpires = null;
    if (expires_at) {
      const parsed = new Date(expires_at);
      if (Number.isNaN(parsed.getTime())) this.badRequest('Format expires_at tidak valid');
      if (parsed.getTime() <= Date.now()) this.badRequest('expires_at harus di masa depan');
      cleanExpires = parsed.toISOString();
    }

    const cleanMinAge = this.normalizeAge(min_age, 'min_age');
    const cleanMaxAge = this.normalizeAge(max_age, 'max_age');
    if (cleanMinAge !== null && cleanMaxAge !== null && cleanMinAge > cleanMaxAge) {
      this.badRequest('Usia minimum tidak boleh lebih besar dari usia maksimum');
    }

    return {
      title: cleanTitle,
      body: cleanBody,
      url: cleanUrl,
      imageUrl: cleanImage,
      targetRegion: cleanRegion,
      targetInstitutionTypes: this.normalizeInstitutionTypes(target_institution_types),
      expiresAt: cleanExpires,
      minAge: cleanMinAge,
      maxAge: cleanMaxAge,
      hideAfterMinutes: this.normalizeHideMinutes(hide_after_minutes)
    };
  }

  /**
   * Kategori lembaga opsional.
   * Menerima array atau string JSON; kosong berarti tanpa filter (semua jenis).
   * Kode asing ditolak supaya salah ketik tidak diam-diam mengirim ke 0 penerima.
   */
  normalizeInstitutionTypes(value) {
    if (value === undefined || value === null || value === '') return null;

    let list = value;
    if (typeof list === 'string') {
      const raw = list.trim();
      if (!raw) return null;
      if (raw.startsWith('[')) {
        try {
          list = JSON.parse(raw);
        } catch {
          this.badRequest('target_institution_types harus berupa array kode jenis lembaga');
        }
      } else {
        list = raw.split(',');
      }
    }
    if (!Array.isArray(list)) {
      this.badRequest('target_institution_types harus berupa array kode jenis lembaga');
    }

    const codes = [];
    for (const item of list) {
      if (item === null || item === undefined) continue;
      const code = String(item).trim().toUpperCase();
      if (!code) continue;
      if (!INSTITUTION_TYPES.includes(code)) {
        this.badRequest(
          `Jenis lembaga "${code}" tidak dikenal. Pilihan: ${INSTITUTION_TYPES.join(', ')}`
        );
      }
      if (!codes.includes(code)) codes.push(code);
    }

    return codes.length ? codes : null;
  }

  /** Usia opsional: kosong -> null, selain itu bilangan bulat 0..130. */
  normalizeAge(value, label) {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      this.badRequest(`${label} harus bilangan bulat`);
    }
    if (num < 0 || num > MAX_AGE) this.badRequest(`${label} harus antara 0 dan ${MAX_AGE}`);
    return num;
  }

  /** Durasi sembunyi otomatis: default 5 menit bila tidak diisi. */
  normalizeHideMinutes(value) {
    if (value === undefined || value === null || value === '') return HIDE_MINUTES_DEFAULT;
    const num = Number(value);
    if (!Number.isInteger(num) || num < HIDE_MINUTES_MIN || num > HIDE_MINUTES_MAX) {
      this.badRequest(
        `Durasi sembunyi harus bilangan bulat antara ${HIDE_MINUTES_MIN} dan ${HIDE_MINUTES_MAX} menit`
      );
    }
    return num;
  }

  normalizeUrl(value, label) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') this.badRequest(`${label} tidak valid`);
    const raw = value.trim();
    if (!raw) return null;
    if (raw.length > MAX_URL) this.badRequest(`${label} terlalu panjang`);
    // Hanya http(s) atau path internal; tolak javascript:, data:, dsb.
    if (raw.startsWith('/')) return raw;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      this.badRequest(`${label} harus URL http(s) atau path yang diawali "/"`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      this.badRequest(`${label} harus memakai http atau https`);
    }
    return parsed.toString();
  }

  badRequest(message) {
    const err = new Error(message);
    err.status = 400;
    throw err;
  }

  /* --------------------------------------------------------------- kirim */

  /**
   * Buat notifikasi lalu kirim push ke penerima yang berhak.
   * @returns {Promise<{notification: object, delivery: object}>}
   */
  async create(rawInput, createdByUserId) {
    this.assertNotifier(createdByUserId);
    const input = this.normalizeInput(rawInput || {});

    if (input.targetRegion) {
      const known = this.listRegions();
      if (known.length > 0 && !known.some((r) => r.toLowerCase() === input.targetRegion.toLowerCase())) {
        this.badRequest(
          `Wilayah "${input.targetRegion}" belum terdaftar pada profil unit mana pun. Pilihan: ${known.join(', ')}`
        );
      }
    }

    this.assertBelowRateLimit(createdByUserId);

    const id = generateId('pnt');
    const createdAt = this.now();

    this.db
      .prepare(
        `INSERT INTO platform_notifications
           (id, title, body, url, image_url, target_region, target_institution_types,
            created_by, created_at, expires_at,
            min_age, max_age, hide_after_minutes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF')`
      )
      .bind(
        id,
        input.title,
        input.body,
        input.url,
        input.imageUrl,
        input.targetRegion,
        input.targetInstitutionTypes ? JSON.stringify(input.targetInstitutionTypes) : null,
        createdByUserId,
        createdAt,
        input.expiresAt,
        input.minAge,
        input.maxAge,
        input.hideAfterMinutes
      )
      .run();

    const notification = this.getById(id);
    const delivery = await this.dispatch(notification);
    return { notification, delivery };
  }

  /**
   * Syarat kelayakan sebuah notifikasi terhadap satu pengguna, dalam SQL.
   * Dipakai bersama oleh pengiriman push (`listRecipients`) dan daftar di
   * aplikasi (`listForUser`) supaya keduanya tidak pernah berbeda perilaku.
   *
   * @param {string} alias    alias tabel platform_notifications
   * @param {string} userExpr ekspresi id pengguna: `u.id` (korrelated) atau `?`
   *
   * Aturan:
   *  - `target_region` kosong             -> tidak membatasi wilayah
   *  - `target_institution_types` kosong  -> tidak membatasi kategori lembaga
   *  - `min_age`/`max_age` kosong         -> tidak membatasi usia (opsional penuh)
   *
   * Bila `userExpr` = `?`, urutan pengikatan: pengguna, pengguna, pengguna, pengguna.
   */
  eligibilitySql(alias = 'n', userExpr = '?') {
    const types = `json_each(CASE WHEN json_valid(${alias}.target_institution_types)
                                  THEN ${alias}.target_institution_types ELSE '[]' END)`;
    return `(
            (${alias}.target_region IS NULL
              OR EXISTS (
                SELECT 1
                FROM memberships m
                JOIN institution_profiles ip ON ip.unit_id = m.unit_id
                WHERE m.user_id = ${userExpr}
                  AND m.status = 'ACTIVE'
                  AND ip.region IS NOT NULL
                  AND LOWER(ip.region) = LOWER(${alias}.target_region)
              ))
            AND (CASE WHEN json_valid(${alias}.target_institution_types)
                      THEN json_array_length(${alias}.target_institution_types) ELSE 0 END = 0
              OR EXISTS (
                SELECT 1
                FROM memberships m
                JOIN organization_units ou ON ou.id = m.unit_id
                WHERE m.user_id = ${userExpr}
                  AND m.status = 'ACTIVE'
                  AND ou.institution_type IN (SELECT UPPER(value) FROM ${types})
              ))
            AND (
              (${alias}.min_age IS NULL AND ${alias}.max_age IS NULL)
              OR (
                EXISTS (SELECT 1 FROM member_profiles mp
                        WHERE mp.user_id = ${userExpr} AND mp.birth_date IS NOT NULL)
                AND EXISTS (
                  SELECT 1 FROM member_profiles mp
                  WHERE mp.user_id = ${userExpr}
                    AND mp.birth_date IS NOT NULL
                    AND ${sqlAge('mp.birth_date')} BETWEEN COALESCE(${alias}.min_age, 0)
                                                      AND COALESCE(${alias}.max_age, ${MAX_AGE})
                )
              )
            )
          )`;
  }

  /**
   * Daftar penerima push:
   *  1. Langganan push aktif dan pengguna belum menonaktifkan notifikasi platform.
   *  2. Cocok wilayah, kategori lembaga, dan rentang usia (semuanya opsional).
   *
   * Filter diambil dari baris notifikasi di database (bukan dari argumen) agar
   * push dan daftar di aplikasi memakai sumber kebenaran yang sama.
   */
  listRecipients({ notificationId } = {}) {
    const sql = `
      SELECT u.id AS user_id, s.id AS subscription_id, s.endpoint, s.p256dh, s.auth
      FROM users u
      JOIN push_subscriptions s ON s.user_id = u.id AND s.is_active = 1
      LEFT JOIN notification_preferences p ON p.user_id = u.id
      JOIN platform_notifications n ON n.id = ?
      WHERE u.is_active = 1
        AND COALESCE(p.platform_notifications, 1) = 1
        AND ${this.eligibilitySql('n', 'u.id')}
      ORDER BY u.id, s.id`;

    return this.db.prepare(sql).bind(notificationId).all().results;
  }

  /**
   * Kirim push untuk satu notifikasi. Idempotent: baris di notification_logs
   * sudah ada untuk pasangan (notification, subscription) berarti dilewati.
   */
  async dispatch(notification) {
    const config = vapidConfigFromEnv(this.env);
    const recipients = this.listRecipients({ notificationId: notification.id });

    const delivery = {
      targeted: recipients.length,
      sent: 0,
      skipped: 0,
      failed: 0,
      invalidated: 0,
      configured: Boolean(config.publicKey && config.privateKey),
      minAge: notification.min_age ?? null,
      maxAge: notification.max_age ?? null,
      targetInstitutionTypes: parseInstitutionTypes(notification.target_institution_types)
    };

    const warnings = [];
    if (recipients.length === 0) {
      // Jangan gagal diam-diam: developer harus tahu tidak ada penerima yang cocok.
      warnings.push(
        'Tidak ada penerima yang cocok dengan filter ini. Notifikasi tetap tersimpan, ' +
        'tetapi tidak ada pengguna yang menerima push atau melihatnya di aplikasi. ' +
        'Longgarkan filter wilayah/kategori/usia.'
      );
    }

    if (!delivery.configured) {
      warnings.push(
        'Kunci VAPID belum disetel: notifikasi tersimpan dan tampil di aplikasi, tetapi push tidak dikirim.'
      );
    }

    if (warnings.length) delivery.warning = warnings.join(' ');

    for (const recipient of recipients) {
      const already = this.db
        .prepare(
          'SELECT id FROM notification_logs WHERE notification_id = ? AND subscription_id = ?'
        )
        .bind(notification.id, recipient.subscription_id)
        .first();

      if (already) {
        delivery.skipped += 1;
        continue;
      }

      let result;
      if (!delivery.configured) {
        result = { ok: false, skipped: true, reason: delivery.warning };
      } else {
        try {
          result = await sendWebPush(
            {
              endpoint: recipient.endpoint,
              keys: { p256dh: recipient.p256dh, auth: recipient.auth }
            },
            this.buildPushPayload(notification),
            config,
            this.fetchImpl
          );
        } catch (err) {
          result = { ok: false, reason: err.message };
        }
      }

      let status = 'FAILED';
      if (result.ok) status = 'SENT';
      else if (result.skipped) status = 'SKIPPED';

      this.db
        .prepare(
          `INSERT OR IGNORE INTO notification_logs
             (id, notification_id, user_id, subscription_id, channel, status, detail)
           VALUES (?, ?, ?, ?, 'WEBPUSH', ?, ?)`
        )
        .bind(
          generateId('nlg'),
          notification.id,
          recipient.user_id,
          recipient.subscription_id,
          status,
          result.reason || null
        )
        .run();

      if (status === 'SENT') {
        delivery.sent += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET last_success_at = ?, fail_count = 0 WHERE id = ?')
          .bind(this.now(), recipient.subscription_id)
          .run();
      } else if (status === 'SKIPPED') {
        delivery.skipped += 1;
      } else {
        delivery.failed += 1;
      }

      if (result.gone) {
        delivery.invalidated += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET is_active = 0, updated_at = ? WHERE id = ?')
          .bind(this.now(), recipient.subscription_id)
          .run();
      } else if (status === 'FAILED') {
        this.db
          .prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?')
          .bind(recipient.subscription_id)
          .run();
      }
    }

    return delivery;
  }

  /** Payload push; `type: "platform"` membedakannya dari pengingat waktu sholat. */
  buildPushPayload(notification) {
    return {
      type: 'platform',
      notificationId: notification.id,
      title: notification.title,
      body: notification.body,
      url: notification.url || null,
      image: notification.image_url || null,
      targetRegion: notification.target_region || null,
      minAge: notification.min_age ?? null,
      maxAge: notification.max_age ?? null,
      hideAfterMinutes: notification.hide_after_minutes ?? HIDE_MINUTES_DEFAULT,
      sentAt: notification.created_at
    };
  }

  /* ------------------------------------------------------------ pembacaan */

  getById(notificationId) {
    const row = this.db
      .prepare(
        `SELECT n.id, n.title, n.body, n.url, n.image_url, n.target_region,
                n.target_institution_types, n.created_by,
                n.created_at, n.expires_at, n.status,
                n.min_age, n.max_age, n.hide_after_minutes,
                u.full_name AS created_by_name
         FROM platform_notifications n
         LEFT JOIN users u ON u.id = n.created_by
         WHERE n.id = ?`
      )
      .bind(notificationId)
      .first();
    return row ? this.withParsedTypes(row) : null;
  }

  /**
   * Di database jenis lembaga disimpan sebagai teks JSON; API selalu
   * mengembalikan array agar klien tidak perlu mengurai sendiri.
   */
  withParsedTypes(row) {
    if (!row) return row;
    return { ...row, target_institution_types: parseInstitutionTypes(row.target_institution_types) };
  }

  /** Daftar untuk manajemen (developer). */
  listAll({ status = null, limit = 100 } = {}) {
    const params = [];
    let sql = `
      SELECT n.id, n.title, n.body, n.url, n.image_url, n.target_region,
             n.target_institution_types, n.created_by,
             n.created_at, n.expires_at, n.status,
             n.min_age, n.max_age, n.hide_after_minutes,
             u.full_name AS created_by_name,
             (SELECT COUNT(*) FROM notification_logs l WHERE l.notification_id = n.id AND l.status = 'SENT') AS sent_count,
             (SELECT COUNT(*) FROM notification_logs l WHERE l.notification_id = n.id AND l.status = 'FAILED') AS failed_count
      FROM platform_notifications n
      LEFT JOIN users u ON u.id = n.created_by`;

    if (status) {
      sql += ' WHERE n.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY n.created_at DESC LIMIT ?';
    params.push(Math.min(Number(limit) || 100, 200));

    return this.db
      .prepare(sql)
      .bind(...params)
      .all()
      .results.map((row) => this.withParsedTypes(row));
  }

  /** Wilayah yang tersedia (dari profil unit) untuk pilihan penargetan. */
  listRegions() {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT ip.region AS region
         FROM institution_profiles ip
         WHERE ip.region IS NOT NULL AND TRIM(ip.region) <> ''
         ORDER BY ip.region COLLATE NOCASE ASC`
      )
      .all().results;
    return rows.map((r) => r.region);
  }

  /** Nonaktifkan notifikasi (tidak dikirim lagi, tetap tersimpan sebagai arsip). */
  deactivate(notificationId, actorUserId) {
    this.assertNotifier(actorUserId);
    const existing = this.getById(notificationId);
    if (!existing) {
      const err = new Error('Notifikasi tidak ditemukan');
      err.status = 404;
      throw err;
    }
    this.db
      .prepare("UPDATE platform_notifications SET status = 'NONAKTIF' WHERE id = ?")
      .bind(notificationId)
      .run();
    return this.getById(notificationId);
  }

  /* ------------------------------------------------------- sisi pengguna */

  /**
   * Notifikasi yang berhak dilihat pengguna.
   *
   * Syarat tampil:
   *  - status AKTIF dan belum kedaluwarsa,
   *  - cocok wilayahnya (bila ditujukan ke satu wilayah),
   *  - cocok rentang usia (bila min_age/max_age diisi; tanpa tanggal lahir = tidak tampil),
   *  - belum dibaca, ATAU sudah dibaca tetapi belum lewat `hide_after_minutes`
   *    menit sejak `read_at`. Lewat dari itu notifikasi hilang dari daftar aktif.
   */
  listForUser(userId, { unreadOnly = false } = {}) {
    const params = [userId];
    let sql = `
      SELECT n.id, n.title, n.body, n.url, n.image_url, n.target_region,
             n.target_institution_types, n.created_at,
             n.expires_at, n.min_age, n.max_age, n.hide_after_minutes,
             CASE WHEN r.notification_id IS NULL THEN 0 ELSE 1 END AS is_read,
             r.read_at,
             CASE
               WHEN r.read_at IS NULL THEN NULL
               ELSE strftime('%Y-%m-%dT%H:%M:%fZ',
                             datetime(r.read_at, '+' || COALESCE(n.hide_after_minutes, ${HIDE_MINUTES_DEFAULT}) || ' minutes'))
             END AS hide_at
      FROM platform_notifications n
      LEFT JOIN user_notification_reads r
        ON r.notification_id = n.id AND r.user_id = ?
      WHERE n.status = 'AKTIF'
        AND (n.expires_at IS NULL OR n.expires_at > ?)
        AND ${this.eligibilitySql('n', '?')}
        AND (
          r.read_at IS NULL
          -- date-time SQLite memakai format "...T..:..:.." (bukan ISO dengan Z),
          -- jadi harus dinormalkan dulu agar perbandingan dengan now() benar.
          OR strftime('%Y-%m-%dT%H:%M:%fZ',
                      datetime(r.read_at, '+' || COALESCE(n.hide_after_minutes, ${HIDE_MINUTES_DEFAULT}) || ' minutes')) > ?
        )
        -- Preferensi pengguna berlaku untuk push DAN daftar di aplikasi:
        -- kalau dimatikan, notifikasi tidak ditampilkan sama sekali.
        AND COALESCE(
          (SELECT p.platform_notifications FROM notification_preferences p WHERE p.user_id = ?),
          1
        ) = 1`;
    const now = this.now();
    params.push(now, userId, userId, userId, userId, now, userId);

    if (unreadOnly) sql += ' AND r.notification_id IS NULL';
    sql += ' ORDER BY n.created_at DESC';

    return this.db
      .prepare(sql)
      .bind(...params)
      .all()
      .results.map((row) => this.withParsedTypes(row));
  }

  unreadCount(userId) {
    return this.listForUser(userId, { unreadOnly: true }).length;
  }

  /** Tandai dibaca. Idempotent: klik ganda tidak menggeser waktu baca pertama. */
  markRead(userId, notificationId) {
    const visible = this.listForUser(userId).find((n) => n.id === notificationId);
    if (!visible) {
      const err = new Error('Notifikasi tidak ditemukan');
      err.status = 404;
      throw err;
    }

    this.db
      .prepare(
        'INSERT OR IGNORE INTO user_notification_reads (user_id, notification_id, read_at) VALUES (?, ?, ?)'
      )
      .bind(userId, notificationId, this.now())
      .run();

    // Waktu baca tersimpan dipakai kembali supaya timer tidak di-reset.
    const stored = this.db
      .prepare('SELECT read_at FROM user_notification_reads WHERE user_id = ? AND notification_id = ?')
      .bind(userId, notificationId)
      .first();

    const minutes = visible.hide_after_minutes ?? HIDE_MINUTES_DEFAULT;
    const readAt = stored?.read_at || this.now();
    return {
      notificationId,
      isRead: true,
      readAt,
      hideAfterMinutes: minutes,
      hideAt: addMinutesIso(readAt, minutes)
    };
  }

  markAllRead(userId) {
    const unread = this.listForUser(userId, { unreadOnly: true });
    const readAt = this.now();
    for (const n of unread) {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO user_notification_reads (user_id, notification_id, read_at) VALUES (?, ?, ?)'
        )
        .bind(userId, n.id, readAt)
        .run();
    }
    return { marked: unread.length, readAt };
  }

  /**
   * "Riwayat": notifikasi yang sudah dibaca dan sudah lewat jendela sembunyi.
   * Boleh ditampilkan terpisah, tetapi tidak lagi dihitung sebagai aktif.
   */
  listHistoryForUser(userId, { limit = 50 } = {}) {
    return this.db
      .prepare(
        `SELECT n.id, n.title, n.body, n.url, n.image_url, n.target_region, n.created_at,
                n.expires_at, n.min_age, n.max_age, n.hide_after_minutes,
                1 AS is_read, r.read_at
         FROM platform_notifications n
         JOIN user_notification_reads r
           ON r.notification_id = n.id AND r.user_id = ?
         WHERE n.status = 'AKTIF'
           AND (n.expires_at IS NULL OR n.expires_at > ?)
           AND datetime(r.read_at, '+' || COALESCE(n.hide_after_minutes, ${HIDE_MINUTES_DEFAULT}) || ' minutes') <= ?
         ORDER BY r.read_at DESC
         LIMIT ?`
      )
      .bind(userId, this.now(), this.now(), Math.min(Number(limit) || 50, 200))
      .all().results;
  }

  /* ----------------------------------------------------------- preferensi */

  getPreferences(userId) {
    const row = this.db
      .prepare(
        `SELECT platform_notifications, prayer_reminders, organization_notifications
         FROM notification_preferences WHERE user_id = ?`
      )
      .bind(userId)
      .first();
    return {
      platformNotifications: row ? row.platform_notifications === 1 : true,
      prayerReminders: row ? row.prayer_reminders === 1 : true,
      // Kolom baru (migrasi 0009). Bila baris lama belum punya nilainya,
      // anggap bersedia menerima — sama seperti bawaan kolom.
      organizationNotifications:
        row && row.organization_notifications !== null && row.organization_notifications !== undefined
          ? row.organization_notifications === 1
          : true
    };
  }

  savePreferences(userId, { platformNotifications, prayerReminders, organizationNotifications }) {
    const current = this.getPreferences(userId);
    const next = {
      platformNotifications:
        typeof platformNotifications === 'boolean'
          ? platformNotifications
          : current.platformNotifications,
      prayerReminders:
        typeof prayerReminders === 'boolean' ? prayerReminders : current.prayerReminders,
      organizationNotifications:
        typeof organizationNotifications === 'boolean'
          ? organizationNotifications
          : current.organizationNotifications
    };

    this.db
      .prepare(
        `INSERT INTO notification_preferences
           (user_id, platform_notifications, prayer_reminders, organization_notifications, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           platform_notifications = excluded.platform_notifications,
           prayer_reminders = excluded.prayer_reminders,
           organization_notifications = excluded.organization_notifications,
           updated_at = excluded.updated_at`
      )
      .bind(
        userId,
        next.platformNotifications ? 1 : 0,
        next.prayerReminders ? 1 : 0,
        next.organizationNotifications ? 1 : 0,
        this.now()
      )
      .run();

    return next;
  }

  /* ------------------------------------------------------- langganan push */

  /** Simpan/perbarui langganan push satu perangkat. */
  saveSubscription(userId, { endpoint, keys }) {
    if (!endpoint || !keys || !keys.p256dh || !keys.auth) {
      this.badRequest('Data langganan push tidak lengkap');
    }
    const existing = this.db
      .prepare('SELECT id, user_id FROM push_subscriptions WHERE endpoint = ?')
      .bind(endpoint)
      .first();

    if (existing) {
      // Perangkat sama bisa dipakai akun lain: pindahkan kepemilikannya.
      this.db
        .prepare(
          `UPDATE push_subscriptions
           SET user_id = ?, p256dh = ?, auth = ?, is_active = 1, fail_count = 0, updated_at = ?
           WHERE id = ?`
        )
        .bind(userId, keys.p256dh, keys.auth, this.now(), existing.id)
        .run();
      return { id: existing.id, updated: true };
    }

    const id = generateId('psb');
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .bind(id, userId, endpoint, keys.p256dh, keys.auth)
      .run();
    return { id, updated: false };
  }

  removeSubscription(userId, endpoint) {
    const res = this.db
      .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
      .bind(userId, endpoint)
      .run();
    return { removed: res.meta.changes > 0 };
  }

  countActiveSubscriptions(userId) {
    const rows = this.db
      .prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ? AND is_active = 1')
      .bind(userId)
      .all().results;
    return rows[0] ? rows[0].n : 0;
  }

  /**
   * Ringkasan perangkat penerima push untuk satu akun (tanpa membocorkan
   * endpoint maupun kunci rahasia: hanya jumlah dan tanggal).
   */
  subscriptionSummary(userId) {
    const rows = this.db
      .prepare(
        `SELECT is_active, COUNT(*) AS n,
                SUM(CASE WHEN fail_count > 0 THEN 1 ELSE 0 END) AS with_failures,
                MAX(last_success_at) AS last_success_at,
                MAX(updated_at) AS last_updated_at
         FROM push_subscriptions
         WHERE user_id = ?
         GROUP BY is_active`
      )
      .bind(userId)
      .all().results;

    let active = 0;
    let inactive = 0;
    let withFailures = 0;
    let lastSuccessAt = null;
    let lastUpdatedAt = null;
    for (const row of rows) {
      const n = Number(row.n || 0);
      if (Number(row.is_active) === 1) active += n;
      else inactive += n;
      withFailures += Number(row.with_failures || 0);
      if (row.last_success_at && (!lastSuccessAt || row.last_success_at > lastSuccessAt)) {
        lastSuccessAt = row.last_success_at;
      }
      if (row.last_updated_at && (!lastUpdatedAt || row.last_updated_at > lastUpdatedAt)) {
        lastUpdatedAt = row.last_updated_at;
      }
    }

    return { active, inactive, withFailures, lastSuccessAt, lastUpdatedAt };
  }

  /* --------------------------------------------------- profil anggota (usia) */

  /** Simpan/perbarui tanggal lahir anggota (dipakai filter usia notifikasi). */
  saveMemberBirthDate(userId, birthDate) {
    if (birthDate !== null && birthDate !== undefined && String(birthDate).trim() !== '') {
      const value = String(birthDate).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        this.badRequest('Format tanggal lahir harus YYYY-MM-DD');
      }
      const parsed = new Date(`${value}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime())) this.badRequest('Tanggal lahir tidak valid');
      if (parsed.getTime() > Date.now()) this.badRequest('Tanggal lahir tidak boleh di masa depan');
      birthDate = value;
    } else {
      birthDate = null;
    }

    const exists = this.db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
    if (!exists) {
      const err = new Error('Pengguna tidak ditemukan');
      err.status = 404;
      throw err;
    }

    this.db
      .prepare(
        `INSERT INTO member_profiles (user_id, birth_date, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           birth_date = excluded.birth_date,
           updated_at = excluded.updated_at`
      )
      .bind(userId, birthDate, this.now())
      .run();

    return { userId, birthDate, age: ageFromBirthDate(birthDate) };
  }

  getMemberProfile(userId) {
    const row = this.db
      .prepare('SELECT user_id, birth_date, gender, address FROM member_profiles WHERE user_id = ?')
      .bind(userId)
      .first();
    return {
      userId,
      birthDate: row?.birth_date || null,
      age: ageFromBirthDate(row?.birth_date || null),
      gender: row?.gender || null,
      address: row?.address || null
    };
  }

  /* ------------------------------------------------------------- wilayah */

  /** Simpan/perbarui profil unit (termasuk wilayah) — dipakai uji & pengaturan unit. */
  saveUnitProfile(unitId, { region, address } = {}) {
    const unit = this.db
      .prepare('SELECT id FROM organization_units WHERE id = ?')
      .bind(unitId)
      .first();
    if (!unit) {
      const err = new Error('Unit tidak ditemukan');
      err.status = 404;
      throw err;
    }
    this.db
      .prepare(
        `INSERT INTO institution_profiles (unit_id, region, address, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(unit_id) DO UPDATE SET
           region = excluded.region,
           address = excluded.address,
           updated_at = excluded.updated_at`
      )
      .bind(unitId, region || null, address || null, this.now())
      .run();
    return { unitId, region: region || null, address: address || null };
  }

  /** Jadikan pengguna staf platform (dipakai saat bootstrap developer pertama). */
  grantPlatformRole(userId, roleCode, grantedBy = null) {
    if (
      !NOTIFIER_ROLES.includes(roleCode) &&
      roleCode !== 'PLATFORM_AUDITOR' &&
      roleCode !== 'PLATFORM_FINANCE'
    ) {
      this.badRequest(`Peran platform tidak valid: ${roleCode}`);
    }
    this.db
      .prepare(
        `INSERT INTO platform_staff (user_id, role_code, granted_by) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET role_code = excluded.role_code`
      )
      .bind(userId, roleCode, grantedBy)
      .run();
    return this.getStaff(userId);
  }
}

/* ---------------------------------------------------------------- bantuan */

/**
 * Usia (tahun penuh) dari tanggal lahir `YYYY-MM-DD`, dihitung terhadap
 * tanggal hari ini. Dipakai untuk menampilkan data; penyaringan notifikasi
 * memakai ekspresi SQL yang setara (lihat `sqlAge`).
 */
export function ageFromBirthDate(birthDate) {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}/.test(String(birthDate))) return null;
  const born = new Date(`${String(birthDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - born.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < born.getUTCDate())) age -= 1;
  return age >= 0 ? age : null;
}

/** ISO timestamp + n menit (untuk `hideAt`). */
export function addMinutesIso(iso, minutes) {
  const base = new Date(iso);
  if (Number.isNaN(base.getTime())) return null;
  return new Date(base.getTime() + Number(minutes) * 60_000).toISOString();
}
