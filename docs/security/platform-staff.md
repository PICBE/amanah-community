# Pengelolaan Staf Platform (grant / revoke peran)

Status: **terpasang** — migrasi `0016_platform_staff_management.sql`,
`src/modules/platform/platformStaffService.js`, rute `/api/platform/staff`.
Tanggal: 2026-12-22.

## Masalah yang diselesaikan

Sebelum ini, satu-satunya jalan untuk menjadi staf platform adalah
`PlatformNotificationService.grantPlatformRole()` — sebuah method yang **tidak
punya rute HTTP**. Artinya, di lingkungan nyata tidak ada cara resmi untuk
menambah pendukung kedua: pemilik pertama harus menyentuh basis data langsung.
Dokumen ini menjelaskan rute resminya, dan batas yang sengaja dipasang.

## Dua izin, bukan satu

| Izin | Arti |
| --- | --- |
| `platform:staff:grant` | memberi atau mengubah peran staf platform |
| `platform:staff:revoke` | mencabut peran staf platform |

Keduanya **terpisah**: memegang satu tidak memberi yang lain. Memberi dan
mencabut punya dampak berbeda — mencabut bisa mengunci orang keluar, memberi
bisa menaikkan wewenang. Saat ini hanya `role_platform_owner` yang memegang
keduanya (lihat migrasi 0016). Peran lain tidak, dan itu disengaja: makin
sedikit akun yang bisa mengubah daftar staf, makin kecil jalan masuknya.

Izin dibaca dari tabel `role_permissions`, bukan ditebak dari nama peran. Kalau
suatu saat `PLATFORM_SUPPORT` diberi izin `platform:staff:grant`, kode tidak
perlu diubah.

## Rute

| Metode | Rute | Izin | Isi |
| --- | --- | --- | --- |
| `GET` | `/api/platform/staff` | salah satu dari dua izin di atas | daftar staf + jumlah owner |
| `POST` | `/api/platform/staff` | `platform:staff:grant` | `{ userId, roleCode, confirmEmail, reason }` |
| `GET` | `/api/platform/staff/search?email=` | salah satu dari dua izin di atas | akun `{ userId, email, fullName, roleCode }` por email exacto |
| `DELETE` | `/api/platform/staff/:userId` | `platform:staff:revoke` | `{ roleCode, reason }` |

`GET /api/platform/staff/search` ada karena panel tidak membiarkan orang
mengetik `userId` sendiri: email dicari, dan server hanya mengembalikan
`userId`, `fullName`, `email`, serta `roleCode` (tidak pernah hash atau token).
Pencocokan **persis** pada email huruf kecil (`calon` tidak menemukan
`calon@contoh.id`): ini bukan pencarian pengguna umum.

Semua rute ini berada di balik gerbang `/api/platform/*` di `workers/index.js`,
jadi akun yang **bukan** staf platform ditolak `403` sebelum mencapai service.

`GET` mengembalikan `userId`, `email`, `fullName`, `roleCode`, `grantedBy`,
`createdAt`, dan `ownerCount`. **Tidak** mengembalikan hash kata sandi, token,
nomor telepon, atau kunci apa pun.

## Batas yang dikunci

1. **`confirmEmail` wajib cocok** dengan email akun target. Ini bukti pelaku
   melihat siapa yang akan diubah, bukan salah tempel ID. Tidak ada data
   tambahan yang disimpan untuk ini.
2. **`reason` wajib**, minimal 10 karakter, dipotong pada 500 karakter.
   Tindakan ini mengubah siapa yang bisa mengirim notifikasi ke seluruh
   platform; harus ada alasannya.
3. **Tidak ada grant/revoke ke diri sendiri.** Pengunduran diri, bila nanti
   dibutuhkan, harus lewat alur terpisah yang mencatat persetujuan.
4. **`PLATFORM_OWNER` terakhir tidak bisa dicabut atau diturunkan.** Tanpa
   owner, tidak ada yang bisa memberi peran lagi dan platform terkunci
   selamanya. Pemeriksaan ini menghitung baris `PLATFORM_OWNER` saat itu juga
   (bukan cache), di dalam transaksi.
5. **Peran tidak dikenal ditolak `400`.** Hanya empat kode di CHECK migrasi
   0004: `PLATFORM_OWNER`, `PLATFORM_SUPPORT`, `PLATFORM_FINANCE`,
   `PLATFORM_AUDITOR`.

## Mencabut = menghapus baris

`platform_staff` **tidak** punya kolom `is_active`. Mencabut peran berarti
`DELETE` barisnya. Alasannya: satu baris = satu peran aktif, sehingga tidak ada
keadaan "baris ada tapi tidak aktif" yang harus diperiksa di setiap query
otorisasi (dan tidak ada kesempatan lupa memeriksanya). Jejak historisnya ada
di `platform_audit_log`.

Konsekuensinya: setelah dicabut, tanggal pemberian lama hilang dari
`platform_staff` dan hanya terbaca di audit. Itu dapat diterima — tanggal
pemberian lama bukan informasi yang dibutuhkan untuk mengambil keputusan
otorisasi.

## Audit

Setiap grant dan revoke menulis satu baris `platform_audit_log` dengan kolom
baru (migrasi 0016): `target_user_id`, `target_role`, `reason`, `ip_address`,
`user_agent`. Aksi: `GRANT_PLATFORM_ROLE` dan `REVOKE_PLATFORM_ROLE`.

Baris audit dan perubahan data ditulis dalam **satu transaksi**
(`db.batch()`). Untuk revoke, audit ditulis **sebelum** `DELETE`, sehingga
jejaknya tidak bisa hilang karena kegagalan di tengah jalan.

