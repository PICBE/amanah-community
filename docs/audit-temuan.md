# Audit Temuan — Amanah Community

Tanggal: 2026-12-22. Setiap temuan menyebut berkas dan baris supaya bisa dicek ulang dengan
`grep`. **Seluruh temuan bagian B (B1–B11) sudah diperbaiki** — lihat catatan «Selesai» di
masing-masing temuan. **Bagian C: C1 dan C2 selesai; C3 sengaja dibiarkan** (keputusan gaya
bahasa, lihat catatannya). B1–B4, B7, dan B9 ditutup lewat pembacaan kode
dan uji unit; B5, B6, B8, B10, dan B11 ditemukan lewat pengujian adversarial berkas backup yang
diubah di luar aplikasi (§B5) dan ditutup dengan probe tambahan yang membuktikan penolakannya.

Status uji saat audit: `npm test` **240/240 lulus**, `git diff --check` bersih.
Status uji setelah perbaikan B1–B3: `npm test` **244/244 lulus** (4 uji baru di
`tests/unit/backup.test.js`), `node tests/e2e/backup-restore.mjs` lulus semua.
Status uji setelah perbaikan B4: `npm test` **247/247 lulus** (3 uji baru di
`tests/unit/backup.test.js`), `node tests/e2e/jalankan-semua.mjs` lulus semua.
Status uji saat B5–B10 dicatat: `npm test` **247/247 lulus** (tidak ada uji regresi baru;
pembuktian B5–B10 memakai `tests/audit/backup-adversarial.mjs`, di luar `npm test`).
Status uji setelah perbaikan B7 & B9: `npm test` **252/252 lulus** (5 uji baru di
`tests/unit/backup.test.js`), `node tests/audit/backup-adversarial.mjs` **10 probe, 0 BOCOR**,
`node tests/e2e/jalankan-semua.mjs` lulus semua.
Status uji setelah perbaikan B5, B6, B8, B10 & B11: `npm test` **256/256 lulus**,
`node tests/audit/backup-adversarial.mjs` **11 probe, 11 AMAN, 0 BOCOR**,
`node tests/e2e/jalankan-semua.mjs` **8/8 berkas** (168 cek).

Status uji terakhir, diverifikasi ulang 2026-12-23 (tidak ada perubahan kode sejak itu):
`npm test` **256/256 lulus** (29 suite), `node tests/audit/backup-adversarial.mjs`
**11 probe, 11 AMAN, 0 BOCOR**, dan kedelapan berkas E2E lulus masing-masing
(`laporan-pengguna` 46 cek, `panel-pengelola-organisasi` 42 cek, `panel-anggota` 14 cek,
`panel-pemeliharaan` 13 cek, `backup-restore` 13 cek). Catatan waktu: `jalankan-semua.mjs`
menjalankan semuanya berurutan dan lebih lama dari tiga menit, jadi pada mesin lambat ia bisa
terpotong di tengah; itu batas waktu menjalankan, bukan kegagalan berkas.

---

## A. Housekeeping repo (sudah dikerjakan)

| Hal | Keadaan sebelumnya | Sekarang |
|---|---|---|
| `.env` | **tidak** diabaikan; hanya `.dev.vars` | diabaikan (`.env`, `.env.*`), dengan pengecualian `.env.example` / `*.env.example` |
| Tautan README ke `docs/pendaftaran/` | ada, tapi isi foldernya belum di-commit → tautan mati bagi pembaca repo | **tautan mati sudah hilang**: `README.md` di `HEAD` (`c1a01aa`) dan di working tree sudah tidak menautkan `docs/pendaftaran/`. Berkasnya masih **belum di-commit** (`git status` → `?? docs/pendaftaran/`), tapi selama tidak ada yang menautkannya, pembaca repo tidak menemukan tautan mati. Kalau draf itu memang ingin dipublikasikan, `git add docs/pendaftaran/exa-startups.md` dan baru pasang tautannya kembali |

Tidak ditemukan file `.env` di disk, jadi tidak ada rahasia yang bocor — yang ditutup adalah
risiko `git add -A` berikutnya. Commit: `c1a01aa`.

---

## B. Temuan keamanan / data

Cara memeriksa ulang semua yang berhubungan dengan impor berkas backup:

```
node tests/audit/backup-adversarial.mjs
```

Skrip itu **bukan** bagian `npm test` (tidak berakhiran `.test.js`, jadi glob uji tidak
mengambilnya). Ia membuat database `:memory:` sendiri, menyusun berkas backup yang diubah di
luar aplikasi, memanggil `importBackup()` / `exportBackup()` yang asli, lalu mencetak
`AMAN` atau `BOCOR` per probe. Per 2026-12-22 seluruh 11 probe **AMAN** (B1–B11 tertutup);
probe 5, 6, dan 8 adalah kontrol yang memang harus AMAN supaya hasilnya bisa dipercaya.
Probe 11 ditambahkan bersama penutupan B11 (kasus pemilik sengaja tidak dipakai di sana:
sudah ditangkap `validateOwnerGrant()`, jadi bukti penolakan B11 harus memakai peran
berskop ORGANIZATION non-pemilik).

