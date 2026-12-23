-- Migration: 0039_pendidikan_izin_class_view.sql
-- Proyek: Amanah Community (izin BACA kelas untuk peran staf unit)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa migrasi baru, bukan mengubah 0030?
--   `applyMigrations()` melewati berkas yang sudah tercatat di
--   `schema_migrations`. Menyisipkan izin ke 0030 tidak akan pernah terlihat
--   oleh database yang sudah ada, hanya oleh database kosong. Karena itu
--   penambahan ini HARUS berupa berkas baru (pola yang sama dengan 0034/0036).
--
-- Masalah yang ditutup
--   0030 menyemai `student:view` (melihat santri) dan `class:manage`
--   (MENGELOLA tahun ajaran, kelas, dan pengampu), tetapi tidak ada izin BACA
--   kelas yang berdiri sendiri. Akibatnya rute daftar kelas hanya punya dua
--   pilihan yang sama-sama salah: memakai `class:manage` (memberi wewenang
--   tulis kepada pembaca) atau memakai `student:view` (menyamakan dua
--   kewenangan yang berbeda). `class:view` memisahkan keduanya.
--
-- Mengapa WALI (role_unit_guardian) TIDAK dipetakan
--   Wali memang memegang `student:view`, tetapi cakupan `class:view` adalah
--   ENUMERASI seluruh kelas dalam satu unit. Itu bukan hal yang sama dengan
--   "melihat kelas anak saya sendiri". Pemberian izin ini kepada WALI akan
--   memperluas apa yang bisa mereka lihat tanpa ada kebutuhan yang
--   mendasarinya; jalur per-anak tetap menjadi cara WALI melihat kelas
--   (penyaringan di service, bukan lewat daftar unit).
--
-- Sifat migrasi
--   Aditif dan idempoten: INSERT OR IGNORE pada (id izin) maupun pada pasangan
--   (role, permission). Dijalankan dua kali hasilnya sama. Nol UPDATE, nol
--   DELETE: baris izin yang sudah ada tidak disentuh.

PRAGMA foreign_keys = ON;

/* --------------------------------------------------------------- 1. izin */

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_class_view', 'class:view', 'education', 'Melihat daftar kelas dan tahun ajarannya di unit sendiri (baca saja)');

/* --------------------------------------------- 2. allowlist peran staf unit */

-- guardian dikecualikan: class:view = enumerasi seluruh kelas unit; wali memakai
-- jalur per-anak (lihat catatan desain)
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner',     'p_class_view'),
  ('role_unit_leader',    'p_class_view'),
  ('role_unit_teacher',   'p_class_view'),
  ('role_unit_secretary', 'p_class_view'),
  ('role_unit_auditor',   'p_class_view');
