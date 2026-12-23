-- Migration: 0035_finance_ketua_record_permission.sql
-- Proyek: Amanah Community (izin mencatat kas untuk KETUA)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Keputusan pemilik: `role_unit_leader` (KETUA) mendapat `finance:record`.
--
-- Alasan
--   Di masjid kecil ketua sering merangkap pencatat: hanya ada satu orang yang
--   memegang buku kas. Tanpa izin ini, unit seperti itu tidak bisa mencatat
--   sama sekali selain lewat akun pemilik.
--
-- Kenapa tidak menimbulkan eskalasi
--   Larangan menyetujui transaksi sendiri sudah ditegakkan di DASAR data, bukan
--   hanya di kode: `finance_transactions` punya
--   `CHECK (approved_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id)`
--   (migrasi 0019), dan `FinanceService.approveTransaction()` menolak lebih awal
--   dengan `SELF_APPROVAL_FORBIDDEN`. Memberi KETUA hak mencatat karena itu
--   tidak membuatnya bisa mencatat lalu menyetujui sendiri; ia tetap butuh
--   penyetuju lain (OWNER unit, atau KETUA lain di unit yang sama).
--
--   Hak lain tidak berubah:
--     - KETUA sudah memegang `finance:approve` (0019) dan `finance:close`/`finance:settings` (0019/0020).
--     - OWNER dan BENDAHARA tidak berubah sedikit pun: nol DELETE, nol UPDATE.
--     - `finance:period:reopen` tetap tidak diberikan ke peran mana pun;
--       pembukaan kembali periode tetap dibaca dari peran `ORG_OWNER` di
--       `organization_memberships` (lihat `docs/security/keuangan-otorisasi.md` §2).
--
-- Kenapa migrasi baru, bukan mengubah 0001/0019
--   `applyMigrations()` melewati berkas yang sudah tercatat di
--   `schema_migrations`. Menambah grant di 0019 tidak akan pernah terlihat oleh
--   database yang sudah ada, hanya oleh database kosong. Karena itu pemberian
--   ini HARUS berupa berkas baru.
--
-- Idempoten: `INSERT OR IGNORE` pada pasangan (role, permission) dan subselect
-- (bukan id yang ditulis tangan), jadi aman dijalankan berulang dan tetap benar
-- bila baris izin di-seed ulang dengan id lain.

PRAGMA foreign_keys = ON;

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r, permissions p
WHERE r.code = 'role_unit_leader'
  AND p.code = 'finance:record';
