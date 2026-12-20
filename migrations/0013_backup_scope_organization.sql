-- Migration: 0013_backup_scope_organization.sql
-- Proyek: Amanah Community (ADR 0002 - Fase 4: backup pindah ke ORG_OWNER)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa migrasi baru, bukan mengubah 0007/0010?
--   `applyMigrations()` menjalankan ulang semua berkas setiap kali dipanggil,
--   tetapi berkas yang sudah tercatat di `schema_migrations` tidak pernah
--   dieksekusi lagi pada database yang sudah ada. Mencabut izin di berkas lama
--   berarti database nyata tidak pernah melihat pencabutan itu.
--
-- Berisi:
--   1. Mencabut `organization:backup:export` / `:import` / `:merge` dari
--      `role_unit_owner` (kode peran `OWNER`).
--
-- Mengapa dicabut?
--   Backup adalah tindakan TINGKAT ORGANISASI: satu berkas memuat seluruh unit
--   di dalam organisasi (lihat `SCOPED_TABLES` di `backupService.js`). Selama
--   izinnya menumpang pada peran unit, siapa pun yang menjadi OWNER di SATU unit
--   dapat mengunduh data seluruh organisasi — termasuk unit yang bukan
--   urusannya — dan (lewat mode replace) menimpanya. Fase 2 sudah memindahkan
--   `organization:unit:create` dengan alasan yang sama; ini kelanjutannya.
--
-- Yang TIDAK berubah:
--   - `role_org_owner` (ORG_OWNER) tetap memegang ketiga izin itu (0010).
--   - Peran unit lain tidak pernah memegangnya, jadi tidak ada yang perlu
--     dicabut dari mereka.
--   - `permissions` tidak disentuh: baris izinnya tetap ada, hanya pemegangnya
--     yang menyusut. Menghapus baris izin akan membuat `role_permissions` yatim
--     dan membuat izin itu tidak bisa diberikan lagi lewat peran mana pun.
--
-- Non-destruktif: hanya DELETE pada tiga pasangan (role, permission) yang
-- memang harus hilang. Tidak ada ALTER/DROP tabel dan tidak ada data pengguna
-- yang disentuh. Dijalankan dua kali hasilnya sama (DELETE yang sama tidak
-- mengenai baris apa pun pada eksekusi kedua).

PRAGMA foreign_keys = ON;

-- 1. CABUT IZIN BACKUP DARI PERAN UNIT OWNER
--    Subselect (bukan id hardcode) supaya migrasi tetap benar bila id izin
--    di-seed ulang dengan penamaan lain di masa depan.
DELETE FROM role_permissions
WHERE role_id = 'role_unit_owner'
  AND permission_id IN (
    SELECT id FROM permissions
    WHERE code IN (
      'organization:backup:export',
      'organization:backup:import',
      'organization:backup:merge'
    )
  );

-- 2. JAGA-JAGA: pastikan ORG_OWNER tetap memegang ketiganya
--    INSERT OR IGNORE, jadi aman bila sudah ada. Tanpa ini, organisasi yang
--    backfill-nya tidak menghasilkan satu pun ORG_OWNER bisa berakhir tanpa
--    siapa pun yang boleh mencadangkan data — kekosongan wewenang yang
--    diperingatkan ADR 0002 §8.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'role_org_owner', id FROM permissions
WHERE code IN (
  'organization:backup:export',
  'organization:backup:import',
  'organization:backup:merge'
);
