# Changelog

Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/);
versi mengikuti [Semantic Versioning](https://semver.org/lang/id/).

Satu hal yang penting dibaca lebih dulu: **versi di `package.json`
(`0.1.0-sprint1`) bukan versi rilis.** Rilis ditandai dengan tag git `vX.Y.Z`.
Sejak proyek ini masih tahap awal, API dan skema basis data **bisa berubah
tanpa peringatan sebelum `v1.0.0`**.

## [Belum dirilis]

Modul keuangan dan inventaris sudah ditulis dan lulus uji, tetapi **belum masuk
`main`**: seluruhnya hidup di rama `feat/finance-module` (ujung `76a8a85`) plus
empat berkas yang belum di-commit. Belum ada UI-nya. Rincian kesiapan ada di
[`docs/audit-rilis-pra-merge.md`](docs/audit-rilis-pra-merge.md).

### Ditambahkan

- Modul keuangan: akun, kategori, transaksi dengan alur `PENDING` → `APPROVED`
  / `REJECTED` / `VOID`, pembalik (`reversal`) untuk transaksi yang sudah
  disetujui, dan saldo yang **selalu dihitung** dari mutasi, tidak pernah
  disimpan.
- Tutup buku (`finance_periods`) yang atomik: gagal di tengah berarti
  `ROLLBACK`, tidak ada periode setengah jadi. Transaksi bertanggal periode
  `CLOSED` ditolak. `reopenPeriod` hanya untuk `ORG_OWNER` dan wajib beralasan.
- Stok opname (`inventory_stocktakes`) dengan selisih wajib beralasan, trigger
  yang menolak mengubah opname `COMPLETED`, dan penyelesaian opname butuh izin
  `inventory:stocktake:approve`.
- Rute HTTP `/api/finance/*` dan `/api/inventory/*` di `workers/index.js`,
  dijaga `financeGuard()` dan `inventoryGuard()`.
- Migrasi `0019`–`0021`, `0030`–`0032`, `0034`–`0037`.
- Uji: `tests/unit/finance-service.test.js`, `tests/unit/finance-master-data.test.js`,
  `tests/unit/inventory-service.test.js`, `tests/integration/rute-keuangan.test.js`,
  `tests/integration/rute-keuangan-master.test.js`,
  `tests/integration/rute-keuangan-daftar.test.js`,
  `tests/integration/rute-inventaris.test.js`. Total suite: **416 / 54 suite**.

### Diperbaiki

- `workers/index.js` kini meneruskan `code` galat layanan
  (`ACCOUNT_CODE_TAKEN`, `INVALID_DIRECTION`, …) ke klien; sebelumnya hanya teks
  `error` yang sampai, tanpa kode yang bisa diprogram.
- `migrations/0036` menyemai izin `inventory:stocktake:approve` untuk `KETUA`
  dan `OWNER`. Sebelumnya `0021` menyemai izin itu tanpa memberikannya kepada
  siapa pun, sehingga opname tidak akan pernah bisa diselesaikan.
- `migrations/0037` memperbaiki `0035`: penyaringan peran memakai `roles.code`,
  bukan id peran.

### Catatan

- Migrasi `0031` adalah duplikat `0020`/`0021` dalam bentuk `IF NOT EXISTS`.
  Idempoten dan tidak merusak, tetapi tidak diperlukan — jangan ditambah lagi.
- Nomor `0022`–`0029` dan `0033` memang tidak pernah ada berkasnya.

## [0.1.0] - 2026-12-20

Rilis bertag pertama: fondasi platform, bukan versi yang siap dipakai lembaga.

### Ditambahkan

- Fondasi multi-unit dan multi-lembaga: satu akun bisa menjadi pengurus di
  beberapa unit dengan peran dan izin terpisah per unit (RBAC).
- Organisasi dan konteks organisasi, anggota, undangan unit, serta peran
  platform (`PLATFORM_*`) dengan rute `grant`/`revoke`.
- Notifikasi platform dan notifikasi organisasi, termasuk masa tampil otomatis.
- Backup dan restore: ekspor terenkripsi, cakupan organisasi, validasi peran dan
  status organisasi saat restore.
- Laporan pengguna dan «Bantuan & Masukan»: nomor tiket empat bahasa, kontak
  E.164, dan integrasi WhatsApp.
- Pembatas percobaan login (`0015`).
- Landasan modul pendidikan (`0030`): tahun ajaran, kelas, siswa, wali, guru
  kelas, sesi kelas — **skema saja**, belum ada layanan, rute, atau UI.
- Antarmuka empat bahasa: Indonesia, English, العربية, 简体中文
  (`public/src/locales/`).
- White Paper v1.1 dan glosarium dalam empat bahasa.
- Landing page statis untuk domain resmi.

### Keamanan

- Perbaikan kerentanan dependensi dari Dependabot.
- `.env` dan `.env.*` diabaikan git.
- Integrasi berkelanjutan (`.github/workflows/test.yml`) menjalankan `npm test`
  pada setiap push dan pull request, dengan `permissions: contents: read` dan
  tanpa secret.

### Catatan

- `wrangler.jsonc` masih berisi placeholder `database_id`
  (`00000000-0000-0000-0000-000000000000`). Ganti dengan id D1 yang sebenarnya
  sebelum `wrangler deploy`.
- Tag `v0.1.0` menunjuk commit `a560069`. Halaman rilis di GitHub belum dibuat
  saat catatan ini ditulis.

[Belum dirilis]: https://github.com/PICBE/amanah-community/compare/v0.1.0...main
[0.1.0]: https://github.com/PICBE/amanah-community/releases/tag/v0.1.0
