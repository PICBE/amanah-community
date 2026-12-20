-- Migration: 0016_platform_staff_management.sql
-- Proyek: Amanah Community — pengelolaan staf platform (grant/revoke)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa berkas baru, bukan menambah isi 0004 atau 0006?
--   Berkas yang sudah tercatat di `schema_migrations` tidak boleh diubah: basis
--   data yang sudah menjalankan 0006 tidak akan pernah melihat baris tambahan
--   yang disisipkan ke berkas itu. Izin dan kolom baru karenanya WAJIB lewat
--   berkas baru.
--
-- Isi:
--   1. Dua izin platform baru: `platform:staff:grant` dan `platform:staff:revoke`.
--      Sengaja DUA izin terpisah: memegang satu tidak otomatis memberi yang lain.
--      Memberi peran dan mencabut peran adalah tindakan berbeda dengan dampak
--      berbeda (mencabut bisa mengunci orang keluar).
--   2. Pemberian kedua izin itu HANYA kepada `role_platform_owner`.
--   3. Kolom audit untuk grant/revoke pada `platform_audit_log`:
--      target_user_id, target_role, reason, ip_address, user_agent.
--
-- Keputusan penting (sengaja):
--   - `platform_staff` TIDAK diberi kolom `is_active`. Mencabut peran berarti
--     MENGHAPUS barisnya. Alasannya: satu baris = satu peran aktif, sehingga
--     tidak ada keadaan "baris ada tapi tidak aktif" yang harus diperiksa di
--     setiap query otorisasi. Jejak historisnya ada di `platform_audit_log`,
--     bukan di tabel peran. Konsekuensi: setelah dihapus, tanggal pemberian
--     lama hilang dari `platform_staff` (tetap terbaca di audit).
--   - `ip_address` dan `user_agent` boleh NULL: tidak semua lingkungan
--     menyediakan header itu (uji lokal memanggil worker langsung).
--   - `reason` disimpan apa adanya sebagai teks bebas, dipotong di kode
--     (maksimal 500 karakter) agar satu baris tidak bisa dipakai menyimpan
--     isi berkas besar.
--
-- Non-destruktif: CREATE/ALTER bersifat menambah saja, dan penyisipan izin
-- memakai INSERT OR IGNORE. Dijalankan dua kali hasilnya sama.

PRAGMA foreign_keys = ON;

/* 1. IZIN BARU */
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_platform_staff_grant',  'platform:staff:grant',  'PLATFORM',
   'Menambah atau mengubah peran staf platform'),
  ('p_platform_staff_revoke', 'platform:staff:revoke', 'PLATFORM',
   'Mencabut peran staf platform');

/* 2. HANYA PEMILIK PLATFORM */
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_platform_owner', 'p_platform_staff_grant'),
  ('role_platform_owner', 'p_platform_staff_revoke');

/* 3. KOLOM AUDIT UNTUK GRANT/REVOKE
   `platform_audit_log` (0006) hanya mengenal tindakan pengiriman notifikasi.
   Grant/revoke butuh jejak yang berbeda: siapa targetnya, peran apa, alasan
   apa, dan dari mana. Kelima kolom di bawah ini semuanya NULL-able supaya
   baris notifikasi lama tidak perlu diisi ulang.

   SQLite tidak punya `ADD COLUMN IF NOT EXISTS`; `execTolerant()` di
   src/core/db.js mengabaikan galat "duplicate column name", jadi blok ini
   aman dijalankan berulang kali. */
ALTER TABLE platform_audit_log ADD COLUMN target_user_id TEXT;
ALTER TABLE platform_audit_log ADD COLUMN target_role TEXT;
ALTER TABLE platform_audit_log ADD COLUMN reason TEXT;
ALTER TABLE platform_audit_log ADD COLUMN ip_address TEXT;
ALTER TABLE platform_audit_log ADD COLUMN user_agent TEXT;

CREATE INDEX IF NOT EXISTS idx_platform_audit_target
  ON platform_audit_log(target_user_id);
