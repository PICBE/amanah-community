-- Migration: 0004_platform_staff_roles.sql
-- Proyek: Amanah Community
-- Target: Cloudflare D1 (SQLite engine)
--
-- Masalah: tabel `platform_staff` (0002) mengunci `role_code` hanya untuk
-- ('PLATFORM_OWNER', 'PLATFORM_SUPPORT'), padahal tabel `roles` (0001) juga
-- mendefinisikan PLATFORM_FINANCE dan PLATFORM_AUDITOR, dan
-- `PlatformNotificationService.grantPlatformRole()` menerima keempat peran itu.
-- Akibatnya pemberian peran auditor/finance gagal dengan
-- "CHECK constraint failed".
--
-- Perbaikan: SQLite tidak bisa mengubah CHECK lewat ALTER TABLE, jadi tabel
-- dibangun ulang (buat -> salin -> buang -> ganti nama). Aman dijalankan ulang:
-- pada eksekusi berikutnya `platform_staff` sudah memakai skema baru dan
-- pernyataan `CREATE TABLE IF NOT EXISTS platform_staff__new` hanya melewati
-- penyalinan data yang sudah benar.

PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS platform_staff__new (
  user_id TEXT PRIMARY KEY,
  role_code TEXT NOT NULL CHECK (
    role_code IN ('PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_FINANCE', 'PLATFORM_AUDITOR')
  ),
  granted_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO platform_staff__new (user_id, role_code, granted_by, created_at)
  SELECT user_id, role_code, granted_by, created_at FROM platform_staff
  WHERE role_code IN ('PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_FINANCE', 'PLATFORM_AUDITOR');

DROP TABLE IF EXISTS platform_staff;

ALTER TABLE platform_staff__new RENAME TO platform_staff;

PRAGMA foreign_keys = ON;
