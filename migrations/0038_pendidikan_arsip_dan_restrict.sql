-- Migration: 0038_pendidikan_arsip_dan_restrict.sql
-- Proyek: Amanah Community
-- Target: Cloudflare D1 (SQLite engine) + node:sqlite (`:memory:` untuk uji)
--
-- PAKET C — menutup gap yang ditemukan pada audit `0030`. TIDAK mengubah
-- `0001` maupun `0030`; seluruh perubahan bersifat aditif terhadap keduanya.
--
-- Isi:
--   D4  arsip lunak: kolom `archived_at` pada `classes` dan `students`.
--       (Keputusan controller: OPSI C — hanya RESTRICT di sini; trigger
--        `BEFORE DELETE` sengaja DITUNDA sampai jalur API `archived_at` ada.)
--   D3  `class_sessions` diberi FK: organizations RESTRICT, classes RESTRICT.
--   R1  `class_enrollments` dibangun ulang sekali: UNIQUE(class_id, student_id)
--       dilepas, CHECK status diperluas (GRADUATED/REPEATED), partial unique
--       index untuk status ACTIVE, kelas & siswa menjadi RESTRICT.
--   R2  `assessments`, `assessment_scores`, `attendance_records`,
--       `student_guardians`: FK riwayat menjadi RESTRICT.
--   P3′ AMANDEMEN (Paket H): keenam tabel yang dibangun ulang di sini juga
--       memakai `REFERENCES organizations(id) ON DELETE RESTRICT`, bukan
--       CASCADE lagi. Sebelumnya cascade menghapus baris anak lebih dulu
--       sehingga RESTRICT pada `classes`/`students` tidak pernah menyala:
--       riwayat bisa dihapus lewat pintu `organizations` (bukti B6b).
--
-- Cakupan 0038 sekarang: ARSIP LEMBUT (`archived_at`) + RESTRICT pada seluruh
-- rujukan induk tabel riwayat pendidikan, TERMASUK ke `organizations`.
--
-- Yang TETAP CASCADE: `student_guardians.guardian_user_id -> users(id)` (akun
-- wali, bukan riwayat siswa) dan `class_teachers` (tidak disentuh 0038).
-- Yang TETAP RESTRICT: `academic_years`, `classes`, `students`.
--
-- CATATAN KONSISTENSI (utang, sengaja dibiarkan): tabel pendidikan yang TIDAK
-- dibangun ulang 0038 — `academic_years`, `classes`, `students` — masih memakai
-- `organizations ... ON DELETE CASCADE` dari `0001`/`0030`. Artinya sebuah
-- organisasi yang punya kelas TAPI belum punya satu pun baris riwayat (sesi,
-- enrollment, absensi, nilai, wali) masih dapat dihapus. Ini didokumentasikan
-- sebagai perilaku sengaja sampai jalur arsip API (`archived_at`) tersedia;
-- menutupnya menuntut rebuild tiga tabel lagi dan diserahkan ke migrasi
-- berikutnya. `0001` dan `0030` TIDAK diubah oleh berkas ini.
--
-- ---------------------------------------------------------------- KEPATUHAN RUNNER
-- `applyMigrations()` (src/core/db.js) menjalankan tiap berkas lewat
-- `execTolerant()`, yaitu `adapter.exec(sql)` untuk SELURUH berkas dan TIDAK
-- membungkusnya dalam transaksi. Bila galat "duplicate column name" muncul,
-- berkas diulang pernyataan demi pernyataan (`splitStatements`) dan hanya galat
-- itu yang ditelan — galat lain tetap dilempar.
--
-- Karena itu berkas ini:
--   * menaruh `PRAGMA foreign_keys = OFF` di LUAR transaksi eksplisit (tidak
--     ada `BEGIN`), sama seperti pola `0004_platform_staff_roles.sql`. PRAGMA
--     itu tidak berpengaruh bila dieksekusi di dalam transaksi, jadi
--     menghindari BEGIN adalah syarat agar rebuild aman. Aman juga untuk D1
--     yang menolak perubahan PRAGMA di tengah transaksi.
--   * memakai awalan `__new` + `DROP TABLE IF EXISTS` sebelum tiap
--     `CREATE TABLE`, sehingga pengulangan migrasi (mis. sesudah galat
--     "duplicate column name" pada langkah D4) tidak pernah menyalin data basi
--     dari tabel `__new` yang tertinggal.
--   * menyalin data dengan `INSERT INTO ... SELECT` tanpa deduplikasi, lalu
--     tabel lama dibuang: jumlah baris wajib sama. Bila jumlahnya berbeda,
--     migrasi TIDAK boleh dilanjutkan — lihat catatan verifikasi di akhir.
--
-- ------------------------------------------------------------- PRASYARAT DB NYATA
-- Pada database yang sudah berisi data, `class_sessions` (0030) tidak punya FK
-- sama sekali, jadi baris yatim MUNGKIN ada. Sebelum menjalankan berkas ini:
--   1. WAJIB backup (salin berkas DB / `.backup`).
--   2. Periksa baris yatim:
--        SELECT COUNT(*) FROM class_sessions s
--          LEFT JOIN classes c ON c.id = s.class_id
--          LEFT JOIN organizations o ON o.id = s.organization_id
--         WHERE c.id IS NULL OR o.id IS NULL;
--      Hasil harus 0. Bila tidak, bersihkan/benahi dulu SECARA TERPISAH —
--      berkas ini tidak menghapus data siapa pun.
--   3. Jalankan pada salinan/preview lebih dulu, lalu bandingkan jumlah baris.
-- Pemeriksaan otomatis tidak bisa dipaksakan di sini: `RAISE()` hanya sah di
-- dalam TRIGGER, dan `PRAGMA foreign_key_check` hanya MELAPORKAN baris
-- bermasalah tanpa menggagalkan migrasi.

