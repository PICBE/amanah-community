-- Migrasi 0031: finance_periods (Tutup Buku)
--
-- Prinsip:
-- 1. Satu organisasi hanya boleh punya SATU periode CLOSED aktif per rentang.
-- 2. Periode CLOSED mengunci transaksi APPROVED di dalamnya.
-- 3. Reopen hanya oleh peran ORG_OWNER (keanggotaan tingkat organisasi di
--    `organization_memberships`, status ACTIVE). Peran unit TIDAK cukup.
--    Bukan lewat izin `finance:period:reopen` — lihat
--    `docs/security/keuangan-otorisasi.md`.
-- 4. Audit log tercatat saat close dan reopen.

CREATE TABLE IF NOT EXISTS finance_periods (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  account_id TEXT, -- NULL = semua akun organisasi
  period_start TEXT NOT NULL, -- 'YYYY-MM-DD'
  period_end TEXT NOT NULL, -- 'YYYY-MM-DD'
  period_kind TEXT NOT NULL DEFAULT 'MONTHLY'
  CHECK (period_kind IN ('MONTHLY', 'YEARLY', 'CUSTOM')),
  status TEXT NOT NULL DEFAULT 'OPEN'
  CHECK (status IN ('OPEN', 'CLOSED')),
  currency TEXT NOT NULL DEFAULT 'IDR',
  opening_balance REAL NOT NULL DEFAULT 0,
  total_in REAL NOT NULL DEFAULT 0,
  total_out REAL NOT NULL DEFAULT 0,
  closing_balance REAL NOT NULL DEFAULT 0,
  counted_rows INTEGER NOT NULL DEFAULT 0,
  closed_by TEXT,
  closed_at TEXT,
  reopened_by TEXT,
  reopened_at TEXT,
  reopen_reason TEXT,
  reopen_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, account_id, period_start, period_end),
  CHECK (period_end >= period_start),
  CHECK (closing_balance = opening_balance + total_in - total_out),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES finance_accounts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_finance_periods_org
  ON finance_periods(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_finance_periods_dates
  ON finance_periods(organization_id, period_start DESC, period_end DESC);

-- =============================================================
-- Migrasi 0032: inventory_stocktakes & inventory_stocktake_lines
-- =============================================================

CREATE TABLE IF NOT EXISTS inventory_stocktakes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  unit_id TEXT,
  location_id TEXT,
  stocktake_no TEXT NOT NULL,
  period_label TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
  CHECK (status IN ('DRAFT', 'COMPLETED')),
  performed_by TEXT NOT NULL,
  approved_by TEXT,
  total_items INTEGER NOT NULL DEFAULT 0,
  total_difference REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, stocktake_no),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_stocktakes_org
  ON inventory_stocktakes(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_stocktakes_unit
  ON inventory_stocktakes(unit_id);
CREATE INDEX IF NOT EXISTS idx_stocktakes_dates
  ON inventory_stocktakes(organization_id, started_at DESC);

CREATE TABLE IF NOT EXISTS inventory_stocktake_lines (
  id TEXT PRIMARY KEY,
  stocktake_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  recorded_qty REAL NOT NULL DEFAULT 0,
  physical_qty REAL NOT NULL DEFAULT 0,
  difference REAL NOT NULL DEFAULT 0,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (reason IS NOT NULL OR difference = 0),
  UNIQUE (stocktake_id, item_id),
  FOREIGN KEY (stocktake_id) REFERENCES inventory_stocktakes(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES inventory_items(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_stocktake_lines_st
  ON inventory_stocktake_lines(stocktake_id);
CREATE INDEX IF NOT EXISTS idx_stocktake_lines_org
  ON inventory_stocktake_lines(organization_id);
CREATE INDEX IF NOT EXISTS idx_stocktake_lines_item
  ON inventory_stocktake_lines(item_id);
