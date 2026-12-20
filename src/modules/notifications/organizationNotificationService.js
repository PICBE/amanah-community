/**
 * organizationNotificationService.js
 *
 * Siaran notifikasi dari PENGELOLA ORGANISASI ke anggota organisasinya sendiri.
 *
 * Batas yang dipegang modul ini (dan tidak dilanggar oleh endpoint mana pun):
 *
 *  1. Izin, bukan tebakan peran. Kewenangan diperiksa lewat tabel
 *     `role_permissions` + `permissions` dengan kode `organization:notify`.
 *     Siapa pun yang perannya diberi izin itu boleh mengirim — tidak ada
 *     daftar nama peran yang ditulis di kode.
 *
 *  2. Cakupan SELALU per organisasi. Setiap baris punya `organization_id`, dan
 *     daftar penerima dihitung dari `memberships` ACTIVE yang unitnya berada
 *     di organisasi tersebut. Pengelola organisasi A tidak pernah bisa
 *     mengirim ke, melihat, atau menandai-baca notifikasi organisasi B.
 *
 *  3. Pengguna TIDAK punya hak siaran. Hanya pengelola organisasi (OWNER/KETUA
 *     sesuai seed 0009) yang bisa mengirim; anggota hanya membaca.
 *
 *  4. Kanal berbeda dari notifikasi platform. Notifikasi developer tetap di
 *     `platform_notifications` dengan izin `platform:notify`, filter wilayah
 *     dan usia. Menyatukannya akan mencampur dua model otorisasi dalam satu
 *     tabel — sumber kebocoran lintas tenant yang paling sulit diaudit.
 *
 *  5. Preferensi pengguna dihormati. Bila `organization_notifications`
 *     dimatikan pada `notification_preferences`, siaran organisasi tidak
 *     didorong sebagai push DAN tidak muncul di lonceng.
 */

import { generateId } from '../../core/crypto.js';
import { vapidConfigFromEnv, sendWebPush } from './webpush.js';

/** Kode izin yang wajib dimiliki untuk mengirim siaran organisasi. */
export const ORG_NOTIFY_PERMISSION = 'organization:notify';

/** Batas kiriman per jam per pengguna (mencegah spam dari satu akun). */
export const ORG_NOTIFY_RATE_LIMIT_PER_HOUR = 20;

/** Status yang sah untuk sebuah siaran organisasi. */
export const ORG_NOTIFICATION_STATUS = ['AKTIF', 'NONAKTIF', 'ARSIP'];

const MAX_TITLE = 120;
const MAX_BODY = 2000;
const MAX_URL = 500;
const MAX_NAME = 160;

/** Waktu sekarang dalam format yang sama dengan default kolom SQLite. */
function nowIso() {
  return new Date().toISOString();
}

export class OrganizationNotificationService {
  /**
   * @param {object} db     adaptor D1/SQLite (prepare/bind/first/all/run)
   * @param {object} options { env, fetchImpl, rateLimitPerHour }
   */
  constructor(db, options = {}) {
    this.db = db;
    this.env = options.env || {};
    this.fetchImpl = options.fetchImpl || null;
    this.rateLimitPerHour = options.rateLimitPerHour || ORG_NOTIFY_RATE_LIMIT_PER_HOUR;
  }

  /* ------------------------------------------------------- kewenangan */

