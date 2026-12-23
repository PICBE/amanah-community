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

---

# Bagian U1 — Kueri prasyarat 0038 dan rancangan seed instalasi pertama

**RENCANA — BELUM DIEKSEKUSI. Tidak ada kueri di bawah ini yang sudah dijalankan
pada DB mana pun.**

## U1.1 Kueri prasyarat `0038` — siap dieksekusi, belum dijalankan

Dijalankan **sebelum** migrasi `0038`, pada DB tujuan, setelah backup.

**(a) Baris yatim `class_sessions`**

```sql
SELECT COUNT(*) FROM class_sessions cs
  LEFT JOIN classes c ON c.id = cs.class_id
  LEFT JOIN organizations o ON o.id = cs.organization_id
  WHERE c.id IS NULL OR o.id IS NULL;
```

**(b) Duplikat `ACTIVE` pada `class_enrollments`**

```sql
SELECT class_id, student_id, COUNT(*) FROM class_enrollments
  WHERE status = 'ACTIVE' GROUP BY class_id, student_id HAVING COUNT(*) > 1;
```

**(c) Integritas foreign key**

```sql
PRAGMA foreign_key_check;
```

Hasil yang diharapkan: (a) `0`, (b) tanpa baris, (c) tanpa baris. Bila tidak,
migrasi `0038` **ditahan** sampai data dibersihkan.

## U1.2 Rancangan seed — bentuk data yang dibutuhkan

| Tabel | Kolom wajib yang terisi | Catatan skema |
| --- | --- | --- |
| `users` | `id`, `password_hash`, `full_name`, `email` **atau** `phone` | `CHECK (email IS NOT NULL OR phone IS NOT NULL)`; `email` UNIQUE |
| `organizations` | `id`, `code`, `name`, `created_by_user_id` | `code` UNIQUE; `created_by_user_id` **NOT NULL** + FK → `users(id)` |
| `organization_units` | `id`, `organization_id`, `code`, `name`, `institution_type` | `UNIQUE(organization_id, code)`; `institution_type` dibatasi CHECK (16 nilai, lihat U1.6) |
| `memberships` | `id`, `user_id`, `unit_id`, `role_id`, `status` | `UNIQUE(user_id, unit_id, role_id)`; `status` ∈ `ACTIVE/INVITED/SUSPENDED/RESIGNED` |
| `academic_years` | `id`, `organization_id`, `unit_id`, `code`, `starts_on`, `ends_on`, `is_active` | `CHECK (ends_on > starts_on)`; `UNIQUE(organization_id, unit_id, code)` |

`roles` **tidak** di-seed: lihat U1.4.

## U1.3 Urutan seed terkoreksi (menggantikan urutan lama)

```
users → organizations → organization_units → memberships → academic_years
```

**Alasan eksplisit:** `organizations.created_by_user_id` bersifat `NOT NULL` dan
berkunci asing ke `users(id)`, sehingga baris `users` **wajib** ada lebih dulu.
Urutan lama pada instruksi Controller sebelumnya
(`organizations → organization_units → users → memberships → academic_years`)
**tidak dapat dieksekusi** dan **DIBATALKAN** oleh bagian ini.

Alternatif bila pemilik tetap ingin organisasi ditulis lebih dulu: satu
transaksi dengan `PRAGMA defer_foreign_keys = ON`. Itu **tidak** dipilih karena
transaksi tertunda menyembunyikan pelanggaran FK sampai COMMIT dan membuat
kegagalan lebih sulit dibaca.

## U1.4 `roles` — tidak di-seed, sudah dipenuhi migrasi `0001`

Migrasi `0001_sprint1_foundation.sql` sudah menulis baris peran, di antaranya:

- `role_platform_owner` / kode `PLATFORM_OWNER` / scope `PLATFORM` (baris 147),
- `role_unit_owner` / kode `OWNER` / scope `UNIT` (baris 151).

Seed cukup **merujuk** `roles.id` yang sudah ada (`role_unit_owner` untuk admin
unit). Menulis ulang `roles` adalah pekerjaan skema, bukan seed, dan akan
bertabrakan dengan `code UNIQUE`.

## U1.5 Mekanisme: skrip Node idempotent di `scripts/`, BUKAN migrasi

Dipilih **skrip Node idempotent** di `scripts/` karena:

