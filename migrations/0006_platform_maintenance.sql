-- Migration: 0006_platform_maintenance.sql
-- Proyek: Amanah Community (Sprint 3 - Panel Pemeliharaan)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Berisi:
--  1. permissions ............ izin baru `platform:maintenance`
--  2. role_permissions ....... pemberian izin ke PLATFORM_OWNER dan PLATFORM_SUPPORT
--  3. platform_audit_log ..... riwayat tindakan developer (tanpa data pribadi)
--
-- Catatan pemisahan izin:
--   `platform:notify`      -> tab "Kirim Notifikasi" (mengirim pesan ke pengguna)
--   `platform:maintenance` -> tab "Pemeliharaan"    (diagnostik, pratinjau, riwayat)
-- Keduanya diperiksa terpisah di server (lihat workers/index.js), jadi memegang
-- satu izin tidak otomatis memberikan yang lain.

PRAGMA foreign_keys = ON;

-- 1. IZIN PEMELIHARAAN
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_platform_maintenance', 'platform:maintenance', 'platform',
   'Mengakses diagnostik push, pratinjau penerima, dan riwayat tindakan developer');

-- 2. PEMBERIAN IZIN KE PERAN PLATFORM
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_platform_owner',   'p_platform_maintenance'),
  ('role_platform_support', 'p_platform_maintenance');

-- 3. RIWAYAT TINDAKAN DEVELOPER
-- Sengaja TIDAK menyimpan endpoint langganan push, kunci rahasia, maupun
-- identitas penerima: hanya ringkasan jumlah dan filter yang dipakai.
CREATE TABLE IF NOT EXISTS platform_audit_log (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  actor_name TEXT,              -- nama tampilan pelaku saat tindakan dilakukan
  actor_role TEXT,              -- peran platform saat tindakan dilakukan
  action TEXT NOT NULL,         -- SEND_NOTIFICATION | SEND_TEST_PUSH
  summary TEXT,                 -- ringkasan filter/target (tanpa data pribadi)
  result_sent INTEGER NOT NULL DEFAULT 0,
  result_failed INTEGER NOT NULL DEFAULT 0,
  result_skipped INTEGER NOT NULL DEFAULT 0,
  result_invalidated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_created
  ON platform_audit_log(created_at DESC);

-- 4. CATATAN MIGRASI
-- Tabel kecil untuk menjawab "status migrasi database" di panel Pemeliharaan.
CREATE TABLE IF NOT EXISTS schema_migrations (
  file_name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
