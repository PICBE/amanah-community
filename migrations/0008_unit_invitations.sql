-- Migration: 0008_unit_invitations.sql
-- Proyek: Amanah Community
-- Target: Cloudflare D1 (SQLite engine)
--
-- Undangan anggota unit.
--
-- Model keanggotaan yang dipakai adalah model yang SUDAH ADA: keanggotaan
-- bersifat per unit (`memberships.user_id + unit_id + role_id`, migrasi 0001,
-- ditambah kolom organization_id oleh 0007). Migrasi ini TIDAK membuat skema
-- keanggotaan kedua yang bersaing; ia hanya menambah tabel undangan yang
-- menjadi jalan masuk menuju `memberships`.
--
-- Aturan penyimpanan:
--   - `token_hash` menyimpan SHA-256 dari token undangan (helper `hashToken`
--     di src/core/crypto.js). Token mentah TIDAK pernah disimpan di database
--     maupun di audit_logs; ia hanya muncul sekali pada respons pembuatan
--     undangan (lingkungan development/pengujian) dan dipegang pengundang.
--   - `email_normalized` (huruf kecil, tanpa spasi) dipakai untuk mencocokkan
--     penerima. Tidak ada indeks unik global pada email.
--   - `expires_at` wajib terisi. Undangan kedaluwarsa tidak dihapus, hanya
--     ditandai EXPIRED, supaya riwayat dan audit tetap utuh.
--   - `status` lebih sempit daripada `memberships.status`: undangan hanya bisa
--     PENDING, ACCEPTED, REVOKED, atau EXPIRED.
--
-- Tabel ini sengaja TIDAK dimasukkan ke allowlist ekspor backup
-- (`EXPORT_TABLES` di src/modules/backup/backupService.js): token undangan
-- adalah kredensial sekali pakai, jadi tidak boleh ikut ke berkas backup yang
-- mungkin dibagikan. Lihat docs/anggota-unit.md.
--
-- Catatan penting: migrasi ini TIDAK menambahkan indeks unik pada
-- `memberships(user_id, unit_id)` karena `RbacService.assignRole()` masih
-- menulis satu baris per (pengguna, unit, peran) dan instalasi yang sudah ada
-- dapat memiliki dua baris peran berbeda di unit yang sama. Keunikan "satu
-- keanggotaan per pengguna per unit" dijaga di lapisan layanan
-- (src/modules/members/memberService.js); menggabungkan baris lama adalah
-- keputusan pemilik data, bukan migrasi otomatis.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS unit_invitations (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  organization_id TEXT,
  role_id TEXT NOT NULL,
  email_normalized TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  invited_by_user_id TEXT,
  accepted_by_user_id TEXT,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (invited_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (accepted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_invitations_unit ON unit_invitations(unit_id);
CREATE INDEX IF NOT EXISTS idx_invitations_hash ON unit_invitations(token_hash);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON unit_invitations(email_normalized);
CREATE INDEX IF NOT EXISTS idx_invitations_status ON unit_invitations(status);

-- Satu undangan PENDING per (unit, email). Undangan yang sudah diterima,
-- dicabut, atau kedaluwarsa tidak menghalangi undangan baru.
CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_pending_unique
  ON unit_invitations(unit_id, email_normalized)
  WHERE status = 'PENDING';
