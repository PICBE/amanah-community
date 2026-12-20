-- Migration: 0018_support_contact.sql
-- Project: Amanah Community — kontak pelapor pada laporan Bantuan & Masukan
-- Target: Cloudflare D1 (SQLite)
--
-- Menambah DUA kolom opsional ke support_reports:
--
--   contact_email  Email yang boleh dihubungi staf platform.
--   contact_phone  Nomor telepon/WhatsApp dalam format E.164 (contoh: +6281234567890).
--
-- Janji yang dijaga migrasi ini:
--
--  1. NON-DESTRUKTIF. Hanya ADD COLUMN, tanpa DROP, tanpa rebuild tabel, tanpa
--     menyentuh baris lama. Laporan yang sudah ada tetap terbaca dengan kedua
--     kolom bernilai NULL — SQLite tidak mewajibkan nilai untuk kolom baru.
--  2. OPSIONAL. Keduanya NULL boleh; pelapor tidak diwajibkan memberi kontak.
--     Server memvalidasi nomor (harus berawalan `+`, 7–15 digit) sebelum
--     menyimpan, jadi nomor lokal seperti `0812...` tidak pernah masuk tabel.
--  3. PRIVAT. Kedua kolom hanya dibaca oleh getForStaff() (izin
--     `platform:reports`). toPublic() — jalur pelapor — tidak pernah memilihnya,
--     dan keduanya tidak ikut push notification maupun export backup:
--     `support_reports` memang tidak ada di EXPORT_TABLES backupService.
--  4. Tanpa indeks. Tidak ada pencarian berdasarkan nomor/email; indeks hanya
--     akan menambah salinan data pribadi tanpa manfaat.
--
-- Ditulis idempotent (IF NOT EXISTS tidak dikenal SQLite untuk ADD COLUMN,
-- jadi penjagaannya ada di src/core/db.js: galat "duplicate column name"
-- diabaikan saat migrasi dijalankan ulang).

ALTER TABLE support_reports ADD COLUMN contact_email TEXT;
ALTER TABLE support_reports ADD COLUMN contact_phone TEXT;
