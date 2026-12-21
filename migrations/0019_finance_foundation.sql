-- Migration: 0019_finance_foundation.sql
-- Modul Keuangan & Inventaris — FONDASI (buku kas + barang/wakaf)
--
-- Non-destruktif: hanya CREATE TABLE/INDEX IF NOT EXISTS + INSERT OR IGNORE.
-- Dijalankan dua kali hasilnya sama. Nomor 0019 dipakai karena 0016/0017/0018
-- sudah terpakai (lihat docs/keuangan-wakaf-rencana.md §0).
--
-- PRINSIP YANG DIKUNCI DI SINI:
--   * uang = INTEGER rupiah penuh, bukan REAL;
--   * saldo TIDAK disimpan sebagai kolom di akun (sumber kebenaran = ledger
--     finance_transactions yang statusnya APPROVED);
--   * tidak ada DELETE untuk data keuangan; koreksi = VOID / pembalik;
--   * setiap tabel punya organization_id NOT NULL supaya isolasi tenant bisa
--     disaring langsung tanpa menelusuri relasi.

PRAGMA foreign_keys = ON;

/* ================================================================ 1. KAS */

CREATE TABLE IF NOT EXISTS finance_accounts (
  id                 TEXT PRIMARY KEY,
  organization_id    TEXT NOT NULL,
  unit_id            TEXT,
  code               TEXT NOT NULL,
  name               TEXT NOT NULL,
  account_type       TEXT NOT NULL
    CHECK (account_type IN ('CASH', 'BANK', 'EWALLET', 'OTHER')),
  fund_restriction   TEXT NOT NULL DEFAULT 'UNRESTRICTED'
    CHECK (fund_restriction IN ('UNRESTRICTED', 'RESTRICTED')),
  fund_purpose       TEXT,
  bank_name          TEXT,
  account_number     TEXT,
  opening_balance    INTEGER NOT NULL DEFAULT 0,
  is_active          INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, code),
  CHECK (fund_restriction = 'UNRESTRICTED' OR fund_purpose IS NOT NULL),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_fin_accounts_org ON finance_accounts(organization_id);

