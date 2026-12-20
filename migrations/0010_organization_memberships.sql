-- Migration: 0010_organization_memberships.sql
-- Proyek: Amanah Community (Sprint 4 - Peran Tingkat Organisasi, Fase 1)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Menerapkan ADR 0002 §2.1 + §2.2 dengan pendekatan (B): rebuild bertahap
-- dengan FOREIGN KEY TETAP AKTIF sepanjang migrasi.
-- TIDAK memakai `PRAGMA foreign_keys = OFF` di titik mana pun.
--
-- Berisi:
--   1. Tabel `organization_memberships` (peran tingkat organisasi)
--   2. `roles.scope` menerima nilai 'ORGANIZATION'
--   3. Seed peran `ORG_OWNER` beserta izinnya (HANYA ORG_OWNER)
--   4. Backfill Opsi A: pendiri organisasi menjadi ORG_OWNER
--
-- TIDAK mengubah perilaku otorisasi: tidak ada kode maupun pemberian izin
-- pada peran unit yang disentuh di sini. `organization:notify` sengaja TETAP
-- dipegang `role_unit_owner` dan `role_unit_leader` (lihat catatan di §7).

PRAGMA foreign_keys = ON;

/* ------------------------------------------------- 1. organization_memberships */

-- Bentuk tabel persis seperti ADR 0002 §2.1.
--
-- CATATAN URUTAN (penting, sudah diuji):
-- Tabel ini dibuat di sini, yaitu SEBELUM `roles` di-RENAME di langkah 2.
-- SQLite menulis ulang rujukan FK setiap kali tabel induk di-RENAME, jadi
-- `organization_memberships.role_id` akan ikut berpindah menjadi
-- `roles__old_0010`. Karena itu tabel ini WAJIB ikut dibangun ulang pada
-- langkah 5 bersama ketiga anak lain; kalau tidak, `DROP TABLE roles__old_0010`
-- di langkah 6 akan gagal dengan "FOREIGN KEY constraint failed".
-- (Bukti: scripts/probe-0010-urutan-owner.mjs.)