PRAGMA foreign_keys = OFF;

/* ===================================================================== D4 */
/* Arsip lunak. `NULL` = aktif. `ALTER TABLE ADD COLUMN` tidak butuh rebuild,
   jadi aman untuk data lama. Pada eksekusi ulang kolom ini memicu galat
   "duplicate column name" yang memang ditelan `execTolerant`. */

ALTER TABLE classes ADD COLUMN archived_at TEXT;
ALTER TABLE students ADD COLUMN archived_at TEXT;

/* ============================================================== REBUILD 1/6 */
/* class_sessions (D3): menutup akar baris yatim. */

DROP TABLE IF EXISTS class_sessions__new;

CREATE TABLE class_sessions__new (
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
  UNIQUE (class_id, held_on, subject),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT
);

INSERT INTO class_sessions__new (
  id, organization_id, class_id, held_on, starts_at, ends_at, subject, topic,
  teacher_user_id, created_by_user_id, created_at, updated_at)
SELECT
  id, organization_id, class_id, held_on, starts_at, ends_at, subject, topic,
  teacher_user_id, created_by_user_id, created_at, updated_at
FROM class_sessions;

/* ============================================================== REBUILD 2/6 */
/* class_enrollments (R1 = D1 + D2 dalam SATU rebuild, karena SQLite tidak bisa
   mengubah CHECK maupun melepas UNIQUE lewat ALTER TABLE). */

DROP TABLE IF EXISTS class_enrollments__new;

CREATE TABLE class_enrollments__new (
  id          TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  class_id    TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  enrolled_on TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'MOVED', 'LEFT', 'GRADUATED', 'REPEATED')),
  ended_on    TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- UNIQUE (class_id, student_id) dari 0030 SENGAJA dihilangkan: siswa boleh
  -- kembali ke kelas yang sama pada tahun lain. Penjaga "satu keanggotaan
  -- aktif per kelas" dipindah ke indeks unik parsial di bawah (D1).
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT
);

INSERT INTO class_enrollments__new (
  id, organization_id, class_id, student_id, enrolled_on, status, ended_on, created_at)
