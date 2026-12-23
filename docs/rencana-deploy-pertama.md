# Rencana Deploy Pertama — amanah-Community

**RENCANA — BELUM DIEKSEKUSI. Setiap langkah butuh persetujuan eksplisit pemilik.**

Dokumen ini disusun dari pembacaan pohon `main` pada commit
`59e5b4f7bf7a719791cf491ca5f7bf4e91e89730`. Tidak ada perintah deploy, perintah
`wrangler`, atau migrasi yang dijalankan saat dokumen ini dibuat.

---

## (a) Konfigurasi saat ini — `wrangler.jsonc`

| Kunci | Nilai persis |
| --- | --- |
| `name` | `amanah-community` |
| `main` | `workers/index.js` |
| `compatibility_date` | `2026-12-18` |
| `compatibility_flags` | `["nodejs_compat"]` |
| `assets.directory` | `./public` |
| `assets.binding` | `ASSETS` |
| `assets.not_found_handling` | `single-page-application` |
| `assets.html_handling` | `auto-trailing-slash` |
| `assets.run_worker_first` | `false` |
| `d1_databases[0].binding` | `DB` |
| `d1_databases[0].database_name` | `amanah-community-d1` |
| `d1_databases[0].database_id` | `00000000-0000-0000-0000-000000000000` (**tiruan**) |
| `d1_databases[0].migrations_dir` | `migrations` |
| `triggers.crons` | `["17 3 * * *"]` |

Catatan tambahan: `triggers.crons` menjalankan pembersihan harian baris
`login_attempts` yang sudah lewat masa berlaku. Cron ini aktif sejak deploy
pertama dan tidak bisa "ditunda" setelah Worker terpasang — kalau ingin menunda,
cron harus dihapus dari konfigurasi lebih dulu, dan itu perubahan konfigurasi
yang butuh persetujuan pemilik.

---

## (b) TEMUAN 1 — `database_id` masih tiruan

Nilai persis di `wrangler.jsonc`:

```
"database_id": "00000000-0000-0000-0000-000000000000"
```

Konsekuensi:

- `wrangler deploy` akan **gagal** atau, bila lolos, mengikat binding `DB` ke
  database yang salah/tidak ada. Setiap query aplikasi akan gagal pada request
  pertama yang menyentuh D1.
- Karena itu langkah pertama yang bersifat teknis adalah membuat database D1
  sungguhan (`wrangler d1 create amanah-community-d1`) dan mengganti nilai
  `database_id` dengan id yang dikembalikan perintah itu.
- Penggantian nilai ini adalah **perubahan `wrangler.jsonc`** dan berada di luar
  batas paket dokumen ini: butuh persetujuan pemilik sebelum dieksekusi.

---

## (c) TEMUAN 2 — celah nomor migrasi

- Jumlah berkas migrasi di `migrations/`: **28 berkas**.
- Rentang yang diklaim: `0001`–`0038`.
- Nomor yang **tidak ada**: `0017`, `0022`, `0023`, `0024`, `0025`, `0026`,
  `0027`, `0028`, `0029`, `0033`.
- Nomor terakhir: `0038_pendidikan_arsip_dan_restrict.sql`.

Pernyataan yang mengikat:

- Untuk **instalasi BARU** (kasus deploy pertama ini) celah tersebut **tidak
  berbahaya**: terapkan 28 berkas yang ada secara berurutan, dan skema akhirnya
  utuh.
- Celah itu membuktikan **riwayat migrasi pernah ditulis ulang** (berkas lama
  dihapus/dinomori ulang), bukan bahwa ada migrasi yang hilang dari skema.
- **JANGAN** mencoba melengkapi nomor yang hilang. Berkas baru bernomor `0017`
  atau `0022` akan dijalankan setelah `0038` pada instalasi baru dan bisa
  merusak skema. Nomor berikutnya yang benar untuk migrasi baru adalah `0039`.
- Konsekuensi untuk DB yang **sudah pernah** dimigrasi: `wrangler d1 migrations
  apply` memakai tabel pelacak, jadi celah nomor tidak memicu pengulangan —
  tetapi DB semacam itu tidak ada dalam lingkup deploy pertama.

---

## (d) Urutan langkah deploy pertama

1. **Perbaiki `deploy:preview` lebih dulu** (lihat bagian e). **JANGAN** deploy
   sebelum ini beres.