CREATE TABLE IF NOT EXISTS finance_categories (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  parent_id       TEXT,
  is_active       INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, direction, code),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES finance_categories(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_fin_categories_org ON finance_categories(organization_id);

CREATE TABLE IF NOT EXISTS finance_transactions (
  id                  TEXT PRIMARY KEY,
  organization_id     TEXT NOT NULL,
  unit_id             TEXT,
  account_id          TEXT NOT NULL,
  category_id         TEXT,
  direction           TEXT NOT NULL CHECK (direction IN ('IN', 'OUT', 'TRANSFER')),
  amount              INTEGER NOT NULL CHECK (amount > 0),
  occurred_on         TEXT NOT NULL,
  description         TEXT NOT NULL,
  counterparty        TEXT,
  transfer_group_id   TEXT,
  transfer_peer_id    TEXT,
  restriction_purpose TEXT,
  -- Pembalik: transaksi koreksi menunjuk transaksi asal yang dibatalkannya.
  -- Koreksi TIDAK PERNAH mengubah baris asal; ia menulis baris baru berlawanan
  -- arah di periode yang masih OPEN (keputusan pemilik: tutup buku periodik).
  reverses_id         TEXT,
  status              TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'VOID')),
  approval_mode       TEXT NOT NULL DEFAULT 'SIMPLE'
    CHECK (approval_mode IN ('SIMPLE', 'STRICT')),
  created_by_user_id  TEXT NOT NULL,
  approved_by_user_id TEXT,
  approved_at         TEXT,
  voided_by_user_id   TEXT,
  voided_at           TEXT,
  void_reason         TEXT,
  client_key          TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (direction <> 'TRANSFER' OR transfer_group_id IS NOT NULL),
  CHECK (approved_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (category_id) REFERENCES finance_categories(id) ON DELETE SET NULL,
  FOREIGN KEY (reverses_id) REFERENCES finance_transactions(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fin_client_key
  ON finance_transactions(organization_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fin_tx_org_date
  ON finance_transactions(organization_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_fin_tx_account
  ON finance_transactions(account_id, occurred_on DESC);

/* ============================================================ 2. BARANG */

CREATE TABLE IF NOT EXISTS inventory_items (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  unit_id         TEXT,
  sku             TEXT,
  name            TEXT NOT NULL,
  category        TEXT,
  kind            TEXT NOT NULL DEFAULT 'WAKAF'
    CHECK (kind IN ('WAKAF', 'ASET', 'HABIS_PAKAI')),
  is_restricted   INTEGER NOT NULL DEFAULT 1,
  uom             TEXT NOT NULL DEFAULT 'pcs',
  min_stock       INTEGER NOT NULL DEFAULT 0,
  is_active       INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (organization_id, sku),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_inv_items_org ON inventory_items(organization_id);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id                 TEXT PRIMARY KEY,
  organization_id    TEXT NOT NULL,
  item_id            TEXT NOT NULL,
  unit_id            TEXT,
  location_id        TEXT,
  movement_type      TEXT NOT NULL CHECK (movement_type IN (
    'RECEIPT', 'TRANSFER_OUT', 'TRANSFER_IN', 'DISTRIBUTION',
    'ADJUST_DAMAGED', 'ADJUST_LOST',
    -- ADJUSTMENT = hasil stok opname (selisih fisik vs catatan). Dipisahkan
    -- dari ADJUST_DAMAGED/ADJUST_LOST supaya laporan bisa membedakan
    -- "barang rusak/hilang yang dilaporkan" dari "koreksi hasil hitung fisik".
    'ADJUSTMENT'
  )),
  quantity           INTEGER NOT NULL,
  occurred_on        TEXT NOT NULL,
  counterparty       TEXT,
  receipt_no         TEXT,
  transfer_group_id  TEXT,
  stocktake_id       TEXT,
  note               TEXT,
  status             TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'VOID')),
  approval_mode      TEXT NOT NULL DEFAULT 'SIMPLE'
    CHECK (approval_mode IN ('SIMPLE', 'STRICT')),
  created_by_user_id TEXT NOT NULL,
  approved_by_user_id TEXT,
  approved_at        TEXT,
  voided_by_user_id  TEXT,
  voided_at          TEXT,
  void_reason        TEXT,
  client_key         TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (quantity <> 0),
  CHECK (movement_type <> 'ADJUSTMENT' OR stocktake_id IS NOT NULL),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT,
  FOREIGN KEY (stocktake_id) REFERENCES inventory_stocktakes(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_inv_mv_org_date
  ON inventory_movements(organization_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_inv_mv_item ON inventory_movements(item_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_inv_mv_stocktake ON inventory_movements(stocktake_id);

/* ========================================================= 3. JEJAK UANG */

CREATE TABLE IF NOT EXISTS finance_audit_events (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  unit_id         TEXT,
  entity_table    TEXT NOT NULL
    CHECK (entity_table IN ('finance_transactions', 'inventory_movements', 'finance_periods')),
  entity_id       TEXT NOT NULL,
  action          TEXT NOT NULL CHECK (action IN
    ('CREATE', 'SUBMIT', 'APPROVE', 'REJECT', 'VOID', 'CLOSE', 'REOPEN')),
  actor_user_id   TEXT NOT NULL,
  before_json     TEXT,
  after_json      TEXT,
  reason          TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fin_audit_org ON finance_audit_events(organization_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fin_audit_entity ON finance_audit_events(entity_table, entity_id);

-- Immutable ditegakkan database, bukan hanya janji kode.
CREATE TRIGGER IF NOT EXISTS trg_fin_audit_no_update
BEFORE UPDATE ON finance_audit_events
BEGIN SELECT RAISE(ABORT, 'finance_audit_events bersifat immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_fin_audit_no_delete
BEFORE DELETE ON finance_audit_events
BEGIN SELECT RAISE(ABORT, 'finance_audit_events bersifat immutable'); END;

CREATE TABLE IF NOT EXISTS finance_settings (
  organization_id           TEXT PRIMARY KEY,
  approval_mode             TEXT NOT NULL DEFAULT 'SIMPLE'
    CHECK (approval_mode IN ('SIMPLE', 'STRICT')),
  strict_threshold          INTEGER NOT NULL DEFAULT 1000000,
  require_separate_approver INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id        TEXT,
  updated_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

/* ============================================================ 4. IZIN */

INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_finance_transfer',     'finance:transfer',     'finance',   'Memindahkan dana antar pos kas'),
  ('p_finance_settings',     'finance:settings',     'finance',   'Mengubah mode persetujuan keuangan'),
  ('p_finance_restricted',   'finance:restricted',   'finance',   'Mengelola akun dana terikat'),
  ('p_finance_close',        'finance:close',        'finance',   'Menutup buku periode (mengunci periode)'),
  ('p_inventory_view',       'inventory:view',       'inventory', 'Melihat daftar barang dan kartu stok'),
  ('p_inventory_record',     'inventory:record',     'inventory', 'Mencatat penerimaan/penyesuaian barang'),
  ('p_inventory_distribute', 'inventory:distribute', 'inventory', 'Menyerahkan barang (serah terima)'),
  ('p_inventory_approve',    'inventory:approve',    'inventory', 'Menyetujui pergerakan barang mode ketat'),
  ('p_inventory_manage',     'inventory:manage',     'inventory', 'Menambah/mengubah data induk barang'),
  ('p_inventory_stocktake',  'inventory:stocktake',  'inventory', 'Menjalankan stok opname (hitung fisik)');

-- Pemberian ke peran unit yang SUDAH ada. Izin `finance:view`,
-- `finance:record`, `finance:approve` sudah disemai di 0001.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  -- OWNER: seluruh izin keuangan & inventaris
  ('role_unit_owner', 'p_finance_transfer'),
  ('role_unit_owner', 'p_finance_settings'),
  ('role_unit_owner', 'p_finance_restricted'),
  ('role_unit_owner', 'p_finance_close'),
  ('role_unit_owner', 'p_inventory_view'),
  ('role_unit_owner', 'p_inventory_record'),
  ('role_unit_owner', 'p_inventory_distribute'),
  ('role_unit_owner', 'p_inventory_approve'),
  ('role_unit_owner', 'p_inventory_manage'),
  ('role_unit_owner', 'p_inventory_stocktake'),
  -- BENDAHARA: mencatat, transfer, menghitung fisik; TIDAK menutup buku
  ('role_unit_treasurer', 'p_finance_transfer'),
  ('role_unit_treasurer', 'p_inventory_view'),
  ('role_unit_treasurer', 'p_inventory_record'),
  ('role_unit_treasurer', 'p_inventory_distribute'),
  ('role_unit_treasurer', 'p_inventory_manage'),
  ('role_unit_treasurer', 'p_inventory_stocktake'),
  -- KETUA: menyetujui; boleh menutup buku bersama OWNER
  ('role_unit_leader', 'p_finance_settings'),
  ('role_unit_leader', 'p_finance_close'),
  ('role_unit_leader', 'p_inventory_view'),
  ('role_unit_leader', 'p_inventory_approve'),
  ('role_unit_leader', 'p_inventory_stocktake'),
  -- AUDITOR: baca saja
  ('role_unit_auditor', 'p_finance_view'),
  ('role_unit_auditor', 'p_inventory_view');
