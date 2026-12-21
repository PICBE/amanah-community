-- Migration: 0020_finance_periods.sql
-- TUTUP BUKU PERIODIK (Bagian A)
--
-- Keputusan pemilik: tutup buku bersifat PERIODIK (bulanan/tahunan) dan
-- MENGUNCI periode. Koreksi terhadap periode yang sudah ditutup hanya boleh
-- lewat transaksi pembalik yang dicatat di periode OPEN. Tidak ada UPDATE atau
-- DELETE pada transaksi di periode CLOSED.
--
-- Non-destruktif: CREATE TABLE/INDEX IF NOT EXISTS + INSERT OR IGNORE.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS finance_periods (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  -- NULL = periode tingkat organisasi, mencakup SEMUA akun.
  -- Bila diisi, periode ini hanya mengunci satu pos kas.
  account_id      TEXT,
  period_start    TEXT NOT NULL,  -- 'YYYY-MM-DD' inklusif
  period_end      TEXT NOT NULL,  -- 'YYYY-MM-DD' inklusif
  period_kind     TEXT NOT NULL DEFAULT 'MONTHLY'
    CHECK (period_kind IN ('MONTHLY', 'YEARLY', 'CUSTOM')),
  status          TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'CLOSED')),
  currency        TEXT NOT NULL DEFAULT 'IDR',
  -- Angka dibekukan saat tutup buku: dihitung dari transaksi APPROVED saja.
  opening_balance INTEGER NOT NULL DEFAULT 0,
  total_in        INTEGER NOT NULL DEFAULT 0,
  total_out       INTEGER NOT NULL DEFAULT 0,
  closing_balance INTEGER NOT NULL DEFAULT 0,
  -- Berapa transaksi yang masuk hitungan (bukti angka bisa diaudit ulang).
  counted_rows    INTEGER NOT NULL DEFAULT 0,
  closed_by       TEXT,
  closed_at       TEXT,
  reopened_by     TEXT,
  reopened_at     TEXT,
  reopen_reason   TEXT,
  -- Berapa kali periode ini dibuka kembali. Bukan hiasan: laporan tutup buku
  -- mencetaknya, karena periode yang dibuka ulang berarti angkanya pernah
  -- berubah setelah dinyatakan final.
  reopen_count    INTEGER NOT NULL DEFAULT 0,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (period_end >= period_start),
  CHECK (status <> 'CLOSED' OR (closed_by IS NOT NULL AND closed_at IS NOT NULL)),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES finance_accounts(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_fin_periods_org
  ON finance_periods(organization_id, period_start DESC);
CREATE INDEX IF NOT EXISTS idx_fin_periods_status
  ON finance_periods(organization_id, status);

-- Dua periode CLOSED tidak boleh tumpang tindih untuk akun yang sama, dan
-- satu periode yang sama tidak boleh ditutup dua kali. Indeks unik parsial
-- dipakai karena SQLite tidak punya constraint eksklusi rentang.
CREATE UNIQUE INDEX IF NOT EXISTS idx_fin_periods_unique_open_scope
  ON finance_periods(organization_id, IFNULL(account_id, '*'), period_start, period_end)
  WHERE status = 'CLOSED';

-- Penanda di transaksi: kapan ia dikunci. Kolom ini diisi saat tutup buku agar
-- pemeriksaan "apakah transaksi ini terkunci" tidak perlu JOIN setiap kali,
-- dan agar penolakan bisa menyebut periode mana yang mengunci.
ALTER TABLE finance_transactions ADD COLUMN locked_period_id TEXT;

CREATE INDEX IF NOT EXISTS idx_fin_tx_locked
  ON finance_transactions(locked_period_id);

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_finance_period_view',   'finance:period:view',   'finance', 'Melihat daftar periode dan status tutup buku'),
  ('p_finance_period_reopen', 'finance:period:reopen', 'finance', 'Membuka kembali periode yang sudah ditutup (hanya ORG_OWNER)');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('role_unit_owner', 'p_finance_period_view'),
  ('role_unit_treasurer', 'p_finance_period_view'),
  ('role_unit_leader', 'p_finance_period_view'),
  ('role_unit_auditor', 'p_finance_period_view');