- seed bukan skema: memasukkan data awal ke `migrations/` akan mengotori riwayat
  migrasi dan membuat `schema_migrations` mengklaim sesuatu yang bukan DDL;
- skrip Node bisa memakai `D1DatabaseAdapter` yang sudah ada, bisa mencetak
  ringkasan, dan bisa menolak jalan bila datanya sudah ada;
- nilai yang belum diputuskan pemilik (U1.7) bisa dibaca dari argumen/`env`,
  sesuatu yang tidak mungkin dilakukan berkas `.sql` statis.

Skrip ini **belum dibuat** pada paket ini; batas keras melarang membuat berkas
yang dapat dieksekusi. Nama yang diusulkan: `scripts/seed-instalasi-pertama.mjs`.

## U1.6 Idempotensi

Setiap `INSERT` wajib memakai salah satu pola berikut:

1. `INSERT OR IGNORE INTO ...` mengandalkan kunci unik yang sudah ada
   (`organizations.code`, `UNIQUE(organization_id, code)` pada unit,
   `UNIQUE(user_id, unit_id, role_id)` pada memberships,
   `UNIQUE(organization_id, unit_id, code)` pada academic_years, dan `users.email`);
2. `INSERT ... SELECT ... WHERE NOT EXISTS (SELECT 1 ...)` seperti yang sudah
   dipakai `platformStaffBootstrap.js`.

Konsekuensi yang harus disadari: `INSERT OR IGNORE` **menelan** pelanggaran FK
dan CHECK juga, bukan hanya duplikat. Karena itu skrip harus menutup dengan
verifikasi (U1.7) dan gagal keras bila jumlah baris tidak sesuai harapan.

Menjalankan skrip dua kali **tidak boleh** menambah baris dan **tidak boleh**
mengubah id baris yang sudah ada.

## U1.7 Verifikasi pasca-seed

Membuktikan admin bisa login dan unit aktif:

```sql
-- 1. user admin ada dan aktif
SELECT id, email, is_active FROM users WHERE lower(email) = lower(:ADMIN_EMAIL);
-- harapan: 1 baris, is_active = 1

-- 2. unit aktif di bawah organisasi
SELECT u.id, u.code, u.institution_type, u.is_active, o.code AS org_code
  FROM organization_units u JOIN organizations o ON o.id = u.organization_id
  WHERE o.code = :ORGANISASI_CODE AND u.is_active = 1;
-- harapan: tepat 1 baris untuk unit awal

-- 3. keanggotaan admin memegang peran OWNER yang aktif
SELECT m.id, m.status, r.code AS role_code
  FROM memberships m JOIN roles r ON r.id = m.role_id
  WHERE m.user_id = :ADMIN_USER_ID AND m.unit_id = :UNIT_ID;
-- harapan: 1 baris, status ACTIVE, role_code OWNER

-- 4. tahun ajaran aktif
SELECT code, starts_on, ends_on, is_active FROM academic_years
  WHERE organization_id = :ORG_ID AND is_active = 1;
-- harapan: 1 baris, starts_on < ends_on
```

Login sungguhan baru bisa dibuktikan setelah deploy: `POST` ke rute login dengan
`ADMIN_EMAIL` + kata sandi yang di-set pemilik, lalu satu halaman memakai sesi
itu. Verifikasi SQL di atas hanya membuktikan **prasyarat** login terpenuhi.

## U1.8 Placeholder — wajib diisi pemilik, JANGAN ditebak

| Placeholder | Dipakai untuk | Kolom |
| --- | --- | --- |
| `<ISI-OLEH-PEMILIK: ORGANISASI_NAMA>` | nama lembaga | `organizations.name` |
| `<ISI-OLEH-PEMILIK: ORGANISASI_CODE>` | kode unik lembaga | `organizations.code` |
| `<ISI-OLEH-PEMILIK: ADMIN_EMAIL>` | email admin pertama | `users.email` |
| `<ISI-OLEH-PEMILIK: TAHUN_AJARAN_NAMA>` | label tahun ajaran | `academic_years.name` |
| `<ISI-OLEH-PEMILIK: TAHUN_AJARAN_RENTANG>` | `starts_on`/`ends_on`, format `YYYY-MM-DD` | `academic_years.starts_on`, `.ends_on` |
| `<ISI-OLEH-PEMILIK: UNIT_INSTITUTION_TYPE>` | salah satu dari 16 nilai CHECK (U1.9) | `organization_units.institution_type` |

