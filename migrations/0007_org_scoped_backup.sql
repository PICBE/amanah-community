-- Migration: 0007_org_scoped_backup.sql
-- Proyek: Amanah Community (Sprint 2 - Backup Organisasi)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Menambahkan kolom organization_id ke tabel yang perlu disaring saat
-- export/import organisasi, dan membuat tabel baru untuk audit log backup.

PRAGMA foreign_keys = ON;

/* ---------------------------------------------------------- 1. memberships */

CREATE TABLE IF NOT EXISTS memberships__new (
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

INSERT OR IGNORE INTO memberships__new (id, user_id, unit_id, role_id, status, created_at, updated_at, organization_id)
  SELECT m.id, m.user_id, m.unit_id, m.role_id, m.status, m.created_at, m.updated_at,
         u.organization_id
  FROM memberships m
  JOIN organization_units u ON u.id = m.unit_id;

DROP TABLE IF EXISTS memberships;
ALTER TABLE memberships__new RENAME TO memberships;

CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_unit ON memberships(unit_id);
CREATE INDEX IF NOT EXISTS idx_memberships_status ON memberships(status);
CREATE INDEX IF NOT EXISTS idx_memberships_org ON memberships(organization_id);

/* ---------------------------------------------------------- 2. institution_profiles */

CREATE TABLE IF NOT EXISTS institution_profiles__new (
  unit_id TEXT PRIMARY KEY,
  address TEXT,
  region TEXT,
  district TEXT,
  village TEXT,
  phone TEXT,
  email TEXT,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  organization_id TEXT,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO institution_profiles__new (unit_id, address, region, district, village, phone, email, description, created_at, updated_at, organization_id)
  SELECT ip.unit_id, ip.address, ip.region, ip.district, ip.village, ip.phone, ip.email, ip.description, ip.created_at, ip.updated_at,
         u.organization_id
  FROM institution_profiles ip
  JOIN organization_units u ON u.id = ip.unit_id;

DROP TABLE IF EXISTS institution_profiles;
ALTER TABLE institution_profiles__new RENAME TO institution_profiles;

CREATE INDEX IF NOT EXISTS idx_institution_profiles_region ON institution_profiles(region);
CREATE INDEX IF NOT EXISTS idx_institution_profiles_org ON institution_profiles(organization_id);

/* ---------------------------------------------------------- 3. audit_logs — tambahkan org_id */

ALTER TABLE audit_logs ADD COLUMN organization_id TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(organization_id);

/* ---------------------------------------------------------- 4. member_profiles — tambahkan org_id */

ALTER TABLE member_profiles ADD COLUMN organization_id TEXT;

CREATE INDEX IF NOT EXISTS idx_member_profiles_org ON member_profiles(organization_id);

/* ---------------------------------------------------------- 5. backup_audit_log */

CREATE TABLE IF NOT EXISTS backup_audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  organization_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('BACKUP_EXPORT', 'BACKUP_IMPORT')),
  mode TEXT,                -- 'EMPTY', 'MERGE', 'REPLACE'
  format_version TEXT,
  record_count INTEGER DEFAULT 0,
  table_count INTEGER DEFAULT 0,
  target_org_name TEXT,     -- nama org dari file backup (untuk pratpreview)
  result TEXT NOT NULL CHECK (result IN ('SUCCESS', 'FAILED', 'CANCELLED')),
  error_message TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_backup_audit_user ON backup_audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_backup_audit_org ON backup_audit_log(organization_id);
CREATE INDEX IF NOT EXISTS idx_backup_audit_created ON backup_audit_log(created_at);

/* ---------------------------------------------------------- 6. IZIN BACKUP */

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_org_backup_export', 'organization:backup:export', 'backup', 'Mengekspor cadangan organisasi'),
  ('p_org_backup_import', 'organization:backup:import', 'backup', 'Memulihkan cadangan ke organisasi kosong'),
  ('p_org_backup_merge',  'organization:backup:merge',  'backup', 'Menggabungkan cadangan ke organisasi berisi data');

-- Hanya OWNER unit yang memegang izin backup penuh pada rilis awal.
-- Bendahara, guru, wali, anggota, dan publik SENGAJA tidak diberi izin ini.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner', 'p_org_backup_export'),
  ('role_unit_owner', 'p_org_backup_import'),
  ('role_unit_owner', 'p_org_backup_merge');

