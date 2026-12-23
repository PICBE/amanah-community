-- Migration: 0030_pendidikan_foundasi.sql
-- MODUL PENDIDIKAN — fondasi data siswa/kelas/absensi/penilaian
--
-- Bagian C meminta tiga hal: modul siswa/kelas, pemisahan peran guru-wali,
-- dan laporan penilaian. Ketiganya butuh struktur yang belum ada sama sekali
-- (`src/modules/institutions/` kosong, lihat white-paper §3).
--
-- PRINSIP DATA ANAK (white-paper §4):
--   * Data anak TIDAK PERNAH menjadi bagian dari backup yang diekspor ke file
--     oleh pengelola unit yang bukan wali (lihat backupService.js).
--   * Wali hanya melihat anak yang terhubung lewat `student_guardians` dengan
--     status ACTIVE — bukan seluruh kelas.
--   * Guru hanya melihat kelas yang diampu lewat `class_teachers`; tidak ada
--     endpoint yang membuka "semua siswa" untuk peran guru.
--   * Tidak ada kolom nama orang tua di baris siswa: hubungan disimpan di
--     tabel penghubung supaya bisa dicabut (dan jejaknya terlihat).
--
-- Non-destruktif: CREATE TABLE/INDEX IF NOT EXISTS + INSERT OR IGNORE.

PRAGMA foreign_keys = ON;

/* ------------------------------------------------------- 1. tahun ajaran */