Tidak ada satu pun nilai tebakan di dokumen ini. Skrip seed harus **menolak
jalan** selama salah satu placeholder masih berbentuk `<ISI-OLEH-PEMILIK: ...>`.

## U1.9 Daftar lengkap `institution_type` (16 nilai, dari `migrations/0001`)

`MASJID`, `MUSHOLA`, `TPQ`, `TPA`, `LPQ_OTHER`,
`MADRASAH_FORMAL_MI`, `MADRASAH_FORMAL_MTS`, `MADRASAH_FORMAL_MA`,
`MADRASAH_DINIYAH_ULA`, `MADRASAH_DINIYAH_WUSTHA`, `MADRASAH_DINIYAH_ULYA`,
`PESANTREN`, `COMMUNITY`, `RT_RW`, `SOCIAL_ORGANIZATION`, `OTHER`.

Jumlah: **16**. Dihitung dari klausa
`CHECK (institution_type IN (...))` di `migrations/0001_sprint1_foundation.sql`.

Asal angka 16 pada tes suite A: `tests/unit/education-schema.test.js:868`
(judul `16 institution_type di organization_units (0001) tersedia & divalidasi
CHECK`) berisi daftar 16 string yang **ditulis ulang di dalam tes**, menyisipkan
satu unit per tipe, lalu meng-assert `COUNT(*) === 16`. Jadi tes itu membuktikan
**keenam belas nilai diterima** oleh CHECK dan nilai di luar daftar ditolak — ia
**tidak** membaca klausa CHECK dan **tidak** membuktikan skema berisi tepat 16
nilai. Menambah nilai ke-17 di migrasi tidak akan membuat tes ini gagal.

## U1.10 Inventaris `scripts/bootstrap-owner.mjs` (baca-saja)

**Sudah ditangani**

- Menjadikan satu akun `users` (yang **sudah ada**) sebagai `PLATFORM_OWNER`.
- `INSERT` ke **`platform_staff`** (baris 92 dan 173 di
  `src/modules/platform/platformStaffBootstrap.js`) dan ke
  **`platform_audit_log`** (baris 96 dan 181), dengan penanda
  `BOOTSTRAP_FIRST_OWNER` dan `granted_by` NULL.
- **Idempotent**: `INSERT ... WHERE NOT EXISTS (SELECT 1 FROM platform_staff
  WHERE role_code = 'PLATFORM_OWNER')`; bila sudah ada `PLATFORM_OWNER` siapa
  pun, skrip menolak jalan dan tidak menulis apa pun.
- Pengaman: menolak bila `HEFESTO_TARGET_ENV` bukan `production`, menolak dari
  pipeline CI, meminta email diketik ulang, dan tidak pernah membaca/mencetak
  kata sandi.

**Belum ditangani (di luar cakupannya)**

- Membuat baris `users` — skrip hanya `SELECT` user lewat email; bila email
  belum ada, tidak ada yang dibuat.
- `organizations` — tidak disentuh sama sekali.
- `organization_units` — tidak disentuh.
- `memberships` — tidak disentuh; jadi admin unit belum memegang peran `OWNER`.
- `academic_years` — tidak disentuh.

**Pembagian kerja yang disarankan:** `bootstrap-owner.mjs` tetap menjadi satu-
satunya jalan membuat `PLATFORM_OWNER`; skrip seed baru hanya mengurus
`users` (bukan platform staff) → `organizations` → `organization_units` →
`memberships` → `academic_years`.

## U1.11 Tiga tingkat lingkungan — rencana, belum dieksekusi

**RENCANA. Tidak satu pun perintah `wrangler` di bagian ini sudah dijalankan, dan
tidak ada perubahan `wrangler.jsonc`/`package.json` yang dilakukan pada paket ini.**

### (a) Tabel tiga tingkat