`ip_address` dan `user_agent` boleh NULL: uji lokal memanggil worker langsung
tanpa header itu. Nilainya dipotong (64 dan 300 karakter) agar satu baris tidak
bisa dipakai menyimpan isi besar.

## Owner pertama (bootstrap manual, tanpa endpoint)

Rute `POST /api/platform/staff` hanya bisa dipanggil staf platform yang sudah
ada. Saat `platform_staff` kosong tidak ada satu akun pun yang memegang
`platform:staff:grant`, jadi owner pertama **tidak mungkin** lahir lewat API.
Ini diselesaikan di luar HTTP, secara manual, oleh pemilik infrastruktur.

- Modul: `src/modules/platform/platformStaffBootstrap.js`
- CLI: `scripts/bootstrap-owner.mjs` (`npm run bootstrap:owner -- ...`)
- **Tidak ada rute HTTP** yang memanggil keduanya (dijaga oleh uji).

Aturan yang berlaku:

1. Hanya berjalan bila belum ada `PLATFORM_OWNER` sama sekali. Dua lapis:
   pemeriksaan awal (pesan jelas) + penjaga `WHERE NOT EXISTS` di dalam
   `INSERT`, sehingga dua proses bersamaan tidak menghasilkan dua owner pertama.
2. Email target harus diketik ulang persis (`--confirm`, atau interaktif).
3. Audit ditulis dengan penanda bootstrap yang membedakannya dari grant biasa:
   `action = 'BOOTSTRAP_FIRST_OWNER'`, `actor_user_id` NULL,
   `actor_name = 'bootstrap'`, `actor_role = 'BOOTSTRAP'`; baris
   `platform_staff`-nya juga `granted_by` NULL.
4. Menolak jalan bila `HEFESTO_TARGET_ENV` bukan `production`, dan menolak
   bila `CI=true`.
5. Tidak membaca/menulis/mencetak kata sandi, hash, atau token.

Database lokal:

```bash
HEFESTO_TARGET_ENV=production npm run bootstrap:owner -- \
  --db .local/dev.sqlite --email pemilik@contoh.id \
  --reason "pemilik infrastruktur awal" --confirm pemilik@contoh.id
```

D1 produksi (closing the loop, tetap manual):

```bash
HEFESTO_TARGET_ENV=production npm run bootstrap:owner -- \
  --sql --email pemilik@contoh.id --reason "pemilik infrastruktur awal" > bootstrap.sql
npx wrangler d1 execute <nama-db> --remote --file bootstrap.sql
```

`--sql` tidak menulis apa pun; ia hanya mencetak pernyataan yang sama
(pengaman owner + audit bertanda bootstrap) untuk dijalankan lewat wrangler.

**Catatan audit `.local/dev.sqlite`:** semua baris `platform_staff` di sana
berasal dari uji E2E/integrasi dan sonda migrasi (`granted_by` NULL semua).
Itu bukan bukti seeder pernah dijalankan: tidak ada satu pun baris
`BOOTSTRAP_FIRST_OWNER` di database itu.

## Yang belum ada (sengaja)

- **Tidak ada TOTP / 2FA** untuk balapan wewenang. `confirmEmail` hanya bukti
  lihat, bukan bukti identitas. Bila nanti akun owner disusupi, penyerang bisa
  menambah owner kedua — itulah sebabnya `PLATFORM_OWNER` tidak bisa mencabut
  dirinya sendiri, tetapi penyerang tetap bisa menambah akun baru.
- **Tidak ada notifikasi ke target** saat perannya berubah. Belum ada kanal
  yang tidak bisa disalahgunakan (email belum terpasang).
- **Tidak ada pembatas laju** khusus untuk rute ini. Gerbang `/api/platform/*`
  sudah membatasi jumlah akun yang bisa menyentuhnya, dan tindakan ini jarang.
- **Panel UI ada, tetapi sederhana.** `public/index.html` (blok
  `#platform-staff-panel`) + `initPlatformStaffPanel()`/`submitPlatformGrant()`
  di `public/src/app.js`. Isinya: daftar staf, formulir memberi peran (email +
  konfirmasi email + peran + alasan), dan tombol cabut yang menanyakan alasan
  lewat `window.prompt`. Panel hanya muncul bila `/platform/me` menjawab
  `canGrantStaff` atau `canRevokeStaff`; pemegang izin cabut saja melihat
  penjelasan (`#pstaff-grant-note`), bukan formulir yang pasti ditolak server.
  Belum ada pencarian bebas, penyaringan per peran, atau riwayat per akun.

## Cara menguji

```bash
node --test tests/integration/pengelolaan-staf-platform.test.js
node tests/e2e/panel-staf-platform.mjs
npm test
```

Uji integrasi menutup: 401 tanpa sesi, 403 tanpa izin, email konfirmasi salah,
alasan terlalu pendek, peran tak dikenal, grant ke diri sendiri, revoke peran
yang tidak dipegang, owner terakhir, jejak audit grant/revoke, pencarian email
(persis, 404 bila tak ada, tanpa rahasia di keluaran), dan `/platform/me`
yang membawa izin + daftar peran.

Uji E2E `panel-staf-platform.mjs` menjalankan alur panel sungguhan di Chromium
(server dinyalakan sendiri lewat `tests/e2e/server-uji.mjs`): akun biasa tidak
melihat panel, pemilik memberi peran lewat formulir, konfirmasi email salah
ditolak di antarmuka, lalu peran dicabut dengan alasan. Uji itu membuat akun
`pstaff-*@contoh.id` dan **menghapus kembali** baris `platform_staff`-nya di
akhir, supaya tidak meninggalkan pemegang peran.