CREATE TABLE IF NOT EXISTS academic_years (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  unit_id         TEXT,
  code            TEXT NOT NULL,          -- '2025/2026'
  name            TEXT,
  starts_on       TEXT NOT NULL,          -- 'YYYY-MM-DD'
  ends_on         TEXT NOT NULL,
  is_active       INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (ends_on > starts_on),
  UNIQUE (organization_id, unit_id, code),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_academic_years_org
  ON academic_years(organization_id, starts_on DESC);

/* ------------------------------------------------------------- 2. kelas */

CREATE TABLE IF NOT EXISTS classes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  unit_id         TEXT NOT NULL,
  academic_year_id TEXT NOT NULL,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  grade_level     TEXT,                  -- '1','2','Ula 1','Dasar', ...
  homeroom_teacher_user_id TEXT,         -- wali kelas (guru), bukan orang tua
  capacity        INTEGER,
  is_active       INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (unit_id, academic_year_id, code),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_classes_org ON classes(organization_id);
CREATE INDEX IF NOT EXISTS idx_classes_unit ON classes(unit_id);
CREATE INDEX IF NOT EXISTS idx_classes_year ON classes(academic_year_id);

/* ------------------------------------------------- 3. siswa (peserta didik) */

CREATE TABLE IF NOT EXISTS students (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  unit_id         TEXT NOT NULL,
  -- Nomor induk: satu-satunya identitas yang dipakai lintas kelas/tahun.
  registration_no TEXT NOT NULL,
  full_name       TEXT NOT NULL,
  -- Nama panggilan untuk daftar absensi; nama lengkap tetap dipakai rapór.
  nickname        TEXT,
  gender          TEXT CHECK (gender IN ('L', 'P')),
  birth_date      TEXT,                  -- 'YYYY-MM-DD'
  -- Data kontak ORANG TUA sengaja TIDAK ada di sini. Wali dihubungkan lewat
  -- `student_guardians`, sehingga seorang siswa bisa punya lebih dari satu
  -- wali dan pencabutan hubungan tidak menghapus riwayat siswa.
  photo_ref       TEXT,
  notes           TEXT,
  status          TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'GRADUATED', 'TRANSFERRED', 'INACTIVE')),
  -- Persetujuan wali (UU PDP): tanpa ini, siswa tidak bisa didaftarkan ke kelas.
  guardian_consent_at TEXT,
  guardian_consent_by TEXT,
  enrolled_on     TEXT,
  left_on         TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, registration_no),
  CHECK (left_on IS NULL OR enrolled_on IS NULL OR left_on >= enrolled_on),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
  FOREIGN KEY (guardian_consent_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_students_org ON students(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_students_unit ON students(unit_id);
CREATE INDEX IF NOT EXISTS idx_students_name ON students(organization_id, full_name);

/* --------------------------------------------------- 4. wali ↔ siswa */

CREATE TABLE IF NOT EXISTS student_guardians (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  student_id        TEXT NOT NULL,
  guardian_user_id  TEXT NOT NULL,
  relation          TEXT NOT NULL DEFAULT 'WALI'
    CHECK (relation IN ('AYAH', 'IBU', 'WALI', 'LAINNYA')),
  is_primary        INTEGER NOT NULL DEFAULT 0,
  -- Nomor kontak wali disimpan di sini (bukan di `students`) supaya bisa
  -- berbeda dari nomor akun dan bisa dicabut bersama hubungannya.
  contact_phone     TEXT,
  status            TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'REVOKED')),
  granted_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  granted_by_user_id TEXT,
  revoked_at        TEXT,
  revoked_reason    TEXT,
  UNIQUE (student_id, guardian_user_id),
  CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (guardian_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_student_guardians_user
  ON student_guardians(guardian_user_id, status);
CREATE INDEX IF NOT EXISTS idx_student_guardians_student
  ON student_guardians(student_id, status);

/* ------------------------------------------------- 5. guru ↔ kelas */

CREATE TABLE IF NOT EXISTS class_teachers (
  id            TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  teacher_user_id TEXT NOT NULL,
  role_in_class TEXT NOT NULL DEFAULT 'GURU'
    CHECK (role_in_class IN ('WALI_KELAS', 'GURU', 'PENDAMPING')),
  -- 'SUBJECT' = mengajar mapel tertentu saja; NULL = semua mapel kelas itu.
  subject       TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (class_id, teacher_user_id, role_in_class, subject),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_class_teachers_user
  ON class_teachers(teacher_user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_class_teachers_class
  ON class_teachers(class_id);

/* -------------------------------------------------------- 6. keanggotaan kelas */

CREATE TABLE IF NOT EXISTS class_enrollments (
  id          TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  class_id    TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  enrolled_on TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'MOVED', 'LEFT')),
  ended_on    TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Satu siswa hanya boleh punya SATU keanggotaan ACTIVE per kelas. Pindah
  -- kelas = tutup baris lama (status MOVED), bukan menimpa.
  UNIQUE (class_id, student_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_enrollments_student
  ON class_enrollments(student_id, status);
CREATE INDEX IF NOT EXISTS idx_enrollments_class
  ON class_enrollments(class_id, status);

/* ---------------------------------------------------------- 7. sesi belajar */

CREATE TABLE IF NOT EXISTS class_sessions (
  id            TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  held_on       TEXT NOT NULL,           -- 'YYYY-MM-DD'
  starts_at     TEXT,                    -- 'HH:MM'
  ends_at       TEXT,
  subject       TEXT,
  topic         TEXT,
  -- Siapa guru yang mengisi. Tanpa ini, absensi tidak bisa
  -- dipertanggungjawabkan ke orang tertentu.
  teacher_user_id TEXT,
  created_by_user_id TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (class_id, held_on, subject)
);

CREATE INDEX IF NOT EXISTS idx_class_sessions_org
  ON class_sessions(organization_id, held_on DESC);
CREATE INDEX IF NOT EXISTS idx_class_sessions_class
  ON class_sessions(class_id, held_on DESC);

/* ------------------------------------------------------------- 8. absensi */

CREATE TABLE IF NOT EXISTS attendance_records (
  id            TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  session_id    TEXT NOT NULL,
  student_id    TEXT NOT NULL,
  status        TEXT NOT NULL
    CHECK (status IN ('HADIR', 'SAKIT', 'IZIN', 'ALPA', 'TERLAMBAT')),
  minutes_late  INTEGER,
  note          TEXT,
  recorded_by_user_id TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (status = 'TERLAMBAT' OR minutes_late IS NULL),
  UNIQUE (session_id, student_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attendance_student
  ON attendance_records(student_id);
CREATE INDEX IF NOT EXISTS idx_attendance_org
  ON attendance_records(organization_id);

/* ---------------------------------------------------------- 9. penilaian */

CREATE TABLE IF NOT EXISTS assessments (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  class_id        TEXT NOT NULL,
  academic_year_id TEXT NOT NULL,
  subject         TEXT NOT NULL,
  title           TEXT NOT NULL,
  -- Jenis penilaian: harian, ujian tengah, akhir, tugas, hafalan (untuk TPQ).
  kind            TEXT NOT NULL DEFAULT 'HARIAN'
    CHECK (kind IN ('HARIAN', 'TUGAS', 'UTS', 'UAS', 'HAFALAN', 'PRAKTIK', 'SIKAP')),
  term            TEXT,                  -- 'GANJIL' | 'GENAP' bila perlu
  max_score       REAL NOT NULL DEFAULT 100,
  weight          REAL NOT NULL DEFAULT 1,
  assessed_on     TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (max_score > 0),
  CHECK (weight > 0),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_assessments_class
  ON assessments(class_id, assessed_on DESC);

CREATE TABLE IF NOT EXISTS assessment_scores (
  id            TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  assessment_id TEXT NOT NULL,
  student_id    TEXT NOT NULL,
  -- NULL = belum dinilai. Sengaja bukan 0: nol adalah nilai sah dan tidak
  -- boleh tertukar dengan "belum dinilai" di rapor.
  score         REAL,
  note          TEXT,
  graded_by_user_id TEXT,
  graded_at     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (assessment_id, student_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (assessment_id) REFERENCES assessments(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scores_student
  ON assessment_scores(student_id);

/* ------------------------------------------------------------- 10. izin */

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_student_view',      'student:view',      'education', 'Melihat data siswa (guru: kelas yang diampu; wali: anak sendiri)'),
  ('p_student_manage',    'student:manage',    'education', 'Menambah/mengubah data siswa dan keanggotaan kelas'),
  ('p_student_guardian',  'student:guardian',  'education', 'Menghubungkan atau mencabut wali dari siswa'),
  ('p_class_manage',      'class:manage',      'education', 'Mengelola tahun ajaran, kelas, dan pengampu'),
  ('p_attendance_record', 'attendance:record', 'education', 'Mengisi absensi kelas yang diampu'),
  ('p_attendance_view',   'attendance:view',   'education', 'Melihat rekap absensi'),
  ('p_assessment_manage', 'assessment:manage', 'education', 'Membuat penilaian dan memasukkan nilai'),
  ('p_assessment_view',   'assessment:view',   'education', 'Melihat nilai dan rapor'),
  ('p_report_publish',    'report:publish',    'education', 'Menerbitkan/mencetak rapor dan berita acara');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  -- OWNER: seluruh modul pendidikan
  ('role_unit_owner', 'p_student_view'),
  ('role_unit_owner', 'p_student_manage'),
  ('role_unit_owner', 'p_student_guardian'),
  ('role_unit_owner', 'p_class_manage'),
  ('role_unit_owner', 'p_attendance_record'),
  ('role_unit_owner', 'p_attendance_view'),
  ('role_unit_owner', 'p_assessment_manage'),
  ('role_unit_owner', 'p_assessment_view'),
  ('role_unit_owner', 'p_report_publish'),
  -- KETUA (kepala madrasah): semua kecuali mengubah data induk siswa
  ('role_unit_leader', 'p_student_view'),
  ('role_unit_leader', 'p_class_manage'),
  ('role_unit_leader', 'p_attendance_view'),
  ('role_unit_leader', 'p_assessment_view'),
  ('role_unit_leader', 'p_report_publish'),
  -- GURU: mengisi absensi & nilai, melihat siswa kelas yang diampu.
  -- TIDAK mendapat `student:manage` atau `student:guardian`.
  ('role_unit_teacher', 'p_student_view'),
  ('role_unit_teacher', 'p_attendance_record'),
  ('role_unit_teacher', 'p_attendance_view'),
  ('role_unit_teacher', 'p_assessment_manage'),
  ('role_unit_teacher', 'p_assessment_view'),
  -- WALI: HANYA izin baca, dan isinya disaring ke anak sendiri di service.
  ('role_unit_guardian', 'p_student_view'),
  ('role_unit_guardian', 'p_attendance_view'),
  ('role_unit_guardian', 'p_assessment_view'),
  -- SEKRETARIS: administrasi siswa
  ('role_unit_secretary', 'p_student_view'),
  ('role_unit_secretary', 'p_student_manage'),
  ('role_unit_secretary', 'p_class_manage'),
  ('role_unit_secretary', 'p_attendance_view'),
  ('role_unit_secretary', 'p_assessment_view'),
  ('role_unit_secretary', 'p_report_publish'),
  -- AUDITOR: baca saja
  ('role_unit_auditor', 'p_student_view'),
  ('role_unit_auditor', 'p_attendance_view'),
  ('role_unit_auditor', 'p_assessment_view');
