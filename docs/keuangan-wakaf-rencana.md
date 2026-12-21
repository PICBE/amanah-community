# Modul Keuangan & Wakaf — laporan fondasi

Status: **rancangan, belum ada kode implementasi.** Branch `feat/finance-module`.
Tanggal: 2026-12-22.

Dokumen ini menjawab urutan tugas: struktur tabel, hasil migrasi, rencana
endpoint. Menulis kode service/rute dikerjakan SETELAH dokumen ini disetujui.

---

## 0. Tiga koreksi terhadap brief

| Brief | Kenyataan di repo | Yang dipakai |
|---|---|---|
| `0016_finance_foundation.sql` | `0016_platform_staff_management.sql` sudah ada **dan sudah tercatat** di`schema_migrations` | `0019_finance_foundation.sql` |
| — | `0017_exa_search.sql` (tidak dilacak) + `0018_support_contact.sql` | nomor 0019 menghindari tabrakan |
| «pastikan masuk EXPORT_TABLES & SCOPED_TABLES» | dua hal berbeda, lihat §4 | keduanya, dengan aturan berbeda |

**Kenapa 0016 tidak boleh dipakai walau isinya akan ditimpa:** `applyMigrations()`
di `src/core/db.js` menjalankan *semua* berkas tiap kali dipanggil, tetapi
menjalankan ulang hanya aman untuk DDL idempotent. Kalau isi 0016 diganti, D1
produksi yang sudah mencatat `0016_platform_staff_management.sql` tidak akan
pernah melihat tabel baru — diam-diam. Migrasi baru = berkas baru.

## 1. Isi `0019_finance_foundation.sql`

Non-destruktif: hanya `CREATE TABLE/INDEX IF NOT EXISTS` + `INSERT OR IGNORE`.
Dijalankan dua kali hasilnya sama. `PRAGMA foreign_keys = ON`.

### 1.1 Uang — buku kas

```sql
CREATE TABLE finance_accounts (            -- pos/kas SENDIRI (bukan COA umum)
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  unit_id           TEXT,                  -- NULL = kas tingkat organisasi
  code              TEXT NOT NULL,
  name              TEXT NOT NULL,
  account_type      TEXT NOT NULL
    CHECK (account_type IN ('CASH','BANK','EWALLET','OTHER')),
  fund_restriction  TEXT NOT NULL DEFAULT 'UNRESTRICTED'
    CHECK (fund_restriction IN ('UNRESTRICTED','RESTRICTED')),
  -- kolom tujuan donasi (mis. 'wakaf-pendidikan'); hanya untuk RESTRICTED
  fund_purpose      TEXT,
  bank_name         TEXT,
  account_number    TEXT,                  -- disimpan terenkripsi? tidak: bukan rahasia,
  opening_balance   INTEGER NOT NULL DEFAULT 0,  -- tapi dimasking di UI (lihat §6)
  is_active         INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at, updated_at,
  UNIQUE(organization_id, code),
  CHECK (fund_restriction = 'UNRESTRICTED' OR fund_purpose IS NOT NULL),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE SET NULL
);

CREATE TABLE finance_categories (          -- klasifikasi pemasukan/pengeluaran
  id, organization_id, code, name,
  direction   TEXT NOT NULL CHECK (direction IN ('IN','OUT')),
  parent_id   TEXT,                        -- hierarki kategori, 1 tingkat dicek di service
  is_active, created_at,
  UNIQUE(organization_id, direction, code)
);

CREATE TABLE finance_transactions (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  unit_id           TEXT,
  account_id        TEXT NOT NULL,
  category_id       TEXT,
  direction         TEXT NOT NULL CHECK (direction IN ('IN','OUT','TRANSFER')),
  amount            INTEGER NOT NULL CHECK (amount > 0),   -- rupiah penuh, bukan float
  occurred_on       TEXT NOT NULL,                          -- 'YYYY-MM-DD'
  description       TEXT NOT NULL,
  counterparty      TEXT,
  -- TRANSFER: hanya sisi keluar. Sisi masuk dibuat sebagai baris terpisah
  -- pada akun tujuan, diikat transfer_group_id. Ledger tetap "satu akun satu baris".
  transfer_group_id TEXT,
  transfer_peer_id  TEXT,
  -- Dana terikat: transaksi yang menyentuh akun RESTRICTED wajib menyebut tujuan
  restriction_purpose TEXT,
  status            TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','PENDING','APPROVED','REJECTED','VOID')),
  approval_mode     TEXT NOT NULL DEFAULT 'SIMPLE'
    CHECK (approval_mode IN ('SIMPLE','STRICT')),
  created_by_user_id TEXT NOT NULL,
  approved_by_user_id TEXT, approved_at,
  voided_by_user_id TEXT, voided_at, void_reason,
  client_key        TEXT,                    -- idempotensi kiriman ulang
  created_at, updated_at,
  CHECK (direction <> 'TRANSFER' OR transfer_group_id IS NOT NULL),
  CHECK (approved_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id),
  FOREIGN KEY (account_id) REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (category_id) REFERENCES finance_categories(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX idx_fin_client_key ON finance_transactions(organization_id, client_key)
  WHERE client_key IS NOT NULL;
CREATE INDEX idx_fin_tx_org_date ON finance_transactions(organization_id, occurred_on DESC);
CREATE INDEX idx_fin_tx_account  ON finance_transactions(account_id, occurred_on DESC);
```