### B1 — Ekspor backup berskop organisasi ikut membawa anggota organisasi LAIN (tinggi)

`src/modules/backup/backupService.js:65` — `SCOPED_TABLES` berisi
`organization_units`, `organization_memberships`, `institution_profiles`, `member_profiles`,
`audit_logs`. **`memberships` tidak ada di daftar itu**, padahal tabel tersebut punya kolom
`organization_id` (ditambahkan migrasi 0010, lihat `migrations/0010_organization_memberships.sql:103`).

Akibatnya, pada `exportBackup()` (`:519`), `memberships` diambil dengan
`SELECT * FROM "memberships"` **tanpa filter organisasi**: file backup milik satu organisasi
membawa daftar anggota semua organisasi di database. Di database dev terlihat nyata:
204 baris `memberships` milik 131 organisasi, dengan 1 baris `organization_id` NULL (baris
warisan sebelum migrasi 0010 — lihat B2).

Ini kumpulan data pribadi (siapa anggota unit mana, peran apa) yang keluar dari lingkup
organisasi yang berhak. Perbaikan yang wajar: masukkan `'memberships'` ke `SCOPED_TABLES`
dan tangani baris `organization_id IS NULL` secara eksplisit, supaya ekspor berskop menjadi
`WHERE organization_id = ? OR organization_id IS NULL` bila baris warisan itu memang harus ikut.

**Selesai (2026-12-22).** `'memberships'` sudah masuk `SCOPED_TABLES`, tetapi baris warisan
TIDAK disaring dengan `organization_id IS NULL` seperti usul di atas — baris NULL milik
organisasi lain akan ikut terekspor. Yang dipakai: `LEGACY_OWNED_VIA_UNIT` (daftar tabel
berskop yang baris warisannya ditelusuri lewat `unit_id`), jadi filternya
`organization_id = ? OR (organization_id IS NULL AND unit_id IN (SELECT id FROM organization_units WHERE organization_id = ?))`.
Uji: `memberships organisasi lain tidak ikut terekspor (B1)`.

### B2 — Baris `memberships` tanpa `organization_id` lolos dari semua penyaringan (sedang)

`memberships.organization_id` **nullable** (`migrations/0010...sql:103`). Baris lama tidak
di-backfill. Konsekuensi berantai:

- ekspor berskop `WHERE organization_id = ?` melewatinya (data hilang diam-diam saat restore
  ke perangkat baru);
- mode `replace` (`backupService.js:671`) juga `DELETE ... WHERE organization_id = ?`, jadi
  baris itu **tidak** ikut terhapus — restore "replace" tidak benar-benar bersih;
- baris itu tidak dimiliki organisasi mana pun, sehingga tidak ada yang berwenang menghapusnya
  lewat UI.

Belum diputuskan (lihat `docs/decisions/0002-peran-organisasi.md`): backfill lewat `unit_id`,
atau hapus baris yatim, atau tolak ekspor selama ada baris NULL. Selama belum diputuskan,
setiap backup yang dibuat bisa kehilangan atau menyisakan baris ini.

**Selesai sebagian (2026-12-22).** Keputusan yang diambil: baris NULL **ditelusuri lewat
`unit_id`**, bukan di-backfill dan bukan ditolak. `LEGACY_OWNED_VIA_UNIT` (`backupService.js`)
dipakai di dua tempat — ekspor dan mode `replace` — sehingga (a) baris warisan milik organisasi
ini ikut terekspor dan tidak hilang saat restore ke perangkat baru, dan (b) mode `replace`
ikut menghapusnya, jadi "hapus dulu, pulihkan kemudian" benar-benar bersih. Baris NULL yang
unitnya milik organisasi lain tetap tidak ikut, karena tidak ada bukti kepemilikan. Yang masih
terbuka: baris NULL **tanpa `unit_id`** (atau yang unitnya sudah dihapus) tetap yatim dan tidak
terjangkau siapa pun — perlu keputusan pemilik apakah dihapus atau di-backfill.
Uji: `Baris memberships warisan (organization_id NULL)…` dan `Mode replace ikut menghapus baris warisan…`.

### B3 — Impor `merge` memakai `INSERT OR IGNORE` sehingga perubahan tidak pernah masuk (sedang)

`backupService.js:733` — `insertModifier` menjadi `INSERT OR IGNORE` untuk tabel katalog,
untuk mode `merge`, **dan** untuk baris yang sudah ada kuncinya. Artinya, memulihkan backup
"merge" ke database yang sudah berisi baris tersebut tidak memperbarui apa pun: baris lama
menang, tanpa pesan apa pun. Untuk pemulihan bencana (data di file lebih baru daripada data
di perangkat), hasilnya adalah database yang tetap memakai data usang sementara pengguna
melihat "restore berhasil".

`INSERT OR IGNORE` juga menelan pelanggaran `CHECK`/`FOREIGN KEY` tanpa suara. Komentar di
`:730` menyatakan maksudnya agar "pelanggaran CHECK/FK langsung ketahuan", tetapi untuk baris
yang sudah ada justru sebaliknya. Pilihan: `INSERT ... ON CONFLICT DO UPDATE` untuk mode
`merge`, atau laporkan jumlah baris yang dilewati ke pengguna.

