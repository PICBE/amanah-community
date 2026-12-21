# Otorisasi Modul Keuangan dan Inventaris

Status: berlaku untuk `src/modules/finance/financeService.js` dan
`src/modules/inventory/inventoryService.js` per 2026-12-24.
Modul ini **belum punya rute HTTP** (lihat `docs/handoff-keuangan-inventaris.md`
§6.1); dokumen ini mengunci aturan yang sudah ditegakkan di lapisan layanan,
supaya rute yang nanti ditulis tidak mengarang aturan sendiri.

## 1. Ringkasan keputusan

| Tindakan | Siapa yang boleh | Di mana diperiksa |
| --- | --- | --- |
| Catat/ubah transaksi, setujui | peran unit (lewat izin modul) | *belum ada rute* |
| `closePeriod` — tutup buku | peran unit yang berwenang menutup | *belum ada rute* |
| `reopenPeriod` — buka kembali periode CLOSED | **hanya `ORG_OWNER`** | `financeService.reopenPeriod`, baris ±397 |
| `createReversal` | peran unit yang berwenang mengoreksi | *belum ada rute* |
| `createStocktake` / `addLine` | peran unit inventaris | *belum ada rute* |
| `completeStocktake` | peran unit inventaris (+ `approvedBy` dicatat) | *belum ada rute* |

Bacaan penting: **`closePeriod` tidak memeriksa peran sama sekali saat ini.**
Ia hanya menolak bila `organizationId` atau `actorUserId` kosong. Yang membatasi
siapa boleh menutup buku adalah rute yang nanti memanggilnya. Diputuskan
demikian karena penutupan buku adalah wewenang bendahara unit, sedangkan
pembukaan kembali adalah wewenang pengelola organisasi — dua tingkat berbeda,
jadi tidak boleh disamakan di satu pemeriksaan.

## 2. Kenapa `reopenPeriod` membaca peran, bukan izin

`migrations/0020_finance_periods.sql` menyemai izin
`finance:period:reopen`, tetapi **izin itu tidak diberikan ke satu peran pun**
(`role_permissions` kosong untuknya — bisa diperiksa dengan
`SELECT r.code FROM role_permissions rp JOIN roles r ...`). Konsekuensinya:

- Memakai `finance:period:reopen` sebagai syarat rute akan **menolak semua
  orang**, termasuk `ORG_OWNER`. Itu bukan pengamanan, itu fitur yang mati.
- Karena itu `reopenPeriod` memeriksa **kode peran** di
  `organization_memberships` dengan `status = 'ACTIVE'` dan `role.code = 'ORG_OWNER'`.

Izin `finance:period:reopen` dibiarkan ada di skema sebagai jangkar bila kelak
pemilik memutuskan memberi izin itu ke peran eksplisit. Sampai saat itu, izin
tersebut **tidak boleh** dijadikan syarat tanpa juga menyemai
`role_permissions`-nya lebih dulu.

### Peran unit TIDAK cukup

Seorang bendahara unit boleh menutup buku unitnya, tetapi tidak boleh
membukanya kembali. Ini disengaja: membuka kembali periode yang sudah dibekukan
mengubah angka yang mungkin sudah dilaporkan ke donatur. Karena itu
`reopenPeriod` membaca tingkat **organisasi**, bukan peran unit.

Alasan pembukaan kembali wajib (minimal 10 karakter) dan dicatat di
`finance_audit_events` bersama `reopen_count`, sehingga pembukaan berulang
terlihat sebagai pola, bukan sebagai satu kejadian.

## 3. Isolasi tenant

Semua kueri menyaring `organization_id`. Periode milik organisasi lain
menghasilkan **404 `PERIOD_NOT_FOUND`, bukan 403 `REOPEN_FORBIDDEN`**, supaya
keberadaan periode organisasi lain tidak terbocorkan lewat perbedaan kode galat.

Urutan pemeriksaan di `reopenPeriod` karena itu penting dan tidak boleh
ditukar:

1. `actorUserId` kosong → 401.
2. alasan kurang dari 10 karakter → 400.
3. periode tidak ditemukan **atau milik organisasi lain** → 404.
4. periode belum CLOSED → 409.
5. pemeran bukan `ORG_OWNER` → 403.

Bila langkah 5 dijalankan sebelum langkah 3, penyerang bisa membedakan
"tidak ada" dari "ada tapi bukan hak Anda" — cukup untuk memetakan organisasi
lain.

## 4. Koreksi hanya lewat pembalik

