-- Migration: 0037_finance_ketua_record_grant_fix.sql
-- Proyek: Amanah Community (perbaikan pemberian `finance:record` kepada KETUA)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa berkas ini ada
--   `0035_finance_ketua_record_permission.sql` bermaksud memberi KETUA
--   `finance:record`, tetapi menyaring dengan
--       WHERE r.code = 'role_unit_leader'
--   sedangkan kolom `roles.code` berisi `KETUA` — `role_unit_leader` adalah
--   `roles.id`. Akibatnya 0035 menyisipkan NOL baris dan KETUA tetap tidak bisa
--   mencatat kas. Migrasi itu SUDAH tercatat di `schema_migrations`, jadi
--   `applyMigrations()` tidak akan menjalankannya lagi; memperbaiki 0035 di
--   tempat hanya akan berpengaruh pada database kosong, bukan pada database
--   yang sudah berjalan. Karena itu perbaikannya berupa berkas baru.
--
-- Mengapa menyaring dengan id MAUPUN kode
--   Penyaringan ganda (`r.id = 'role_unit_leader' OR r.code = 'KETUA'`)
--   membuat migrasi ini tetap benar bila suatu saat id peran di-seed ulang
--   dengan nama lain, dan tetap benar bila kodenya yang berubah. Subselect
--   dipakai untuk id izin karena alasan yang sama.
--
-- Yang TIDAK berubah
--   - Peran lain tidak disentuh: nol DELETE, nol UPDATE.
--   - `finance:approve` tetap di KETUA seperti seed 0019; larangan menyetujui
--     transaksi sendiri ditegakkan di dasar data (CHECK
--     `approved_by_user_id <> created_by_user_id`) dan di
--     `FinanceService.approveTransaction()` (`SELF_APPROVAL_FORBIDDEN`), jadi
--     izin mencatat tidak bisa dipakai untuk meloloskan pencatatan sendiri.
--   - `finance:period:reopen` tetap tidak diberikan ke peran mana pun.
--
-- Idempoten: `INSERT OR IGNORE` pada pasangan (role, permission).

PRAGMA foreign_keys = ON;

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r, permissions p
WHERE (r.id = 'role_unit_leader' OR r.code = 'KETUA')
  AND p.code = 'finance:record';
