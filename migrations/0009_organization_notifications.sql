-- Migration: 0009_organization_notifications.sql
-- Proyek: Amanah Community (Sprint 4 - Siaran Notifikasi Pengelola Organisasi)
-- Target: Cloudflare D1 (SQLite engine)
--
-- Berisi:
--  1. permissions ....... izin baru `organization:notify`
--  2. role_permissions .. pemberian izin ke peran unit yang berwenang
--  3. organization_notifications ... siaran dari pengelola organisasi
--  4. user_org_notification_reads .. status "sudah dibaca" per pengguna
--
-- Mengapa tabel sendiri, bukan `platform_notifications`?
--   `platform_notifications` adalah kanal developer/pengelola platform
--   (`platform_staff` + izin `platform:notify`, dengan filter wilayah,
--   jenis lembaga, dan usia). Siaran organisasi punya wewenang lain,
--   cakupan lain (satu organisasi), dan TIDAK memakai filter apa pun.
--   Mencampurnya akan membuat satu tabel memikul dua model otorisasi yang
--   berbeda: risiko kebocoran lintas tenant paling sulit diaudit di situ.
--
-- Isolasi tenant: setiap baris WAJIB punya `organization_id`, dan daftar
-- penerima SELALU dibatasi lewat join ke `organization_units.organization_id`.
--
-- Non-destruktif: hanya CREATE TABLE/INDEX + INSERT OR IGNORE. Tidak ada
-- ALTER, DROP, atau penulisan ulang data lama.

PRAGMA foreign_keys = ON;

-- 1. IZIN SIARAN ORGANISASI
--    Dipilih sebagai IZIN, bukan nama peran, supaya pemberian wewenang nanti
--    tidak perlu mengubah kode (cukup `role_permissions`).
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_org_notify', 'organization:notify', 'notification',
   'Mengirim pengumuman/push ke seluruh anggota aktif organisasi');

-- 2. PEMBERIAN IZIN PER PERAN
--    OWNER  : penanggung jawab unit, pemegang wewenang tertinggi unit.
--    KETUA  : pimpinan operasional unit; mengumumkan kegiatan adalah tugasnya.
--    SENGAJA TIDAK diberikan kepada PENGURUS, BENDAHARA, SEKRETARIS, AUDITOR,
--    GURU_USTAZ, WALI, ANGGOTA, maupun PUBLIK.
--    Catatan: cakupan siaran tetap per organisasi — lihat
--    src/modules/notifications/organizationNotificationService.js yang
--    menghitung organisasi dari unit tempat pengguna memegang izin ini
--    (`memberships` + `organization_units.organization_id`).
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner', 'p_org_notify'),
  ('role_unit_leader', 'p_org_notify');

-- 2b. PREFERENSI PENERIMAAN SIARAN ORGANISASI
--     Kolom baru pada tabel yang sudah ada (SQLite tidak punya
--     ADD COLUMN IF NOT EXISTS; nilai bawaan 1 = bersedia menerima).
--     `src/core/db.js` mengabaikan galat "duplicate column name", jadi
--     migrasi ini tetap aman dijalankan berulang.
ALTER TABLE notification_preferences ADD COLUMN organization_notifications INTEGER NOT NULL DEFAULT 1;

-- 3. SIARAN ORGANISASI
--    Tanpa kolom filter: tidak ada target_region, target_institution_types,
--    min_age, max_age. Semua anggota ACTIVE organisasi menjadi penerima.
--    `organization_name` / `unit_name` disimpan sebagai salinan saat kirim,
--    supaya label asal pada lonceng tetap terbaca walau unit kelak berganti
--    nama atau dihapus.
CREATE TABLE IF NOT EXISTS organization_notifications (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  -- Unit asal siaran (boleh NULL bila pengelola tidak memilih unit tertentu).
  origin_unit_id TEXT,
  organization_name TEXT,
  unit_name TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT,
  image_url TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'AKTIF' CHECK (status IN ('AKTIF', 'NONAKTIF', 'ARSIP')),
  -- Jumlah penerima aktif SAAT dikirim (angka saja, tanpa identitas).
  recipient_count INTEGER NOT NULL DEFAULT 0,
  -- Jumlah push yang terkirim / gagal (0 bila VAPID belum disetel).
  push_sent INTEGER NOT NULL DEFAULT 0,
  push_failed INTEGER NOT NULL DEFAULT 0,
  push_skipped INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (origin_unit_id) REFERENCES organization_units(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_org_notifications_org
  ON organization_notifications(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_notifications_status
  ON organization_notifications(status);
CREATE INDEX IF NOT EXISTS idx_org_notifications_created
  ON organization_notifications(created_at);

-- 4. STATUS BACA PER PENGGUNA
--    Tabel terpisah (bukan kolom) karena satu siaran dibaca banyak pengguna.
CREATE TABLE IF NOT EXISTS user_org_notification_reads (
  user_id TEXT NOT NULL,
  notification_id TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, notification_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (notification_id) REFERENCES organization_notifications(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_org_reads_user
  ON user_org_notification_reads(user_id);
