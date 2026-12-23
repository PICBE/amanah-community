-- Migration: 0040_pendidikan_izin_student_view_all.sql
-- Proyek: Amanah Community (izin ENUMERASI santri untuk peran staf unit)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa migrasi baru, bukan mengubah 0030?
--   `applyMigrations()` melewati berkas yang sudah tercatat di
--   `schema_migrations`. Menyisipkan izin ke 0030 tidak akan pernah terlihat
--   oleh database yang sudah ada, hanya oleh database kosong. Karena itu
--   penambahan ini HARUS berupa berkas baru (pola yang sama dengan 0034/0036/0039).
--
-- Masalah yang ditutup
--   0030 menyemai `student:view` dengan cakupan ganda: "guru: kelas yang diampu;
--   wali: anak sendiri". Karena wali memegang izin yang SAMA dengan guru, rute
--   daftar `/api/education/students` tidak bisa menolak wali tanpa ikut menolak
--   guru — padahal daftar itu mengembalikan SELURUH santri satu unit. Itu
--   enumerasi: seorang wali bisa membaca nama dan nomor induk seluruh santri
--   di unitnya hanya dengan membuka layar daftar.
--   `student:view_all` memisahkan "melihat SEMUA santri di unit" dari
--   "melihat santri tertentu". Rute daftar memakai izin baru ini; rute
--   per-anak tetap memakai `student:view` dan menyaring wali lewat
--   `student_guardians`.
--
-- Mengapa WALI (role_unit_guardian) TIDAK dipetakan
--   guardian dikecualikan: enumerasi santri satu unit; wali memakai jalur per-anak
--
-- Sifat migrasi
--   Aditif dan idempoten: INSERT OR IGNORE pada (id izin) maupun pada pasangan
--   (role, permission). Dijalankan dua kali hasilnya sama. Nol UPDATE, nol
--   DELETE: baris izin yang sudah ada tidak disentuh.

PRAGMA foreign_keys = ON;

/* --------------------------------------------------------------- 1. izin */

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_student_view_all', 'student:view_all', 'education', 'Melihat daftar SELURUH santri di unit sendiri (enumerasi; bukan hak wali)');

/* --------------------------------------------- 2. allowlist peran staf unit */

-- guardian dikecualikan: enumerasi santri satu unit; wali memakai jalur per-anak
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner',     'p_student_view_all'),
  ('role_unit_leader',    'p_student_view_all'),
  ('role_unit_teacher',   'p_student_view_all'),
  ('role_unit_secretary', 'p_student_view_all'),
  ('role_unit_auditor',   'p_student_view_all');
