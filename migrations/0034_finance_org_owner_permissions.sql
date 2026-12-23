-- Migration: 0034_finance_org_owner_permissions.sql
-- Proyek: Amanah Community (izin keuangan untuk ORG_OWNER)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa migrasi baru, bukan mengubah 0019/0020?
--   `applyMigrations()` melewati berkas yang sudah tercatat di
--   `schema_migrations`. Menambah pemberian izin di 0019 tidak akan pernah
--   terlihat oleh database yang sudah ada, hanya oleh database kosong. Jadi
--   pemberian ini HARUS berupa berkas baru.
--
-- Masalah yang ditutup
--   `finance:close`, `finance:settings`, dan `finance:period:view` disemai di
--   0019/0020 dan hanya diberikan ke peran UNIT (OWNER, KETUA, BENDAHARA,
--   AUDITOR). Akibatnya pengelola organisasi (`ORG_OWNER`, mis. pendiri yayasan
--   yang bukan anggota unit mana pun) TIDAK bisa:
--     - menutup buku (`finance:close`),
--     - mengubah mode persetujuan organisasi (`finance:settings`),
--     - melihat daftar periode tutup buku (`finance:period:view`).
--   Itu kekosongan wewenang: satu-satunya tingkat yang mengatur organisasi
--   justru tidak memegang izin yang menyangkut organisasi.
--
-- Yang TIDAK berubah
--   - Pemetaan peran unit tidak disentuh: nol DELETE, nol UPDATE. Peran unit
--     tetap memegang izin yang sudah dimilikinya.
--   - `finance:period:reopen` SENGAJA tidak diberikan ke mana pun. Pembukaan
--     kembali periode tetap diperiksa lewat kode peran di
--     `organization_memberships` (lihat `docs/security/keuangan-otorisasi.md`
--     §2): memberi izin itu ke ORG_OWNER akan membuatnya terbaca sebagai izin
--     biasa dan menyamarkan alasan kenapa jalurnya berbeda.
--   - `finance:view`, `finance:record`, `finance:approve` tetap IZIN UNIT.
--     ORG_OWNER tidak mendapatkannya di sini: mencatat kas adalah tindakan di
--     dalam unit tertentu, bukan di tingkat organisasi.
--
-- Idempoten: `INSERT OR IGNORE` pada pasangan (role, permission). Dijalankan
-- dua kali hasilnya sama. Subselect (bukan id izin yang ditulis tangan) dipakai
-- supaya migrasi tetap benar bila baris izin di-seed ulang dengan id lain.

PRAGMA foreign_keys = ON;

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'role_org_owner', id FROM permissions
WHERE code IN (
  'finance:close',
  'finance:settings',
  'finance:period:view'
);