  /**
   * Organisasi tempat pengguna benar-benar boleh mengirim siaran, beserta
   * unit-unit di dalamnya yang menjadi dasar kewenangan itu.
   *
   * Satu query, satu bentuk hasil — dipakai oleh semua endpoint supaya
   * "daftar organisasi yang tampil" dan "organisasi yang boleh dikirimi"
   * tidak pernah berbeda.
   *
   * ADR 0002 (Fase 3): setelah migrasi 0012 mencabut izin ini dari peran
   * UNIT, sumber kewenangan siaran hanya `organization_memberships` (ORG_OWNER).
   * Baris dari `memberships` TETAP dibaca untuk dua alasan: (a) database yang
   * belum menjalankan 0012 tidak mendadak kehilangan wewenang, dan (b) unit
   * asal pengumuman (`unitId`) hanya bisa divalidasi bila unit-unitnya
   * diketahui. Yang menentukan boleh/tidaknya tetap izin di `role_permissions`,
   * bukan nama peran.
   */
  authorizedOrganizations(userId) {
    if (!userId) return [];
    const rows = this.db
      .prepare(
        `SELECT o.id AS organization_id,
                o.name AS organization_name,
                u.id AS unit_id,
                u.name AS unit_name,
                u.code AS unit_code
         FROM memberships m
         JOIN organization_units u ON u.id = m.unit_id
         JOIN organizations o ON o.id = u.organization_id
         WHERE m.user_id = ?
           AND m.status = 'ACTIVE'
           AND m.role_id IN (
             SELECT rp.role_id
             FROM role_permissions rp
             JOIN permissions p ON p.id = rp.permission_id
             WHERE p.code = ?
           )
         ORDER BY o.name COLLATE NOCASE ASC, u.name COLLATE NOCASE ASC`
      )
      .bind(userId, ORG_NOTIFY_PERMISSION)
      .all().results;

    const byOrg = new Map();
    for (const row of rows) {
      if (!byOrg.has(row.organization_id)) {
        byOrg.set(row.organization_id, {
          id: row.organization_id,
          name: row.organization_name,
          units: []
        });
      }
      byOrg.get(row.organization_id).units.push({
        id: row.unit_id,
        name: row.unit_name,
        code: row.unit_code
      });
    }

    // Pengelola organisasi yang bukan anggota unit mana pun (dan setiap
    // ORG_OWNER setelah 0012) masuk dari sini, dengan `units: []` — sah.
    const orgRows = this.db
      .prepare(
        `SELECT o.id AS organization_id, o.name AS organization_name
         FROM organization_memberships om
         JOIN organizations o ON o.id = om.organization_id
         WHERE om.user_id = ?
           AND om.status = 'ACTIVE'
           AND om.role_id IN (
             SELECT rp.role_id
             FROM role_permissions rp
             JOIN permissions p ON p.id = rp.permission_id
             WHERE p.code = ?
           )
         ORDER BY o.name COLLATE NOCASE ASC`
      )
      .bind(userId, ORG_NOTIFY_PERMISSION)
      .all().results;

    for (const row of orgRows || []) {
      if (!byOrg.has(row.organization_id)) {
        byOrg.set(row.organization_id, {
          id: row.organization_id,
          name: row.organization_name,
          units: []
        });
      }
    }

    // Wewenang tingkat organisasi berlaku untuk SELURUH unit di bawahnya,
    // bukan hanya unit tempat ia kebetulan menjadi anggota. Setelah 0012 unit
    // OWNER tidak lagi memegang `organization:notify`, jadi tanpa langkah ini
    // `units` kosong dan unit asal pengumuman selalu ditolak
    // ("Unit asal tidak berada di organisasi Anda"). Daftar unit di sini juga
    // yang dipakai panel untuk memilih unit asal, jadi harus lengkap.
    for (const org of byOrg.values()) {
      const unitRows = this.db
        .prepare(
          `SELECT id, name, code FROM organization_units
           WHERE organization_id = ?
           ORDER BY name COLLATE NOCASE ASC`
        )
        .bind(org.id)
        .all().results;
      for (const unit of unitRows || []) {
        if (!org.units.some((u) => u.id === unit.id)) org.units.push(unit);
      }
    }

    return Array.from(byOrg.values());
  }

