-- Migration: 0014_support_reports.sql
-- Proyek: Amanah Community — Bantuan & Masukan + Laporan Pengguna (versi awal)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Mengapa berkas baru, bukan menambah isi 0013?
--   Migrasi yang sudah tercatat di `schema_migrations` tidak boleh diubah:
--   database yang sudah menjalankan 0013 tidak akan melihat baris sisipan baru.
--
-- Isi:
--   1. support_reports ......... laporan pengguna (milik SATU akun)
--   2. support_report_replies .. balasan publik + catatan internal developer
--   3. support_report_audit .... jejak perubahan status/tindakan (tanpa data rahasia)
--   4. permissions + role_permissions ... izin `platform:reports`
--
-- Keputusan penting (sengaja):
--   - TIDAK ADA kolom `organization_id`. Laporan dukungan adalah kanal platform,
--     bukan data organisasi: laporan tidak memberi akses apa pun ke database
--     privat organisasi, dan backup organisasi (0007/0013) tidak menyentuhnya
--     karena tabel-tabel ini tidak ada di EXPORT_TABLES.
--   - `body` dan `expected` disimpan sebagai TEKS BIASA (bukan HTML). Render di
--     klien selalu lewat escapeHtml; server tidak pernah mengeksekusi HTML.
--   - `client_key` (idempotency) bersifat UNIQUE per pengguna, jadi kiriman
--     ulang dari tombol "Coba lagi" tidak membuat tiket ganda.
--   - `tech_context` hanya boleh berisi metadata yang diizinkan (versi aplikasi,
--     kode halaman tanpa query/hash, bahasa, status online/offline, ID kejadian).
--     Sanitasi dilakukan di service, bukan di klien sendiri.
--   - Tidak ada kolom lampiran/gambar: unggahan ditunda sampai aturan privasi
--     dan penyimpanannya disetujui.
--
-- Non-destruktif: CREATE TABLE IF NOT EXISTS + INSERT OR IGNORE. Dijalankan
-- dua kali hasilnya sama.

PRAGMA foreign_keys = ON;

/* 1. LAPORAN */
CREATE TABLE IF NOT EXISTS support_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('MASALAH', 'SARAN', 'LAINNYA')),
  body TEXT NOT NULL,
  expected TEXT,
  -- Sanitasi metadata klien, disimpan sebagai JSON objek (bukan teks bebas).
  tech_context TEXT,
  -- Kunci idempotensi kiriman: unik per akun.
  client_key TEXT,
  status TEXT NOT NULL DEFAULT 'DITERIMA'
    CHECK (status IN ('DITERIMA', 'DIPERIKSA', 'PERLU_INFO', 'SELESAI', 'DITUTUP')),
  -- Nomor tampilan untuk pelapor: pendek, urut per tahun, supaya mudah disebut.
  report_no TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  first_reply_at TEXT,
  closed_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_support_reports_user
  ON support_reports(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_reports_status
  ON support_reports(status, created_at DESC);
-- Idempotensi: satu kunci hanya boleh menghasilkan satu laporan untuk akun yang
-- sama. Indeks parsial dipakai supaya laporan tanpa kunci tidak saling bentrok.
CREATE UNIQUE INDEX IF NOT EXISTS idx_support_reports_client_key
  ON support_reports(user_id, client_key)
  WHERE client_key IS NOT NULL;

/* 2. BALASAN & CATATAN INTERNAL */
-- Satu tabel untuk dua hal yang HARUS terpisah di API:
--   visibility = 'PUBLIK'  -> dikirim ke pelapor, tampil di "Laporan Saya"
--   visibility = 'INTERNAL'-> catatan developer, tidak pernah keluar lewat
--                             endpoint pengguna (dijamin filter SQL + tes).
CREATE TABLE IF NOT EXISTS support_report_replies (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  author_id TEXT,
  visibility TEXT NOT NULL DEFAULT 'PUBLIK' CHECK (visibility IN ('PUBLIK', 'INTERNAL')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (report_id) REFERENCES support_reports(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_support_report_replies_report
  ON support_report_replies(report_id, created_at ASC);

/* 3. JEJAK TINDAKAN DEVELOPER */
-- Tanpa isi laporan, tanpa email/nama pelapor, tanpa token: hanya "siapa
-- mengubah apa menjadi apa". Pelaporan retensi: lihat docs/BANTUAN-DAN-LAPORAN.md.
CREATE TABLE IF NOT EXISTS support_report_audit (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (report_id) REFERENCES support_reports(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_support_report_audit_report
  ON support_report_audit(report_id, created_at ASC);

/* 4. IZIN PANEL DEVELOPER */
-- Izin TERPISAH dari `platform:notify` dan `platform:maintenance`: memegang
-- salah satunya tidak boleh otomatis membuka laporan pengguna. Dicabut dengan
-- DELETE pada role_permissions tanpa mengubah kode.
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_platform_reports', 'platform:reports', 'platform',
   'Membaca dan menindaklanjuti laporan pengguna (Bantuan & Masukan)');

-- Diasumsikan: peran pendukung platform boleh menangani laporan. Bila pemilik
-- proyek ingin membatasinya ke PLATFORM_OWNER saja, cukup hapus baris
-- role_platform_support di bawah — tidak ada kode yang perlu diubah.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_platform_owner', 'p_platform_reports'),
  ('role_platform_support', 'p_platform_reports');