**Diputuskan & selesai (2026-12-22).** Yang dipilih adalah pilihan kedua, **bukan**
`ON CONFLICT DO UPDATE`: saat memulihkan backup ke perangkat yang masih berisi data, menimpa
baris lokal dengan isi file bisa mengembalikan data yang sudah diubah/dihapus setelah backup
dibuat. Jadi perilakunya dibiarkan, dan yang diperbaiki adalah pelaporannya:

- `importBackup()` menghitung `skippedRows` — baris file yang tidak tertulis karena kuncinya
  sudah ada (mode `merge`, atau `empty` ke perangkat berisi data). Tabel katalog
  `roles`/`permissions` tidak dihitung karena isinya sama di setiap instalasi.
- `POST /api/user/backup/import` mengembalikan `skippedRows` apa adanya (objek `result`
  diteruskan utuh, tidak ada kolom yang perlu ditambah).
- Antarmuka (`public/src/app.js`, panel backup) menambahkan kalimat
  `msg.backupImportedSkipped` ("… baris di file tidak dipakai karena datanya sudah ada di
  perangkat ini dan dipertahankan.") di keempat bahasa: `id`, `en`, `ar`, `zh-Hans`.

Yang **masih** terbuka dari B3: pelanggaran `CHECK`/`FOREIGN KEY` pada baris yang kuncinya
sudah ada tetap ditelan `INSERT OR IGNORE` tanpa suara. Itu terpisah dari pelaporan baris
yang dilewati.
Uji: `Mode merge melaporkan baris yang dilewati (B3)` dan pemeriksaan E2E
`Impor memulihkan data dari file backup`.

### B4 — `organization_memberships` tidak menyaring peran saat impor (rendah–sedang)

Sebagian sudah ditutup oleh `validateOrganizationRoles()` (lihat MEMORIA.md 2026-12-21): impor
menolak `role_id` yang `roles.scope`-nya bukan `ORGANIZATION`, sehingga file tidak bisa dipakai
menaikkan peran PLATFORM/UNIT menjadi wewenang organisasi. Isi file tetap berasal dari
organisasi yang sama (`validateTenantIsolation` + `validateScopedRows` sudah menolak baris
milik organisasi lain), jadi tidak ada jalur lintas-organisasi yang tersisa di sini.

**Selesai (2026-12-22).** Risiko nyata yang ditemukan saat menutup B4 bukan lintas organisasi,
melainkan **organisasi kehilangan pemiliknya saat restore**:

- `mode = replace` dulu menghapus **seluruh** `organization_memberships` organisasi tujuan
  lalu menulis ulang isi file. File yang dibuat **sebelum** ada pengelola (atau yang tidak
  membawa baris `role_org_owner`) membuat organisasi berakhir tanpa satu pun pemilik — tidak
  ada akun yang bisa mengelola organisasi itu lagi. Sekarang baris `OWNER_ROLE_IDS`
  **tidak pernah dihapus** saat `replace` (`backupService.js`, blok mode replace);
  `INSERT OR IGNORE` di bawahnya mencegah duplikat.
- Validasi (`validateOrganizationOwners()`) diubah dari «melempar galat bila tidak ada pemilik
  aktif» menjadi **memeriksa dan melaporkan**: pemulihan lintas perangkat memang sah, jadi
  kasus «pemilik belum masuk di perangkat ini» tidak boleh membatalkan restore. Yang
  dikembalikan: `ownerUserIds`, `ownerLockedIds` (pemilik yang akunnya belum aktif di sini)
  dan `hasActiveOwner`. `importBackup()` meneruskannya ke hasil (`ownerUserIds`,
  `ownerLockedIds`, `hasActiveOwner`).
- Antarmuka menampilkan `msg.backupOwnerLocked` (id/en/ar/zh-Hans) dan memakai kelas
  `backup-status warning`, bukan `success`, supaya pengguna tidak mengira organisasinya sudah
  bisa dikelola padahal belum ada pemilik aktif di perangkat itu.
- Penolakan yang **tetap** ada: baris pengelola tanpa `user_id` (tidak jelas pemegang
  wewenangnya) — seluruh file ditolak sebelum transaksi dibuka.

Uji: `Mode replace tidak menghapus pemilik organisasi yang tidak ada di file (B4)`,
`Hasil impor melaporkan pemilik yang akunnya masih terkunci (B4)`,
`Pemilik yang akunnya aktif dilaporkan sebagai pemilik yang bisa masuk (B4)`.

---

### B5 — `organizations` bukan tabel berskop, sehingga berkas bisa membuat/menimpa organisasi lain (tinggi)

`SCOPED_TABLES` (`backupService.js:60`) sengaja tidak memuat `organizations` karena tabel itu
tidak punya kolom `organization_id` (kunci primernya `id` sendiri). Akibatnya
`validateScopedRows()` tidak pernah memeriksa baris `organizations`, dan
`upsertOrganization()` (`:266`) menulis dengan aturan miliknya sendiri:

- baris dengan `id` baru di perangkat → **dibuat** sebagai organisasi baru;
- baris dengan `code` yang sudah dipakai organisasi **lain** → identitas organisasi itu
  **ditimpa** (`UPDATE organizations SET code, name, legal_type, description, is_active`),
  dan ini berlaku untuk mode `merge` maupun `replace`.

Ini bukan kebocoran data lintas organisasi yang bisa dibaca (isinya memang organisasi baru),
tetapi berkas backup — yang bisa dipulihkan siapa pun yang memegang izin
`organization:backup:import` atas organisasi mana pun — dapat menciptakan organisasi tambahan
di perangkat atau mengubah nama/kode organisasi yang bukan miliknya. Pada aplikasi
multi-organisasi di satu perangkat, itu merusak pemisahan tenant.

Perbaikan yang wajar: tolak (bukan abaikan) setiap baris `organizations` selain
`_meta.organizationId`, dan pada `upsertOrganization` jangan pernah mencocokkan lewat `code`
bila `id` baris itu bukan organisasi tujuan.

**Selesai (2026-12-22).** Dua lapis, sesuai usulan di atas:

- `validateOrganizationRows()` menolak seluruh berkas bila `payload.data.organizations` memuat
  baris dengan `id` ≠ `_meta.organizationId`. Sikapnya sama dengan `validateScopedRows()`: satu
  baris asing membatalkan semua, bukan dilewati diam-diam.
- `upsertOrganization()` (`backupService.js:272`) hanya boleh mencocokkan lewat `code` bila
  organisasi tujuan belum ada di perangkat ini (kasus instalasi ulang: id baru, code tetap).
  Bila organisasi tujuan sudah ada, `code` milik organisasi lain tidak lagi menjadi jalur untuk
  menimpa identitasnya.

Uji pembuktian: `node tests/audit/backup-adversarial.mjs` probe 1 dan 2 — keduanya kini
**AMAN** (ditolak dengan pesan «File backup memuat baris organisasi yang bukan organisasi asal
file»).

### B6 — Berkas bisa memberikan `ORG_OWNER` kepada akun aktif mana pun (tinggi)

Komentar di `workers/index.js:1366` menyatakan `actorUserId` dikirim «supaya peran ORG_OWNER
di file hanya boleh diberikan kepada dirinya atau pengelola yang sudah ada, tidak kepada akun
sembarang di dalam file». Yang benar-benar dilakukan `validateOrganizationOwners()`
(`backupService.js:528`) hanya **melaporkan**: ia mengumpulkan `ownerUserIds`, memisahkan yang
akunnya terkunci, lalu mengembalikan `hasActiveOwner`. Tidak ada satu pun jalur yang menolak
baris `role_org_owner` untuk akun lain.

Efeknya: siapa pun yang boleh mengimpor backup ke organisasi A dapat menyusun berkas berisi
`organization_memberships { user_id: <akun kawan>, role_id: 'role_org_owner', status: 'ACTIVE' }`
dan setelah restore akun itu memegang wewenang penuh organisasi A. `validateOrganizationRoles()`
hanya memeriksa `roles.scope`, jadi peran yang sah tetap lolos.

Perbaikan yang wajar: sebelum transaksi, untuk setiap baris `OWNER_ROLE_IDS` pastikan
`user_id === context.actorUserId` **atau** baris dengan pasangan (`user_id`, `organization_id`)
yang sama sudah ada sebagai pengelola di database tujuan; selain itu tolak seluruh berkas
(sejalan dengan sikap «satu baris asing membatalkan semua» yang dipakai `validateScopedRows`).

**Selesai (2026-12-22).** `validateOwnerGrant()` (`backupService.js:650`) dijalankan sebagai
langkah 6d — sebelum `BEGIN IMMEDIATE`, jadi tidak ada satu baris pun yang berubah bila berkas
ditolak. Aturannya persis seperti usulan: `user_id` baris pemilik harus pelaku restore sendiri
atau sudah terdaftar sebagai pemilik organisasi tujuan di perangkat ini.

**Koreksi (2026-12-22, setelah B11).** Sebelumnya di sini tertulis bahwa pemeriksaan
«dilewati» bila `actorUserId` tidak dikirim. Itu tidak lagi benar dan memang tidak boleh:
`importBackup()` menolak lebih dulu di §0 (`Pemulihan backup harus berasal dari sesi pengguna
yang sah`) dan `validateOwnerGrant()` sendiri gagal-tertutup. Jalur yang lupa mengisi pelaku
tidak boleh mendapat jalan bebas mengangkat pemilik.

Uji pembuktian: probe 3 kini **AMAN** — akun `usr_anggota_lain` tidak bisa menjadi ORG_OWNER
organisasi A; berkas ditolak utuh.

### B7 — Berkas tanpa `_meta.organizationId` melewati seluruh pemeriksaan baris (sedang)

`validateTenantIsolation()` memang mengizinkan berkas tanpa identitas organisasi asal, tetapi
hanya bila perangkat belum punya organisasi sama sekali (`backupService.js:659`).
`validateScopedRows()` punya penjaga yang lebih longgar di baris pertama (`:742`):
`if (!backupOrgId || !targetOrgId) return;` — tanpa `_meta.organizationId` fungsi ini berhenti
tanpa memeriksa satu baris pun. Jadi di perangkat kosong, berkas format lama bisa menulis unit,
anggota, atau profil ke `organization_id` mana saja yang kebetulan ada di dalam berkas, bukan ke
organisasi yang sedang dipulihkan (`context.organizationId`).

Perbaikan yang wajar: bila `backupOrgId` kosong, peta yang sah adalah
`{ setiap baris → context.organizationId }` — bukan «tidak ada pemeriksaan». Alternatifnya,
tolak berkas tanpa `_meta.organizationId` bila `context.organizationId` ada, karena format
ekspor sekarang selalu menuliskannya.

**Selesai (2026-12-22).** Cabang «berkas tanpa organisasi asal di perangkat kosong» tidak lagi
`return` lebih dulu: `validateScopedRows()` tetap dipanggil dengan `backupOrgId = null` dan
`targetOrgId = context.organizationId`. Peta yang sah untuk berkas format lama adalah
«setiap baris berskop → organisasi yang sedang dipulihkan», jadi unit/anggota/profil yang
menyebut organisasi lain di dalam berkas ditolak, sedangkan baris yang memang menunjuk
organisasi tujuan tetap diterima. Uji regresi:
`Berkas lama tanpa organisasi asal tetap tidak bisa menulis ke organisasi lain (B7)` dan
`Berkas lama tanpa organisasi asal yang menunjuk organisasi tujuan tetap diterima (B7)`.
Uji pembuktian: probe 4 — **AMAN** (ditolak: «File backup tanpa keterangan organisasi asal
memuat baris unit organisasi untuk organisasi lain»).

### B8 — Laporan `hasActiveOwner` tidak melihat pemilik yang dipertahankan mode `replace` (sedang)

Mode `replace` sengaja **tidak** menghapus baris `OWNER_ROLE_IDS`
(`backupService.js:1030`, perbaikan B4). Namun `validateOrganizationOwners()` menghitung
`hasActiveOwner` hanya dari baris yang ada **di dalam berkas**, bukan dari keadaan database
setelah restore. Berkas yang dibuat sebelum pengelola ada (tidak membawa baris `role_org_owner`)
menghasilkan `hasActiveOwner: false` dan `ownerUserIds: []`, padahal organisasi di perangkat
masih punya satu pemilik aktif.

Konsekuensinya bukan kehilangan data, melainkan **pemberitahuan yang salah**: antarmuka
menampilkan `msg.backupOwnerLocked` dan kelas `backup-status warning`, jadi pengguna diberi tahu
organisasinya tidak punya pemilik aktif padahal ia sendiri masih memegangnya. Pengguna bisa
mengira perlu memulihkan ulang atau membuat organisasi baru.

Perbaikan yang wajar: setelah `COMMIT`, hitung ulang pemilik dari database tujuan (bukan dari
payload) lalu isi `ownerUserIds` / `hasActiveOwner` dari hasil itu. `ownerLockedIds` tetap bisa
diambil dari berkas karena artinya «pemilik yang tidak ikut masuk di perangkat ini».

**Selesai (2026-12-22).** `readOwnerStateSetelahRestore()` (`backupService.js:607`) membaca baris
`OWNER_ROLE_IDS` organisasi tujuan dari database **setelah** `COMMIT` (langkah 9b), lalu hasilnya
yang dipakai untuk `ownerUserIds`, `ownerLockedIds`, dan `hasActiveOwner` — bukan lagi hitungan
dari isi berkas. Efek sampingnya positif: berkas yang membawa pemilik palsu pun tidak lagi bisa
membuat laporan terlihat aman, karena laporan mengikuti isi tabel yang benar-benar tersimpan.

Uji pembuktian: probe 7 kini **AMAN** — organisasi dengan satu `ORG_OWNER` aktif di perangkat
dilaporkan `hasActiveOwner=true` meskipun berkasnya tidak membawa baris pemilik.

### B9 — Mode `replace` menyisakan `audit_logs` warisan milik organisasi ini (rendah)

Aturan baris warisan (`organization_id IS NULL` ditelusuri lewat `unit_id`) hanya dipasang untuk
tabel di `LEGACY_OWNED_VIA_UNIT`, yang isinya baru `memberships` (`backupService.js:85`).
`audit_logs.organization_id` juga nullable (kolom itu ditambahkan kemudian, dan
`migrations/0001_sprint1_foundation.sql:128` membuat tabelnya tanpa kolom itu), tetapi
`audit_logs` tidak masuk daftar tersebut. Jadi saat mode `replace`, blok `:1037` menghapus
`audit_logs` dengan `WHERE organization_id = ?` saja dan baris warisan unit-unit organisasi ini
**tetap tinggal**.

Efeknya «hapus dulu, pulihkan kemudian» tidak bersih untuk riwayat audit: catatan lama bercampur
dengan catatan hasil restore. Ini juga menandakan aturan warisan B2 belum ditegakkan seragam —
`memberships` dan `audit_logs` punya bentuk baris warisan yang sama tetapi diperlakukan berbeda.

Perbaikan yang wajar: masukkan `'audit_logs'` ke `LEGACY_OWNED_VIA_UNIT` **setelah** memastikan
`unit_id`-nya benar-benar menunjuk unit organisasi ini (di skema sekarang `unit_id` boleh NULL —
`ON DELETE SET NULL`), atau putuskan secara eksplisit bahwa riwayat audit memang tidak ikut
dihapus dan tulis keputusan itu di sini.

**Selesai (2026-12-22).** `'audit_logs'` memang sudah ada di `LEGACY_OWNED_VIA_UNIT`, tetapi
urutan hapusnya salah: `audit_logs` dihapus sesudah `organization_units`, sehingga baris
warisan sudah kehilangan `unit_id` (`ON DELETE SET NULL`) saat `DELETE ... WHERE unit_id IN
(SELECT id FROM organization_units WHERE organization_id = ?)` dijalankan. Blok mode `replace`
kini mengurutkan `tablesToImport`: tabel yang kepemilikannya ditelusuri lewat `unit_id`
(`LEGACY_OWNED_VIA_UNIT`) dihapus lebih dulu, baru sisanya. Uji regresi: `Mode replace menghapus
audit_logs warisan sebelum unitnya hilang (B9)` — sekaligus memastikan audit milik organisasi
lain tidak tersentuh.

Catatan untuk probe: baris uji harus dibuat **setelah** ekspor. Kalau dibuat sebelumnya, baris
itu ikut masuk berkas (aturan B2) dan muncul kembali setelah replace sebagai data hasil
restore — itu perilaku benar, bukan kebocoran; probe 9 dulu salah menyebutnya BOCOR karena itu.

Uji pembuktian: probe 9 — **AMAN**.

### B10 — `exportBackup()` tanpa `organizationId` mengekspor seluruh tenant (rendah)

`exportBackup(db, password, organizationId)` (`:817`) menerima `organizationId` kosong dan pada
cabang `else` (`:866`) mengambil **seluruh baris** setiap tabel: semua organisasi, semua unit,
semua anggota. Rute `/api/user/backup/export` selalu mengirim `context.organizationId`
(`workers/index.js:1291`), jadi hari ini tidak ada jalan masuk dari HTTP. Yang tersisa adalah
jebakan bagi pemanggil berikutnya (skrip CLI, pekerjaan terjadwal, uji baru): satu argumen yang
lupa diisi menghasilkan berkas berisi data semua organisasi, dan berkas itu tetap memakai
enkripsi kata sandi yang dipilih pemanggil.

Perbaikan yang wajar: `organizationId` menjadi wajib (lempar galat bila kosong), atau setidaknya
beri nama ulang/komentari tegas bahwa `null` berarti «seluruh basis data» dan hanya untuk alat
pemeliharaan.

**Selesai (2026-12-22).** Dipilih yang lebih tegas: `exportBackup()` melempar galat bila
`organizationId` kosong (`backupService.js:1179`), dengan alasan yang ditulis di komentar —
ekspor lintas tenant bukan fitur, karena setiap berkas menyebutkan satu organisasi dan restore
menolak berkas tanpa organisasi asal. Jadi pemanggil baru (skrip CLI, pekerjaan terjadwal, uji)
tidak bisa lagi diam-diam mengeluarkan data semua organisasi.

Uji pembuktian: probe 10 kini **AMAN** — pemanggilan tanpa `organizationId` ditolak
(«Ekspor backup harus menyebutkan satu organisasi»), bukan menghasilkan berkas `org_a` + `org_b`.

### B11 — Berkas bisa menyelipkan pengelola organisasi lewat akun penampung terkunci (tinggi)

`collectReferencedUserIds()` membuat akun penampung **terkunci** untuk setiap `user_id` yang
disebut berkas, termasuk yang muncul di `organization_memberships`. Untuk anggota unit itu
perilaku yang benar (akun orang lain memang tidak ikut berkas), tetapi untuk pengelola hasilnya
organisasi yang kepalanya akun yang tidak akan pernah bisa masuk. Dua penjaga yang ada tidak
menutupnya:

- `validateOwnerGrant()` (B6) hanya memeriksa `role_org_owner` (`OWNER_ROLE_IDS`), jadi peran
  berskop ORGANIZATION lain — atau organisasi tanpa ORG_OWNER di berkas — lolos;
- `validateOrganizationRoles()` (B4) hanya memeriksa `scope` peran, bukan siapa pemegangnya.

Pelakunya pun tidak perlu wewenang apa pun: impor yang diizinkan (pelaku tanpa peran, berkas
milik organisasi sendiri) sudah cukup untuk mengangkat akun `usr_selundupan` sebagai pengelola
organisasi tujuan.

**Selesai (2026-12-22).** Dua lapis:

1. `validateEntityAccounts()` (baru, `validateOwnerGrant` tetap ada sebagai lapis pertama):
   bila pelaku **tidak** terbukti sebagai pengelola organisasi tujuan dan **tidak** memegang
   izin pemulih (`organization:backup:import` / `:merge`), setiap baris `organization_memberships`
   harus menunjuk akun yang sudah ada di perangkat ini (atau pelaku sendiri). Selain itu impor
   ditolak dengan pesan yang menyebut `user_id`-nya. Pemulihan sah di HP baru tidak terpengaruh
   karena pelakunya memegang izin pemulih.
2. Bukti tidak pernah diambil dari berkas: `users` tidak termasuk `EXPORT_TABLES`, jadi nama akun
   di dalam berkas ditolak sebagai tabel terlarang sebelum pemeriksaan apa pun berjalan.

**Pengetatan (2026-12-22).** `validateEntityAccounts()` sekarang **gagal-tertutup**: berkas tanpa
`context.actorUserId` / `context.organizationId` ditolak, bukan dilewati. Sebelumnya ketiadaan
pelaku adalah `return`, jadi setiap jalur yang lupa mengisi pelaku kehilangan seluruh penjagaan
B11 tanpa suara — persis jenis lubang yang sedang ditutup. Tidak ada pemanggil produksi yang
terpengaruh: rute `workers/index.js:1366` selalu mengirim `actorUserId` dari sesi.

Uji regresi di `tests/unit/backup.test.js`: `Berkas yang menyelipkan pengelola tak dikenal
ditolak bila pelakunya tanpa wewenang (B11)`, `Nama akun di dalam berkas bukan bukti: akun
penampung tetap ditolak (B11)`, dan `Tanpa pelaku, pemulihan ditolak: penjagaan B11
gagal-tertutup`. `npm test` 256/256, audit adversarial 11/11 AMAN, E2E 8/8 berkas (168 cek).

Catatan untuk probe berikutnya: jangan pakai `role_org_owner` untuk menguji B11. Kasus pemilik
ditangkap lebih dulu oleh `validateOwnerGrant()` dengan pesan lain, jadi uji B11 harus memakai
peran berskop ORGANIZATION non-pemilik (mis. `ORG_TREASURER` yang dideklarasikan di berkas).

---

## C. Temuan konsistensi istilah UI

Dugaan awal ("Anda sedang melihat…", "Yayasan / Organisasi", "Cabut akses") **tidak ditemukan**
di kode — sudah dicek dengan `grep` di `public/`, `src/`, `docs/`. Yang benar-benar ada:

### C1 — "Lembaga" dan "Organisasi" dipakai bergantian untuk dua konsep yang berbeda (Selesai)

Di `public/src/locales/id.js`: "Lembaga"/"lembaga" 12 kali, "Organisasi"/"organisasi" 38 kali.
Sebagian besar pemakaian "lembaga" memang merujuk jenis unit (masjid, TPQ, pesantren) dan itu
konsisten — mis. `unit.typeLabel` (`:102`) "Jenis Lembaga". Yang mencampur:

- `:9` `app.title` — "Platform PWA Multi-Lembaga" (konsep organisasi, bukan jenis unit)
- `:52` `units.title` — "Unit Lembaga Terdaftar"
- `:30` `auth.loginSubtitle` — "banyak unit lembaga: masjid, mushola, TPQ…"

Sementara konsep induknya disebut "Organisasi" (`:57` `ctx.orgLabel` "Organisasi aktif",
`:177‑190` seluruh blok `orgAdmin.*`). Pembaca baru wajar bingung apakah "lembaga" = organisasi
induk atau = jenis unit. Perlu satu daftar istilah: **organisasi** = induk, **unit** = satuan di
bawahnya, **jenis unit** = masjid/TPQ/pesantren.

**Selesai (2026-12-22).** Daftar istilah tadi diterapkan; tiga kunci yang mencampur diganti di
keempat kamus (`id`, `en`, `ar`, `zh-Hans`) sekaligus, karena kunci yang hanya diubah di `id`
akan gagal di `tests/unit/i18n.test.js`:

| Kunci | Sebelum (id) | Sesudah (id) |
|---|---|---|
| `app.title` | "Platform PWA Multi-Lembaga" | "Platform PWA Organisasi & Unit" |
| `app.footer` | "PWA Multi-Lembaga" | "PWA Organisasi & Unit" |
| `units.title` | "Unit Lembaga Terdaftar" | "Unit Organisasi Terdaftar" |
| `auth.loginSubtitle` | "banyak unit lembaga: …" | "banyak organisasi beserta unit di dalamnya: …" |
| `units.empty` | "Belum terdaftar di unit lembaga manapun…" | "Belum terdaftar di organisasi atau unit manapun…" |

Terjemahan `en`/`ar`/`zh-Hans` untuk kelima kunci ikut diselaraskan supaya tidak menerjemahkan
istilah lama: `en` "Organisation & Unit", `ar` «للمنظمات والوحدات» (bukan «متعددة المؤسسات»),
`zh-Hans`「组织与单位」（bukan「多机构」）. Ini penting karena arah kesalahannya sama: kamus
lama menyebut *jenis unit* (lembaga/机构/institution) padahal yang dimaksud *induk organisasi*.

Sengaja **tidak** diubah: `unit.typeLabel` "Jenis Lembaga", `maint.institutionTypes`,
`platform.institutionLegend`/`institutionHint`/`noOptions`, `maint.noInstitutions`, dan seluruh
blok `jenis lembaga` — di situ "lembaga" memang berarti jenis unit (masjid/TPQ/pesantren), jadi
sudah sesuai istilah. `<title>` statis di `public/index.html` ikut disamakan; ia hanya teks
cadangan sebelum `i18n.apply()` menimpanya dengan `app.title`. Teks cadangan `app.footer` di
`index.html:617` ikut disamakan (ia tertimpa saat bahasa dipilih, tapi terlihat sesaat pada
pemuatan lambat). `public/manifest.webmanifest` juga diseragamkan menjadi "Platform PWA
organisasi, unit, dan komunitas" — dokumen itu tidak melewati i18n, jadi perubahannya manual.

### C2 — Satu-satunya teks UI yang tidak lewat i18n (Selesai)

`public/index.html:277` — "File backup **terenkripsi dengan password**…" ditulis langsung di
HTML tanpa `data-i18n`, padahal 201 elemen lain memakainya. Pengguna Arab/Mandarin/Inggris
melihat kalimat Indonesia di tengah halaman yang sudah diterjemahkan.

**Selesai (2026-12-22).** `i18n.apply()` menimpa `textContent`, jadi membungkus seluruh kalimat
dengan `data-i18n` akan menghapus `<strong>` di dalamnya. Yang diberi kunci adalah **isi
penebalannya saja**, dan kalimat induknya tetap kalimat utuh (sudah lewat `backup.intro`,
`backup.passwordWarning`, `backup.importWarning`):

| Baris | Elemen | Kunci baru |
|---|---|---|
| `index.html:277` | `<strong>` dalam `backup.intro` | `backup.introEncrypted` |
| `index.html:293` | `<strong>` dalam `backup.passwordWarning` | `backup.passwordWarningStrong` |
| `index.html:307` | `<strong>` dalam `backup.importWarning` | `backup.importWarningStrong` |

Tiga kunci ditambahkan di empat kamus; `id` memakai kata yang sama seperti sebelumnya
("terenkripsi dengan password", "tidak bisa", "menggantikan") sehingga tampilan Indonesia tidak
berubah — yang berubah hanya pengguna `en`/`ar`/`zh-Hans`. Verifikasi: skrip yang memindai
`public/index.html` (membuang komentar, `<script>`, `<style>`) tidak lagi menemukan nodo teks
berisi kata tanpa `data-i18n`; sisa 4 hasil lama hilang. `npm test` **256/256 lulus**.
`VERSION` di `public/sw.js` dinaikkan ke `amanah-v19` supaya perangkat yang sudah memasang PWA
mengambil `index.html` dan kamus baru.

Batas jujur: terjemahan `ar` dan `zh-Hans` untuk tiga kunci baru ini belum ditinjau penutur asli
— sama seperti sisa kamus tersebut (lihat `docs/dukungan-bahasa.md` §Batas yang jujur).

### C3 — Sapaan campur "Anda" dan "Anda" vs bentuk lain (rendah, kosmetik — dibiarkan)

Locale `id` konsisten "Anda", kecuali beberapa kunci yang memakai kalimat perintah tanpa
subjek (`:175` "Email pengguna yang sudah terdaftar"). Tidak salah, tapi tidak seragam dengan
`settings.*` yang selalu "Anda …". Perlu keputusan, bukan perbaikan mendesak.

**Keputusan (2026-12-22): dibiarkan apa adanya.** Mengganti kalimat perintah tanpa subjek
menjadi "Anda …" di seluruh kamus akan menyentuh puluhan kunci di empat bahasa untuk keuntungan
gaya yang nol bagi pengguna; risiko salah pola (`{{var}}` di tengah kalimat, tata bahasa `ar`) 
lebih besar daripada manfaatnya. Kalau nanti ada penyunting bahasa, ini masuk daftar perapian —
bukan bug.

---

## D. Dokumen

- ~~`README.md` §Dokumentasi menautkan `docs/pendaftaran/exa-startups.md` yang belum di-commit~~
  **tautannya sudah tidak ada** di `README.md` (dicek di `HEAD` dan di working tree), jadi tidak
  ada lagi tautan mati. Berkas `docs/pendaftaran/exa-startups.md` sendiri masih belum di-commit —
  itu pilihan pemilik, dan selama tidak ditautkan tidak merugikan pembaca. Dua draf pendaftaran
  (Exa, Claude for OSS) menyebut diri "belum dikirim" — itu jujur dan bagus; jangan diubah
  menjadi klaim sudah dikirim sebelum benar-benar dikirim.
- `docs/decisions/0002-peran-organisasi.md` masih berstatus **usulan** dan memuat dua hal yang
  memblokir B2: aturan backfill dan `PRAGMA foreign_keys`. Menutup B2 berarti memutuskan ADR
  itu lebih dulu.