Transaksi yang tanggalnya jatuh di periode CLOSED tidak boleh diedit, dihapus,
atau diubah statusnya. `createReversal` menulis baris **baru** berlawanan arah
pada tanggal di periode yang masih OPEN, menunjuk baris asal lewat `reverses_id`;
baris asal tidak disentuh. `assertNotLocked` menolak lebih dulu bila tanggal
tujuan ternyata masih terkunci, sehingga tidak ada baris setengah jadi.

Transfer ditolak (`REVERSAL_TRANSFER_UNSUPPORTED`): ia dibatalkan per pasangan,
bukan dengan satu baris pembalik tunggal yang akan membuat saldo antar pos
timpang.

### 4.1 Status pembalik mengikuti mode persetujuan

`finance_transactions` punya `CHECK (approved_by_user_id IS NULL OR
approved_by_user_id <> created_by_user_id)`. Versi pertama `createReversal`
mengisi `approved_by_user_id` dengan id pembuat sendiri, jadi **setiap** pembalik
gagal dengan galat SQLite mentah (HTTP 500) — bukan `FinanceError`. Aturannya
sekarang:

- **`approval_mode = 'STRICT'`** → pembalik dibuat `PENDING`, `approved_by_user_id`
  dan `approved_at` NULL. Ia baru menambah/mengurangi saldo setelah disetujui
  orang lain. Alasannya bukan teknis melainkan inti pemisahan tugas: orang yang
  mengoreksi tidak boleh membereskan salahnya sendiri tanpa saksi.
- **`approval_mode = 'SIMPLE'`** → pembalik langsung `APPROVED`, penyetuju NULL.
  Nama penyetuju transaksi **asal** sengaja tidak disalin: ia tidak pernah
  menyetujui baris ini. Jejak siapa yang mengoreksi tetap ada di
  `created_by_user_id` dan di `finance_audit_events` (`action = 'CREATE'`, dengan
  `status` pembalik di `after_json`).

Karena itu nilai balik `createReversal` menyertakan `status` dan
`affectsBalance` (true hanya bila `APPROVED`). Pemanggil tidak boleh menganggap
pembalik selalu menggeser saldo.

## 5. Stok opname

- `addLine` **tidak menerima `recordedQty` dari klien**. Angka catatan diambil
  dari database saat baris dibuat; kalau klien boleh mengirimnya, selisih bisa
  dibuat tampak nol dengan mengarang angka catatan.
- Selisih bukan nol wajib beralasan (minimal 3 karakter), ditegakkan **dua kali**:
  `CHECK` di `inventory_stocktake_lines` dan pemeriksaan di layanan (supaya pesannya
  bisa dibaca manusia).
- `COMPLETED` terkunci di tingkat database (trigger), bukan hanya di layanan.
- Selisih nol tetap disimpan sebagai bukti barang sudah dihitung, tetapi tidak
  menghasilkan movement.

## 6. Yang harus dilakukan saat rute ditulis

1. Petakan rute → izin seperti modul lain, **kecuali** `reopen`: biarkan
   `reopenPeriod` yang memutuskan, jangan tambahkan syarat izin di rute.
2. Terjemahkan `FinanceError`/`InventoryError` langsung ke HTTP dengan
   `e.status` dan `e.code`. Jangan menulis ulang aturan di rute.
3. Jangan mengubah urutan pemeriksaan §3 menjadi "peran dulu, ada-tidaknya
   kemudian".
4. Setiap rute baru wajib punya uji integrasi yang mendaftarkan pengguna biasa
   dan memastikan ia **tidak** bisa membuka kembali periode.

## 7. Uji yang menjaga dokumen ini

`tests/unit/finance-service.test.js` memeriksa, tanpa jaringan dan tanpa rute:

- `reopenPeriod` menolak bukan-`ORG_OWNER` dengan 403 (termasuk peran unit
  `role_unit_owner`, yang sengaja tidak cukup);
- periode organisasi lain menghasilkan 404, bukan 403;
- alasan kurang dari 10 karakter ditolak;
- transaksi di dalam periode CLOSED tidak bisa disetujui (`assertNotLocked`);
- `createReversal` menulis baris baru dan membiarkan baris asal utuh;
- pembalik `STRICT` lahir `PENDING` dan `totalsInRange` tidak berubah (§4.1);
- pembalik `SIMPLE` langsung `APPROVED` dengan `approved_by_user_id` NULL — uji
  ini gagal dengan galat SQLite sebelum §4.1 diterapkan;
- `createReversal` pada tanggal di periode tertutup menyisakan **nol** baris
  setengah jadi.