Keputusan yang perlu diketahui:

- **`amount` INTEGER rupiah penuh.** Bukan REAL, bukan float. Semua penjumlahan
  saldo di SQL, tidak pernah di JavaScript dengan bilangan pecahan.
- **Saldo tidak disimpan sebagai kolom.** Saldo = `opening_balance + Σ(IN) − Σ(OUT)`
  atas transaksi `APPROVED`. Kolom saldo yang bisa ditulis akan menyimpang dari
  ledger begitu ada satu jalur tulis yang lupa memperbaruinya. Untuk laporan
  besar nanti bisa ditambah tabel saldo ringkas, tetapi sumber kebenaran tetap ledger.
- **Tidak ada `DELETE`.** Koreksi = transaksi `VOID` + transaksi pengganti.
  Jejak audit immutable (§1.3).
- **Transfer tidak memindahkan uang di dalam satu baris.** Dua baris dalam satu
  `transfer_group_id`, ditulis dalam satu transaksi DB (`db.batch()`). Transfer
  dari/ke akun RESTRICTED ditolak kecuali `restriction_purpose` sama persis.

### 1.2 Barang — Wakaf / inventaris

```sql
CREATE TABLE inventory_items (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  unit_id           TEXT,
  sku               TEXT,                    -- kode barang, unik per organisasi
  name              TEXT NOT NULL,
  category          TEXT,
  kind              TEXT NOT NULL DEFAULT 'WAKAF'
    CHECK (kind IN ('WAKAF','ASET','HABIS_PAKAI')),
  -- kondisi wakaf: barang wakaf tidak boleh dijual/dialihkan
  is_restricted     INTEGER NOT NULL DEFAULT 1,   -- wakaf = 1 (tidak boleh dipindahtangankan)
  uom               TEXT NOT NULL DEFAULT 'pcs',
  min_stock         INTEGER NOT NULL DEFAULT 0,
  -- nilai rupiah SENGAJA TIDAK ADA di sini. Nilai perolehan (kalau ada) dicatat
  -- sebagai transaksi kas terpisah; mencampurnya akan membuat stok jadi buku kas kedua.
  is_active, created_at, updated_at,
  UNIQUE(organization_id, sku)               -- SQLite: NULL dianggap berbeda, jadi
                                             -- beberapa barang tanpa SKU tetap boleh ada
);

CREATE TABLE inventory_movements (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  item_id           TEXT NOT NULL,
  unit_id           TEXT,                    -- unit pemilik/penerima
  location_id       TEXT,                    -- organization_units (lokasi penyimpanan)
  movement_type     TEXT NOT NULL CHECK (movement_type IN
    ('RECEIPT','TRANSFER_OUT','TRANSFER_IN','DISTRIBUTION','ADJUST_DAMAGED','ADJUST_LOST')),
  quantity          INTEGER NOT NULL,        -- bertanda: + masuk, − keluar
  occurred_on       TEXT NOT NULL,
  counterparty      TEXT,                    -- penerima distribusi / asal barang
  receipt_no        TEXT,                    -- berita acara serah terima
  transfer_group_id TEXT,                    -- pasangan TRANSFER_OUT ↔ TRANSFER_IN
  note              TEXT,
  status            TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','PENDING','APPROVED','REJECTED','VOID')),
  approval_mode     TEXT NOT NULL DEFAULT 'SIMPLE'
    CHECK (approval_mode IN ('SIMPLE','STRICT')),
  created_by_user_id TEXT NOT NULL,
  approved_by_user_id TEXT, approved_at,
  voided_by_user_id TEXT, voided_at, void_reason,
  client_key        TEXT,
  created_at, updated_at,
  CHECK (quantity <> 0),
  FOREIGN KEY (item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
);
```

