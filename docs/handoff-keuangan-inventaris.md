# Serah Terima: Modul Keuangan & Inventaris

Terakhir diperbarui: 2026-12-21 (audit pra-merge; angka uji diperiksa ulang).
Dokumen ini untuk pekerja yang melanjutkan
(atau untuk diri sendiri setelah jeda panjang). Isinya apa yang **sudah** ada,
apa yang **belum**, dan urutan langkah berikutnya — bukan rencana fitur baru.
Rencana produknya ada di [`keuangan-wakaf-rencana.md`](keuangan-wakaf-rencana.md);
dokumen ini hanya keadaan nyata di repo.

## 1. Ringkasan dalam satu paragraf

Buku kas, tutup buku, dan stok opname **sudah ada sebagai lapisan layanan
(service), migrasi database, rute HTTP, dan uji otomatis**. Rute
`/api/finance/*` dan `/api/inventory/*` sudah ditulis di `workers/index.js`
(dijaga `financeGuard()` / `inventoryGuard()`), dan modul ini punya empat berkas
uji sendiri: `tests/unit/finance-service.test.js`,
`tests/integration/rute-keuangan.test.js`,
`tests/integration/rute-keuangan-master.test.js`,
`tests/integration/rute-inventaris.test.js`. Yang **belum** ada hanya **UI di
`public/`**. Artinya API-nya sudah bisa dipakai program lain, tapi pengguna
belum punya layar untuk itu. Rincian kesiapan rilis ada di
[`audit-rilis-pra-merge.md`](audit-rilis-pra-merge.md).

## 2. Keadaan repo saat serah terima

| Hal | Nilai |
| --- | --- |
| `main` | `a560069` (CI `npm test` + tag `v0.1.0`, tag sudah di-push tapi **belum ada rilis GitHub**), sudah di-push |
| Rama kerja | `feat/finance-module`, ujung `76a8a85` (dulu dicatat `bcb0701` — itu sudah tidak benar) |
| Titik cabang | `d96e233` — jadi rama ini **belum** memuat commit CI/landing terbaru dari `main` |
| Dasar-dasar ini di origin? | **Tidak.** `feat/finance-module`, `feat/exa-search-kode`, `feat/exa-search` hanya lokal. Remote hanya punya `main` dan `backup/pre-author-rewrite` |
| `npm test` | **Diperiksa ulang 2026-12-21 di salinan bersih:** `main` `a560069` = **290/31 suite**; HEAD `76a8a85` = **383/49 suite**; `76a8a85` + WIP = **416/54 suite**; `feat/exa-search` `c0b997c` = 319/37; `feat/exa-search-kode` `8415ad9` = 285/32. Semua exit 0 |

Perubahan yang **belum di-commit** di pohon kerja (semuanya milik modul ini):

- Baru: `migrations/0019`–`0021`, `0030`–`0032`, `src/modules/finance/`,
  `src/modules/inventory/`, `scripts/_cek-skema-finance.mjs`,
  `docs/keuangan-wakaf-rencana.md`, `docs/pendaftaran/claude-for-oss.md`.
- Diubah: `src/modules/backup/backupService.js`, plus pembaruan angka uji
  103 → 319 (lalu dikoreksi → **290** pada 2026-12-24) di `README.md`,
  `CONTRIBUTING.md`, `docs/dukungan-bahasa.md`, `docs/oss/claude-for-oss.md`.
  **Baseline per 2026-12-21:** `main` (`a560069`) = 290; HEAD `feat/finance-module` (`76a8a85`) = 383;
  pohon kerja dengan perubahan keuangan belum di-commit = 416.
- **Bukan milik modul ini** (jangan ikut di-commit ke sini): `src/modules/exa/`,
  `migrations/0017_exa_search*.sql`, `wrangler.jsonc`, `tests/*exa*`,
  `docs/security/exa-integration.md`. Itu pekerjaan Exa, dan **ada dua rama
  Exa** (`feat/exa-search` dan `feat/exa-search-kode`) yang saling bertabrakan
  di nomor migrasi `0017` — lihat `audit-rilis-pra-merge.md` §3.
  Catatan: `workers/index.js` **bukan** lagi berkas milik Exa saja; rute
  `/api/finance/*` dan `/api/inventory/*` sudah ada di sana dan ter-commit di
  `76a8a85`. Saat merge Exa, berkas inilah satu-satunya yang berkonflik.