CREATE TABLE IF NOT EXISTS organization_memberships (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  role_id         TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'ACTIVE'
                  CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  UNIQUE (user_id, organization_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_org_memberships_user ON organization_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_org_memberships_org ON organization_memberships(organization_id);
CREATE INDEX IF NOT EXISTS idx_org_memberships_status ON organization_memberships(status);

/* ------------------------------------- 2. tukar nama `roles` (bukan hapus) */

-- RENAME, bukan DROP: baris peran lama harus selamat. DROP tidak boleh
-- dipakai di sini selagi anak-anaknya masih berisi.
ALTER TABLE roles RENAME TO roles__old_0010;

/* ------------------------------------------------ 3. `roles` baru + CHECK */

CREATE TABLE IF NOT EXISTS roles (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  scope       TEXT NOT NULL CHECK (scope IN ('PLATFORM', 'UNIT', 'ORGANIZATION')),
  description TEXT
);

/* --------------------------------------------- 4. salin isi peran lama */

-- INSERT OR IGNORE: kode peran yang sudah ada tidak digandakan.
INSERT OR IGNORE INTO roles (id, code, name, scope, description)
  SELECT id, code, name, scope, description FROM roles__old_0010;

/* -------------------------------- 5. bangun ulang EMPAT tabel anak `roles` */

/* 5a. role_permissions ---------------------------------------------------- */

CREATE TABLE IF NOT EXISTS role_permissions__baru (
  role_id TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO role_permissions__baru (role_id, permission_id)
  SELECT role_id, permission_id FROM role_permissions;

DROP TABLE IF EXISTS role_permissions;
ALTER TABLE role_permissions__baru RENAME TO role_permissions;

/* 5b. memberships (8 kolom, bentuk hasil migrasi 0007) -------------------- */

CREATE TABLE IF NOT EXISTS memberships__baru (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  organization_id TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  UNIQUE (user_id, unit_id, role_id)
);

INSERT OR IGNORE INTO memberships__baru
  (id, user_id, unit_id, role_id, status, created_at, updated_at, organization_id)
  SELECT id, user_id, unit_id, role_id, status, created_at, updated_at, organization_id
  FROM memberships;

DROP TABLE IF EXISTS memberships;
ALTER TABLE memberships__baru RENAME TO memberships;

CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_unit ON memberships(unit_id);
CREATE INDEX IF NOT EXISTS idx_memberships_status ON memberships(status);
CREATE INDEX IF NOT EXISTS idx_memberships_org ON memberships(organization_id);

/* 5c. unit_invitations (13 kolom, 4 FK, persis migrasi 0008) -------------- */

CREATE TABLE IF NOT EXISTS unit_invitations__baru (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  organization_id TEXT,
  role_id TEXT NOT NULL,
  email_normalized TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  invited_by_user_id TEXT,
  accepted_by_user_id TEXT,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (invited_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (accepted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

INSERT OR IGNORE INTO unit_invitations__baru
  (id, unit_id, organization_id, role_id, email_normalized, token_hash, status,
   invited_by_user_id, accepted_by_user_id, expires_at, accepted_at, revoked_at,
   created_at, updated_at)
  SELECT id, unit_id, organization_id, role_id, email_normalized, token_hash, status,
         invited_by_user_id, accepted_by_user_id, expires_at, accepted_at, revoked_at,
         created_at, updated_at
  FROM unit_invitations;

DROP TABLE IF EXISTS unit_invitations;
ALTER TABLE unit_invitations__baru RENAME TO unit_invitations;

CREATE INDEX IF NOT EXISTS idx_invitations_unit ON unit_invitations(unit_id);
CREATE INDEX IF NOT EXISTS idx_invitations_hash ON unit_invitations(token_hash);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON unit_invitations(email_normalized);
CREATE INDEX IF NOT EXISTS idx_invitations_status ON unit_invitations(status);

/* 5d. organization_memberships ------------------------------------------- */

-- Wajib: rujukannya sudah berpindah ke `roles__old_0010` pada langkah 2.
CREATE TABLE IF NOT EXISTS organization_memberships__baru (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  role_id         TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'ACTIVE'
                  CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  UNIQUE (user_id, organization_id, role_id)
);

INSERT OR IGNORE INTO organization_memberships__baru
  (id, user_id, organization_id, role_id, status, created_at, updated_at)
  SELECT id, user_id, organization_id, role_id, status, created_at, updated_at
  FROM organization_memberships;

DROP TABLE IF EXISTS organization_memberships;
ALTER TABLE organization_memberships__baru RENAME TO organization_memberships;

CREATE INDEX IF NOT EXISTS idx_org_memberships_user ON organization_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_org_memberships_org ON organization_memberships(organization_id);
CREATE INDEX IF NOT EXISTS idx_org_memberships_status ON organization_memberships(status);

/* --------------------------------- 6. buang peran lama */

-- Aman: keempat anak sudah menunjuk `roles` yang baru.
DROP TABLE IF EXISTS roles__old_0010;

/* ------------------------------------------------- 7. seed ORG_OWNER saja */

-- HANYA ORG_OWNER. ORG_TREASURER dan ORG_AUDITOR sengaja TIDAK di-seed
-- (ditunda sesuai ADR 0002 §5).
INSERT OR IGNORE INTO roles (id, code, name, scope, description) VALUES
  ('role_org_owner', 'ORG_OWNER', 'Pengelola Organisasi', 'ORGANIZATION',
   'Pengurus tingkat organisasi/yayasan, wewenang lintas unit');

-- Izin ORG_OWNER sesuai ADR 0002 §2.2. Hanya izin yang BENAR-BENAR ADA di
-- tabel `permissions` yang diberikan; `organization:unit:create`,
-- `organization:member:view`, dan `organization:role:assign` belum disemai
-- di migrasi mana pun, sehingga tidak bisa dirujuk di sini (FK ke
-- `permissions.id` akan gagal).
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_org_owner', 'p_org_notify'),
  ('role_org_owner', 'p_org_backup_export'),
  ('role_org_owner', 'p_org_backup_import'),
  ('role_org_owner', 'p_org_backup_merge');

-- CATATAN keputusan tertunda: ADR 0002 §2.3 menyebut `organization:notify`
-- DIPINDAHKAN dari peran unit ke ORG_OWNER (tidak dipertahankan di dua
-- tempat). Pemindahan itu TIDAK dilakukan di migrasi ini karena instruksi
-- Fase 1 melarang perubahan perilaku otorisasi. Menghapus pemberian izin
-- pada `role_unit_owner`/`role_unit_leader` akan mematikan endpoint
-- POST /api/organization/notifications bagi pengurus unit yang sekarang
-- memakainya. Pemindahan disiapkan untuk Fase 2.

/* -------------------------------------- 8. backfill Opsi A (pendiri organisasi) */

-- Opsi A: hanya `organizations.created_by_user_id`. TIDAK memakai OWNER unit
-- tertua sebagai cadangan.
--
-- Hanya organisasi yang AKTIF dan yang pendirinya AKTIF DAN masih ada yang
-- mendapat ORG_OWNER. Organisasi yang pendirinya sudah tidak aktif / sudah
-- dihapus sengaja DIBIARKAN TANPA ORG_OWNER; daftarnya dilaporkan di
-- scripts/verify-0010.mjs (jangan diisi otomatis oleh peran lain).
INSERT OR IGNORE INTO organization_memberships
  (id, user_id, organization_id, role_id, status)
  SELECT 'omem_owner_' || o.id, o.created_by_user_id, o.id, 'role_org_owner', 'ACTIVE'
  FROM organizations o
  JOIN users u ON u.id = o.created_by_user_id
  WHERE u.is_active = 1 AND o.is_active = 1;

/* ------------------------------------------------------- 9. pemeriksaan akhir */

-- Tidak ada pelanggaran FK yang diharapkan di sini: seluruh rujukan sudah
-- dipulihkan pada langkah 5. Bila ada, migrasi berhenti dengan galat.
PRAGMA foreign_key_check;