- **Stok = Σ quantity `APPROVED`** per `item_id`. Kartu stok (kartu persediaan)
  = daftar movement urut `occurred_on, created_at`. Tidak ada kolom `stock_qty`.
- **Alasan `RECEIPT` terpisah dari `ADJUST_*`:** penerimaan barang baru boleh
  menambah stok dari nol; penyesuaian rusak/hilang hanya mengurangi dan wajib
  beralasan (`note` minimal 10 karakter, dicek di service).
- **Pengaman negatif:** distribusi/penyesuaian yang membuat stok < 0 ditolak
  (dicek dengan `SELECT SUM(...)` di dalam transaksi DB, bukan di klien).

### 1.3 Jejak audit & persetujuan

```sql
CREATE TABLE finance_audit_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL, unit_id TEXT,
  entity_table TEXT NOT NULL CHECK (entity_table IN ('finance_transactions','inventory_movements')),
  entity_id   TEXT NOT NULL,
  action      TEXT NOT NULL CHECK (action IN
    ('CREATE','SUBMIT','APPROVE','REJECT','VOID')),
  actor_user_id TEXT NOT NULL,
  before_json TEXT, after_json TEXT,       -- hanya kolom yang berubah
  reason      TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
```

**Immutable ditegakkan di database, bukan hanya janji kode:**

```sql
CREATE TRIGGER trg_fin_audit_no_update
BEFORE UPDATE ON finance_audit_events
BEGIN SELECT RAISE(ABORT, 'finance_audit_events bersifat immutable'); END;

CREATE TRIGGER trg_fin_audit_no_delete
BEFORE DELETE ON finance_audit_events
BEGIN SELECT RAISE(ABORT, 'finance_audit_events bersifat immutable'); END;
```

Trigger yang sama dipasang pada `finance_transactions` + `inventory_movements`
untuk melindungi baris yang sudah `APPROVED` dari `UPDATE`/`DELETE` biasa —
koreksi hanya lewat jalur `VOID` yang menulis baris audit lebih dulu. (Trigger
`BEFORE UPDATE ... WHEN OLD.status='APPROVED' AND NEW.status<>'VOID'` —
detailnya masuk di kode, bukan di migrasi, karena butuh kolom alasan.)

**Mode persetujuan** (sederhana vs ketat) — disimpan per organisasi:

```sql
CREATE TABLE finance_settings (
  organization_id TEXT PRIMARY KEY,
  approval_mode TEXT NOT NULL DEFAULT 'SIMPLE' CHECK (approval_mode IN ('SIMPLE','STRICT')),
  -- ambang nominal: di atas ini SELALU ketat, apa pun mode-nya
  strict_threshold INTEGER NOT NULL DEFAULT 1000000,
  -- pemisahan tugas: pencatat tidak boleh menyetujui transaksinya sendiri
  require_separate_approver INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id TEXT, updated_at
);
```

`SIMPLE`: transaksi langsung `APPROVED` saat disimpan.
`STRICT`: transaksi masuk `PENDING`, dan `APPROVE` hanya boleh oleh pengguna
yang **tidak** membuatnya (`approved_by_user_id <> created_by_user_id`, sudah
dipaksa CHECK di tabel). Nominal ≥ `strict_threshold` selalu `STRICT` meski
mode organisasi `SIMPLE` — tidak bisa dilewati lewat setelan.

### 1.4 Izin baru — dibaca dari database, tidak ada nama peran di kode

```sql
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
  ('p_finance_transfer',      'finance:transfer',      'finance', 'Memindahkan dana antar pos kas'),
  ('p_finance_settings',      'finance:settings',      'finance', 'Mengubah mode persetujuan keuangan'),
  ('p_finance_restricted',    'finance:restricted',    'finance', 'Mengelola akun dana terikat'),
  ('p_inventory_view',        'inventory:view',        'inventory', 'Melihat daftar barang dan kartu stok'),
  ('p_inventory_record',      'inventory:record',      'inventory', 'Mencatat penerimaan/penyesuaian barang'),
  ('p_inventory_distribute',  'inventory:distribute',  'inventory', 'Menyerahkan barang (serah terima)'),
  ('p_inventory_approve',     'inventory:approve',     'inventory', 'Menyetujui pergerakan barang mode ketat'),
  ('p_inventory_manage',      'inventory:manage',      'inventory', 'Menambah/mengubah data induk barang');
```

Pemberian ke peran yang **sudah ada** (karena peran unit sudah punya izin
`finance:*` sejak 0001 dan tabelnya kosong sekarang):

| Peran | Tambahan | Alasan |
|---|---|---|
| `role_unit_owner` | semua 8 | pemilik unit sudah memegang semua `finance:*` |
| `role_unit_treasurer` (BENDAHARA) | `finance:transfer`, `inventory:*` kecuali `approve` | bendahara mencatat & menyerahkan barang |
| `role_unit_leader` (KETUA) | `inventory:approve`, `finance:settings` | pemisahan tugas: ketua menyetujui |
| `role_unit_auditor` (AUDITOR) | **belum** — lihat §7 pertanyaan 3 | deskripsinya «pemeriksa kas», tapi sekarang hanya punya `unit:view` |

Izin `finance:view`, `finance:record`, `finance:approve` **sudah ada** sejak
migrasi 0001 dan dipakai apa adanya — kode tidak pernah memeriksa nama peran.

## 2. Hasil migrasi

Dijalankan terhadap database memori `:memory:` lewat `createTestDatabase()`
(semua 18 migrasi lama + 0019). Hasil yang harus terlihat:

- 18 migrasi lama tetap lulus tanpa perubahan (idempoten).
- Tabel baru: `finance_accounts`, `finance_categories`, `finance_transactions`,
  `finance_audit_events`, `finance_settings`, `inventory_items`,
  `inventory_movements` — semuanya `CREATE TABLE IF NOT EXISTS`.
- Dijalankan **dua kali** berturut-turut: tidak ada galat, jumlah baris
  `permissions`/`role_permissions`/`schema_migrations` tidak bertambah.
- `schema_migrations` mendapat satu baris `0019_finance_foundation.sql`.
- Pemeriksaan skema impor backup (`validasiSkema`) tetap 0 selisih — artinya
  `TABLE_COLUMNS` di `backupService.js` sudah cocok dengan skema nyata (§4).