| | TINGKAT 1 — lokal | TINGKAT 2 — staging | TINGKAT 3 — produksi |
| --- | --- | --- | --- |
| Alat | `wrangler d1 migrations apply --local`, `wrangler dev` | `env.staging` + D1 terpisah di akun Cloudflare | konfigurasi top-level `wrangler.jsonc` |
| Butuh kredensial Cloudflare | **Tidak** | **Ya** (`wrangler login` milik pemilik) | **Ya** |
| Butuh data nyata dari pemilik | **Tidak** (placeholder boleh fiktif) | **Ya** — 6 placeholder U1.8 harus terisi | **Ya** |
| Biaya | **Rp0** (hanya CPU perangkat) | Kuota gratis Cloudflare; **dapat berubah — wajib diverifikasi pemilik** | Kuota produksi + risiko reputasi |
| Risiko | Nol: state bisa dihapus kapan saja | Sedang: menyentuh akun nyata, D1 kedua, data uji | Tinggi: data nyata, tidak ada jalan kembali tanpa backup |

### (b) TINGKAT 1 — lokal, tanpa akun

Perintah, berurutan:

```bash
npx wrangler d1 migrations apply <nama-db> --local
npx wrangler dev
```

- **Lokasi state:** `.wrangler/state`. Boleh dihapus untuk mengulang dari nol.
  **JANGAN di-commit** (sudah seharusnya masuk `.gitignore`; verifikasi sebelum
  menjalankan).
- **Yang dibuktikan:**
  1. 28 berkas migrasi (`migrations/0001` … `0038`, dengan celah nomor yang
     dijelaskan bagian c) berjalan **berurutan tanpa gagal**;
  2. skrip seed idempotent: dijalankan dua kali, jumlah baris tidak bertambah;
  3. `PRAGMA foreign_key_check` **kosong** setelah migrasi + seed;
  4. login admin berhasil dan unit aktif tampil.
- **Tingkat 1 TIDAK membutuhkan kredensial Cloudflare dan TIDAK membutuhkan
  keputusan pemilik tentang data nyata.** Nilai `ADMIN_EMAIL` boleh memakai
  alamat fiktif khusus uji.

### (c) TINGKAT 2 — staging, akun nyata, data uji

Prasyarat dan perubahan yang dibutuhkan (belum dikerjakan):

1. Blok `env.staging` di `wrangler.jsonc` dengan **`d1_databases` binding sendiri**
   dan `database_id` **terpisah** yang dibuat lewat `wrangler d1 create`.
2. `env.staging.vars.ENVIRONMENT = "staging"`.

Perintah:

```bash
npx wrangler d1 migrations apply <db-staging> --remote --env staging
npx wrangler deploy --env staging
```

- **Konsekuensi:** dua database D1 di akun Cloudflare (staging + produksi).
- **Kuota Cloudflare dapat berubah** dan harus **diverifikasi pemilik** sebelum
  eksekusi. Dokumen ini tidak menjanjikan angka kuota apa pun.
- **`deploy:preview`:** setelah `env.staging` benar-benar ada, skrip
  `package.json` dapat dikembalikan menjadi `"wrangler deploy --env staging"`.
  Perubahan itu **butuh paket tersendiri, bukan sekarang**; pada keadaan sekarang
  `deploy:preview` tetap `"wrangler deploy --dry-run"`.

### (d) TINGKAT 3 — produksi

Hanya dijalankan **setelah tingkat 1 dan tingkat 2 lulus**. Syarat mutlak:

- **persetujuan eksplisit pemilik** untuk setiap eksekusi;
- **backup D1 sebelum migrasi** (`wrangler d1 export` atau setara), beserta cara
  memulihkannya;
- **kriteria rollback** (lihat bagian g): bila `foreign_key_check` tidak kosong
  atau login admin gagal, hentikan dan pulihkan dari backup, jangan lanjut.

### (e) Autentikasi

`wrangler login` dijalankan **oleh pemilik di mesinnya sendiri**. Agent **tidak
menerima, menampilkan, atau menyimpan token/secret** dalam bentuk apa pun. Bila
sebuah perintah meminta login atau menyinggung kredensial: **BERHENTI** dan
laporkan ke pemilik; jangan mengulang perintah itu.

### (f) Gerbang

Setiap tingkat memerlukan **persetujuan eksplisit** sebelum dieksekusi. Tidak ada
tingkat yang boleh dijalankan sebagai lanjutan otomatis dari tingkat sebelumnya.
Lulusnya tingkat 1 **bukan** izin untuk menjalankan tingkat 2.

---

## U1.12 Koreksi penamaan tingkatan — devnet / live testnet / mainnet

