-- Migration: 0011_organization_permissions.sql
-- Proyek: Amanah Community (ADR 0002 - Fase 2: sumber otorisasi)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa migrasi baru, bukan menambah isi 0010?
--   `applyMigrations()` menjalankan ULANG semua berkas setiap kali dipanggil,
--   jadi setiap migrasi memang idempotent. Tetapi berkas yang sudah tercatat di
--   `schema_migrations` tidak boleh diubah isinya: database yang sudah menjalankan
--   0010 tidak akan pernah melihat baris tambahan yang disisipkan ke berkas itu.
--   Izin baru karenanya WAJIB lewat berkas baru.
--
-- Berisi:
--  1. permissions ...... tiga izin yang di ADR 0002 §5 dijanjikan ikut di-seed
--                        bersama `ORG_OWNER`, tetapi tidak ada di 0010
--  2. role_permissions . pemberian ketiganya ke `role_org_owner`
--
-- Mengapa tiga izin ini wajib ada sekarang?
--   Fase 2 memindahkan `hasOrganizationPermission()` Supaya membaca
--   `organization_memberships` saja. `POST /api/units` memakai izin itu untuk
--   memutuskan siapa boleh menambah unit. Tanpa `organization:unit:create`,
--   setiap unit OWNER (yang sebelumnya lolos lewat `unit:edit`) langsung ditolak
--   403 dan organisasi berjalan kehilangan kemampuan menambah unit — persis
--   kekosongan wewenang yang diperingatkan ADR 0002 §8.
--
-- Non-destruktif: hanya INSERT OR IGNORE. Tidak ada ALTER, DROP, DELETE, atau
-- penulisan ulang data lama. Dijalankan dua kali hasilnya sama.

PRAGMA foreign_keys = ON;

-- 1. IZIN TINGKAT ORGANISASI
--    `module` mengikuti gaya nilai yang sudah dipakai seed lain
--    ('unit', 'membership', 'rbac', 'backup', 'notification').
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_org_unit_create', 'organization:unit:create', 'organization',
   'Menambah unit lembaga baru di dalam organisasi'),
  ('p_org_member_view', 'organization:member:view', 'organization',
   'Melihat daftar anggota dan pengelola organisasi'),
  ('p_org_role_assign', 'organization:role:assign', 'organization',
   'Memberikan atau mencabut peran pengelola organisasi');

-- 2. PEMBERIAN KE PERAN ORGANISASI
--    Hanya `ORG_OWNER`. Peran unit (termasuk `role_unit_owner`) SENGAJA tidak
--    diberi izin ini: itulah inti Fase 2 — wewenang tingkat organisasi tidak
--    lagi menumpang pada peran unit.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_org_owner', 'p_org_unit_create'),
  ('role_org_owner', 'p_org_member_view'),
  ('role_org_owner', 'p_org_role_assign');