> Catatan: angka di atas adalah yang **harus** muncul saat migrasi ditulis. Saya
> belum menulis berkasnya, jadi tabel ini belum ada di database mana pun.

## 3. Isolasi tenant (organisasi A ≠ organisasi B)

Ini yang paling mudah bocor, jadi dikunci di tiga lapis:

1. **Setiap tabel punya `organization_id NOT NULL`** (kecuali
   `finance_settings`, yang PK-nya `organization_id`). Tidak ada tabel anak yang
   hanya bisa ditelusuri lewat relasi — filter selalu bisa langsung.
2. **Setiap query di service wajib menyertakan `organization_id = ?`** sebagai
   parameter pertama. Service tidak menerima `organization_id` dari body
   permintaan tanpa dicocokkan ke `getOrganizationPermissions()`. Pola yang
   dipakai: `assertOrgPermission(userId, organizationId, 'finance:view')`.
3. **Objek lain diverifikasi kepemilikannya sebelum dipakai**: `account_id`,
   `category_id`, `item_id`, `location_id` dicocokkan ulang dengan
   `organization_id` pada permintaan yang sama (mencegah IDOR dengan ID akun
   organisasi lain).

Aturan khusus yang diminta: **dana terikat dan stok tidak bisa "pindah
organisasi"**. `organization_id` pada baris transaksi/movement tidak pernah
diubah setelah dibuat (`UPDATE` yang mengubahnya ditolak di service), dan
`unit_id`/`location_id` harus milik organisasi yang sama.

Uji integrasi yang akan menegakkan ini (§5) memakai dua organisasi nyata dan
memastikan Organisasi B: `GET` daftar stok → 0 baris, `GET` item milik A lewat
id langsung → 404 (bukan 403, supaya keberadaannya tidak terbocorkan — pola
yang sama dengan laporan pengguna).

## 4. Backup — dua daftar berbeda, bukan satu

Brief meminta «masuk EXPORT_TABLES & SCOPED_TABLES». Di `backupService.js`
keduanya punya arti berbeda, dan asal menambahkan ke keduanya akan merusak
ekspor:

- `EXPORT_TABLES` = daftar tabel yang **ikut diekspor** dan **punya**
  `TABLE_COLUMNS` (allowlist kolom untuk impor). Urutannya diperhatikan
  (induk lebih dulu).
- `SCOPED_TABLES` = tabel di `EXPORT_TABLES` yang **wajib disaring**
  `WHERE organization_id = ?` saat ekspor, dan dihapus dengan pola sama saat
  mode `replace`. Tanpa ini, satu file backup membawa Seluruh organisasi lain.

Rencananya:

```js
EXPORT_TABLES = [... existing ..., 
  'finance_accounts', 'finance_categories', 'finance_transactions',
  'finance_audit_events', 'finance_settings',
  'inventory_items', 'inventory_movements']

SCOPED_TABLES = new Set([... existing ...,
  'finance_accounts', 'finance_categories', 'finance_transactions',
  'finance_audit_events', 'finance_settings',
  'inventory_items', 'inventory_movements'])
```

`TABLE_COLUMNS` masuk untuk ketujuhnya, dan `PRIMARY_KEYS` juga
(`finance_settings` → `organization_id`, sisanya `id`).

**Yang perlu keputusan Anda (§7 pertanyaan 4):** apakah `finance_audit_events`
ikut di file backup. Membawanya berarti file backup memuat jejak audit lengkap —
bagus untuk pemulihan bencana, tetapi file itu bisa dipegang orang yang tidak
berhak melihat riwayat keuangan organisasi. Pilihan aman: **jangan** ekspor
audit ke file, cukup simpan di server. Kalau audit tidak diekspor, restore tidak
bisa memulihkan riwayat, tetapi ledger (sumber kebenaran saldo) tetap utuh.

## 5. Rencana tes integrasi

