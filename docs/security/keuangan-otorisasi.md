# Otorisasi Modul Keuangan dan Inventaris

Status: berlaku untuk `src/modules/finance/financeService.js` dan
`src/modules/inventory/inventoryService.js` per 2026-12-24.
Modul ini **belum punya rute HTTP** (lihat `docs/handoff-keuangan-inventaris.md`
§6.1); dokumen ini mengunci aturan yang sudah ditegakkan di lapisan layanan,
supaya rute yang nanti ditulis tidak mengarang aturan sendiri.

## 1. Ringkasan keputusan

| Tindakan | Siapa yang boleh | Di mana diperiksa |
| --- | --- | --- |
| `recordTransaction` — catat transaksi | `finance:record` | *belum ada rute* (§7a) |
| `approveTransaction` / `rejectTransaction` | `finance:approve` | *belum ada rute* (§7a) |
| `voidTransaction` — batalkan transaksi | `finance:approve` | *belum ada rute* (§7a) |
| `list` / `getSettings` — baca | `finance:view` | *belum ada rute* (§7a) |
| PUT pengaturan keuangan | `finance:settings` | *belum ada rute* (§7a) |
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

### 4.2 Pemeriksaan periode diulang saat status berubah

Tutup buku hanya mengunci baris **APPROVED** (`locked_period_id`), karena
DRAFT/PENDING belum menjadi bagian dari saldo yang dibekukan. Konsekuensinya
ada dua pintu belakang kalau pemeriksaan hanya dilakukan saat pencatatan:

- transaksi **PENDING** bertanggal di periode CLOSED disetujui belakangan →
  ia masuk hitungan dan saldo beku tidak lagi cocok dengan ledger;
- transaksi **APPROVED** di periode CLOSED di-**VOID** → ia keluar dari
  hitungan, efeknya sama.

Karena itu `approveTransaction` **dan** `voidTransaction` memanggil
`assertNotLocked` dengan `account_id` + `occurred_on` baris asal dan menolak
dengan `409 PERIOD_LOCKED`. Koreksi tetap hanya lewat `createReversal` di
periode yang masih terbuka. `rejectTransaction` **tidak** dikunci: PENDING tidak
pernah dihitung, jadi menolaknya tidak menggeser angka apa pun.

Perhatikan urutan: pemeriksaan periode dilakukan **setelah** pemeriksaan
kepemilikan (404) dan status (409 `TRANSACTION_NOT_APPROVED` /
`TRANSACTION_NOT_PENDING`) tetapi **sebelum** `BEGIN`. Tidak boleh dipindah ke
dalam transaksi database, karena galatnya harus keluar sebagai `FinanceError`
yang bisa diterjemahkan rute, bukan galat SQLite.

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
  setengah jadi;
- `approveTransaction` menolak `PENDING` di periode CLOSED dengan 409
  `PERIOD_LOCKED`, status baris tetap `PENDING`, dan `totalsInRange` tidak
  berubah (§4.2);
- `voidTransaction` menolak `APPROVED` di periode CLOSED, dan saldo beku
  (`closing_balance` periode) tetap sama dengan hitungan ulang dari ledger;
- `rejectTransaction` tetap boleh di periode CLOSED (saldo tidak tersentuh);
- di periode yang masih terbuka, setujui → batalkan tetap berjalan, supaya
  penguncian tidak berubah menjadi "tidak ada yang bisa disetujui".


## 7a. GAP: lapisan layanan TIDAK memeriksa izin — itu tugas rute

`FinanceService` tidak pernah memanggil pemeriksa izin apa pun. `recordTransaction`
dan `approveTransaction` hanya menolak bila `organizationId` atau `actorUserId`
kosong (401 `NO_ACTOR`); `amount`, status, periode, dan pemisahan tugas
(pembuat ≠ penyetuju) diperiksa, tetapi **hak akses tidak**. Ini disengaja:
lapisan layanan tidak tahu tentang sesi HTTP, unit, atau matriks peran, dan
menanamkan pemeriksaan izin di sana akan membuat setiap pemanggil (skrip, cron,
impor massal, uji) harus memalsukan sesi. Konsekuensinya tegas: **selama belum
ada rute, siapa pun yang bisa memanggil layanan ini bisa mencatat dan menyetujui
transaksi.** Karena itu rute `/api/finance/*` yang ditulis nanti **wajib**
memeriksa izin sebelum memanggil layanan, dengan pemetaan berikut:

- `finance:record` untuk `recordTransaction`;
- `finance:approve` untuk `approveTransaction` dan `rejectTransaction`
  (dan `voidTransaction`, karena membatalkan ikut mengubah angka);
- `finance:view` untuk daftar transaksi dan `getSettings`;
- `finance:settings` untuk `PUT` pengaturan keuangan.

Tanpa pemeriksaan itu di rute, otorisasi modul ini **tidak ada sama sekali** —
pemisahan tugas hanya mencegah penyetujuan sendiri, bukan penyetujuan oleh orang
yang tidak berwenang. Satu pengecualian tetap berlaku seperti §2: `reopenPeriod`
memutuskan sendiri lewat peran `ORG_OWNER`, jadi rutenya tidak menambahkan syarat
izin. Kesiapan matriksnya: `finance:view`, `finance:record`, dan `finance:approve`
disemai di `migrations/0001_sprint1_foundation.sql`; `finance:settings`,
`finance:transfer`, `finance:restricted`, `finance:close` disemai di
`migrations/0019_finance_foundation.sql`. Pemetaan `finance:approve` ke peran
masih **keputusan terbuka pemilik** (lihat `docs/handoff-keuangan-inventaris.md`),
jangan diubah tanpa persetujuannya.

## 7b. Penerapan §7a di rute (2026-12-26)

§7a tidak berubah: **`FinanceService` tetap tidak memeriksa izin.** Yang
ditambahkan adalah bukti bahwa lapisan rute melakukannya lewat satu penjaga,
`financeGuard()` di `workers/index.js`. Setiap rute `/api/finance/*` menyebut
kode izinnya secara eksplisit dan memeriksanya **sebelum** layanan dipanggil:

- `finance:record` → `POST transactions` (`recordTransaction`);
- `finance:approve` → `POST transactions/:id/approve|reject|void`
  (`approveTransaction`, `rejectTransaction`, `voidTransaction`);
- `finance:view` → `GET accounts|categories|transactions` dan `GET settings`
  (`getSettings`);
- `finance:settings` → `PUT settings` (`updateSettings`);
- `finance:period:view` / `finance:close` → `GET periods` / `POST periods`;
- `POST periods/:id/reopen` → **tanpa** syarat izin (pengecualian §2:
  `reopenPeriod` membaca peran `ORG_OWNER` sendiri).

Dua hal yang harus dijaga bila rute ini disentuh lagi. Pertama, `finance:view`,
`finance:record`, dan `finance:approve` adalah izin **tingkat unit**
(`role_permissions` per peran unit), sehingga penjaga harus memanggil
`rbacService.hasPermission(user, unitId, code)` dengan `context.unitId`, bukan
`hasOrganizationPermission()` — yang terakhir membaca `organization_memberships`
dan karena itu selalu `false` untuk ketiga kode tersebut. Kedua, endpoint tulis
memakai `requireUnit: true`: panggilan tanpa konteks unit dijawab **400**, bukan
403, supaya pemanggil tahu yang kurang adalah pilihan unit, bukan wewenang.

**Konsekuensinya bila penjaga ini dilepas:** selama rute belum ada, siapa pun
yang bisa memanggil layanan bisa mencatat dan menyetujui; sekarang, tanpa
`financeGuard()` di satu rute saja, siapa pun yang **login** bisa mencatat dan
menyetujui transaksi lewat rute itu. Pemisahan tugas di layanan hanya mencegah
penyetujuan sendiri, bukan penyetujuan oleh orang tak berwenang. Uji yang
menjaga: `tests/integration/rute-keuangan.test.js` (9 uji) — 401 tanpa sesi,
403 untuk pemegang izin yang salah, dan 403 untuk pemilik organisasi tanpa unit
saat membaca daftar.
