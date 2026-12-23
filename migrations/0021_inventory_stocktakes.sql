-- Migration: 0021_inventory_stocktakes.sql
-- STOK OPNAME PERIODIK (Bagian B)
--
-- Keputusan pemilik: stok opname mencatat selisih fisik vs catatan sebagai
-- movement bertipe ADJUSTMENT dengan alasan wajib. Stok opname TIDAK PERNAH
-- menghapus riwayat pergerakan lama — ia hanya menambah baris penyesuaian.
--
-- Non-destruktif: CREATE TABLE/INDEX IF NOT EXISTS + INSERT OR IGNORE.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS inventory_stocktakes (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL,
  unit_id          TEXT,
  location_id      TEXT,
  stocktake_no     TEXT NOT NULL,          -- nomor berita acara, unik per organisasi
  period_label     TEXT,                   -- mis. '2026-12' (boleh kosong)
  started_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at     TEXT,
  status           TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'COMPLETED')),
  performed_by     TEXT NOT NULL,
  approved_by      TEXT,
  -- Ringkasan hasil hitung, dibekukan saat COMPLETED. Ditulis supaya berita
  -- acara bisa dicetak tanpa menghitung ulang dan angkanya tidak bergeser.
  total_items      INTEGER NOT NULL DEFAULT 0,
  total_difference INTEGER NOT NULL DEFAULT 0,
  notes            TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, stocktake_no),
  CHECK (status <> 'COMPLETED' OR completed_at IS NOT NULL),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE SET NULL,
  FOREIGN KEY (location_id) REFERENCES organization_units(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_inv_stocktakes_org
  ON inventory_stocktakes(organization_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_inv_stocktakes_status
  ON inventory_stocktakes(organization_id, status);

CREATE TABLE IF NOT EXISTS inventory_stocktake_lines (
  id            TEXT PRIMARY KEY,
  stocktake_id  TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  item_id       TEXT NOT NULL,
  -- recorded_qty = stok menurut catatan (Σ movement APPROVED) saat baris dibuat.
  -- Dibekukan di baris supaya selisih bisa dipertanggungjawabkan kemudian.
  recorded_qty  INTEGER NOT NULL,
  physical_qty  INTEGER NOT NULL,
  difference    INTEGER NOT NULL,
  -- WAJIB bila difference <> 0. Ditegakkan di database (CHECK), bukan hanya
  -- di service: baris tanpa alasan tidak boleh ada sama sekali.
  reason        TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (physical_qty >= 0),
  CHECK (difference = physical_qty - recorded_qty),
  CHECK (difference = 0 OR (reason IS NOT NULL AND length(trim(reason)) >= 3)),
  UNIQUE (stocktake_id, item_id),
  FOREIGN KEY (stocktake_id) REFERENCES inventory_stocktakes(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_inv_stocktake_lines_st
  ON inventory_stocktake_lines(stocktake_id);
CREATE INDEX IF NOT EXISTS idx_inv_stocktake_lines_org
  ON inventory_stocktake_lines(organization_id);

/* ------------------------------------------- kunci baris COMPLETED di database */

-- Stok opname yang sudah COMPLETED tidak bisa diedit lagi: baik kepala maupun
-- barisnya. Menegakkannya dengan trigger berarti jalur tulis baru (service
-- lain, skrip perbaikan) tidak bisa melewatinya tanpa sengaja.
CREATE TRIGGER IF NOT EXISTS trg_inv_stocktake_no_update_completed
BEFORE UPDATE ON inventory_stocktakes
WHEN OLD.status = 'COMPLETED'
BEGIN SELECT RAISE(ABORT, 'stok opname COMPLETED tidak bisa diubah'); END;

CREATE TRIGGER IF NOT EXISTS trg_inv_stocktake_no_delete_completed
BEFORE DELETE ON inventory_stocktakes
WHEN OLD.status = 'COMPLETED'
BEGIN SELECT RAISE(ABORT, 'stok opname COMPLETED tidak bisa dihapus'); END;

CREATE TRIGGER IF NOT EXISTS trg_inv_stocktake_line_no_insert_completed
BEFORE INSERT ON inventory_stocktake_lines
WHEN (SELECT status FROM inventory_stocktakes WHERE id = NEW.stocktake_id) = 'COMPLETED'
BEGIN SELECT RAISE(ABORT, 'baris stok opname COMPLETED tidak bisa ditambah'); END;

CREATE TRIGGER IF NOT EXISTS trg_inv_stocktake_line_no_update_completed
BEFORE UPDATE ON inventory_stocktake_lines
WHEN (SELECT status FROM inventory_stocktakes WHERE id = OLD.stocktake_id) = 'COMPLETED'
BEGIN SELECT RAISE(ABORT, 'baris stok opname COMPLETED tidak bisa diubah'); END;

CREATE TRIGGER IF NOT EXISTS trg_inv_stocktake_line_no_delete_completed
BEFORE DELETE ON inventory_stocktake_lines
WHEN (SELECT status FROM inventory_stocktakes WHERE id = OLD.stocktake_id) = 'COMPLETED'
BEGIN SELECT RAISE(ABORT, 'baris stok opname COMPLETED tidak bisa dihapus'); END;

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_inventory_stocktake_approve', 'inventory:stocktake:approve', 'inventory', 'Menyetujui/menyelesaikan stok opname');