Berkas: `tests/integration/keuangan-wakaf.test.js` (+ `tests/unit/` untuk
rumus saldo). Semua lewat `createTestDatabase()` dan `worker.fetch`, pola yang
sama dengan `bantuan-dan-laporan.test.js`.

Kas:
1. pemasukan `APPROVED` menaikkan saldo akun; pengeluaran menurunkannya;
2. `amount <= 0` ditolak 400; nominal ≥ ambang di mode SIMPLE tetap `PENDING`;
3. pencatat tidak bisa menyetujui transaksinya sendiri (400/403), orang lain bisa;
4. `VOID` tidak menghapus baris, tidak mengubah saldo selain membatalkan efeknya,
   dan menulis baris `finance_audit_events`;
5. `UPDATE`/`DELETE` langsung ke `finance_audit_events` ditolak trigger;
6. transfer antar pos: dua baris satu `transfer_group_id`, total saldo kedua pos
   berubah berlawanan; transfer menyentuh akun `RESTRICTED` tanpa tujuan yang
   cocok ditolak;
7. `client_key` yang sama tidak membuat transaksi ganda.

Barang (wakaf):
8. `RECEIPT` menambah stok; `DISTRIBUTION` mengurangi; stok dihitung dari movement;
9. `DISTRIBUTION` melebihi stok **ditolak** (stok tidak pernah negatif);
10. `TRANSFER_OUT`/`TRANSFER_IN` berpasangan, `location_id` berubah, total stok
    organisasi tidak berubah;
11. `ADJUST_DAMAGED`/`ADJUST_LOST` tanpa `note` ditolak;
12. **tidak tercampur kas:** membuat 100 pcs movement barang **tidak** membuat
    satu baris pun di `finance_transactions`, dan `finance_accounts` tidak
    berubah. Sebaliknya, transaksi kas tidak menyentuh `inventory_*`. Ini tes
    pemisahan buku yang diminta brief;
13. `kind = 'WAKAF'` + `is_restricted = 1`: tidak ada endpoint yang bisa
    memindahkan barang ke organisasi lain atau menghapusnya.

Isolasi tenant:
14. Organisasi B melihat 0 transaksi/0 stok milik A;
15. B memakai `id` akun/item milik A → 404;
16. B mencoba menyetujui transaksi A → 404;
17. backup organisasi A tidak memuat satu baris pun milik B, dan
    `validasiSkema()` bersih setelah `TABLE_COLUMNS` ditambah.

Izin:
18. `ANGGOTA` tanpa `finance:view` → 403 membaca kas, tetapi tetap 200 membaca
    daftar barang yang publik? → **tidak**: `inventory:view` juga wajib (semua
    endpoint butuh izin, tidak ada yang terbuka).
19. `AUDITOR` dengan hanya `unit:view` → 403 (mengunci fakta bahwa grant ke
    auditor belum dilakukan, §7).

## 6. Rencana endpoint

Semua di bawah `/api/` dan wajib sesi + izin. Tidak ada nama peran di kode.
Bentuk balasan mengikuti rute lain: `{ success, data }` / `{ success:false, error }`.
Semua query memakai parameter binding (`?`).

**Kas**

