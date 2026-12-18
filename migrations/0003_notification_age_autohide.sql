-- Migration: 0003_notification_age_autohide.sql
-- Proyek: Amanah Community (Sprint 2b - Filter Usia, Hilang Otomatis, Izin Notifikasi)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Berisi:
--  1. member_profiles ........ tanggal lahir anggota (untuk filter usia)
--  2. platform_notifications . kolom min_age, max_age, hide_after_minutes
--  3. permissions ............ izin `platform:notify` untuk peran platform
--
-- Catatan: SQLite tidak punya `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
-- Pernyataan ALTER diletakkan paling bawah dan runner migrasi (src/core/db.js)
-- mentoleransi galat "duplicate column name" agar file aman dijalankan ulang.

PRAGMA foreign_keys = ON;

-- 1. PROFIL ANGGOTA
CREATE TABLE IF NOT EXISTS member_profiles (
  user_id TEXT PRIMARY KEY,
  birth_date TEXT,            -- format YYYY-MM-DD
  gender TEXT,                -- 'L' | 'P' (opsional)
  address TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_member_profiles_birth_date ON member_profiles(birth_date);

-- 3. IZIN NOTIFIKASI PLATFORM
-- `platform:notify` adalah izin kanonik yang diperiksa backend.
-- (`platform:notification:manage` dari migrasi 0002 tetap dipertahankan
--  agar token lama tidak langsung kehilangan akses saat migrasi berjalan.)
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_platform_notify', 'platform:notify', 'platform', 'Mengirim notifikasi ke pengguna platform');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_platform_owner',   'p_platform_notify'),
  ('role_platform_support', 'p_platform_notify');

-- 2. KOLOM BARU PADA NOTIFIKASI PLATFORM
ALTER TABLE platform_notifications ADD COLUMN min_age INTEGER;
ALTER TABLE platform_notifications ADD COLUMN max_age INTEGER;
ALTER TABLE platform_notifications ADD COLUMN hide_after_minutes INTEGER NOT NULL DEFAULT 5;