SELECT
  id, organization_id, class_id, student_id, enrolled_on, status, ended_on, created_at
FROM class_enrollments;

/* ============================================================== REBUILD 3/6 */
/* assessments (R2): definisi penilaian tidak boleh lenyap diam-diam. */

DROP TABLE IF EXISTS assessments__new;

CREATE TABLE assessments__new (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  class_id        TEXT NOT NULL,
  academic_year_id TEXT NOT NULL,
  subject         TEXT NOT NULL,
  title           TEXT NOT NULL,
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
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT,
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT
);

INSERT INTO assessments__new (
  id, organization_id, class_id, academic_year_id, subject, title, kind, term,
  max_score, weight, assessed_on, created_by_user_id, created_at)
SELECT
  id, organization_id, class_id, academic_year_id, subject, title, kind, term,
  max_score, weight, assessed_on, created_by_user_id, created_at
FROM assessments;

/* ============================================================== REBUILD 4/6 */
/* assessment_scores (R2): sejarah nilai. Referensi ke `assessments` dan
   `students` menjadi RESTRICT. */

DROP TABLE IF EXISTS assessment_scores__new;

CREATE TABLE assessment_scores__new (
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
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (assessment_id) REFERENCES assessments(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT
);

INSERT INTO assessment_scores__new (
  id, organization_id, assessment_id, student_id, score, note,
  graded_by_user_id, graded_at, created_at)
SELECT
  id, organization_id, assessment_id, student_id, score, note,
  graded_by_user_id, graded_at, created_at
FROM assessment_scores;

/* ============================================================== REBUILD 5/6 */
/* attendance_records (R2): rekap absensi. */

DROP TABLE IF EXISTS attendance_records__new;

CREATE TABLE attendance_records__new (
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
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT
);

INSERT INTO attendance_records__new (
  id, organization_id, session_id, student_id, status, minutes_late, note,
  recorded_by_user_id, created_at, updated_at)
SELECT
  id, organization_id, session_id, student_id, status, minutes_late, note,
  recorded_by_user_id, created_at, updated_at
FROM attendance_records;

/* ============================================================== REBUILD 6/6 */
/* student_guardians (R2): hubungan wali bersifat historis. FK ke `students`
   menjadi RESTRICT; FK ke `users` dan `organizations` tidak berubah. */

DROP TABLE IF EXISTS student_guardians__new;

CREATE TABLE student_guardians__new (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  student_id        TEXT NOT NULL,
  guardian_user_id  TEXT NOT NULL,
  relation          TEXT NOT NULL DEFAULT 'WALI'
    CHECK (relation IN ('AYAH', 'IBU', 'WALI', 'LAINNYA')),
  is_primary        INTEGER NOT NULL DEFAULT 0,
  contact_phone     TEXT,
  status            TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'REVOKED')),
  granted_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  granted_by_user_id TEXT,
  revoked_at        TEXT,
  revoked_reason    TEXT,
  UNIQUE (student_id, guardian_user_id),
  CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  -- FK ke `users` SENGAJA tetap CASCADE seperti di 0030: yang diminta berubah
  -- hanya rujukan ke `students`. Menghapus akun wali memang harus melepas
  -- hubungannya, karena `guardian_user_id` adalah akun, bukan riwayat siswa.
  FOREIGN KEY (guardian_user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO student_guardians__new (
  id, organization_id, student_id, guardian_user_id, relation, is_primary,
  contact_phone, status, granted_at, granted_by_user_id, revoked_at, revoked_reason)
SELECT
  id, organization_id, student_id, guardian_user_id, relation, is_primary,
  contact_phone, status, granted_at, granted_by_user_id, revoked_at, revoked_reason
FROM student_guardians;

/* ======================================================== TUKAR TABEL LAMA
   Urutan buang: anak lebih dulu, induk kemudian. Urutan ganti nama: induk
   lebih dulu, anak kemudian. Dengan `foreign_keys = OFF` keduanya tidak
   memicu aksi ON DELETE, dan RENAME tidak menulis ulang klausa FK anak
   karena nama `__new` tidak pernah menjadi sasaran FK mana pun. */

DROP TABLE IF EXISTS attendance_records;
DROP TABLE IF EXISTS assessment_scores;
DROP TABLE IF EXISTS class_enrollments;
DROP TABLE IF EXISTS class_sessions;
DROP TABLE IF EXISTS assessments;
DROP TABLE IF EXISTS student_guardians;

ALTER TABLE class_sessions__new      RENAME TO class_sessions;
ALTER TABLE class_enrollments__new   RENAME TO class_enrollments;
ALTER TABLE assessments__new         RENAME TO assessments;
ALTER TABLE assessment_scores__new   RENAME TO assessment_scores;
ALTER TABLE attendance_records__new  RENAME TO attendance_records;
ALTER TABLE student_guardians__new   RENAME TO student_guardians;

/* ================================================================== INDEKS
   Seluruh indeks tabel di atas ikut hilang bersama DROP TABLE, jadi wajib
   dibuat ulang. Daftar ini disalin dari `0030` (idx_class_sessions_org,
   idx_class_sessions_class, idx_enrollments_student, idx_enrollments_class,
   idx_assessments_class, idx_scores_student, idx_attendance_student,
   idx_attendance_org, idx_student_guardians_user,
   idx_student_guardians_student) — `0030` tidak mendefinisikan TRIGGER, jadi
   tidak ada trigger yang perlu dibuat ulang. */

CREATE INDEX IF NOT EXISTS idx_class_sessions_org
  ON class_sessions(organization_id, held_on DESC);
CREATE INDEX IF NOT EXISTS idx_class_sessions_class
  ON class_sessions(class_id, held_on DESC);

CREATE INDEX IF NOT EXISTS idx_enrollments_student
  ON class_enrollments(student_id, status);
CREATE INDEX IF NOT EXISTS idx_enrollments_class
  ON class_enrollments(class_id, status);

CREATE INDEX IF NOT EXISTS idx_assessments_class
  ON assessments(class_id, assessed_on DESC);

CREATE INDEX IF NOT EXISTS idx_scores_student
  ON assessment_scores(student_id);

CREATE INDEX IF NOT EXISTS idx_attendance_student
  ON attendance_records(student_id);
CREATE INDEX IF NOT EXISTS idx_attendance_org
  ON attendance_records(organization_id);

CREATE INDEX IF NOT EXISTS idx_student_guardians_user
  ON student_guardians(guardian_user_id, status);
CREATE INDEX IF NOT EXISTS idx_student_guardians_student
  ON student_guardians(student_id, status);

/* ============================================ INDEKS UNIK PARSIAL (D1)
   Menggantikan UNIQUE (class_id, student_id) dari 0030: satu siswa hanya
   boleh punya SATU keanggotaan ACTIVE per kelas, tetapi baris historis
   (MOVED/LEFT/GRADUATED/REPEATED) boleh menumpuk.
   CATATAN: indeks ini GAGAL dibuat bila data lama sudah memuat lebih dari
   satu baris ACTIVE untuk pasangan yang sama. Periksa dulu:
     SELECT class_id, student_id, COUNT(*) FROM class_enrollments
      WHERE status = 'ACTIVE' GROUP BY 1,2 HAVING COUNT(*) > 1;
   Hasil harus kosong sebelum migrasi dijalankan pada DB nyata. Baris lama
   TIDAK diubah otomatis oleh migrasi ini. */

CREATE UNIQUE INDEX IF NOT EXISTS ux_enroll_active
  ON class_enrollments(class_id, student_id)
  WHERE status = 'ACTIVE';

/* ==================================================== PEMERIKSAAN AKHIR
   `foreign_key_check` hanya melaporkan, tidak menggagalkan migrasi. Pada DB
   nyata hasilnya WAJIB kosong; lihat prasyarat di kepala berkas ini. */

PRAGMA foreign_keys = ON;
PRAGMA foreign_key_check;