  /**
   * Apakah pengguna adalah "orang di dalam organisasi": anggota unit AKTIF
   * ATAU pengelola organisasi AKTIF (`organization_memberships`).
   *
   * Kenapa harus dua sumber: setelah migrasi 0012, pemegang ORG_OWNER bisa
   * saja tidak menjadi anggota unit mana pun. Kalau penerima hanya dihitung
   * dari `memberships`, pengelola organisasi tidak akan pernah menerima
   * pengumumannya sendiri dan `recipient_count` berbohong.
   *
   * Dipakai sebagai satu-satunya definisi "anggota organisasi" oleh
   * countRecipients/listPushRecipients/listForUser; jangan menyalin logikanya
   * ke tempat lain tanpa mengubah ketiganya sekaligus.
   */
  isOrganizationPerson(organizationId, userId) {
    const row = this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM memberships m
              JOIN organization_units ou ON ou.id = m.unit_id
             WHERE m.user_id = ? AND m.status = 'ACTIVE'
               AND ou.organization_id = ?)
         + (SELECT COUNT(*) FROM organization_memberships om
             WHERE om.user_id = ? AND om.status = 'ACTIVE'
               AND om.organization_id = ?) AS total`
      )
      .bind(userId, organizationId, userId, organizationId)
      .first();
    return Boolean(row && Number(row.total) > 0);
  }

  /** Apakah pengguna boleh mengirim siaran untuk organisasi ini. */
  canSendFor(userId, organizationId) {
    return this.authorizedOrganizations(userId).some((o) => o.id === organizationId);
  }

  assertCanSend(userId, organizationId) {
    if (!organizationId) {
      const err = new Error('organizationId wajib diisi');
      err.status = 400;
      throw err;
    }
    if (!this.canSendFor(userId, organizationId)) {
      const err = new Error(
        'Anda tidak memiliki wewenang mengirim pengumuman untuk organisasi ini'
      );
      err.status = 403;
      throw err;
    }
  }

  /**
   * Jumlah anggota aktif yang akan menerima siaran organisasi.
   * Dihitung dari keanggotaan, bukan dari langganan push: siaran tetap masuk
   * ke lonceng aplikasi walau perangkatnya belum berlangganan push.
   */
  countRecipients(organizationId) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total FROM (
           SELECT usr.id AS user_id
           FROM memberships m
           JOIN organization_units u ON u.id = m.unit_id
           JOIN users usr ON usr.id = m.user_id
           WHERE u.organization_id = ?
             AND m.status = 'ACTIVE'
             AND usr.is_active = 1
           UNION
           SELECT usr.id AS user_id
           FROM organization_memberships om
           JOIN users usr ON usr.id = om.user_id
           WHERE om.organization_id = ?
             AND om.status = 'ACTIVE'
             AND usr.is_active = 1
         )`
      )
      .bind(organizationId, organizationId)
      .first();
    return row && row.total ? Number(row.total) : 0;
  }

  /**
   * Penerima push: anggota aktif organisasi yang punya langganan push aktif
   * dan belum mematikan notifikasi organisasi.
   */
  listPushRecipients(organizationId) {
    return this.db
      .prepare(
        `SELECT DISTINCT usr.id AS user_id, s.id AS subscription_id, s.endpoint, s.p256dh, s.auth
         FROM users usr
         JOIN push_subscriptions s ON s.user_id = usr.id AND s.is_active = 1
         LEFT JOIN notification_preferences p ON p.user_id = usr.id
         WHERE usr.is_active = 1
           AND COALESCE(p.organization_notifications, 1) = 1
           AND (
             EXISTS (
               SELECT 1
               FROM memberships m
               JOIN organization_units u ON u.id = m.unit_id
               WHERE m.user_id = usr.id
                 AND m.status = 'ACTIVE'
                 AND u.organization_id = ?
             )
             OR EXISTS (
               SELECT 1
               FROM organization_memberships om
               WHERE om.user_id = usr.id
                 AND om.status = 'ACTIVE'
                 AND om.organization_id = ?
             )
           )
         ORDER BY usr.id, s.id`
      )
      .bind(organizationId, organizationId)
      .all().results;
  }

  /* ------------------------------------------------------ normalisasi */

  badRequest(message) {
    const err = new Error(message);
    err.status = 400;
    throw err;
  }

  normalizeText(value, label, maxLength) {
    if (typeof value !== 'string') this.badRequest(`${label} wajib diisi`);
    const text = value.trim();
    if (!text) this.badRequest(`${label} wajib diisi`);
    if (text.length > maxLength) this.badRequest(`${label} terlalu panjang (maksimal ${maxLength} karakter)`);
    return text;
  }

  /** URL opsional: hanya http(s) atau path internal. Skema lain ditolak. */
  normalizeUrl(value, label) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') this.badRequest(`${label} tidak valid`);
    const raw = value.trim();
    if (!raw) return null;
    if (raw.length > MAX_URL) this.badRequest(`${label} terlalu panjang`);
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

  normalizeExpiresAt(value) {
    if (value === undefined || value === null || value === '') return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) this.badRequest('Batas waktu tidak valid');
    if (date.getTime() <= Date.now()) this.badRequest('Batas waktu harus di masa depan');
    return date.toISOString();
  }

  assertBelowRateLimit(userId) {
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const row = this.db
      .prepare(
        'SELECT COUNT(*) AS total FROM organization_notifications WHERE created_by = ? AND created_at > ?'
      )
      .bind(userId, since)
      .first();
    const total = row && row.total ? Number(row.total) : 0;
    if (total >= this.rateLimitPerHour) {
      const err = new Error(
        `Batas pengiriman tercapai: maksimal ${this.rateLimitPerHour} pengumuman per jam`
      );
      err.status = 429;
      throw err;
    }
  }

  /* ------------------------------------------------------------ kirim */

  /**
   * Buat siaran organisasi lalu dorong sebagai push.
   *
   * @param {string} userId  pengirim (harus punya `organization:notify`)
   * @param {object} input   { organizationId, unitId?, title, body, url?, imageUrl?, expiresAt? }
   */
  async create(userId, input = {}) {
    const organizationId = input.organizationId || input.organization_id;
    this.assertCanSend(userId, organizationId);

    const org = this.db
      .prepare('SELECT id, name FROM organizations WHERE id = ?')
      .bind(organizationId)
      .first();
    if (!org) {
      const err = new Error('Organisasi tidak ditemukan');
      err.status = 404;
      throw err;
    }

    // Unit asal harus berada di organisasi yang sama DAN menjadi dasar
    // kewenangan pengguna. Ini mencegah menyelipkan unit organisasi lain.
    const allowedUnits = this.authorizedOrganizations(userId).find(
      (o) => o.id === organizationId
    ).units;
    const requestedUnitId = input.unitId || input.unit_id || null;
    let originUnit = null;
    if (requestedUnitId) {
      originUnit = allowedUnits.find((u) => u.id === requestedUnitId) || null;
      if (!originUnit) {
        this.badRequest('Unit asal tidak berada di organisasi Anda atau bukan wewenang Anda');
      }
    }

    const title = this.normalizeText(input.title, 'Judul', MAX_TITLE);
    const body = this.normalizeText(input.body, 'Isi pengumuman', MAX_BODY);
    const url = this.normalizeUrl(input.url, 'Tautan');
    const imageUrl = this.normalizeUrl(input.imageUrl ?? input.image_url, 'Gambar');
    const expiresAt = this.normalizeExpiresAt(input.expiresAt ?? input.expires_at);

    this.assertBelowRateLimit(userId);

    const id = generateId('ong');
    const createdAt = nowIso();
    const recipientCount = this.countRecipients(organizationId);
    const organizationName = org.name ? String(org.name).slice(0, MAX_NAME) : null;
    const unitName = originUnit ? String(originUnit.name).slice(0, MAX_NAME) : null;

    this.db
      .prepare(
        `INSERT INTO organization_notifications
           (id, organization_id, origin_unit_id, organization_name, unit_name,
            title, body, url, image_url, created_by, created_at, expires_at,
            status, recipient_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?)`
      )
      .bind(
        id,
        organizationId,
        originUnit ? originUnit.id : null,
        organizationName,
        unitName,
        title,
        body,
        url,
        imageUrl,
        userId,
        createdAt,
        expiresAt,
        recipientCount
      )
      .run();

    this.recordAudit({
      organizationId,
      unitId: originUnit ? originUnit.id : null,
      actorUserId: userId,
      action: 'ORG_NOTIFICATION_CREATE',
      targetId: id,
      diff: { title, url, recipientCount }
    });

    const notification = this.getById(id);
    const delivery = await this.dispatch(notification);
    return { notification: this.getById(id), delivery };
  }

  /**
   * Kirim push ke semua penerima yang berhak. Idempotent per percobaan:
   * setiap penerima dicatat di `notification_logs` dengan salinan
   * `notification_id` siaran organisasi, sehingga pengiriman ganda mudah
   * ditelusuri tanpa tabel log baru.
   */
  async dispatch(notification) {
    const delivery = {
      configured: false,
      recipients: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      invalidated: 0,
      warning: null,
      errors: []
    };

    if (!notification) return delivery;

    const config = vapidConfigFromEnv(this.env);
    const recipients = this.listPushRecipients(notification.organization_id);
    delivery.recipients = recipients.length;
    delivery.configured = Boolean(config && config.publicKey && config.privateKey && config.subject);

    if (recipients.length === 0) return delivery;

    if (!delivery.configured) {
      delivery.skipped = recipients.length;
      delivery.warning =
        'Kunci VAPID belum disetel: pengumuman tetap tersimpan dan tampil di lonceng aplikasi, tetapi push ke perangkat dilewati.';
      this.updateDeliveryCounters(notification.id, delivery);
      return delivery;
    }

    const payload = this.buildPushPayload(notification);

    for (const recipient of recipients) {
      let result;
      try {
        result = await sendWebPush(
          { endpoint: recipient.endpoint, keys: { p256dh: recipient.p256dh, auth: recipient.auth } },
          payload,
          config,
          this.fetchImpl || fetch
        );
      } catch (err) {
        result = { ok: false, reason: err.message };
      }

      if (result.ok) {
        delivery.sent += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET last_success_at = ?, fail_count = 0 WHERE id = ?')
          .bind(nowIso(), recipient.subscription_id)
          .run();
      } else if (result.skipped) {
        delivery.skipped += 1;
      } else {
        delivery.failed += 1;
        if (delivery.errors.length < 5) {
          delivery.errors.push(String(result.reason || 'gagal').slice(0, 200));
        }
      }

      if (result.gone) {
        delivery.invalidated += 1;
        this.db
          .prepare('UPDATE push_subscriptions SET is_active = 0, updated_at = ? WHERE id = ?')
          .bind(nowIso(), recipient.subscription_id)
          .run();
      } else if (!result.ok && !result.skipped) {
        this.db
          .prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?')
          .bind(recipient.subscription_id)
          .run();
      }

      this.db
        .prepare(
          `INSERT INTO notification_logs
             (id, notification_id, user_id, subscription_id, channel, status, detail)
           VALUES (?, ?, ?, ?, 'WEBPUSH', ?, ?)`
        )
        .bind(
          generateId('nlg'),
          notification.id,
          recipient.user_id,
          recipient.subscription_id,
          result.ok ? 'SENT' : result.skipped ? 'SKIPPED' : 'FAILED',
          result.reason || null
        )
        .run();
    }

    this.updateDeliveryCounters(notification.id, delivery);
    return delivery;
  }

  updateDeliveryCounters(notificationId, delivery) {
    this.db
      .prepare(
        'UPDATE organization_notifications SET push_sent = ?, push_failed = ?, push_skipped = ? WHERE id = ?'
      )
      .bind(delivery.sent || 0, delivery.failed || 0, delivery.skipped || 0, notificationId)
      .run();
  }

  /** Payload push; `type: "organization"` membedakannya dari kanal platform. */
  buildPushPayload(notification) {
    return {
      type: 'organization',
      notificationId: notification.id,
      organizationId: notification.organization_id,
      organizationName: notification.organization_name || null,
      unitName: notification.unit_name || null,
      title: notification.title,
      body: notification.body,
      url: notification.url || null,
      image: notification.image_url || null,
      sentAt: notification.created_at
    };
  }

  /* --------------------------------------------------------- pembacaan */

  getById(notificationId) {
    return this.db
      .prepare(
        `SELECT n.id, n.organization_id, n.origin_unit_id, n.organization_name, n.unit_name,
                n.title, n.body, n.url, n.image_url, n.created_by, n.created_at,
                n.expires_at, n.status, n.recipient_count,
                n.push_sent, n.push_failed, n.push_skipped,
                u.full_name AS created_by_name
         FROM organization_notifications n
         LEFT JOIN users u ON u.id = n.created_by
         WHERE n.id = ?`
      )
      .bind(notificationId)
      .first();
  }

  /**
   * Riwayat siaran untuk pengelola satu organisasi (panel).
   * Tidak menyertakan identitas penerima: hanya angka.
   */
  listForOrganization(userId, organizationId, { limit = 30 } = {}) {
    this.assertCanSend(userId, organizationId);
    return this.db
      .prepare(
        `SELECT n.id, n.title, n.body, n.url, n.image_url, n.organization_id,
                n.organization_name, n.unit_name, n.created_at, n.expires_at,
                n.status, n.recipient_count, n.push_sent, n.push_failed, n.push_skipped,
                u.full_name AS created_by_name
         FROM organization_notifications n
         LEFT JOIN users u ON u.id = n.created_by
         WHERE n.organization_id = ?
         ORDER BY n.created_at DESC
         LIMIT ?`
      )
      .bind(organizationId, Math.min(Number(limit) || 30, 100))
      .all().results;
  }

  /**
   * Siaran yang berhak dilihat satu pengguna: hanya dari organisasi tempat ia
   * menjadi anggota ACTIVE, dan hanya bila ia tidak mematikan notifikasi
   * organisasi. Notifikasi yang sudah dibaca tetap terlihat pada tab riwayat;
   * `unreadOnly` menyaringnya.
   */
  listForUser(userId, { unreadOnly = false } = {}) {
    let sql = `
      SELECT n.id, n.title, n.body, n.url, n.image_url, n.organization_id,
             n.organization_name, n.unit_name, n.created_at, n.expires_at,
             CASE WHEN r.notification_id IS NULL THEN 0 ELSE 1 END AS is_read,
             r.read_at
      FROM organization_notifications n
      LEFT JOIN user_org_notification_reads r
        ON r.notification_id = n.id AND r.user_id = ?
      WHERE n.status = 'AKTIF'
        AND (n.expires_at IS NULL OR n.expires_at > ?)
        AND (
          EXISTS (
            SELECT 1
            FROM memberships m
            JOIN organization_units ou ON ou.id = m.unit_id
            WHERE m.user_id = ?
              AND m.status = 'ACTIVE'
              AND ou.organization_id = n.organization_id
          )
          OR EXISTS (
            SELECT 1
            FROM organization_memberships om
            WHERE om.user_id = ?
              AND om.status = 'ACTIVE'
              AND om.organization_id = n.organization_id
          )
        )
        AND COALESCE(
          (SELECT p.organization_notifications FROM notification_preferences p WHERE p.user_id = ?),
          1
        ) = 1`;
    if (unreadOnly) sql += ' AND r.notification_id IS NULL';
    sql += ' ORDER BY n.created_at DESC';

    return this.db
      .prepare(sql)
      .bind(userId, nowIso(), userId, userId, userId)
      .all()
      .results
      .map((row) => ({
        ...row,
        is_read: row.is_read === 1,
        channel: 'ORGANIZATION'
      }));
  }

  unreadCount(userId) {
    return this.listForUser(userId, { unreadOnly: true }).length;
  }

  /** Tandai dibaca. Idempotent dan menolak notifikasi di luar jangkauan. */
  markRead(userId, notificationId) {
    const visible = this.listForUser(userId).find((n) => n.id === notificationId);
    if (!visible) {
      const err = new Error('Pengumuman tidak ditemukan');
      err.status = 404;
      throw err;
    }
    this.db
      .prepare(
        'INSERT OR IGNORE INTO user_org_notification_reads (user_id, notification_id, read_at) VALUES (?, ?, ?)'
      )
      .bind(userId, notificationId, nowIso())
      .run();
    const stored = this.db
      .prepare(
        'SELECT read_at FROM user_org_notification_reads WHERE user_id = ? AND notification_id = ?'
      )
      .bind(userId, notificationId)
      .first();
    return { notificationId, isRead: true, readAt: (stored && stored.read_at) || nowIso() };
  }

  markAllRead(userId) {
    const unread = this.listForUser(userId, { unreadOnly: true });
    const readAt = nowIso();
    for (const n of unread) {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO user_org_notification_reads (user_id, notification_id, read_at) VALUES (?, ?, ?)'
        )
        .bind(userId, n.id, readAt)
        .run();
    }
    return { marked: unread.length, readAt };
  }

  /** Nonaktifkan siaran (masih terarsip, tidak tampil lagi di lonceng). */
  deactivate(userId, notificationId) {
    const existing = this.getById(notificationId);
    if (!existing) {
      const err = new Error('Pengumuman tidak ditemukan');
      err.status = 404;
      throw err;
    }
    this.assertCanSend(userId, existing.organization_id);
    this.db
      .prepare("UPDATE organization_notifications SET status = 'NONAKTIF' WHERE id = ?")
      .bind(notificationId)
      .run();
    this.recordAudit({
      organizationId: existing.organization_id,
      unitId: existing.origin_unit_id,
      actorUserId: userId,
      action: 'ORG_NOTIFICATION_DEACTIVATE',
      targetId: notificationId,
      diff: { title: existing.title }
    });
    return this.getById(notificationId);
  }

  /** Jejak audit di tabel yang sama dengan modul lain (`audit_logs`). */
  recordAudit({ organizationId, unitId = null, actorUserId, action, targetId, diff }) {
    this.db
      .prepare(
        `INSERT INTO audit_logs
           (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
         VALUES (?, ?, ?, ?, 'ORGANIZATION_NOTIFICATION', ?, ?, ?)`
      )
      .bind(
        generateId('aud'),
        unitId,
        actorUserId,
        action,
        targetId,
        JSON.stringify(diff || {}),
        organizationId
      )
      .run();
  }
}
