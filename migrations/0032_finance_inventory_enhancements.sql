-- Migrasi 0032: Finance & Inventory Enhancement
-- 1. Finance Settings
-- 2. Inventory Stocktake Mode
-- 3. Print Templates
--
-- Non-destruktif: CREATE TABLE/INDEX IF NOT EXISTS + ALTER TABLE ADD COLUMN.
-- `execTolerant` di src/core/db.js mengabaikan galat "duplicate column name",
-- jadi ALTER di bawah aman dijalankan berulang pada database yang sudah punya
-- kolomnya.

-- `finance_settings` SUDAH dibuat migrasi 0019 (approval_mode, strict_threshold,
-- require_separate_approver, …). Versi pertama berkas ini memakai
-- `CREATE TABLE IF NOT EXISTS` untuk menambahkannya lagi: pernyataan itu tidak
-- berefek sama sekali karena tabelnya sudah ada, sehingga `period_close_mode`
-- TIDAK PERNAH tercipta — dan uji "allowlist backup = skema nyata" gagal.
-- Satu-satunya cara menambah kolom di SQLite adalah ALTER TABLE.
--
-- CHECK (`IN ('OFF','MONTHLY','YEARLY')`) tidak bisa ditambahkan lewat ALTER
-- TABLE di SQLite; nilainya divalidasi di layanan sebelum ditulis.
ALTER TABLE finance_settings ADD COLUMN period_close_mode TEXT NOT NULL DEFAULT 'OFF';

ALTER TABLE inventory_stocktakes ADD COLUMN mode TEXT NOT NULL DEFAULT 'PERIODIC'
  CHECK (mode IN ('PERIODIC', 'EVENT_BASED'));
ALTER TABLE inventory_stocktakes ADD COLUMN scheduled_for TEXT;

CREATE TABLE IF NOT EXISTS print_templates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  document_type TEXT NOT NULL, -- e.g., 'FINANCE_REPORT', 'INVENTORY_LIST'
  name TEXT NOT NULL,
  paper_size TEXT NOT NULL DEFAULT 'A4' CHECK (paper_size IN ('A4', 'F4')),
  orientation TEXT NOT NULL DEFAULT 'PORTRAIT' CHECK (orientation IN ('PORTRAIT', 'LANDSCAPE')),
  header_title TEXT,
  header_subtitle TEXT,
  footer_text TEXT,
  logo_file_id TEXT,
  signer_1_label TEXT, signer_1_name TEXT,
  signer_2_label TEXT, signer_2_name TEXT,
  signer_3_label TEXT, signer_3_name TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_print_templates_org ON print_templates(organization_id);