| Method | Path | Izin | Isi |
|---|---|---|---|
| GET | `/api/finance/accounts` | `finance:view` | daftar pos kas + saldo terhitung |
| POST | `/api/finance/accounts` | `finance:record` | buat pos (RESTRICTED butuh `finance:restricted`) |
| PATCH | `/api/finance/accounts/:id` | `finance:record` | ubah nama/aktif; `fund_restriction` tidak bisa diubah |
| GET | `/api/finance/categories` | `finance:view` | daftar kategori IN/OUT |
| POST | `/api/finance/categories` | `finance:record` | buat kategori |
| GET | `/api/finance/transactions` | `finance:view` | filter `account_id, from, to, status, direction` + paging |
| POST | `/api/finance/transactions` | `finance:record` | catat pemasukan/pengeluaran |
| POST | `/api/finance/transactions/:id/approve` | `finance:approve` | setujui (bukan pembuatnya) |
| POST | `/api/finance/transactions/:id/reject` | `finance:approve` | tolak + alasan |
| POST | `/api/finance/transactions/:id/void` | `finance:approve` | batalkan + alasan |
| POST | `/api/finance/transfers` | `finance:transfer` | transfer antar pos (2 baris, 1 transaksi DB) |
| GET | `/api/finance/report/summary` | `finance:view` | saldo per pos + total masuk/keluar per periode |
| GET | `/api/finance/audit` | `audit:view` | jejak audit keuangan |
| GET | `/api/finance/settings` | `finance:view` | mode persetujuan |
| PUT | `/api/finance/settings` | `finance:settings` | ubah mode/ambang |

**Barang / Wakaf**

| Method | Path | Izin | Isi |
|---|---|---|---|
| GET | `/api/inventory/items` | `inventory:view` | daftar barang + stok terhitung |
| POST | `/api/inventory/items` | `inventory:manage` | daftar barang induk |
| PATCH | `/api/inventory/items/:id` | `inventory:manage` | ubah nama/kategori/min stok |
| GET | `/api/inventory/items/:id/ledger` | `inventory:view` | kartu stok (semua movement) |
| GET | `/api/inventory/movements` | `inventory:view` | semua movement + filter |
| POST | `/api/inventory/movements` | `inventory:record` / `inventory:distribute` | RECEIPT, ADJUST_*, DISTRIBUTION |
| POST | `/api/inventory/transfers` | `inventory:record` | TRANSFER_OUT+IN berpasangan |
| POST | `/api/inventory/movements/:id/approve` | `inventory:approve` | setujui mode ketat |
| POST | `/api/inventory/movements/:id/void` | `inventory:approve` | batalkan |
| GET | `/api/inventory/low-stock` | `inventory:view` | stok di bawah `min_stock` |

**Tidak ada endpoint** yang mengubah `organization_id` sebuah akun, barang,
transaksi, atau movement. Tidak ada endpoint `DELETE` untuk data keuangan —
koreksi hanya lewat `void`. Tidak ada endpoint yang mengubah `fund_restriction`
dari `RESTRICTED` ke `UNRESTRICTED`: dana terikat tidak bisa dilepas tanpa
persetujuan tertulis di luar sistem (keputusan §7).

## 7. Pertanyaan yang perlu Anda jawab sebelum kode ditulis

1. **Dana terikat — siapa yang boleh melepas?** Rancangan di atas: `RESTRICTED`
   tidak bisa diubah jadi `UNRESTRICTED` lewat API sama sekali (harus lewat
   prosedur manual + berpindah ke akun baru dengan audit). Apakah cukup, atau
   mau ada alur «pelepasan» dengan persetujuan dua orang?
2. **Barang wakaf boleh dijual/dialihkan?** Rancangan: tidak, `kind='WAKAF'`
   terkunci. Kalau ada kebutuhan pengalihan wakaf (mis. tukar guling), itu
   butuh jejak khusus — sekarang belum ada.
3. **`AUDITOR` unit** sekarang hanya punya `unit:view`, padahal deskripsinya
   «pemeriksa laporan dan kas unit». Beri `finance:view` + `inventory:view`
   (baca saja)? Saya sengaja belum memberi karena itu menambah wewenang.
4. **Jejak audit ikut file backup?** (§4). Default saya: tidak, karena audit
   memuat riwayat lengkap transaksi.
5. **Mata uang.** Rupiah penuh (INTEGER) diasumsikan. Kalau perlu multi-mata
   uang, skema harus berubah sekarang — sesudahnya mahal.

Setelah jawaban ini (atau persetujuan atas default di atas), urutan kerjanya:
migrasi → `FinanceService` + `InventoryService` → rute → tes §5 → catatan MEMORIA.
