-- Migration: 0012_organization_notify_scope.sql
-- Proyek: Amanah Community (ADR 0002 - Fase 3: wewenang siaran)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Isi: mencabut izin `organization:notify` dari peran UNIT (`role_unit_owner`,
-- `role_unit_leader`) yang diberikan migrasi 0009. Setelah ini izin siaran
-- hanya dipegang `ORG_OWNER` (diberikan migrasi 0010).
--
-- Mengapa berkas baru, bukan mengubah 0009?
--   `applyMigrations()` menjalankan ULANG semua berkas setiap kali dipanggil,
--   dan berkas yang sudah tercatat di `schema_migrations` tidak boleh diubah:
--   database yang sudah menjalankan 0009 tidak akan pernah melihat koreksinya.
--
-- Mengapa DELETE, bukan mengubah daftar pemberian di 0009?
--   Karena 0009 tetap dijalankan lebih dulu (urutan nama berkas) dan memakai
--   `INSERT OR IGNORE`, pemberian lama akan hidup lagi setiap kali migrasi
--   dijalankan. Satu-satunya cara yang tahan pengulangan adalah mencabutnya
--   di berkas yang urutannya SESUDAH 0009. Karena itu: jangan memindahkan isi
--   berkas ini ke 0009, dan jangan menamainya < 0009.
--
-- Idempotent: `DELETE` yang tidak menemukan baris bukan galat. Dijalankan dua
-- kali hasilnya sama.
--
-- Peringatan wewenang (ADR 0002 §8): sampai Fase 5 (endpoint pemberian peran)
-- mendarat, satu-satunya cara sah memberi `ORG_OWNER` adalah INSERT manual ke
-- `organization_memberships`. Backfill Opsi A + pemberian otomatis pada
-- `OrgService.create()` memastikan setiap organisasi punya ORG_OWNER, jadi
-- pencabutan ini tidak membuat organisasi kehilangan wewenang siaran.

PRAGMA foreign_keys = ON;

DELETE FROM role_permissions
 WHERE permission_id = 'p_org_notify'
   AND role_id IN ('role_unit_owner', 'role_unit_leader');

-- Jejak untuk auditor: siapa masih memegang izin siaran setelah pencabutan.
-- (tidak menulis apa pun; hanya dokumentasi kueri yang dipakai di uji)
--   SELECT r.code FROM role_permissions rp
--     JOIN roles r ON r.id = rp.role_id
--    WHERE rp.permission_id = 'p_org_notify';
--   → harus hanya ORG_OWNER.