Bagian ini **menggantikan penamaan** pada U1.11. Isi teknisnya tidak berubah;
hanya nama tingkatnya yang disesuaikan dengan istilah resmi proyek.

### (a) Penamaan resmi dan pemetaan teknis

| Nama resmi | Istilah teknis | Alat |
| --- | --- | --- |
| **devnet** | lokal | `wrangler dev` + D1 `--local` (`.wrangler/state`) |
| **live testnet** | staging publik | blok `env.staging` + D1 terpisah, `--remote` |
| **mainnet** | produksi | konfigurasi top-level `wrangler.jsonc` |

Istilah "TINGKAT 1/2/3" pada U1.11 tetap berlaku sebagai nomor urut; nama
resminya mengikuti tabel di atas.

### (b) VPS — DITOLAK

Kode ini spesifik Workers dan tidak dapat dipindah ke VPS tanpa penulisan ulang:

- `D1DatabaseAdapter` (pengganti D1 di VPS butuh shim sendiri);
- binding `ASSETS` (penyaji aset statis harus diganti);
- `triggers.crons` (penjadwal harus diganti proses cron terpisah);
- `workers/index.js` (entry `fetch`/`scheduled`, bukan server Node biasa).

Porting berarti: shim D1, penyaji aset, pengganti cron, **dan** runtime kedua yang
harus diuji terpisah. Manfaatnya **nol** karena Cloudflare sudah memberi URL
staging publik gratis. VPS juga menambah biaya dan permukaan serangan yang tidak
perlu.

### (c) Sandbox — `wrangler versions upload --preview-alias`

`wrangler versions upload --preview-alias` memberi URL per-versi, **tetapi
berbagi binding yang sama** (termasuk D1) kecuali di-override. Karena itu ia
**tidak** dipakai sebagai pengganti isolasi data: `env.staging` dengan D1
terpisah tetap yang dipilih untuk isolasi data yang sebenarnya. `--preview-alias`
hanya berguna untuk pratinjau UI cepat, bukan pengujian yang menyentuh data.

### (d) `wrangler dev --remote` — tingkat antara

`wrangler dev --remote` menjalankan kode di edge Cloudflare dengan **binding
nyata** (D1 sungguhan) tanpa deploy permanen. Berguna untuk memastikan perilaku
yang hanya muncul di runtime Cloudflare. **Peringatan:** karena binding-nya nyata,
perintah ini dapat menulis ke D1 sungguhan. Karena itu ia diperlakukan setara
live testnet, bukan setara devnet: butuh persetujuan dan hanya boleh menunjuk D1
staging.

### (e) Tiga batasan live testnet

1. **Kuota bersama satu akun.** Kuota Cloudflare berlaku untuk **satu akun** dan
   dipakai bersama oleh devnet `--remote`, live testnet, dan mainnet — **bukan
   jatah per komunitas**. Rujukan: *blueprint v2.1 §3 (Visi dan Model Platform) —
   dokumen eksternal, tidak berada di repo*. Angka kuota konkret **tidak**
   dicantumkan di sini karena harus diverifikasi pemilik dari dasbor Cloudflare
   sebelum eksekusi.
2. **Live testnet tidak boleh memuat data nyata.** Hanya data sintetis. Alasannya
   konkret: aplikasi ini mengelola **data anak** (santri, wali, absensi, nilai)
   dan **kas komunitas**. Mengunggah data nyata ke URL publik untuk keperluan uji
   adalah pelanggaran privasi, bukan sekadar risiko teknis.
3. **URL `*.workers.dev` bersifat publik.** Siapa pun yang mengetahui URL dapat
   membukanya. Bila tidak boleh ditemukan: gerbangi dengan **Cloudflare Access**,
   atau **matikan** deployment setelah pengujian selesai.

### (f) Gerbang per tingkat

| Tingkat | Syarat untuk menjalankan |
| --- | --- |
| devnet | persetujuan pemilik |
| live testnet | persetujuan **terpisah** + `wrangler login` dijalankan **pemilik sendiri** |
| mainnet | **hanya setelah devnet dan live testnet lulus**, ditambah persetujuan eksplisit, backup D1, dan kriteria rollback bagian (g) |

Agent tidak menerima, menampilkan, atau menyimpan token/secret. Bila sebuah
perintah meminta login: **BERHENTI** dan laporkan.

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
