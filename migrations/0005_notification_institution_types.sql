-- Migration: 0005_notification_institution_types.sql
-- Proyek: Amanah Community
-- Target: Cloudflare D1 (SQLite engine)
--
-- Menambahkan filter KATEGORI LEMBAGA pada notifikasi platform.
--
-- `target_institution_types` menyimpan JSON array kode jenis lembaga, mis.
--   ["MASJID","MUSHOLA"]
-- Kosong / NULL = tanpa filter kategori (semua jenis lembaga).
-- Nilai diperiksa terhadap INSTITUTION_TYPES di src/modules/orgs/orgService.js
-- di sisi aplikasi; SQLite tidak punya tipe JSON yang bisa diberi CHECK
-- semantik, jadi validasi dilakukan saat menyimpan (normalizeInput).
--
-- Idempotent: ALTER TABLE ADD COLUMN ditolak bila kolom sudah ada, dan
-- `execTolerant` pada src/core/db.js mengabaikan galat "duplicate column".

ALTER TABLE platform_notifications ADD COLUMN target_institution_types TEXT;
