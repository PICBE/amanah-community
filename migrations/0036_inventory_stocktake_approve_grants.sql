-- Migration: 0036_inventory_stocktake_approve_grants.sql
-- Proyek: Amanah Community (izin menyelesaikan stok opname)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Masalah yang ditutup
--   Migrasi 0021 menyemai izin `inventory:stocktake:approve` ("Menyetujui/
--   menyelesaikan stok opname") tetapi TIDAK memberikannya kepada peran mana
--   pun. Akibatnya rute `POST /api/inventory/stocktakes/:id/complete` tidak
--   bisa dijalankan oleh siapa pun kecuali lewat jalur lain — sebuah opname
--   bisa dimulai dan diisi, tetapi tidak pernah bisa diselesaikan, sehingga
--   selisih fisik tidak pernah menjadi `ADJUSTMENT` dan stok tidak pernah
--   menyesuaikan kenyataan.
--
-- Kenapa KETUA dan OWNER, dan BUKAN BENDAHARA
--   Bendahara memegang `inventory:stocktake` (menjalankan hitung fisik) dan
--   `inventory:record` (mencatat pergerakan). Kalau ia juga memegang izin
--   menyelesaikan opname, ia dapat menghitung, mengarang selisih, lalu
--   mengesahkannya sendiri — persis pemisahan tugas yang dijaga di modul
--   keuangan (pembuat transaksi tidak boleh menyetujuinya sendiri).
--   KETUA sudah memegang `inventory:approve` dan `inventory:stocktake`; OWNER
--   memegang seluruh izin inventaris unit. Keduanya adalah penyetuju yang wajar
--   dan tetap bisa menghitung sendiri bila unit hanya punya satu orang —
--   dalam hal itu pun jejaknya tetap tercatat (`performed_by` dan `approved_by`
--   disimpan terpisah pada kepala opname).
--
-- Kenapa migrasi baru, bukan mengubah 0021
--   `applyMigrations()` melewati berkas yang sudah tercatat di
--   `schema_migrations`. Menambah grant di 0021 tidak akan pernah terlihat oleh
--   database yang sudah ada, hanya oleh database kosong.
--
-- Idempoten: `INSERT OR IGNORE` pada pasangan (role, permission) dan subselect
-- (bukan id yang ditulis tangan), jadi aman dijalankan berulang dan tetap benar
-- bila baris izin di-seed ulang dengan id lain.

PRAGMA foreign_keys = ON;

-- Peran dikenali lewat `roles.code` ('OWNER', 'KETUA'), BUKAN lewat id-nya:
-- `role_unit_owner` adalah id, sedangkan kode yang disemai adalah 'OWNER'.
-- Menyaring dengan id akan tampak benar sekilas dan menghasilkan nol baris
-- tanpa galat apa pun — karena itu `INSERT OR IGNORE ... SELECT` selalu
-- ditutup pemeriksaan hitungan di bawah.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r, permissions p
WHERE r.code IN ('OWNER', 'KETUA')
  AND p.code = 'inventory:stocktake:approve';