## 3. Isi modul

### Migrasi (urutan jalan: 0019 → 0020 → 0021 → 0030 → 0031 → 0032)

| Berkas | Isi |
| --- | --- |
| `0019_finance_foundation.sql` | `finance_accounts`, `finance_categories`, `finance_transactions`, `inventory_items`, `inventory_movements`, `finance_audit_events` (+ trigger immutable), `finance_settings`; semai izin `finance:*` dan `inventory:*` per peran unit |
| `0020_finance_periods.sql` | `finance_periods`, indeks unik parsial untuk periode CLOSED, `ALTER TABLE finance_transactions ADD COLUMN locked_period_id`, izin `finance:period:view` / `finance:period:reopen` |
| `0021_inventory_stocktakes.sql` | `inventory_stocktakes`, `inventory_stocktake_lines` (CHECK: selisih wajib beralasan), trigger yang menolak mengubah opname COMPLETED |
| `0030_pendidikan_foundasi.sql` | Modul pendidikan: `academic_years`, `classes`, `students`, `student_guardians`, `class_teachers`, `class_enrollments`, `class_sessions`, `attendance_records`, `assessments`, `assessment_scores` |
| `0031_finance_periods.sql` | **Duplikat** `0020`/`0021` dalam bentuk `IF NOT EXISTS`; idempoten, tidak merusak, tapi tidak perlu — jangan ditambah lagi |
| `0032_finance_inventory_enhancements.sql` | `finance_settings.period_close_mode`, `inventory_stocktakes.mode` + `scheduled_for`, tabel `print_templates` |
| `0034_finance_org_owner_permissions.sql` | Izin `finance:*` + `finance:period:view` untuk peran organisasi (`ORG_OWNER`), supaya tutup buku bisa dipakai pemilik org |
| `0035_finance_ketua_record_permission.sql` | Memberi `KETUA` izin mencatat transaksi |
| `0036_inventory_stocktake_approve_grants.sql` | Menyemai `inventory:stocktake:approve` untuk `KETUA` dan `OWNER` — `0021` menyemai izinnya tanpa memberikannya ke siapa pun, jadi opname tak akan pernah bisa diselesaikan |
| `0037_finance_ketua_record_grant_fix.sql` | Koreksi `0035` (penyaringan peran lewat `roles.code`, bukan id) |

Catatan nomor: `0020` dan `0031` sama-sama membuat `finance_periods`; `0031`
adalah salinan kedua. Database yang sudah melewati `0020` tidak berubah karena
`0031` memakai `IF NOT EXISTS` — tapi kolom `finance_settings.period_close_mode`
**hanya** ada di `0032`. Nomor `0017` (Exa, hanya di rama Exa), `0022`–`0029`,
dan `0033` memang tidak ada berkasnya di `main` maupun di `feat/finance-module`.

### `src/modules/finance/financeService.js` (637 baris)

`FinanceService(db)`. Saldo **tidak pernah disimpan** — selalu dihitung dari
`finance_transactions` berstatus `APPROVED`.

- `approvedInRange`, `openingBalance`, `totalsInRange`, `listPeriods`
- `findLockingPeriod`, `assertNotLocked` — dipakai sebelum menulis transaksi
- `closePeriod({ organizationId, accountId, periodStart, periodEnd, periodKind, actorUserId })`
  — hitung + kunci dalam satu transaksi database; mengisi `locked_period_id`
- `reopenPeriod({ organizationId, periodId, actorUserId, reason })` — hanya
  `ORG_OWNER` (dibaca dari `organization_memberships`, bukan peran unit)
- `createReversal({ organizationId, transactionId, occurredOn, actorUserId })`
  — satu-satunya cara mengoreksi transaksi di periode yang sudah ditutup;
  mengembalikan `status` (`APPROVED` bila transaksi asal `SIMPLE`, `PENDING`
  bila `STRICT`) dan `affectsBalance` (lihat §4.1 dokumen keamanan)
- `voidTransaction({ organizationId, transactionId, actorUserId, reason })`
  — APPROVED → VOID; ditolak 409 `PERIOD_LOCKED` bila tanggalnya di periode CLOSED
