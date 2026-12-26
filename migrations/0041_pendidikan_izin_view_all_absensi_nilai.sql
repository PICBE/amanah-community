-- Migration: 0041_pendidikan_izin_view_all_absensi_nilai.sql
-- Proyek: Amanah Community (izin ENUMERASI rekap absensi & penilaian untuk peran staf unit)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa migrasi baru, bukan mengubah 0030?
--   `applyMigrations()` melewati berkas yang sudah tercatat di
--   `schema_migrations`. Menyisipkan izin ke 0030 tidak akan pernah terlihat
--   oleh database yang sudah ada, hanya oleh database kosong. Karena itu
--   penambahan ini HARUS berupa berkas baru (pola yang sama dengan 0034/0036/0039/0040).
--
-- Masalah yang ditutup
--   0030 menyemai `attendance:view` dan `assessment:view` dengan cakupan ganda:
--   "guru: kelas yang diampu; wali: anak sendiri" (0030:316, 323). Karena wali
--   memegang izin yang SAMA dengan guru, rute rekap per kelas tidak bisa
--   menolak wali tanpa ikut menolak guru — padahal rekap itu mengembalikan
--   SELURUH santri satu kelas. Itu enumerasi kehadiran dan nilai anak-anak
--   lain, persis kebocoran yang 0040 tutup untuk daftar santri.
--   `attendance:view_all` dan `assessment:view_all` memisahkan "melihat rekap
--   SEMUA kelas di unit" dari "melihat kehadiran/nilai anak tertentu".
--   Rute rekap per kelas memakai izin baru ini; jalur per-anak tetap memakai
--   `attendance:view` / `assessment:view` dan menyaring wali lewat
--   `student_guardians`.
--
-- Mengapa WALI (role_unit_guardian) TIDAK dipetakan
--   guardian dikecualikan: enumerasi kehadiran & nilai satu unit; wali memakai
--   jalur per-anak (penyaringan di service lewat `student_guardians`).
--   Wali TETAP memegang `attendance:view` dan `assessment:view` dari 0030:325-326,
--   jadi hak "melihat kehadiran/nilai anak sendiri" tidak berkurang sedikit pun.
--
-- Mengapa GURU (role_unit_teacher) TIDAK dipetakan
--   GURU sengaja TIDAK dipetakan: rekap per kelas untuk guru disaring lewat
--   baris `class_teachers` (teacher_user_id, class_id, subject, is_active)
--   di service. Ini menutup celah "guru mengabsen/membaca kelas yang tidak
--   dia ajar" tanpa memberi enumerasi seluruh unit kepada akun pengajar.
--   Guru tetap memegang `attendance:record`, `attendance:view`,
--   `assessment:manage`, dan `assessment:view` dari 0030:319-322; yang tidak
--   diberikan di sini hanyalah hak membaca rekap SEMUA kelas sekaligus.
--   Bila kelak dibutuhkan gerbang yang memblokir (bukan sekadar mencatat),
--   itu ditangani sebagai migrasi terpisah, bukan dengan memperlebar allowlist ini.
--
-- Sifat migrasi
--   Aditif dan idempoten: INSERT OR IGNORE pada (id izin) maupun pada pasangan
--   (role, permission). Dijalankan dua kali hasilnya sama. Nol UPDATE, nol
--   DELETE: baris izin yang sudah ada tidak disentuh.

PRAGMA foreign_keys = ON;

/* --------------------------------------------------------------- 1. izin */

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_attendance_view_all', 'attendance:view_all', 'education', 'Melihat rekap kehadiran SELURUH kelas di unit sendiri (enumerasi; bukan hak wali, bukan hak guru)'),
  ('p_assessment_view_all', 'assessment:view_all', 'education', 'Melihat rekap penilaian SELURUH kelas di unit sendiri (enumerasi; bukan hak wali, bukan hak guru)');

/* --------------------------------------------- 2. allowlist peran staf unit */

-- guardian dikecualikan: enumerasi kehadiran & nilai satu unit; wali memakai
-- jalur per-anak.
-- teacher dikecualikan: rekap kelas untuk guru disaring lewat `class_teachers`
-- di service (lihat "Mengapa GURU TIDAK dipetakan").
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner',     'p_attendance_view_all'),
  ('role_unit_owner',     'p_assessment_view_all'),
  ('role_unit_leader',    'p_attendance_view_all'),
  ('role_unit_leader',    'p_assessment_view_all'),
  ('role_unit_secretary', 'p_attendance_view_all'),
  ('role_unit_secretary', 'p_assessment_view_all'),
  ('role_unit_auditor',   'p_attendance_view_all'),
  ('role_unit_auditor',   'p_assessment_view_all');
