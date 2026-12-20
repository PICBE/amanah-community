-- Migration: 0015_login_attempts.sql
-- Proyek: Amanah Community — pembatas percobaan login
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa berkas baru, bukan menambah isi 0014?
--   Migrasi yang sudah tercatat di `schema_migrations` tidak boleh diubah.
--
-- Isi:
--   1. login_attempts ... penghitung percobaan login GAGAL per kunci
--
-- Keputusan penting (sengaja):
--   - Satu baris per kunci: (key_type, key_hash). Dua jenis kunci dipakai
--     bersamaan: 'IDENTIFIER' (email/nomor yang dinormalisasi) dan 'IP'
--     (alamat pengirim permintaan). Keduanya dihitung sendiri-sendiri, jadi
--     penyemprotan dari satu IP ke banyak akun tetap terbatas, dan penebakan
--     satu akun dari banyak IP juga terbatas.
--   - `key_hash` adalah SHA-256 dari nilai kunci, BUKAN nilainya. Email dan
--     nomor telepon adalah data pribadi; tabel ini tidak perlu menyimpannya
--     untuk bisa menghitung. Hash tidak bisa dibalik, dan pencocokan tetap
--     bisa dilakukan karena SHA-256 deterministik. Bentuknya sama dengan
--     `user_sessions.token_hash`, jadi tidak ada fungsi hash baru.
--   - `key_hint` hanya untuk memudahkan operator mengenali baris saat
--     pemeliharaan (mis. `***@contoh.id`). Sengaja disamarkan: tidak pernah
--     memuat email utuh, dan untuk IP hanya bagian jaringan.
--   - TIDAK ADA kolom kata sandi, token, atau user_agent. Kata sandi yang
--     salah tidak pernah disimpan dalam bentuk apa pun.
--   - `blocked_until` SELALU berisi waktu yang berhingga. Tidak ada kolom
--     "terkunci" tanpa akhir dan tidak ada bendera permanen: pembatas ini
--     hanya memperlambat, dan barisnya bisa dihapus kapan saja oleh operator
--     lewat panel Pemeliharaan. Akun tidak pernah terkunci mati.
--   - `lockout_level` menaikkan jeda berikutnya (bertingkat: 1x, 2x, 4x ...),
--     dibatasi di kode, dan direset ke 0 setelah login berhasil.
--   - `expires_at` adalah batas atas umur baris: dipakai untuk pembersihan
--     berkala (`DELETE ... WHERE expires_at < sekarang`) sehingga tabel tidak
--     tumbuh selamanya.
--
-- Biaya: setiap percobaan GAGAL menulis 1 baris (upsert). Ini tulis D1 yang
-- nyata. Login berhasil hanya menghapus baris bila ada. Lihat
-- docs/security/pembatas-percobaan-login.md.
--
-- Non-destruktif: CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS.
-- Dijalankan dua kali hasilnya sama.

PRAGMA foreign_keys = ON;

/* 1. PENGHITUNG PERCOBAAN GAGAL */
CREATE TABLE IF NOT EXISTS login_attempts (
  id TEXT PRIMARY KEY,
  key_type TEXT NOT NULL CHECK (key_type IN ('IDENTIFIER', 'IP')),
  key_hash TEXT NOT NULL,
  key_hint TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lockout_level INTEGER NOT NULL DEFAULT 0 CHECK (lockout_level >= 0),
  window_started_at TEXT NOT NULL,
  last_attempt_at TEXT NOT NULL,
  blocked_until TEXT,
  expires_at TEXT NOT NULL,
  UNIQUE (key_type, key_hash)
);

/* Pembersihan berkala: cari baris kedaluwarsa. */
CREATE INDEX IF NOT EXISTS idx_login_attempts_expires
  ON login_attempts (expires_at);

/* Pencarian saat login: satu kunci per permintaan. UNIQUE di atas sudah
   memberi indeks, indeks ini hanya memperjelas maksud dan menjaga kueri
   pembersihan per kunci tetap murah. */
CREATE INDEX IF NOT EXISTS idx_login_attempts_key
  ON login_attempts (key_type, key_hash);