- `rejectTransaction({ organizationId, transactionId, actorUserId, reason })`
  — PENDING → REJECTED; **tidak** dikunci periode karena tidak mengubah saldo
- Galat selalu `FinanceError(message, status, code)`

`approveTransaction` dan `voidTransaction` sama-sama memanggil `assertNotLocked`
dengan tanggal transaksi asal. Alasannya: saat tutup buku hanya baris APPROVED
yang dikunci (`locked_period_id`), jadi transaksi PENDING bertanggal periode
tertutup masih bisa "menyelinap" masuk hitungan bila disetujui belakangan —
angka yang sudah dilaporkan ke donatur berubah tanpa jejak tutup buku. VOID
punya masalah yang sama dari arah sebaliknya: ia mengeluarkan baris APPROVED dari
saldo. Keduanya kini ditolak `409 PERIOD_LOCKED`; satu-satunya jalan koreksi
tetap `createReversal` di periode yang masih terbuka. `rejectTransaction`
sengaja tidak dikunci karena saldo tidak tersentuh.

### `src/modules/inventory/inventoryService.js` (406 baris)

`InventoryService(db)`. Stok opname **tidak menghapus riwayat**: selisih dicatat
sebagai movement `ADJUSTMENT` beralasan.

- `currentStock`, `listStocktakes`, `getStocktake`, `nextStocktakeNo`
- `createStocktake`, `addLine` (`recordedQty` **tidak** diterima dari klien —
  diambil dari database, supaya selisih tidak bisa dikarang), `completeStocktake`

### `src/modules/backup/backupService.js` (diubah)

- 10 tabel keuangan/inventaris masuk `EXPORT_TABLES` **dan** `SCOPED_TABLES`,
  dengan allowlist kolom lengkap di `TABLE_COLUMNS` (urutan induk → anak).
- Tabel pendidikan (siswa, absensi, penilaian) **sengaja tidak** didaftarkan:
  perlindungan data anak (white-paper §4).
- `checkAllowlistAgainstSchema` (dipakai `tests/unit/backup.test.js`) memastikan
  setiap kolom allowlist benar-benar ada di skema — inilah yang menangkap bug
  `period_close_mode` di bawah.

### `scripts/_cek-skema-finance.mjs`

Skrip bantu: migrasi ke database sementara lalu mencetak kolom nyata tiap tabel
keuangan/inventaris, daftar migrasi yang jalan, dan daftar izin. Dipakai untuk
membandingkan dengan `TABLE_COLUMNS` di `backupService.js` saat menambah kolom:
`node scripts/_cek-skema-finance.mjs`.
Perlu diingat: skrip ini **alat periksa, bukan uji** — keluar dengan kode 1 dan
sengaja tidak masuk `npm test`.

Hasil pemeriksaan 2026-12-24: seluruh kolom allowlist backup ada di skema
(`period_close_mode`, `mode`, `scheduled_for` termasuk), dan izin yang tersemai
ada 16: `finance:{view,record,approve,transfer,settings,restricted,close}`,
`finance:period:{view,reopen}`, `inventory:{view,record,distribute,approve,manage,stocktake}`,
plus `inventory:stocktake:approve`.

## 4. Bug yang sudah ditemukan dan diperbaiki