2. **Buat/verifikasi database D1** `amanah-community-d1`, lalu ganti
   `database_id` tiruan dengan id sungguhan (TEMUAN 1).
3. **Terapkan 28 migrasi yang ada** ke DB remote, berurutan (`0001` → `0038`,
   melewati nomor yang tidak ada). Tidak ada nomor yang dilengkapi.
4. **Seed data awal**: organisasi pertama, user admin pertama, tahun ajaran
   pertama. Belum ada satu pun dari ketiganya di pohon.
5. **`wrangler deploy`** — top-level, **BUKAN** `--env preview`.
6. **Verifikasi pasca-deploy**: health check, login admin, satu halaman.

---

## (e) BAHAYA `deploy:preview`

Skrip di `package.json`:

```
"deploy": "wrangler deploy",
"deploy:preview": "wrangler deploy --env preview",
```

`wrangler.jsonc` **tidak punya bagian `env.*`** sama sekali. Tanpa bagian
`env.preview`, `--env preview` tidak punya konfigurasi untuk dituju dan Wrangler
jatuh ke konfigurasi **top-level** — yaitu **produksi**.

Akibatnya: `npm run deploy:preview` yang terdengar seperti latihan
sesungguhnya akan **men-deploy ke produksi** (Worker, aset `./public`, dan
binding D1 `DB`). **Perintah ini TIDAK BOLEH dijalankan dalam bentuk sekarang.**

Opsi perbaikan (pilih satu, semuanya butuh persetujuan karena menyentuh
konfigurasi):

1. **Tambah bagian `env.preview`** di `wrangler.jsonc` dengan nama Worker,
   aset, dan database D1 terpisah. Paling benar, tetapi menambah resource baru.
2. **Ubah skrip menjadi `wrangler deploy --dry-run`** — hanya memvalidasi
   konfigurasi dan bundel, tidak menyentuh akun sama sekali.
3. **Hapus skrip `deploy:preview`** dari `package.json`, sehingga satu-satunya
   jalan deploy adalah `npm run deploy` yang eksplisit.

---

## (f) Prasyarat yang belum terpenuhi

- **Data awal belum ada**: belum ada organisasi pertama, user admin pertama,
  maupun tahun ajaran pertama. Aplikasi akan ter-deploy dalam keadaan kosong.
- **`0038_pendidikan_arsip_dan_restrict.sql` belum pernah dijalankan pada DB
  nyata.** Ia hanya "hijau" di lingkungan uji lokal.
- **Prasyarat data untuk 0038 belum dijalankan**, yaitu:
  - backup,
  - validasi baris yatim (orphan) pada `class_sessions`,
  - pengecekan duplikat berstatus `ACTIVE`.
  Ketiganya relevan bila DB tujuan sudah berisi data; untuk DB kosong hasilnya
  sepele, tetapi tetap harus dicatat sebagai langkah yang dijalankan, bukan
  dilewati.

---

## (g) Kriteria rollback

- **Rollback Worker**: `wrangler rollback` (kembali ke versi deployment
  sebelumnya) atau deploy ulang commit versi stabil sebelumnya.
- **Backup D1 SEBELUM migrasi**: `wrangler d1 export` (atau setara) ke berkas
  di luar repo. Tanpa berkas ini, rollback kode **tidak** mengembalikan skema.
- **Batas rollback yang jujur**: migrasi SQL bersifat maju saja. Bila `0038`
  mengubah/menghapus kolom, rollback aplikasi tidak membatalkan perubahan
  skema; satu-satunya jalan pulang adalah restore dari backup.

---

## (h) Larangan

- **Deploy produksi tanpa persetujuan eksplisit pemilik.**
- **Menjalankan `deploy:preview` dalam bentuk sekarang** (lihat bagian e).
- **Migrasi ke DB yang datanya dipertahankan tanpa backup lebih dulu.**

---

## Blocker tersisa sebelum deploy bisa dieksekusi

1. `database_id` tiruan di `wrangler.jsonc` (TEMUAN 1) — butuh perubahan berkas
   konfigurasi.
2. `deploy:preview` berbahaya (TEMUAN 2 pada bagian e) — butuh keputusan opsi
   1/2/3.
3. Data awal (organisasi, admin, tahun ajaran) belum ada.
4. Prasyarat data `0038` (backup, baris yatim `class_sessions`, duplikat
   `ACTIVE`) belum dijalankan.
5. `ENVIRONMENT` masih `development` di `vars` — perlu ditinjau sebelum deploy
   produksi.
