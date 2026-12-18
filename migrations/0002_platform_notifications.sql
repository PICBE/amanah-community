-- Migration: 0002_platform_notifications.sql
-- Proyek: Amanah Community (Sprint 2 - Notifikasi Platform & Web Push)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Berisi:
--  1. institution_profiles .... profil unit termasuk kolom `region` (wilayah)
--  2. push_subscriptions ...... langganan Web Push per perangkat
--  3. notification_preferences  preferensi pengguna (opt-out notifikasi platform)
--  4. platform_notifications .. pesan dari developer/pengelola platform
--  5. user_notification_reads . status "sudah dibaca" per pengguna
--  6. notification_logs ....... jejak pengiriman push (idempotensi)
--
-- Semua pernyataan idempotent (IF NOT EXISTS / INSERT OR IGNORE) agar aman
-- dijalankan berulang di database lokal maupun D1 yang sudah ada.

PRAGMA foreign_keys = ON;

-- 1. PROFIL UNIT LEMBAGA (lokasi/wilayah untuk penargetan notifikasi)
CREATE TABLE IF NOT EXISTS institution_profiles (
  unit_id TEXT PRIMARY KEY,
  address TEXT,
  region TEXT,               -- provinsi/kota, mis. "Jawa Timur", "Jakarta"
  district TEXT,             -- kecamatan (opsional)
  village TEXT,              -- kelurahan/desa (opsional)
  phone TEXT,
  email TEXT,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_institution_profiles_region ON institution_profiles(region);

-- 2. LANGGANAN WEB PUSH (satu baris per perangkat)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  fail_count INTEGER NOT NULL DEFAULT 0,
  last_success_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_active ON push_subscriptions(is_active);

-- 3. PREFERENSI NOTIFIKASI PENGGUNA
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT PRIMARY KEY,
  platform_notifications INTEGER NOT NULL DEFAULT 1,  -- 1 = bersedia menerima
  prayer_reminders INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 4. NOTIFIKASI PLATFORM (dikirim developer ke semua/Per wilayah)
CREATE TABLE IF NOT EXISTS platform_notifications (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT,
  image_url TEXT,
  target_region TEXT,        -- NULL = semua pengguna
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'AKTIF' CHECK (status IN ('AKTIF', 'NONAKTIF', 'ARSIP')),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_platform_notifications_status ON platform_notifications(status);
CREATE INDEX IF NOT EXISTS idx_platform_notifications_created ON platform_notifications(created_at);
CREATE INDEX IF NOT EXISTS idx_platform_notifications_region ON platform_notifications(target_region);

-- 5. STATUS BACA PER PENGGUNA
CREATE TABLE IF NOT EXISTS user_notification_reads (
  user_id TEXT NOT NULL,
  notification_id TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, notification_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (notification_id) REFERENCES platform_notifications(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_notification_reads_user ON user_notification_reads(user_id);

-- 6. JEJAK PENGIRIMAN PUSH (idempotensi: satu baris per notifikasi + langganan)
CREATE TABLE IF NOT EXISTS notification_logs (
  id TEXT PRIMARY KEY,
  notification_id TEXT,
  user_id TEXT,
  subscription_id TEXT,
  channel TEXT NOT NULL DEFAULT 'WEBPUSH',
  status TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED', 'SKIPPED')),
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (notification_id, subscription_id),
  FOREIGN KEY (notification_id) REFERENCES platform_notifications(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notification_logs_notification ON notification_logs(notification_id);
CREATE INDEX IF NOT EXISTS idx_notification_logs_status ON notification_logs(status);

-- 7. STAF PLATFORM (pemegang peran tingkat platform)
--    Tabel unit-scoped `memberships` tidak bisa menampung peran PLATFORM,
--    jadi penentuan siapa developer/pengelola platform disimpan di sini.
CREATE TABLE IF NOT EXISTS platform_staff (
  user_id TEXT PRIMARY KEY,
  role_code TEXT NOT NULL CHECK (role_code IN ('PLATFORM_OWNER', 'PLATFORM_SUPPORT')),
  granted_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 8. IZIN MODUL NOTIFIKASI PLATFORM
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_platform_notif_manage', 'platform:notification:manage', 'notification', 'Mengirim dan mengelola notifikasi platform');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_platform_owner', 'p_platform_notif_manage'),
  ('role_platform_support', 'p_platform_notif_manage');