**`finance_settings.period_close_mode` tidak pernah tercipta.** Versi pertama
`0032` memakai `CREATE TABLE IF NOT EXISTS finance_settings (...)` untuk
"menambah" kolom — tabelnya sudah ada sejak `0019`, jadi pernyataan itu no-op.
Gejalanya dua uji merah: `tests/unit/backup.test.js` #18 dan
`tests/integration/bantuan-dan-laporan.test.js` #27. Perbaikan: `ALTER TABLE
finance_settings ADD COLUMN period_close_mode TEXT NOT NULL DEFAULT 'OFF'`
(`execTolerant` di `src/core/db.js` menelan galat «duplicate column name»,
jadi idempoten). **Pelajaran umum: di SQLite, `CREATE TABLE IF NOT EXISTS`
bukan cara menambah kolom.**

Batas SQLite lain: `CHECK (... IN (...))` tidak bisa ditambahkan lewat
`ALTER TABLE` → `period_close_mode` divalidasi di layanan, bukan di database.

## 5. Yang sengaja BELUM dikerjakan

1. **Rute HTTP.** `/api/finance/*` **dan** `/api/inventory/*` sudah ada di
   `workers/index.js`. `/api/finance/*` dijaga `financeGuard()`: izin unit pada
   `context.unitId`, lalu izin organisasi hanya untuk `finance:close`,
   `finance:settings`, `finance:period:view`. `/api/inventory/*` dijaga
   `inventoryGuard()` yang **hanya** memakai izin unit (semua `inventory:*`
   hanya ada di peran unit, jadi `hasOrganizationPermission` selalu `false` di
   sana — jangan dipakai).
2. **UI.** `public/` belum punya satu layar pun untuk buku kas, tutup buku,
   atau stok opname; belum ada kunci i18n baru.
3. **Uji.** `tests/unit/finance-service.test.js` (43 uji),
   `tests/unit/inventory-service.test.js` (19 uji),
   `tests/integration/rute-keuangan.test.js`,
   `tests/integration/rute-keuangan-master.test.js` dan
   `tests/integration/rute-inventaris.test.js` hijau. Rute inventaris **sudah
   beruji** — poin ini dulu tercatat sebagai pekerjaan terbuka, sekarang tidak.
4. **Izin di tingkat rute.** Sudah dipetakan untuk kedua keluarga rute:
   `/api/finance/*` lewat `financeGuard()` (izin unit dulu, lalu
   `finance:close`/`finance:settings`/`finance:period:view` juga lewat izin
   organisasi; `POST periods/:id/reopen` sengaja tanpa syarat izin karena
   `reopenPeriod` memutuskan lewat peran `ORG_OWNER`), `/api/inventory/*` lewat
   `inventoryGuard()` dengan izin unit saja (`inventory:view`,
   `inventory:manage`, `inventory:stocktake`, `inventory:stocktake:approve`).
5. **`print_templates` belum dipakai** di mana pun. `logo_file_id` menunjuk
   penyimpanan berkas yang **belum ada**; kolomnya disiapkan, fiturnya tidak.
6. **Modul pendidikan hanya skema.** Tidak ada service, rute, atau UI.
7. **`0017_exa_search.sql` + `src/modules/exa/`** ada sebagai berkas tak
   terlacak (salinan dari `feat/exa-search-kode`) — bukan bagian pekerjaan ini.

## 6. Langkah berikutnya (berurutan)

1. Rapikan riwayat dulu: commit perubahan modul ini di `feat/finance-module`
   **tanpa** berkas Exa, lalu `git rebase main` supaya rama ini memuat CI dan
   landing terbaru. Periksa `git status` sebelum pindah rama — pohon kerja
   biasanya berisi WIP Exa yang akan terbawa. **Status 2026-12-21 (diperiksa
   ulang):** yang masih **belum di-commit** hanya empat berkas —
   `src/modules/finance/financeService.js`, `workers/index.js`,
   `tests/unit/finance-master-data.test.js`, dan
   `tests/integration/rute-keuangan-daftar.test.js`. Rute
   `/api/finance/*`, `/api/inventory/*`, `0034`–`0037`, dan semua uji lainnya
   **sudah** masuk commit (`76a8a85`). `npm test`: 383 di HEAD, **416** setelah
   empat berkas itu disertakan. Percobaan `git merge-tree` menunjukkan merge
   finance → `main` **tanpa konflik**.
2. Tulis uji lebih dulu untuk aturan yang paling mahal bila salah:
   tutup buku atomik (gagal di tengah → ROLLBACK), transaksi di periode CLOSED
   ditolak, `createReversal` menulis baris baru di periode OPEN, opname COMPLETED
   tidak bisa diubah, isolasi tenant (organisasi lain → 404, bukan 403).
   **Sudah (2026-12-25):** `tests/unit/finance-service.test.js` = 16 uji
   (kunci periode, `reopenPeriod` 403/404/alasan-pendek, pembalik SIMPLE vs
   STRICT, isolasi tenant, penolakan tanggal terkunci, dan **atomisitas
   `closePeriod`**: galat saat menulis audit di tengah → ROLLBACK, nol
   `finance_periods`, `locked_period_id` tetap `NULL`).
   `tests/unit/inventory-service.test.js` = 19 uji (opname, isolasi tenant,
   COMPLETED tidak bisa diubah, selesai dua kali 409, dan tanda `ADJUSTMENT`).
   Hal yang paling mahal dari daftar ini sudah tertutup, termasuk uji lewat
   rute HTTP: `tests/integration/rute-keuangan.test.js`,
   `rute-keuangan-master.test.js`, dan `rute-inventaris.test.js`.

   **2026-12-26:** uji unit keuangan naik ke 39 (dari 16). Tambahan menutup
   `getSettings`, `recordTransaction`, dan aturan `approve` / `reject` / `void`
   yang belum punya uji: hanya `PENDING` yang bisa disetujui/ditolak, hanya
   `APPROVED` yang bisa di-`VOID`, pembuat tidak bisa menyetujui sendiri (403
   `SELF_APPROVAL_FORBIDDEN`), audit gagal saat approval → baris tetap `PENDING`,
   alasan minimal 3 karakter, dan baris transaksi **tidak pernah dihapus** oleh
   penolakan maupun pembatalan. Total suite saat itu: 348/348 (angka historis;
   yang berlaku sekarang ada di §2 — 383 di HEAD, 416 dengan WIP).

2b. **Saat menulis rute**, baca §7a `docs/security/keuangan-otorisasi.md`:
   lapisan layanan tidak memeriksa izin sama sekali, jadi rute yang lupa
   memetakan `finance:record` / `finance:approve` / `finance:view` /
   `finance:settings` akan membuat siapa pun yang login bisa mencatat dan
   menyetujui transaksi. Rute finance **dan** inventaris sudah ditulis dengan
   pola ini; kalau menambah rute baru, ikuti `financeGuard()` /
   `inventoryGuard()` — jangan menulis pemeriksaan izin sendiri.
3. ~~Sambungkan rute per kelompok~~ **selesai.** Pola yang dipakai: satu blok
   `if (url.pathname === ...)` di `handleApiRequest`, galat layanan diterjemahkan
   langsung ke HTTP (`e.status`, `e.code`). Yang tersisa hanya rute baru bila
   ada fitur baru.
4. **UI** (langkah berikutnya yang sebenarnya), dan tambahkan kunci i18n di
   keempat kamus (`public/src/locales/`). `npm test` akan menolak kamus yang
   tidak lengkap — itu memang gunanya. Diperiksa 2026-12-21: `public/` belum
   punya berkas apa pun bertema keuangan/inventaris.
5. Terakhir: cetak/berita acara (`print_templates`) — pilih dulu mau
   `window.print()` di peramban atau PDF di server; jangan tulis keduanya.

## 7. Jebakan yang mudah terulang

- **Jangan pakai `CREATE TABLE IF NOT EXISTS` untuk kolom baru.** Selalu
  `ALTER TABLE`.
- **Jangan commit berkas Exa di rama ini.** Keduanya hidup di
  `feat/exa-search-kode`; kalau di-commit di sini juga, merge akan bentrok.
- **Angka uji di dokumentasi mengikuti kenyataan.** README/CONTRIBUTING menyebut 383 tes untuk
  commit `76a8a85` (`feat/finance-module`) dan 290 untuk `main` (`a560069`); pohon kerja dengan
  perubahan keuangan belum di-commit menguji 416. Kalau suite berubah, angka-angka itu ikut diperbarui.
  **Baseline terverifikasi 2026-12-21** (dijalankan di salinan bersih tiap commit, lihat
  `audit-rilis-pra-merge.md` §1): `main` = 290; HEAD `feat/finance-module` = 383; pohon kerja
  dengan empat berkas WIP = 416 (belum masuk `main`, belum lewat CI).
  Angka 361/361 dan 348/348 di atas adalah **catatan sejarah** per 2026-12-26, bukan keadaan
  sekarang. Yang berlaku: 383 / 416.
- **`jalankan-semua.mjs` (E2E) lebih lama dari batas 3 menit per perintah.**
  Jalankan per berkas; masing-masing lulus sendiri-sendiri.
- **Backup tidak boleh membawa data anak.** Menambah tabel pendidikan ke
  `EXPORT_TABLES` bukan keputusan teknis — itu keputusan pemilik.
