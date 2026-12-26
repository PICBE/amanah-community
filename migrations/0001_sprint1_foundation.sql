-- Migration: 0001_sprint1_foundation.sql
-- Proyek: Amanah Community (Sprint 1 - Fondasi)
-- Target: Cloudflare D1 (SQLite engine)

PRAGMA foreign_keys = ON;

-- 1. PENGGUNA (users)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

-- 2. SESI PENGGUNA (user_sessions)
CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device_name TEXT,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON user_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON user_sessions(expires_at);

-- 3. ORGANISASI INDUK (organizations - Opsi B)
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  legal_type TEXT,
  description TEXT,
  created_by_user_id TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (created_by_user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_orgs_code ON organizations(code);

-- 4. UNIT LEMBAGA (organization_units)
CREATE TABLE IF NOT EXISTS organization_units (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  institution_type TEXT NOT NULL,
  parent_unit_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_unit_id) REFERENCES organization_units(id) ON DELETE SET NULL,
  UNIQUE(organization_id, code),
  CHECK (institution_type IN (
    'MASJID', 'MUSHOLA', 'TPQ', 'TPA', 'LPQ_OTHER',
    'MADRASAH_FORMAL_MI', 'MADRASAH_FORMAL_MTS', 'MADRASAH_FORMAL_MA',
    'MADRASAH_DINIYAH_ULA', 'MADRASAH_DINIYAH_WUSTHA', 'MADRASAH_DINIYAH_ULYA',
    'PESANTREN', 'COMMUNITY', 'RT_RW', 'SOCIAL_ORGANIZATION', 'OTHER'
  ))
);

CREATE INDEX IF NOT EXISTS idx_units_org ON organization_units(organization_id);
CREATE INDEX IF NOT EXISTS idx_units_type ON organization_units(institution_type);

-- 5. PERAN (roles) - peran tingkat unit dan platform
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('PLATFORM', 'UNIT')),
  description TEXT
);

-- 6. IZIN (permissions)
CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  module TEXT NOT NULL,
  description TEXT
);

-- 7. PEMETAAN PERAN -> IZIN (role_permissions)
CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);

-- 8. KEANGGOTAAN (memberships - user ↔ unit ↔ role)
CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  UNIQUE (user_id, unit_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_unit ON memberships(unit_id);
CREATE INDEX IF NOT EXISTS idx_memberships_status ON memberships(status);

-- 9. JEJAK AUDIT INTI SPRINT 1 (audit_logs)
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  unit_id TEXT,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  diff_json TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE SET NULL,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_unit ON audit_logs(unit_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

-- 10. SEED PERAN DASAR (sesuai Blueprint §7 & Bab 5 Petunjuk)
INSERT OR IGNORE INTO roles (id, code, name, scope, description) VALUES
  ('role_platform_owner',   'PLATFORM_OWNER',   'Platform Owner',   'PLATFORM', 'Pemilik platform sistem'),
  ('role_platform_support', 'PLATFORM_SUPPORT', 'Platform Support', 'PLATFORM', 'Dukungan operasional terbatas & diaudit'),
  ('role_platform_finance', 'PLATFORM_FINANCE', 'Platform Finance', 'PLATFORM', 'Pengelola keuangan platform internal'),
  ('role_platform_auditor', 'PLATFORM_AUDITOR', 'Platform Auditor', 'PLATFORM', 'Auditor platform sistem'),
  ('role_unit_owner',       'OWNER',            'Penanggung Jawab', 'UNIT',     'Pemilik/Penanggung Jawab unit lembaga'),
  ('role_unit_leader',      'KETUA',            'Ketua / Kepala',   'UNIT',     'Pimpinan operasional unit'),
  ('role_unit_officer',     'PENGURUS',         'Pengurus',         'UNIT',     'Pengurus umum unit'),
  ('role_unit_treasurer',   'BENDAHARA',        'Bendahara',        'UNIT',     'Pengelola kas dan keuangan unit'),
  ('role_unit_secretary',   'SEKRETARIS',       'Sekretaris',       'UNIT',     'Administrasi pendidikan: data siswa, kelas, absensi, penilaian, dan publikasi rapor'),
  ('role_unit_auditor',     'AUDITOR',          'Auditor Unit',     'UNIT',     'Pemeriksa laporan dan kas unit'),
  ('role_unit_teacher',     'GURU_USTAZ',       'Guru / Ustaz',     'UNIT',     'Pendidik / pengajar kelas'),
  ('role_unit_guardian',    'WALI',             'Wali Murid/Santri','UNIT',     'Wali sah peserta didik'),
  ('role_unit_member',      'ANGGOTA',          'Anggota / Jamaah', 'UNIT',     'Anggota/jamaah/santri umum'),
  ('role_unit_public',      'PUBLIK',           'Publik',           'UNIT',     'Akses terbuka hanya konten publik');

-- 11. SEED IZIN INTI
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_unit_view',       'unit:view',        'unit',         'Melihat profil unit'),
  ('p_unit_edit',       'unit:edit',        'unit',         'Mengubah profil & pengaturan unit'),
  ('p_member_view',     'member:view',      'membership',   'Melihat daftar anggota unit'),
  ('p_member_invite',   'member:invite',    'membership',   'Mengundang atau menambah anggota'),
  ('p_member_remove',   'member:remove',    'membership',   'Mencabut keanggotaan seseorang'),
  ('p_role_assign',     'role:assign',      'rbac',         'Memberikan atau mengubah peran anggota'),
  ('p_finance_view',    'finance:view',     'finance',      'Melihat mutasi kas dan saldo'),
  ('p_finance_record',  'finance:record',   'finance',      'Mencatat transaksi kas'),
  ('p_finance_approve', 'finance:approve',  'finance',      'Menyetujui transaksi mode ketat'),
  ('p_audit_view',      'audit:view',       'audit',        'Melihat jejak audit unit');

-- 12. PEMETAAN PERAN -> IZIN AWAL
-- OWNER: semua izin unit
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner', 'p_unit_view'),
  ('role_unit_owner', 'p_unit_edit'),
  ('role_unit_owner', 'p_member_view'),
  ('role_unit_owner', 'p_member_invite'),
  ('role_unit_owner', 'p_member_remove'),
  ('role_unit_owner', 'p_role_assign'),
  ('role_unit_owner', 'p_finance_view'),
  ('role_unit_owner', 'p_finance_record'),
  ('role_unit_owner', 'p_finance_approve'),
  ('role_unit_owner', 'p_audit_view');

-- BENDAHARA: keuangan & melihat profil + audit kas (TIDAK otomatis edit profil unit)
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_treasurer', 'p_unit_view'),
  ('role_unit_treasurer', 'p_member_view'),
  ('role_unit_treasurer', 'p_finance_view'),
  ('role_unit_treasurer', 'p_finance_record'),
  ('role_unit_treasurer', 'p_audit_view');

-- KETUA: persetujuan + pengurus
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_leader', 'p_unit_view'),
  ('role_unit_leader', 'p_member_view'),
  ('role_unit_leader', 'p_member_invite'),
  ('role_unit_leader', 'p_finance_view'),
  ('role_unit_leader', 'p_finance_approve'),
  ('role_unit_leader', 'p_audit_view');

-- ANGGOTA: hanya lihat profil unit & publik
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_member', 'p_unit_view');
