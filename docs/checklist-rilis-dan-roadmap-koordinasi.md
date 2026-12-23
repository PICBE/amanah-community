> **LAMPIRAN RIWAYAT — APPEND-ONLY.** Jangan menyunting entri lama. Status terkini ada di [`docs/status-rilis-amanah.md`](./status-rilis-amanah.md).

# Checklist Rilis & Roadmap Koordinasi — audit berbasis bukti

**Sifat dokumen: koordinasi dan dokumentasi saja.** Dokumen ini **bukan** implementasi fitur, **bukan**
janji tanggal, dan **bukan** persetujuan rilis. Tidak ada kode, skema, konfigurasi, dependensi, atau
Service Worker yang diubah untuk menghasilkan halaman ini. Semua status di bawah berasal dari isi
repositori yang dibaca langsung, bukan dari ingatan atau laporan lama.

**Tanggal verifikasi:** 2026-12-22
**Worktree penulisan:** `/projects/amanah-Community/.local/wt-ui-buku-kas`
**Branch / HEAD saat ditulis:** `feat/ui-buku-kas` / `76a8a854f4303fa402071ef67a197afc8c8e0045`

---

## 0. Keadaan yang diperiksa (bukti perintah)

| Hal | Hasil aktual | Cara verifikasi |
| --- | --- | --- |
| Remote | `origin https://github.com/PICBE/amanah-community.git` (fetch & push) | `git remote -v` |
| `pwd` | `/projects/amanah-Community/.local/wt-ui-buku-kas` | `pwd` |
| Branch / HEAD | `feat/ui-buku-kas` / `76a8a854f4303fa402071ef67a197afc8c8e0045` | `git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD` |
| `git status --short --branch` | 13 berkas termodifikasi + 4 untracked (WIP inventaris) | `git status --short --branch` |
| `git diff --stat` | `13 files changed, 2332 insertions(+), 22 deletions(-)` | `git diff --stat` |
| Berkas dokumen ini | belum ada sebelum ditulis; sekarang menjadi 1 untracked baru | `ls docs/checklist-rilis-dan-roadmap-koordinasi.md` (sebelum: *No such file*) |

**Catatan penting soal remote:** laporan koordinasi sebelumnya menyebut nama repo `PICBE/mushola`.
Nama itu **tidak lagi dipakai sebagai fakta**. Sumber kebenaran adalah keluaran `git remote -v` di
atas: **`PICBE/amanah-community`**. Bila pemilik mengganti nama repo lagi, dokumen ini harus
diperbarui dari keluaran perintah, bukan dari ingatan.

**WIP yang dipertahankan (tidak disentuh sama sekali):**

```
 M public/index.html
 M public/src/app.css
 M public/src/app.js
 M public/src/locales/ar.js
 M public/src/locales/en.js
 M public/src/locales/id.js
 M public/src/locales/zh-Hans.js
 M public/sw.js
 M scripts/dev-server.mjs
 M src/modules/inventory/inventoryService.js
 M tests/e2e/server-uji.mjs
 M tests/integration/rute-inventaris.test.js
 M workers/index.js
?? public/src/inventory-ui.js
?? tests/e2e/panel-inventaris.mjs
?? tests/unit/inventory-permissions.test.js
?? tests/unit/inventory-ui.test.js
```

**Dokumen roadmap di checkout utama BUKAN milik kita.** `docs/roadmap.md` (209 baris),
`docs/handoff-roadmap-dan-sponsor.md` (176 baris), `docs/sponsor-rencana.md`,
`docs/audit-rilis-pra-merge.md`, dan `CHANGELOG.md` semuanya **untracked** di
`/projects/amanah-Community` (branch `feat/finance-module`) — hasil kerja Agent lain yang masih WIP.
`git ls-files --error-unmatch docs/roadmap.md` di sana gagal ("did not match any file(s) known to
git"), bukti bahwa berkas itu belum pernah di-commit dan hanya hidup di pohon kerja Agent tersebut.
Dokumen ini **tidak** memperbarui, tidak menyalin, dan tidak menyentuh berkas-berkas itu.

---

## 1. Status berbasis bukti

Legenda status:

- **SELESAI TERVERIFIKASI** — perilaku ada di kode **dan** ada uji/nama uji yang membuktikannya.
- **SEBAGIAN** — ada di satu sisi (kode saja, atau skema saja, atau uji saja).
- **BELUM** — tidak ditemukan sama sekali di repositori.
- **DIBLOKIR** — tidak bisa diverifikasi/dijalankan karena risiko atau ketergantungan lain.
- **MENUNGGU KEPUTUSAN** — butuh keputusan pemilik, bukan keputusan agen.

Penting dibedakan: **"tes lulus" ≠ "fitur lengkap" ≠ "siap pratinjau" ≠ "siap produksi".**

### 1.1 Inventaris

| Butir | Status | Bukti |
| --- | --- | --- |
| Rute data induk barang (`GET`/`POST /api/inventory/items`) | SELESAI TERVERIFIKASI | `workers/index.js:2103` dan `:2123` |
| Rute stok opname (`GET`/`POST /api/inventory/stocktakes`) | SELESAI TERVERIFIKASI | `workers/index.js:2217` dan `:2243` |
| Rute penyelesaian opname (`POST /api/inventory/stocktakes/:id/complete`) | SELESAI TERVERIFIKASI | `workers/index.js:2322–2365` |
| **Endpoint movement masuk/keluar/koreksi** | **BELUM** | Tidak ada satu pun rute gerakan stok. Rute `/api/inventory/*` yang terdaftar hanya `items` (GET/POST), `stocktakes` (GET/POST), dan `/complete`. Tipe `TRANSFER_OUT`, `DISTRIBUTION`, `ADJUST_DAMAGED`, `ADJUST_LOST`, `ADJUSTMENT` sudah dikenali layanan (`src/modules/inventory/inventoryService.js:28–41`) tetapi tidak dapat dipanggil lewat HTTP |
| **Stok awal saat membuat barang** | **BELUM** | `createItem` (`inventoryService.js:236–296`) menerima `organizationId, unitId, sku, name, category, kind, isRestricted, uom, minStock, actorUserId`. Tidak ada field stok awal. `INSERT` (`:286–293`) hanya mengisi kolom induk. Stok hanya lahir dari movement ADJUSTMENT hasil opname |
| Otorisasi tiap rute inventaris berbasis izin unit | SELESAI TERVERIFIKASI | `workers/index.js:1984` (gerbang `/api/inventory/`), penjaga izin `inventory:manage` di `:2127`/`:2193`, `inventory:stocktake:approve` di `:2343–2348` |
| Jejak audit transaksi (movement menyimpan aktor & alasan) | SEBAGIAN | Skema & layanan mencatat `approvedBy` serta alasan selisih; tanpa rute movement, jejak ini hanya terbentuk lewat alur opname, belum lewat transaksi harian |
| Stok opname: penyetuju terpisah dari penghitung | SELESAI TERVERIFIKASI | `workers/index.js:2327–2331`; izin `inventory:stocktake:approve` hanya dipegang KETUA & OWNER (`tests/unit/inventory-permissions.test.js:59–77`) |

### 1.2 Keamanan

| Butir | Status | Bukti |
| --- | --- | --- |
| BENDAHARA ditolak **403** saat memanggil *complete* langsung | SELESAI TERVERIFIKASI | `tests/integration/rute-inventaris.test.js:300` — `assert.equal(bendaharaSelesai.status, 403, 'bendahara tidak memegang inventory:stocktake:approve')`, di dalam alur lengkap `:262–308` |
| Izin approve hanya OWNER & KETUA | SELESAI TERVERIFIKASI | `tests/unit/inventory-permissions.test.js:59` (OWNER), `:63` (KETUA), `:67` (BENDAHARA tidak), `:77` (daftar pemegang persis OWNER dan KETUA) |
| Isolasi tenant/organisasi (404, bukan 403) | SELESAI TERVERIFIKASI | `tests/integration/rute-inventaris.test.js:345` (opname org lain → 404), `:545` (barang org lain → 404), `:554` (unit lain dalam org sama ditolak), `:598` (id tidak ada → 404 sama untuk semua penanya), `:627` (opname org lain → 404) |
| Konteks klien tidak boleh memindahkan unit | SELESAI TERVERIFIKASI | `workers/index.js:2350` (`invContextMismatch` → 409); uji `rute-inventaris.test.js:566` dan `:223` |
| Wewenang ubah peran terikat izin, bukan nama peran | SELESAI TERVERIFIKASI | `tests/integration/member-otorisasi.test.js:138` (OWNER yang izinnya dicabut kehilangan wewenang), `:206` (pengguna organisasi lain tidak bisa mengubah role) |
| **Uji eksplisit: pengguna tidak dapat menaikkan perannya sendiri ke KETUA/OWNER** | **BELUM (tidak ditemukan)** | Tidak ada satu pun uji bernama demikian di `tests/`. Yang ada hanya bukti tidak langsung: `role:assign` hanya dipegang OWNER (`member-otorisasi.test.js:19`) dan uji lintas organisasi `:206`. Karena itu butir ini **tidak boleh** disebut selesai |
| Sesi masih `localStorage`, belum `HttpOnly` | BELUM (prasyarat produksi) | `public/src/app.js:14` (`localStorage.getItem('amanah_token')`) |

### 1.3 Pengujian

| Butir | Status | Bukti |
| --- | --- | --- |
| `npm test` (unit + integrasi) | SELESAI TERVERIFIKASI — **hasil sesi sebelumnya, bukan sesi ini** | Sesi sebelumnya: `EXIT=0`, `426 tests / 55 suites`, pass 426, fail 0, cancelled 0, skipped 0, ± 86 dtk. Definisi skrip: `node --test "tests/**/*.test.js"` (`package.json`) |
| `npm test` aman terhadap database yang dipertahankan | SELESAI TERVERIFIKASI | Semua rujukan `DatabaseSync`/`AMANAH_DB_FILE`/`dev.sqlite` hanya ada di `tests/e2e/*.mjs`; tidak satu pun cocok dengan glob `tests/**/*.test.js`. Isi `tests/`: 9 berkas unit + 20 berkas integrasi |
| Driver E2E inventaris (`tests/e2e/panel-inventaris.mjs`) | SELESAI TERVERIFIKASI — **hasil sesi sebelumnya** | `node tests/e2e/panel-inventaris.mjs` → `EXIT=0`, `29/29 lulus`, termasuk 403/COMPLETED dan konsol bersih di konteks OWNER maupun BENDAHARA |
| **Full E2E runner (`tests/e2e/jalankan-semua.mjs`)** | **DIBLOKIR** | Runner menjalankan sembilan skrip yang membuka `.local/dev.sqlite` langsung: `flujo-navegador`, `pemilih-konteks`, `panel-anggota`, `panel-jenis-lembaga` (`:73`), `panel-pemeliharaan` (`:75`), `panel-pengelola-organisasi`, `panel-staf-platform` (`:48`), `laporan-pengguna` (`:86` & `:106`), `backup-restore`. Hanya `panel-inventaris.mjs:48` yang memakai `AMANAH_DB_FILE: '.local/uji-inventaris.sqlite'` |
| `backup-restore.mjs` & `captura-dasbor.mjs` | BELUM (tidak memakai DB disposable) | Tidak lulus pemeriksaan isolasi DB; tidak boleh dijalankan sampai dibereskan |
| Workflow CI GitHub Actions | BELUM (dalam cakupan worktree ini) | `.github/workflows/` **tidak ada** di pohon ini. Ini **bukan** kesimpulan bahwa CI tidak tersedia di seluruh proyek — ada branch `audit/rilis-integrasi` yang commit terakhirnya `ci: jalankan npm test pada push dan pull request`. Perlu diverifikasi di worktree itu |
| Uji PWA/offline, konflik sinkronisasi | BELUM | `public/sw.js` masih shell-cache; tidak ada uji outbox/sinkronisasi |
| Uji skema pendidikan (`tests/unit/education-schema.test.js`) | SEBAGIAN — **12 tes: 11 lulus, 1 gagal, `EXIT=1`** | **Tanggal verifikasi 2026-12-22.** Perintah persis: `cd /projects/amanah-Community/.local/wt-ui-buku-kas && node --test tests/unit/education-schema.test.js` (Node **v22.24.0**, DB `:memory:` per `it()`). Keluaran: `# tests 12`, `# pass 11`, `# fail 1`, exit code **1**. Rincian dan klasifikasi di §1.6. Satu kegagalan yang tersisa **bukan** bug fixture melainkan tes yang premisnya salah (lihat §1.6.4) |

### 1.4 Migrasi, backup, dan dokumentasi

| Butir | Status | Bukti |
| --- | --- | --- |
| Migrasi ada dan bernomor urut | SEBAGIAN | `migrations/` memuat `0016`–`0021`, `0030`–`0037`. Validasi menyeluruh belum dijalankan |
| Migrasi diuji pada salinan disposable | BELUM | Tidak ada skrip uji migrasi; `scripts/migrate.mjs:18` menargetkan `.local/dev.sqlite` |
| Backup/restore teruji | SEBAGIAN | Ada modul `src/modules/backup/` dan `tests/e2e/backup-restore.mjs`, tetapi uji E2E-nya tidak memakai DB disposable sehingga **tidak boleh dijalankan** |
| Dokumentasi penggunaan/privasi/retensi/operasi | SEBAGIAN | Ada `docs/BANTUAN-DAN-LAPORAN.md`, `docs/security/*` (6 berkas), `docs/deployment/*` (2 berkas), `docs/decisions/*` (2 ADR). Kebijakan retensi dan prosedur pemulihan belum lengkap |

### 1.5 Sponsor dan fitur berisiko

| Butir | Status | Bukti |
| --- | --- | --- |
| Sponsor tidak aktif otomatis | SELESAI TERVERIFIKASI | Tidak ada kode sponsor di pohon ini; `docs/sponsor-rencana.md` adalah rancangan dan berada di pohon Agent lain |
| Tidak ada data pribadi ke sponsor | MENUNGGU KEPUTUSAN | Bergantung pada model sponsor yang belum ditetapkan pemilik |
| Pemeriksaan secret | BELUM dijalankan pada tahap ini | Tidak ada pemindaian secret yang dijalankan; dokumen ini tidak memuat nilai apa pun yang bersifat rahasia |

### 1.6 Verifikasi skema pendidikan (`migrations/0030` + `migrations/0001`)

**Tanggal verifikasi: 2026-12-22.** **Status keseluruhan: SEBAGIAN** — skema dapat dijalankan dan
sebagian perilakunya terbukti oleh uji; modul pendidikan sendiri tetap **BELUM** diimplementasikan
(bukan API, bukan UI, bukan menu).

| Hal | Nilai aktual |
| --- | --- |
| Berkas bukti (berkas tes) | `tests/unit/education-schema.test.js` (di `/projects/amanah-Community/.local/wt-ui-buku-kas`) |
| Perintah persis | `cd /projects/amanah-Community/.local/wt-ui-buku-kas && node --test tests/unit/education-schema.test.js` |
| Node | `v22.24.0` |
| Database | SQLite in-memory per `it()` (`:memory:`), migrasi dijalankan berurutan, **bukan** DB yang dipertahankan |
| Hasil | `# tests 12`, `# pass 11`, `# fail 1` |
| Exit code | **1** |
| Yang TIDAK dibuktikan | Tidak ada uji di pohon ini yang membuktikan alur promosi API/UI pendidikan (draft → periksa → sah → terbit) ada. Modul pendidikan **belum** layak pratinjau atau produksi |

#### 1.6.1 Status per skenario

Suite A — "dukungan 0030+0001" (semuanya lulus, jadi ini yang **didukung** skema saat ini):

| # | Skenario | Hasil | Status |
| --- | --- | --- | --- |
| 1 | `students` beridentitas stabil (`registration_no` unik per organisasi, `id` tetap) | lulus | SELESAI TERVERIFIKASI (skema) |
| 2 | Pindah/naik ke `class_id` berbeda membuat baris enrollment baru tanpa menimpa yang lama | lulus | SELESAI TERVERIFIKASI (skema) |
| 3 | Riwayat `student_guardians`, `attendance_records`, `assessment_scores` terjaga saat enrollment berubah | lulus | SELESAI TERVERIFIKASI (skema) |
| 4 | `ON DELETE RESTRICT` pada `academic_years` menolak hapus tahun ajaran yang masih dipakai kelas | lulus | SELESAI TERVERIFIKASI (skema) |
| 5 | 16 `institution_type` di `0001` tersedia & divalidasi `CHECK` | lulus | SELESAI TERVERIFIKASI (skema) |

Suite B — "gap 0030 (temuan untuk review)". Tes di suite ini **lulus berarti gap terbukti**:

| # | Skenario | Hasil | Arti |
| --- | --- | --- | --- |
| 1 | `UNIQUE (class_id, student_id)` memblokir mengulang / masuk kembali ke kelas yang sama | lulus | **GAP TERBUKTI** — siswa tidak bisa mengulang kelas atau kembali ke kelas yang sama |
| 2 | `CHECK status class_enrollments` menolak `GRADUATED` / `REPEATED` | lulus | **GAP TERBUKTI** — status kelulusan/tinggal kelas tidak dapat dicatat |
| 3 | `ON DELETE CASCADE classes → attendance_records` | **gagal** | **PREMIS TES SALAH**, bukan gap skema — lihat §1.6.2 dan §1.6.4 |
| 4 | `ON DELETE CASCADE students → assessment_scores` | lulus | **GAP TERBUKTI** — menghapus siswa menghapus riwayat nilai |
| 5 | `ON DELETE CASCADE class_sessions → attendance_records` | lulus | **GAP TERBUKTI** — menghapus sesi menghapus riwayat absensi |
| 6 | `ON DELETE CASCADE assessments → assessment_scores` | lulus | **GAP TERBUKTI** — menghapus penilaian menghapus nilai |
| 7 | Batas tenant/unit belum terkunci composite FK (`organization_id`/`unit_id` anak vs induk) | lulus | **GAP TERBUKTI** — tidak ada composite FK yang memaksa anak satu unit dengan induknya |

#### 1.6.2 Rantai `ON DELETE` yang AKTUAL (dikoreksi)

**Koreksi klaim sebelumnya:** klaim awal "menghapus `classes` ikut menghapus `attendance_records`
lewat CASCADE" **TIDAK BENAR** dan tidak boleh diulang. Bukti: `PRAGMA foreign_key_list` /
DDL `0030` menunjukkan `attendance_records` **hanya** ber-FK ke `organizations`, `class_sessions`,
dan `students` — **tidak ada FK ke `classes`**. Selain itu tabel `class_sessions` **tidak punya
satu pun FOREIGN KEY**; ia hanya punya `UNIQUE (class_id, held_on, subject)`.

| Dari tabel | Ke tabel | Aksi |
| --- | --- | --- |
| `organizations` | `academic_years`, `classes`, `students`, `student_guardians`, `class_teachers`, `class_enrollments`, `attendance_records`, `assessments`, `assessment_scores` | `CASCADE` |
| `organization_units` | `academic_years`, `classes`, `students` | `CASCADE` |
| `academic_years` | `classes`, `assessments` | `RESTRICT` |
| `classes` | `class_teachers`, `class_enrollments`, `assessments` | `CASCADE` |
| `class_sessions` | — (tidak ada FK sama sekali) | — |
| `attendance_records` | `organizations`, `class_sessions`, `students` | `CASCADE` |
| `assessments` | `assessment_scores` | `CASCADE` |
| `assessment_scores` | `organizations`, `assessments`, `students` | `CASCADE` |
| `students` | `student_guardians`, `class_enrollments`, `attendance_records`, `assessment_scores` | `CASCADE` |
| `students.guardian_consent_by` | `users` | `SET NULL` |

**Jadi, menghapus satu baris `classes` benar-benar ikut menghapus:** `class_teachers`,
`class_enrollments`, `assessments` (dan lewat `assessments` → `assessment_scores`).
**Yang TIDAK ikut terhapus:** `class_sessions` dan karenanya `attendance_records` — absensi
bertahan, tetapi menjadi **yatim** karena `class_sessions` tidak ber-FK ke `classes`.

**Rantai CASCADE yang benar-benar menghancurkan riwayat** (semua terbukti oleh tes yang lulus):
`students` → `attendance_records`; `students` → `assessment_scores`; `class_sessions` →
`attendance_records`; `assessments` → `assessment_scores`; `organizations` → seluruh tabel anak.

#### 1.6.3 Gap `0030` yang terbukti — MENUNGGU KEPUTUSAN pemilik

| # | Gap | Bukti | Status |
| --- | --- | --- | --- |
| G1 | `UNIQUE (class_id, student_id)` melarang mengulang / masuk kembali ke kelas yang sama | tes B1 lulus | MENUNGGU KEPUTUSAN |
| G2 | `CHECK status` di `class_enrollments` hanya `ACTIVE`/`MOVED`/`LEFT`, tanpa `GRADUATED`/`REPEATED` | tes B2 lulus | MENUNGGU KEPUTUSAN |
| G3 | CASCADE menghapus riwayat absensi & nilai (lihat rantai di §1.6.2) | tes B4, B5, B6 lulus | MENUNGGU KEPUTUSAN |
| G4 | Tidak ada composite FK `(organization_id, unit_id)` / `(class_id, organization_id)` yang mengunci batas tenant/unit | tes B7 lulus | MENUNGGU KEPUTUSAN |
| G5 | `class_sessions` tidak punya FK apa pun (tidak ke `classes`, tidak ke `organizations`) | DDL `0030` baris 188–206 | MENUNGGU KEPUTUSAN |

**Usulan perubahan aditif (untuk review, TIDAK ada migrasi yang dibuat):**

1. `class_sessions`: tambahkan `FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE`
   dan `FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT`.
2. `class_enrollments`: ganti `UNIQUE (class_id, student_id)` menjadi indeks unik parsial
   `CREATE UNIQUE INDEX ... ON class_enrollments(class_id, student_id) WHERE status = 'ACTIVE'`,
   agar mengulang/naik kembali dapat dicatat tanpa menimpa baris lama.
3. `class_enrollments.status`: perluas `CHECK` dengan `GRADUATED` dan `REPEATED` (di SQLite perlu
   bangun ulang tabel, bukan `ALTER` biasa).
4. Composite FK: `classes` mendapat `UNIQUE (id, organization_id, unit_id)`; tabel anak memakai
   `FOREIGN KEY (class_id, organization_id, unit_id)` agar unit anak tidak bisa berbeda dari induk.
5. Ganti hard delete pada `classes`/`students` dengan penonaktifan (`archived_at`) + `ON DELETE RESTRICT`
   untuk tabel riwayat, supaya absensi dan nilai tidak bisa hilang karena satu `DELETE`.

#### 1.6.4 Usulan perubahan assertion untuk tes berpremis salah (usulan saja, berkas tes TIDAK diubah)

Tes B3 saat ini mengharapkan `attendance_records` ikut terhapus saat `classes` dihapus. Skema aktual
tidak melakukan itu karena tidak ada FK `attendance_records → classes`. Usulan isi penggantinya:

```js
const fks = db.prepare('PRAGMA foreign_key_list(attendance_records)').all();
assert.equal(
  fks.some((fk) => fk.table === 'classes'),
  false,
  'attendance_records tidak ber-FK langsung ke classes'
);

db.prepare('DELETE FROM classes WHERE id = ?').bind('c1').run();
const att = db.prepare('SELECT COUNT(*) AS c FROM attendance_records WHERE student_id = ?')
  .bind(student).first();
assert.equal(att.c, 1, 'absensi tetap ada karena class_sessions tidak ber-FK ke classes');
```

Gap yang sesungguhnya pantas diuji di tempat ini adalah **G5** (`class_sessions` tanpa FK), bukan
CASCADE `classes → attendance_records`. Keputusan mengubah tes ada pada pemilik.

#### 1.6.5 Usulan kunci i18n (usulan saja, berkas locale TIDAK diedit)

Kunci: `institutionGroup.education`, `institutionGroup.other` — dipakai untuk mengelompokkan 16
`institution_type` pada menu/filter jenis lembaga. Isi usulan:

| Locale | `institutionGroup.education` | `institutionGroup.other` |
| --- | --- | --- |
| `id` | `Pendidikan` | `Lainnya` |
| `en` | `Education` | `Other` |
| `ar` | `التعليم` | `أخرى` |
| `zh-Hans` | `教育` | `其他` |

Catatan: penempatan kunci, pemetaan tiap `institution_type` ke grupnya, dan teks final **menunggu
keputusan pemilik**; tidak ada berkas locale yang disentuh pada sesi ini.

#### 1.6.6 Salinan duplikat berkas tes (tidak dibersihkan)

| Path | Status git | Dugaan pemilik |
| --- | --- | --- |
| `/projects/amanah-Community/projects/amanah-Community/.local/wt-ui-buku-kas/tests/unit/education-schema.test.js` | **untracked & git-ignored** (`git check-ignore -v` → `.gitignore:15:.local/`), tidak pernah di-commit | Salinan tak sengaja dari sesi Agent pendidikan sebelumnya (path ter-root ganda, `projects/amanah-Community/projects/...`); isinya varian lama yang berbeda di dua pemanggilan `mkAssessment` |

Salinan itu **tidak** dipakai oleh `node --test` dari akar worktree (perintah uji menunjuk berkas di
worktree, bukan salinan bersarang), dan sesuai keputusan pemilik **tidak dihapus/dibersihkan**.

#### 1.6.7 Rerun setelah koreksi assertion (D6) — 2026-12-22

| Hal | Nilai |
| --- | --- |
| Perintah persis | `cd /projects/amanah-Community/.local/wt-ui-buku-kas && node --test tests/unit/education-schema.test.js` |
| Berkas uji | `tests/unit/education-schema.test.js` (di `/projects/amanah-Community/.local/wt-ui-buku-kas`) |
| Node | `v22.24.0` |
| Database | `:memory:` per `it()`, bukan DB yang dipertahankan |
| Hasil | `# tests 12`, `# pass 12`, `# fail 0` |
| Exit code | **0** |
| Status | **SELESAI TERVERIFIKASI** (khusus berkas uji skema; lihat batasan di bawah) |

Kedua suite hijau: `ok 1 — skema pendidikan, dukungan 0030+0001` (5/5) dan
`ok 2 — skema pendidikan, gap 0030 (temuan untuk review)` (7/7). Tes B3 yang dulu gagal kini lulus
setelah assertion-nya diselaraskan dengan skema aktual (§1.6.8 butir D6).

**Satu jebakan teknis yang tercatat:** pembungkus DB proyek (`src/core/db.js`) mengembalikan
`{ results: [...] }` dari `all()`, sehingga `PRAGMA foreign_key_list(...)` harus dibaca sebagai
`.all().results`. Percobaan pertama memakai `.all()` langsung → `TypeError: fkAbsensi.map is not a
function`, `EXIT=1`.

**Batas yang tetap berlaku:** hijau-nya tes skema **tidak** membuktikan alur promosi API/UI pendidikan
ada. Modul pendidikan tetap **BELUM** terintegrasi dan produk **belum** siap pratinjau maupun produksi.

#### 1.6.9 Koreksi dokumen (Paket B) — R3, R4, R5 — 2026-12-22

**R5 — deduplikasi catatan superseding §1.3 (selesai).** Sebelumnya catatan superseding untuk baris
§1.3 ditulis di dalam §1.6.7, sehingga sempat bertumpang tindih dengan rentang §1.6.7 sendiri. Catatan
itu **dipindahkan ke sini** dan ditulis **satu kali saja**. Tidak ada lagi dua penulisan yang saling
menimpa.

| Hal | Nilai |
| --- | --- |
| Baris §1.3 yang digantikan | baris **110** (tetap apa adanya, tidak ditimpa) |
| Bagian §1.6.7 | heading `#### 1.6.7 Rerun setelah koreksi assertion (D6)` |
| Bagian §1.6.9 (ini) | heading `#### 1.6.9 Koreksi dokumen (Paket B)` |
| Bagian §1.6.10 | heading `#### 1.6.10 R1 + R2 — satu rancangan rebuild tunggal` |
| Bagian §1.6.11 | heading `#### 1.6.11 R6 — audit baca-saja` |
| Bagian §1.6.8 | heading `#### 1.6.8 Keputusan pemilik D1–D10 (Paket A)` |
| Pemilik satu-satunya catatan superseding | **§1.6.9 ini** |
| Catatan | Nomor baris absolut sengaja **tidak** dicantumkan karena setiap penambahan teks menggesernya; bagian diidentifikasi lewat heading yang stabil. Satu-satunya nomor baris yang dicatat adalah baris §1.3 (110), dan itu tidak bergeser karena perubahan hanya terjadi di bawahnya |
| Status isi | §1.3 baris 110 masih menyebut pra-D6 (`# pass 11`, `# fail 1`, `EXIT=1`); hasil terkini dan berlaku adalah `# tests 12`, `# pass 12`, `# fail 0`, `exit 0` (§1.6.7) |

**R4 — koreksi status D9.** Baris D9 di tabel §1.6.8 **tidak dihapus**; ia tetap berbunyi `DIBLOKIR`.
Koreksi eksplisit:

> **Koreksi R4:** status D9 yang benar adalah **`TIDAK ADA AKSI`**. Marketplace berada di luar lingkup
> MVP, jadi ia **bukan** penghalang dan tidak perlu diblokir. Yang tetap berlaku sebagai larangan
> operasional hanyalah: berkas migrasi tidak dibuat, `0001`/`0030` tidak diubah, dan tidak ada migrasi
> dijalankan pada sesi ini — itu instruksi kerja, bukan status penghalang produk.

**R3 — ketujuh tes suite B adalah *characterization tests*.** Tes-tes ini **menegaskan keberadaan gap
`0030`**, bukan menegaskan perilaku yang diinginkan. Semuanya **wajib dibalik ekspektasinya** begitu
D1/D2 mendarat.

| # | Nama tes (suite B) | Baris | Ekspektasi sekarang (gap) | Arah pembalikan saat D1/D2 mendarat |
| --- | --- | --- | --- | --- |
| B1 | `UNIQUE(class_id, student_id) memblokir mengulang / masuk kembali ke class_id yang sama` | **233** | `INSERT` kedua **ditolak** | Harus **diterima** bila status lama bukan `ACTIVE`; tetap ditolak bila dua-duanya `ACTIVE` (D1) |
| B2 | `CHECK status class_enrollments tolak GRADUATED / REPEATED` | **248** | `GRADUATED`/`REPEATED` **ditolak** | Harus **diterima** (D2) |
| B3 | `classes TIDAK ber-CASCADE ke attendance_records; absensi jadi yatim ...` | **271** | Sesi & absensi **bertahan** setelah kelas dihapus | `DELETE` pada `classes` harus **ditolak** (RESTRICT, D4) |
| B4 | `ON DELETE CASCADE students → assessment_scores hapus sejarah nilai` | **309** | Nilai **ikut terhapus** | Nilai harus **bertahan** (RESTRICT, R2) |
| B5 | `ON DELETE CASCADE class_sessions → attendance_records hapus rekap absensi` | **331** | Rekap **ikut terhapus** | Rekap harus **bertahan** (RESTRICT, R2) |
| B6 | `ON DELETE CASCADE assessments → assessment_scores hapus nilai` | **351** | Nilai **ikut terhapus** | Nilai harus **bertahan** (RESTRICT, R2) |
| B7 | `batas tenant/unit belum terkunci composite FK` | **371** | FK lintas tenant **diterima** | Ditunda (D5) — tidak dibalik sekarang |

Suite A (baris 113, 129, 152, 195, 207) adalah **regression tests** perilaku yang memang diinginkan;
**tidak** ikut dibalik.

#### 1.6.10 R1 + R2 — satu rancangan rebuild tunggal (RANCANGAN SAJA) — 2026-12-22

D1 dan D2 **digabung menjadi satu** migrasi rebuild untuk `class_enrollments`, karena SQLite tidak bisa
`ALTER COLUMN`/`DROP CONSTRAINT`: dua migrasi terpisah berarti **dua kali** rebuild tabel yang sama
beserta dua kali risiko penyalinan data. R2 (kebijakan D4 + `CASCADE → RESTRICT` pada tabel riwayat)
masuk ke rancangan yang sama dan dijalankan **sesudah** rebuild `class_enrollments`.

**Prasyarat wajib sebelum mengeksekusi:** API pendidikan ada, dan `classes`/`students` sudah punya
`archived_at` (D4) sehingga jalur hapus tidak lagi berupa `DELETE` keras.

##### R2 lebih dulu — kebijakan D4 (prasyarat, bukan bagian rebuild)

1. Tambah `archived_at TEXT` (nullable) pada `classes` dan `students`. `NULL` = aktif. Ini `ALTER TABLE
   ADD COLUMN`, **tanpa** rebuild, aman untuk data lama.
2. Larang `DELETE` keras di lapisan API: hapus = `UPDATE ... SET archived_at = <now>`. Semua query baca
   menambah `AND archived_at IS NULL` kecuali laporan arsip.
3. Baru setelah itu `CASCADE → RESTRICT` pada tabel riwayat bisa dipasang tanpa mematahkan jalur kode.

##### R1 — urutan langkah rebuild `class_enrollments` (satu tabel, sekali salin)

| Langkah | Perintah / tindakan |
| --- | --- |
| 0 | Backup wajib (`.backup` / salin berkas DB) + catat `PRAGMA foreign_keys` dan `PRAGMA legacy_alter_table` |
| 1 | Pra-cek data: `SELECT class_id, student_id, COUNT(*) FROM class_enrollments WHERE status='ACTIVE' GROUP BY 1,2 HAVING COUNT(*)>1` — **wajib kosong**, kalau tidak indeks unik parsial gagal dibuat |
| 2 | `PRAGMA foreign_keys = OFF` (di luar transaksi) |
| 3 | `BEGIN IMMEDIATE` — tulis terkunci supaya tidak ada penulis lain |
| 4 | `CREATE TABLE class_enrollments_new (...)` dengan: `CHECK status IN ('ACTIVE','MOVED','LEFT','GRADUATED','REPEATED')` (perluasan D2) dan **tanpa** `UNIQUE (class_id, student_id)` lama |
| 5 | `INSERT INTO class_enrollments_new SELECT ... FROM class_enrollments` |
| 6 | Bandingkan jumlah baris: `SELECT COUNT(*)` kedua tabel harus **sama** |
| 7 | `DROP TABLE class_enrollments` |
| 8 | `ALTER TABLE class_enrollments_new RENAME TO class_enrollments` |
| 9 | Buat ulang indeks: indeks unik parsial `CREATE UNIQUE INDEX ux_enroll_active ON class_enrollments (class_id, student_id) WHERE status = 'ACTIVE'` (D1) + indeks biasa yang sudah ada sebelumnya |
| 10 | `COMMIT` |
| 11 | `PRAGMA foreign_keys = ON` dan `PRAGMA foreign_key_check` — hasil **wajib kosong** |
| 12 | Verifikasi pasca-rebuild (tabel di bawah) |

##### R2 — perubahan FK pada tabel riwayat (bagian dari rancangan yang sama)

| Tabel | FK sekarang | Menjadi | Alasan |
| --- | --- | --- | --- |
| `class_enrollments` | `classes` CASCADE, `students` CASCADE | **RESTRICT** | riwayat penempatan tidak boleh hilang |
| `assessments` | `classes` CASCADE | **RESTRICT** | definisi penilaian milik kelas, tapi tidak boleh lenyap diam-diam |
| `assessment_scores` | `students`, `assessments` CASCADE | **RESTRICT** | sejarah nilai |
| `attendance_records` | `students`, `class_sessions` CASCADE | **RESTRICT** | sejarah absensi |
| `class_sessions` | *(tanpa FK)* | `organizations` CASCADE, `classes` **RESTRICT** (D3) | menutup akar yatim |

Setiap perubahan FK pada SQLite **butuh rebuild tabel** yang bersangkutan, jadi ini **empat rebuild
terpisah** di samping rebuild `class_enrollments`. Urutan eksekusi total: **D4 (`archived_at`) → D3
(`class_sessions`) → R1 (`class_enrollments`) → `assessments` → `assessment_scores` →
`attendance_records`**.

##### Konsekuensi bagi jalur kode yang ada

- **R6 membuktikan tidak ada jalur `DELETE` pada `classes`/`students` di `src/`.** Jadi `RESTRICT`
  **tidak mematahkan kode aplikasi** saat ini — belum ada API pendidikan yang menghapus apa pun.
- Satu-satunya `DELETE` dinamis di `src/modules/backup/backupService.js` (baris **1543**, **1548**,
  **1553**) berjalan hanya atas `tablesToImport`, yang difilter `EXPORT_TABLES.includes(t)` (baris
  **1444**). Tabel pendidikan **sengaja tidak** ada di `EXPORT_TABLES` (komentar eksplisit baris
  **223–225**, alasan perlindungan data anak), jadi loop itu **tidak pernah** menyentuh tabel
  pendidikan. `RESTRICT` tetap tidak terpicu.
- Yang **akan** terpengaruh adalah pemanggil `DELETE` di **tes** (baris 300, 324, 364) — memang itu
  ekspektasi yang dibalik di R3.
- Mode `replace` backup **tidak** menghapus `organizations`/`organization_units`, jadi CASCADE dari akar
  juga tidak terpicu.

##### Risiko, backup, rollback per butir

| Butir | Dampak data lama | Rebuild | Risiko utama | Backup | Kriteria rollback |
| --- | --- | --- | --- | --- | --- |
| D4 `archived_at` | Aditif, `NULL` = aktif | Tidak | query lama yang tidak menambah filter arsip ikut menampilkan data terarsip | Wajib | `ALTER TABLE ... DROP COLUMN` tidak ada di SQLite versi lama → rollback = rebuild ringan bila perlu |
| D3 `class_sessions` FK | Baris yatim membuat pembuatan FK **gagal** | Ya | harus bersihkan yatim dulu; RESTRICT mengubah hapus kelas jadi error | Wajib | `foreign_key_check` tidak kosong → batalkan transaksi |
| R1 `class_enrollments` | Constraint lama dilepas; `GRADUATED`/`REPEATED` jadi sah | **Ya** (satu kali) | dobel `ACTIVE` memblokir; salah urutan langkah 7–8 bisa menghapus data | Wajib | jumlah baris langkah 6 tidak sama, atau `foreign_key_check` berisi baris → rollback penuh |
| R2 RESTRICT riwayat | Tidak ada baris berubah; hanya aturan hapus | Ya, per tabel | hapus induk jadi gagal bagi kode yang belum memakai `archived_at` | Wajib | ada `DELETE` keras di kode yang jadi error → urungkan sampai jalur arsip siap |

Kriteria rollback umum: **transaksi belum `COMMIT`** → `ROLLBACK`; **sudah `COMMIT`** → pulihkan dari
backup berkas DB dan jalankan `PRAGMA foreign_key_check` sampai kosong.

#### 1.6.11 R6 — audit baca-saja: jalur `DELETE` pada `classes`/`students` — 2026-12-22

Perintah audit (baca-saja, tidak ada kode diubah):

```
grep -rn "DELETE FROM" --include=*.js --include=*.mjs --exclude-dir=node_modules . | grep -iE "classes|students|class_enrollments|attendance|assess"
grep -rn "DELETE FROM classes\|DELETE FROM students\|DELETE FROM class_enrollments" src/ public/ scripts/
grep -rn "DELETE FROM organizations\|DELETE FROM organization_units" src/
```

| Hasil | Path | Baris | Sifat |
| --- | --- | --- | --- |
| `DELETE FROM classes WHERE id = ?` | `tests/unit/education-schema.test.js` | **300** | **tes** (fixture), bukan jalur produksi |
| `DELETE FROM students WHERE id = ?` | `tests/unit/education-schema.test.js` | **324** | **tes** (fixture) |
| `DELETE FROM assessments WHERE id = ?` | `tests/unit/education-schema.test.js` | **364** | **tes** (fixture) |
| `DELETE FROM "${table}"` dinamis | `src/modules/backup/backupService.js` | **1543**, **1548**, **1553** | **tidak menjangkau** tabel pendidikan (lihat alasan di §1.6.10) |

**Kesimpulan audit:** **tidak ada satu pun** jalur kode produksi di `src/`, `public/`, atau `scripts/`
yang menjalankan `DELETE` pada `classes`, `students`, atau `class_enrollments`. Tidak ada modul
`src/modules/education/` — daftar modul berisi `auth, backup, finance, inventory, members,
notifications, organization, orgs, platform, rbac, support`. Ini **konsisten** dengan status modul
pendidikan yang **BELUM** terintegrasi (D10).

#### 1.6.8 Keputusan pemilik D1–D10 (Paket A) — 2026-12-22

| # | Keputusan | Status |
| --- | --- | --- |
| D1 | Indeks unik parsial `WHERE status = 'ACTIVE'` pada `class_enrollments` menggantikan `UNIQUE (class_id, student_id)` | **DISETUJUI SEBAGAI RANCANGAN** |
| D2 | Perluasan `CHECK` status: `GRADUATED`, `REPEATED` (perlu rebuild tabel) | **DISETUJUI SEBAGAI RANCANGAN** |
| D3 | FK baru `class_sessions` → `organizations` (CASCADE), `classes` (RESTRICT) | **DISETUJUI SEBAGAI RANCANGAN** |
| D4 | Larangan hard delete `classes`/`students`; `archived_at` + `RESTRICT` **setelah** API pendidikan ada | **DISETUJUI SEBAGAI RANCANGAN** (eksekusi ditunda) |
| D5 | Composite FK tenant/unit | **DITUNDA** — ditegakkan di lapisan API |
| D6 | Koreksi assertion tes berpremis salah | **DISETUJUI** — sudah dieksekusi, 12/12 hijau |
| D7 | Teks label `institutionGroup.education` / `institutionGroup.other` | **DISETUJUI** untuk teks; **edit locale DITUNDA** sampai kepemilikan berkas locale jelas |
| D8 | Duplikat berkas tes di path ber-root ganda | **TIDAK ADA AKSI** — dibiarkan |
| D9 | `migrations/0001`, `migrations/0030`, API/UI pendidikan | **DIBLOKIR** — tidak disentuh |
| D10 | Rilis/pratinjau/produksi pendidikan | **BELUM** — menunggu integrasi API/UI |

**Tidak ada berkas migrasi yang dibuat. `0001` dan `0030` tidak diubah. Tidak ada migrasi dijalankan.**

##### Rancangan aditif (belum dieksekusi) — untuk review saat API pendidikan dikerjakan

| D | Dampak ke data lama | Butuh rebuild tabel? | Risiko | Backup |
| --- | --- | --- | --- | --- |
| **D1** indeks unik parsial | Aditif; mengganti `UNIQUE (class_id, student_id)` melepas larangan. Bila sudah ada >1 baris `ACTIVE` untuk pasangan yang sama, pembuatan indeks **gagal** | Ya, hanya bila constraint lama dibuang (SQLite tidak bisa `DROP CONSTRAINT`); alternatif aman: biarkan constraint lama, tambah indeks sebagai langkah peralihan | Data lama yang dobel `ACTIVE` memblokir migrasi | Wajib |
| **D2** perluas `CHECK` status | Aditif terhadap nilai yang ada (`ACTIVE`/`MOVED`/`LEFT` tetap sah); data lama tidak perlu diubah | **Ya** (pola 12 langkah SQLite: `PRAGMA foreign_keys=OFF` → tabel baru → salin → drop lama → rename → indeks → FK → cek integritas → `PRAGMA foreign_key_check` → `COMMIT`) | Lupa `PRAGMA foreign_keys` menyebabkan FK anak menggantung; runtutan salah bisa menghapus data | Wajib |
| **D3** FK pada `class_sessions` | **Berisiko:** baris `class_sessions` dengan `organization_id`/`class_id` yatim akan gagal saat FK ditambahkan → perlu pembersihan lebih dulu | **Ya** | RESTRICT pada `classes` mengubah perilaku hapus kelas menjadi error bagi pemanggil lama | Wajib |
| **D4** larangan hard delete + `archived_at` | Aditif (`archived_at` NULL = aktif); tapi kode lama yang berharap `DELETE` sukses akan gagal | Tidak (kolom `nullable` + FK RESTRICT hanya bila perlu) | Harus setelah API pendidikan ada, kalau tidak alur hapus lama patah | Wajib |

Urutan eksekusi yang direncanakan (saat disetujui): **D3 → D1 → D2 → D4**, karena D3 memperbaiki
integritas induk lebih dulu, D1/D2 mengubah constraint pada `class_enrollments`, dan D4 terakhir
karena bergantung pada API.

---

## 2. REQUIREMENT PEMILIK — Direktori organisasi di menu Developer

**Status: requirement sudah diajukan pemilik, BELUM diimplementasikan, sebagian MENUNGGU KEPUTUSAN.**
Ini fitur **tata kelola platform / menu Developer**, bukan fitur sponsor.

### 2.1 Isi direktori yang diminta

- Jumlah organisasi.
- Nama organisasi.
- Jenis lembaga (`institution_type`).
- Wilayah.
- Kontak resmi.

### 2.2 Aturan akses pengelolaan (wajib)

- Panel Developer mengikuti **MFA**, **akun individual** (bukan akun bersama), **role-permission**, dan
  **audit log** — pola yang sudah ada di `src/modules/platform/` dan `docs/security/platform-staff.md`.
- Setiap akses, perubahan, dan ekspor direktori wajib tercatat di audit log.
- **Sponsor tidak otomatis memperoleh akses** ke data direktori mana pun. Data direktori organisasi
  dipisahkan dari data sponsor; keduanya tidak boleh bertukar aliran data secara diam-diam.
- Minimisasi data: simpan hanya kolom yang benar-benar ditampilkan; jangan menyalin data pribadi
  anggota ke direktori.

### 2.3 Keputusan pemilik yang MASIH TERBUKA

| # | Pertanyaan | Pilihan yang perlu diputuskan | Risiko bila salah |
| --- | --- | --- | --- |
| D1 | Siapa yang boleh melihat direktori? | publik / hanya pengguna terdaftar / hanya lembaga terdaftar / hanya staf platform | Menampilkan publik membuka data kontak ke pengambilan otomatis (scraping) |
| D2 | Kontak mana yang boleh ditampilkan? | tidak ada / surel generik / telepon kantor / keduanya, dengan tingkat verifikasi | "Kontak resmi" **tidak otomatis** boleh dipublikasikan |
| D3 | Apakah jumlah ditampilkan agregat atau rinci? | agregat (mis. per wilayah) / rinci per organisasi | Angka rinci dapat mengungkap organisasi kecil yang mudah diidentifikasi |
| D4 | Periode pembaruan & pemilik verifikasi kontak | siapa yang memverifikasi, seberapa sering | Kontak kedaluwarsa merusak kepercayaan dan bisa menyesatkan |

**Aturan untuk agen:** jangan menetapkan default "publik" dan jangan menganggap kontak resmi boleh
dipublikasikan tanpa keputusan D1–D4.

---

## 3. REQUIREMENT PEMILIK — Modul Pendidikan

**Status: kebutuhan disetujui untuk *direncanakan*. BELUM diimplementasikan.** Modul ini **bukan**
syarat rilis terdekat secara otomatis; masuknya ke ruang lingkup rilis butuh persetujuan pemilik.

### 3.1 Apa yang sudah ada (skema saja)

`migrations/0030_pendidikan_foundasi.sql` (337 baris) sudah membuat tabel:

`academic_years`, `classes`, `students`, `student_guardians`, `class_teachers`, `class_enrollments`,
`class_sessions`, `attendance_records`, `assessments`, `assessment_scores`

dan menyemai izin `assessment:view` serta `report:publish` untuk `role_unit_owner`,
`role_unit_leader`, `role_unit_secretary` (`:296–333`).

**Yang belum ada:** direktori `src/modules/education/` **tidak ada**; `workers/index.js` berisi **0**
kemunculan `api/education`; tidak satu pun berkas di `tests/` menyebut pendidikan. Jadi: **skema ada,
layanan dan rute belum**.

### 3.2 A. Data pendidikan

- Profil santri/siswa dan hubungan wali (`students`, `student_guardians`).
- Tahun ajaran, semester/periode, kelas/rombongan belajar, dan tingkat (`academic_years`, `classes`).
- Penugasan guru/ustadz/pengajar ke kelas dan pelajaran (`class_teachers`).
- Keanggotaan lintas unit dengan pembatasan akses yang jelas (`class_enrollments` + `unit_id`).

### 3.3 B. Absensi

- Absensi per tanggal, kelas, kegiatan atau sesi pelajaran (`attendance_records`, `class_sessions`).
- Status: hadir, izin, sakit, tanpa keterangan.
- Rekap per siswa, kelas, dan periode.
- Koreksi tercatat dengan **aktor, waktu, dan alasan**.

### 3.4 C. Daftar pelajaran dan jadwal

- Daftar mata pelajaran/materi.
- Penempatan pelajaran pada kelas/tingkat dan pengajar.
- Jadwal belajar sesuai unit dan periode.
- Materi TPQ dapat mencakup bacaan Al-Qur'an/Iqra, tahfidz, tajwid, dan materi diniyah —
  **konfigurasi mengikuti kebutuhan lembaga**, bukan kewajiban untuk semua jenis lembaga.

### 3.5 D. Kegiatan

- Kalender kegiatan belajar dan kegiatan lembaga.
- Peserta, penanggung jawab, jadwal, serta absensi kegiatan bila diperlukan.
- **Kegiatan dibedakan dari sesi pelajaran** supaya pencatatan tidak terduplikasi.

### 3.6 E. Penilaian dan kartu hasil belajar

- Komponen, skala, dan bobot penilaian yang dapat dikonfigurasi per lembaga.
- Catatan perkembangan belajar, capaian, dan komentar pengajar.
- Dukungan capaian bacaan/hafalan untuk lembaga yang membutuhkannya.
- Kartu penilaian/rapor per periode dengan alur **draft → pemeriksaan/pengesahan → publikasi** kepada
  siswa/wali yang berhak.
- Riwayat revisi: **jangan menimpa nilai yang sudah diterbitkan** tanpa jejak audit.
- **Format ini tidak boleh diklaim sebagai rapor resmi pemerintah atau integrasi resmi** tanpa
  verifikasi dan persetujuan.

### 3.7 F. Menu dinamis dan hak akses

- Menu menyesuaikan jenis lembaga, modul aktif, dan peran.
- Admin pendidikan mengelola konfigurasi sesuai kewenangannya.
- Pengajar hanya mengakses kelas/pelajaran yang ditugaskan.
- Wali hanya mengakses anak yang relasinya telah diverifikasi.
- Siswa hanya mengakses data sendiri yang diizinkan.
- Organisasi induk menerima **agregat secara default**; akses detail memerlukan izin eksplisit dan audit.
- **Developer tidak otomatis memperoleh akses isi data anak atau nilai** hanya karena mengelola platform.
- **Semua pembatasan ditegakkan di server**, bukan hanya disembunyikan di menu.

### 3.8 G. Privasi dan offline

- Data anak, absensi, dan nilai **tidak boleh** tampil publik atau dibagikan kepada sponsor.
- Rencanakan minimisasi data, retensi, ekspor terbatas, dan audit tindakan sensitif.
- Ikuti keputusan offline panel: baca data terakhir dengan penanda waktu/status sinkronisasi;
  **tulis diblokir saat offline**.
- Jangan menganggap data sensitif boleh tersimpan di semua perangkat; kebijakan penyimpanan lokal dan
  pencabutan akses masih **rancangan yang perlu ditinjau**.

---

## 4. Tahapan dan kriteria penerimaan

| Tahap | Isi | Prasyarat | Status |
| --- | --- | --- | --- |
| P0 | Fondasi organisasi/unit, identitas, relasi wali, permission, isolasi tenant | — | SEBAGIAN (fondasi & RBAC ada; relasi wali baru di skema) |
| P1 | Kelas, periode, pelajaran, penugasan pengajar | P0 | BELUM (skema saja) |
| P2 | Jadwal, kegiatan, absensi | P1 | BELUM |
| P3 | Penilaian dan kartu hasil belajar | P2 | BELUM |
| P4 | Pengujian akses, privasi anak, offline, regresi fitur lama | P3 | BELUM |

### 4.1 Uji penerimaan minimal (wajib sebelum modul dianggap selesai)

1. Pengajar tidak bisa membaca/mengubah kelas yang bukan tugasnya.
2. Wali tidak bisa membaca data anak lain.
3. Data antarunit/antaro­rganisasi tidak bocor (pola 404, bukan 403).
4. Rapor berstatus draft tidak terlihat oleh wali/siswa.
5. Koreksi absensi dan nilai memiliki jejak audit (aktor, waktu, alasan).
6. Modul pendidikan tidak muncul pada lembaga yang tidak mengaktifkannya.
7. Penambahan modul tidak merusak keuangan, inventaris, atau data lama (regresi `npm test`).

---

## 5. Koordinasi Agent (keadaan yang terlihat saat audit)

| Pohon kerja | Branch/HEAD | WIP | Tugas terakhir | Status |
| --- | --- | --- | --- | --- |
| `/projects/amanah-Community` | `feat/finance-module` @ `76a8a85` | 17 entri (termasuk `docs/roadmap.md`, `docs/sponsor-rencana.md`, `docs/audit-rilis-pra-merge.md`, `CHANGELOG.md`) | dokumen roadmap & sponsor | BELUM DIVERIFIKASI oleh Agent tersebut; **jangan disentuh** |
| `.local/wt-ui-buku-kas` | `feat/ui-buku-kas` @ `76a8a85` | 17 entri (inventaris) | inventaris + driver E2E | diverifikasi sesi ini (lihat §1) |
| `.local/wt-ui-keuangan-inventaris` | `feat/ui-keuangan-inventaris` @ `76a8a85` | 0 entri | — | bersih, tanpa laporan |
| `.local/wt-audit-finance` | detached @ `76a8a85` | 4 entri | audit keuangan | BELUM DIVERIFIKASI |
| `.local/wt-audit-exa1` | detached @ `c0b997c` | 0 entri | `wip: modul Exa search (EXA_ENABLED=false)` | BELUM DIVERIFIKASI |
| `.local/wt-audit-exa2` | detached @ `8415ad9` | 0 entri | Exa layanan eksperimental | BELUM DIVERIFIKASI |
| `.local/wt-audit-rilis` | `audit/rilis-integrasi` @ `a560069` | 0 entri | `ci: jalankan npm test pada push dan pull request` | BELUM DIVERIFIKASI (kemungkinan pemilik workflow CI) |
| `.local/wt` | detached @ `d643602` | 1 (`node_modules`) | keamanan akun & otorisasi | BELUM DIVERIFIKASI |

Aturan: minta laporan berbasis commit/berkas/tes dari Agent di pohon kerjanya sendiri. Yang belum
terverifikasi ditandai **BELUM DIVERIFIKASI**, bukan SELESAI.

---

## 6. Blocker dan keputusan pemilik

### Blocker teknis

1. **Runner E2E belum terisolasi** — sembilan skrip membuka `.local/dev.sqlite`. Wajib dipindahkan ke
   `AMANAH_DB_FILE` per skrip (pola `panel-inventaris.mjs:48`) + pembersihan berkas setelah uji,
   baru runner boleh dijalankan.
2. **Tidak ada rute movement inventaris** — transaksi masuk/keluar/koreksi tidak dapat dipanggil; stok
   hanya berubah lewat opname.
3. **Tidak ada stok awal saat membuat barang** — perlu keputusan bentuk: movement pembuka atau kolom
   stok awal.
4. **Belum ada uji eksplisit larangan menaikkan peran sendiri** — lubang cakupan, bukan bukti bug.
5. **Sesi masih `localStorage`** — prasyarat produksi menurut white paper.
6. **Migrasi & backup/restore belum diuji pada salinan disposable.**

### Blocker teknis — tambahan dari verifikasi skema pendidikan (2026-12-22)

7. **`class_sessions` tidak punya FOREIGN KEY apa pun** (`migrations/0030` baris 188–206: hanya
   `UNIQUE (class_id, held_on, subject)`). Akibatnya menghapus `classes` **tidak** ikut menghapus
   `class_sessions`, sehingga baris absensi dapat menjadi yatim. Status: **BELUM** ditutup; temuan
   **BELUM DIVERIFIKASI** dari sisi dampak produksi (belum ada data nyata).
8. **Rantai CASCADE menghapus riwayat nyata** — `students → attendance_records`,
   `students → assessment_scores`, `class_sessions → attendance_records`,
   `assessments → assessment_scores`, dan `organizations →` seluruh tabel anak. Terbukti oleh tes
   (lihat §1.6.2). Status: **MENUNGGU KEPUTUSAN** pemilik (hard delete vs arsip).
9. **Tidak ada composite FK batas tenant/unit** — anak bisa menunjuk entitas induk dari unit
   berbeda. Terbukti oleh tes B7. Status: **MENUNGGU KEPUTUSAN**.
10. **Klaim CASCADE `classes → attendance_records` DITARIK** — premis itu salah; lihat §1.6.2 dan
    usulan perbaikan assertion di §1.6.4. Status: tesnya sendiri **MENUNGGU KEPUTUSAN** pemilik
    sebelum diubah.
11. **Tidak ada uji yang membuktikan alur promosi API/UI pendidikan** — tes skema hanya membuktikan
    DDL berperilaku tertentu. Modul pendidikan **belum** siap pratinjau maupun produksi. Status:
    **BELUM**.

### Keputusan pemilik

- D1–D4 (direktori organisasi: akses, kontak, agregat vs rinci, pembaruan).
- Apakah modul pendidikan masuk ruang lingkup rilis terdekat atau tetap backlog.
- Apakah sponsor masuk ruang lingkup (dan modelnya).
- Persetujuan pratinjau yang berdampak eksternal, dan **persetujuan produksi eksplisit** secara
  terpisah. Permintaan "lanjut sampai rilis" **bukan** izin produksi.

---

## 7. Aturan untuk agen berikutnya

1. Jangan mengedit dokumen ini tanpa melaporkan `pwd`, branch, HEAD, `git status --short`,
   `git diff --stat`, berkas untracked, dan `git worktree list` lebih dulu.
2. Jangan menimpa dokumen untracked milik Agent lain di checkout utama.
3. Perbarui baris **hanya** bila ada bukti baru (berkas/kode/uji/perintah), dan tulis tanggal verifikasi.
4. Jangan menjalankan full E2E sebelum isolasi database dibuktikan.
5. Jangan menjalankan migrasi pada database yang dipertahankan.
6. Jangan mengubah status "BELUM DIVERIFIKASI" menjadi SELESAI tanpa bukti dari pohon kerja pemiliknya.

---

## 8. Paket C — Skema Pendidikan 0038, Probe B6b, dan Idempotensi (2026-12-22)

> Bagian ini **aditif**. Tidak ada baris lama di atas yang diubah. Semua angka di
> bawah berasal dari eksekusi nyata di worktree `.local/wt-ui-buku-kas`.

### 8.1 Hasil akhir suite unit

| Butir | Nilai |
|---|---|
| Perintah | `node --test tests/unit/education-schema.test.js` |
| Direktori | `/projects/amanah-Community/.local/wt-ui-buku-kas` |
| Node | v22.24.0 |
| Database | `:memory:` saja (tanpa DB yang dipertahankan) |
| Tes | **18** |
| Lulus | **17** |
| Gagal | **1** (hanya B6b) |
| Exit code | **1** |

Rincian per skenario:

- **Suite A — skema pendidikan, dukungan 0030+0001**: 5/5 lulus
  (identitas `students` stabil; pindah kelas membuat enrollment baru; riwayat wali/absensi/nilai terjaga; `ON DELETE RESTRICT` pada `academic_years` menolak; 16 `institution_type`).
- **Suite B — regresi pasca-0038**: B1, B2, B3, B4, B4b, B5, B6, **B7 lulus**; **B6b GAGAL**.
- **Uji upgrade dua tahap** (`0001`–`0037` → isi data → `0038`): lulus.
- **Tiga assertion idempotensi**: ketiganya lulus (lihat 8.3).
- **Blok diagnostik tahap 1**: lulus, tanpa `assert` (lihat 8.4).

### 8.2 B6b — `DIBLOKIR — MENUNGGU KEPUTUSAN PEMILIK`

Premis skenario **sudah diverifikasi benar**: organisasi yang diuji punya riwayat
lengkap, jadi ini bukan premis salah. Namun `DELETE FROM organizations` tetap
**BERHASIL** dan menghapus seluruh riwayat.

Bukti probe read-only (DB `:memory:`, probe sekali pakai di luar repo) pada skema
hasil `0038`, organisasi dengan riwayat lengkap (6 tabel, 1 baris masing-masing):

| Varian aksi FK anak ke `organizations` | Hasil `DELETE` | Pesan galat persis | Baris riwayat tersisa |
|---|---|---|---|
| (a) `CASCADE` — kondisi sekarang di `0038` | **BERHASIL** | — | **0 dari 6** (semua terhapus) |
| (b) `NO ACTION` immediate | **GAGAL** | `FOREIGN KEY constraint failed` | **6 dari 6** utuh |
| (c) `NO ACTION` DEFERRABLE INITIALLY DEFERRED | **GAGAL** | `FOREIGN KEY constraint failed` | **6 dari 6** utuh |
| (d) `RESTRICT` | **GAGAL** | `FOREIGN KEY constraint failed` | **6 dari 6** utuh |

`PRAGMA foreign_key_check` **kosong pada keempat varian**, sehingga penolakan pada
(b)/(c)/(d) menyala di akhir statement tanpa perlu `DEFERRABLE`.

`PRAGMA foreign_key_list` pada skema `0038` saat ini menunjukkan aksi
`organizations -> CASCADE` untuk **keenam** tabel riwayat: `class_enrollments`,
`attendance_records`, `class_sessions`, `assessments`, `assessment_scores`,
`student_guardians`.

**Temuan P3:** proteksi riwayat bisa **dilewati lewat jalur `organizations`**.
Cascade menghapus baris anak lebih dulu, sehingga `ON DELETE RESTRICT` pada
`classes`/`students`/`assessments` tidak pernah sempat menyala.

Assertion B6b **sengaja dibiarkan gagal** (exit code non-nol). Tidak dilembutkan,
tidak dilewati, tidak dihapus.

### 8.3 Tiga assertion idempotensi — diukur tepat sebelum dan sesudah eksekusi ulang tahap 2

Pengukuran dilakukan **tepat sebelum** dan **tepat sesudah** eksekusi ulang
direktori tahap 2 (`0038` saja). Angka tidak dibandingkan lintas keseluruhan
rangkaian dua tahap.

| Assertion | Bobot | Hasil terukur | Status |
|---|---|---|---|
| (a) jumlah baris tiap tabel riwayat tidak berubah | HARDASSERT | identik | **LULUS** |
| (b) skema tidak berubah: `archived_at`, indeks `ux_enroll_active`, aksi FK, `foreign_key_check` kosong | HARDASSERT | identik | **LULUS** |
| (c) pertumbuhan `schema_migrations` pada eksekusi ulang tahap 2 | HARDASSERT | **23 → 23** (nol) | **LULUS** |

Assertion (c) sekaligus menjadi penangkap hijau palsu: bila `0038` tercatat ulang,
artinya `execTolerant` menelan galat `duplicate column name` dan melaporkan
"sukses" palsu.

### 8.4 Blok diagnostik terpisah — karakteristik loader pada tahap 1

Blok ini **tanpa `assert`** (hanya `t.diagnostic`), sehingga tidak boleh merah dan
tidak menjadi hijau palsu. Terukur: eksekusi ulang tahap 1 (`0001`–`0037`, 27
berkas) menambah **tepat lima baris** — `0001`–`0005` — sehingga `schema_migrations`
**22 → 27**, tanpa mengubah skema maupun data.

Sebabnya: `applyMigrations` mencatat berkas **setelah** dijalankan, ke tabel
`schema_migrations` yang baru **dibuat oleh `0006`**. Karena itu `0001`–`0005`
tidak bisa mendaftar pada pass pertama.

**PERINGATAN KELENGKAPAN:** `schema_migrations` **TIDAK lengkap** untuk migrasi
`0001`–`0005` (23 baris padahal berkas 28) sehingga **tidak boleh dipakai sebagai
bukti kelengkapan migrasi yang diterapkan**. Untuk memastikan kelengkapan, periksa
objek skema di `sqlite_master`, bukan daftar di `schema_migrations`.

### 8.5 Rekomendasi `organizations → RESTRICT` — `MENUNGGU KEPUTUSAN`

Karena (b), (c), dan (d) sama-sama menolak, rekomendasi rancangan lanjutan `0038`
adalah mengubah FK anak ke `organizations` dari `CASCADE` menjadi **`RESTRICT`**,
konsisten dengan aksi yang sudah dipakai pada `classes`/`students`/`assessments`.

**Konsekuensi produk (keputusan pemilik, bukan keputusan teknis):** dengan
`RESTRICT`, organisasi yang sudah punya riwayat pendidikan **tidak dapat dihapus
sama sekali**; penghapusan harus melalui **jalur arsip** (`archived_at`).

Status: **`MENUNGGU KEPUTUSAN`**. Tidak dieksekusi.

### 8.6 Keterbatasan loader — butir terpisah, BUKAN bagian Paket C

Kandidat paket tersendiri dengan pemilik tunggal `src/core/db.js`:

1. `applyMigrations` **tidak melakukan skip** migrasi yang sudah tercatat.
2. `execTolerant` **hanya menelan** galat `duplicate column name`; galat lain tetap diteruskan.

Butir ini dicatat sebagai pekerjaan terpisah dan **tidak** diubah pada Paket C.
`src/core/db.js` tidak disentuh.

### 8.7 Status modul pendidikan

| Aspek | Status |
|---|---|
| Roadmap | **SEBAGIAN** — skema dan migrasi `:memory:` siap; API/UI **BELUM** |
| Integrasi | **BELUM** |
| Kesiapan rilis | **belum siap pratinjau maupun produksi** |

### 8.8 Prasyarat sebelum `0038` diterapkan ke DB nyata

1. **Backup wajib.**
2. **Validasi/pembersihan baris yatim** `class_sessions` (baris yang `class_id`-nya sudah tidak ada).
3. **Keputusan pemilik** atas `organizations → RESTRICT` (lihat 8.5).
4. **Persetujuan terpisah** sebelum migrasi dijalankan pada DB yang dipertahankan.
5. Periksa juga bahwa `ux_enroll_active` bisa dibuat:
   `SELECT class_id, student_id, COUNT(*) FROM class_enrollments WHERE status='ACTIVE' GROUP BY 1,2 HAVING COUNT(*) > 1;`
   hasilnya **harus kosong**.

### 8.9 Ringkasan isi `migrations/0038_pendidikan_arsip_dan_restrict.sql` (345 baris)

- **Arsip lunak:** `ALTER TABLE classes ADD COLUMN archived_at TEXT;` dan
  `ALTER TABLE students ADD COLUMN archived_at TEXT;` (`NULL` = aktif), tanpa rebuild.
- **Enam tabel di-rebuild** dengan pola `CREATE TABLE <t>__new` → `INSERT ... SELECT`
  → `DROP TABLE <t>` lama → `ALTER TABLE <t>__new RENAME TO <t>`. Urutan drop lama
  mengikuti dependensi: `attendance_records`, `assessment_scores`,
  `class_enrollments`, `class_sessions`, `assessments`, `student_guardians`.
- **Indeks ikut hilang** bersama `DROP TABLE` dan **dibuat ulang**: `idx_class_sessions_org`,
  `idx_class_sessions_class`, `idx_enrollments_student`, `idx_enrollments_class`,
  `idx_assessments_class`, `idx_scores_student`, `idx_attendance_student`,
  `idx_attendance_org`, `idx_student_guardians_user`, `idx_student_guardians_student`,
  plus `ux_enroll_active` (unik parsial pada `status='ACTIVE'`).
- **Aksi FK per tabel** (hasil `PRAGMA foreign_key_list`): `organizations` → `CASCADE`
  pada keenam tabel; `classes` → `RESTRICT` (dari `class_sessions` dan `class_enrollments`);
  `students` → `RESTRICT`; `assessments` → `RESTRICT` (dari `assessment_scores`);
  `class_sessions` → `RESTRICT` (dari `attendance_records`); `academic_years` → `RESTRICT`;
  `users` → `CASCADE` (hanya `student_guardians.guardian_user_id`, disengaja).
- **`class_teachers` TIDAK disentuh** oleh `0038` dan tetap `CASCADE` seperti di `0030`
  (`organizations`, `classes`, `users`), sesuai klasifikasi P3.
- Diakhiri `PRAGMA foreign_keys = ON;` dan `PRAGMA foreign_key_check;` yang hanya
  melaporkan, tidak menggagalkan migrasi.

---

## 9. Penanda Known Failing & Keputusan yang Masih Menunggu (2026-12-22)

> Bagian ini **aditif**. Tidak ada baris lama yang diubah, dan B6b **tidak**
> dilembutkan, dilewati, atau dihapus.

### 9.1 PENANDA KNOWN FAILING — untuk gerbang CI

**`tests/unit/education-schema.test.js` saat ini SELALU exit 1 karena B6b.**

| Butir | Nilai |
|---|---|
| Berkas | `tests/unit/education-schema.test.js` |
| Perintah | `node --test tests/unit/education-schema.test.js` |
| Tes / lulus / gagal | 18 / 17 / **1** |
| Kegagalan | **hanya** `B6b DELETE organizations tetap CASCADE; organisasi berkelas tetap ditolak` (baris 341) |
| Exit code | **1** — selalu, sampai keputusan pemilik diambil |
| Sifat kegagalan | **`known failing` yang DISENGAJA — BUKAN regresi** |

**Peringatan untuk gerbang CI:** exit code 1 dari berkas ini **bukan** tanda
regresi dan **bukan** tanda berkas rusak. Ia adalah penanda temuan P3 yang belum
diputuskan pemilik (lihat 8.2 dan 9.2). Gerbang CI yang akan datang **wajib**
memperlakukan B6b sebagai pengecualian yang terdaftar secara eksplisit, dan
**tidak boleh** menganggap berkas ini hijau sampai B6b benar-benar diperbaiki.

Yang **tidak boleh** dilakukan terhadap B6b: dilembutkan, di-`skip`, dihapus,
diubah menjadi `todo`, atau diubah assertion-nya agar hijau.

#### 9.1-SUPERSEDING (2026-12-23) — PENANDA DI ATAS TIDAK LAGI BERLAKU

> **Catatan superseding. Seluruh isi 9.1 di atas dipertahankan APA ADANYA
> sebagai riwayat dan bukti temuan, BUKAN sebagai instruksi aktif.**

| Butir | Nilai lama (9.1, 2026-12-22) | Nilai sekarang (terverifikasi 2026-12-23) |
|---|---|---|
| Tes / lulus / gagal | 18 / 17 / **1** | **19 / 19 / 0** |
| Kegagalan | `B6b` (CASCADE membocorkan riwayat) | **tidak ada** |
| Exit code | **1** — selalu | **0** |
| Status untuk gerbang CI | pengecualian terdaftar, jangan dianggap hijau | **boleh dianggap hijau** |

- **`tests/unit/education-schema.test.js` kini 19/19 lulus dengan exit code 0.**
- Penanda "`SELALU exit 1 karena B6b`" **TIDAK lagi berlaku** sejak 2026-12-23.
- **Gerbang CI BOLEH memperlakukan berkas ini sebagai hijau** sejak tanggal
  verifikasi ini. Pengecualian B6b yang diminta 9.1 **dicabut**; tidak ada lagi
  tes yang perlu didaftarkan sebagai `known failing` di berkas ini.
- Penyebabnya bukan pelunakan tes: `B6b` diperbaiki dari akarnya dengan
  mengubah aksi FK (lihat 10.13 dan 9.2), bukan dengan mengubah ekspektasinya.
- Larangan lama tetap berlaku untuk ke depan: `B6b`/`B6c` **tidak boleh**
  dilembutkan, di-`skip`, dihapus, atau diubah menjadi `todo`.

### 9.2 `organizations → RESTRICT` pada rancangan lanjutan `0038`

- **Status: `MENUNGGU KEPUTUSAN PEMILIK`.**
- **Rekomendasi Controller: `RESTRICT`.**
- **Konsekuensi yang harus dipahami pemilik:** organisasi yang sudah memiliki
  riwayat pendidikan **tidak dapat dihapus sama sekali**; penghapusan harus
  melalui **jalur arsip** (`archived_at`).
- Bukti pendukung: probe empat varian di 8.2 — `CASCADE` menghapus seluruh
  riwayat (0 dari 6 baris tersisa), sedangkan `NO ACTION` immediate,
  `NO ACTION` deferred, dan `RESTRICT` ketiganya menolak dengan
  `FOREIGN KEY constraint failed` dan mempertahankan 6 dari 6 baris.
- **Tidak dieksekusi.** `0038`, `0001`, dan `0030` tidak diubah.

#### 9.2-SUPERSEDING (2026-12-23) — STATUS DI ATAS TIDAK LAGI BERLAKU

> **Catatan superseding. Seluruh isi 9.2 di atas dipertahankan APA ADANYA
> sebagai riwayat keputusan, BUKAN sebagai instruksi aktif.**

- **Keputusan `organizations → RESTRICT` TELAH DIEKSEKUSI** pada **Paket H**
  (lihat **10.13**): keenam tabel riwayat — `class_sessions`,
  `class_enrollments`, `assessments`, `assessment_scores`,
  `attendance_records`, `student_guardians` — kini memakai
  `ON DELETE RESTRICT` terhadap `organizations`.
- Status **`MENUNGGU KEPUTUSAN PEMILIK`** pada 9.2 **TIDAK lagi berlaku**.
  Pemilik sudah memutuskan dan eksekusinya sudah diverifikasi (19/19 lulus,
  exit 0).
- Bukti yang dulu "menunggu" sudah menjadi kenyataan skema: varian `RESTRICT`
  diadopsi, dan `CASCADE` yang membocorkan riwayat sudah tidak ada pada keenam
  tabel tersebut.
- **Konsekuensi yang tetap berlaku:** organisasi yang sudah memiliki riwayat
  pendidikan **tidak dapat dihapus sama sekali**; penghapusan harus melalui
  **jalur arsip** (`archived_at`).
- **Catatan:** baris lama 9.2 menyebut "`0038`, `0001`, dan `0030` tidak
  diubah" — itu benar untuk `0001` dan `0030` (masih tidak diubah), sedangkan
  `0038` **memang diubah** di Paket H. Kalimat lama dibiarkan sebagai riwayat
  dan dikoreksi di sini, bukan ditimpa.
- Butir yang **masih** terbuka bukan 9.2 melainkan **9.2.1** (lubang `B6c`:
  `classes`/`students`/`academic_years`/`class_teachers`).

#### 9.2.1 HUTANG TERBUKA — lubang `B6c` (`classes` / `students` / `academic_years` masih CASCADE)

- **Status: `MENUNGGU KEPUTUSAN PEMILIK`** — untuk **penjadwalan** paketnya,
  bukan untuk isinya.
- **Apa lubangnya.** `0038` hanya membangun ulang keenam tabel riwayat. Tiga
  tabel pendidikan lain — **`classes`, `students`, `academic_years`** — dan
  **`class_teachers`** sebagai pendampingnya **tidak** dibangun ulang, sehingga
  FK `organizations ... ON DELETE CASCADE` dari `0001`/`0030` di sana **masih
  berlaku**. Akibatnya organisasi yang punya kelas tetapi **nol** baris riwayat
  masih dapat dihapus, dan kelas/tahun ajarannya ikut tersapu. Perilaku ini
  dikunci sebagai **assertion yang harus dibalik** di tes `B6c`, berlabel
  `LUBANG DIKETAHUI`.
- **Cakupan paket lanjutan yang akan menutupnya** (disebut sebagai lingkup,
  **bukan** rancangan): me-rebuild **`classes`**, **`students`**,
  **`academic_years`**, dan **`class_teachers`** sebagai pendamping, sehingga
  seluruh rujukan ke `organizations` pada tabel pendidikan bersikap tegas
  seperti keenam tabel riwayat pasca-0038. Urutan langkah, SQL, dan bentuk
  migrasinya **sengaja belum ditulis** pada giliran ini — itu pekerjaan paket
  tersebut, dan harus disetujui lebih dulu.
- **Alasan penundaan (terbukti, bukan dugaan).** Temuan **R6**: **tidak ada
  jalur `DELETE FROM organizations` di kode produksi** — tidak ada rute
  `DELETE` untuk organisasi di `workers/index.js`, dan tidak ada pernyataan
  `DELETE FROM organizations` di `src/`, `workers/`, maupun `public/`. Karena
  itu lubang ini **belum dapat dieksploitasi lewat aplikasi** pada keadaan kode
  sekarang; ia baru menjadi risiko bila jalur hapus-organisasi dibuat.
- **Kapan wajib ditutup.** Sebelum — atau bersamaan dengan — paket yang
  menambahkan jalur hapus/arsip organisasi. Assertion `B6c` disiapkan sebagai
  alarm: ia akan **gagal** begitu migrasi lanjutan menutup jalur ini, dan pada
  saat itu assertion-nya **dibalik**, bukan dihapus.

### 9.3 Paket loader `src/core/db.js`

- **Status: `DITUNDA`.**
- **Alasan tertulis:** `src/core/db.js` adalah **kode bersama seluruh modul dan
  seluruh worktree**. Mengubahnya sekarang akan menyentuh pekerjaan Agent lain
  yang masih WIP di beberapa worktree sekaligus.
- **Syarat mulai:** dikerjakan **setelah WIP lintas worktree dikonsolidasikan**,
  dengan **pemilik tunggal** (satu Agent, satu tanggung jawab).
- Isi paket: (1) `applyMigrations` tidak melakukan skip migrasi yang sudah
  tercatat; (2) `execTolerant` hanya menelan `duplicate column name`.
- **Bukan bagian Paket C.** `src/core/db.js` tidak disentuh pada Paket C.

### 9.4 Pengamatan ukuran dokumen checklist

Dokumen ini kini **833 baris** (bertambah dari 678 baris sebelum bagian `## 8`).
Ukuran itu **layak dipertimbangkan** untuk dipisah menjadi **ringkasan vs
lampiran** pada paket dokumen tersendiri.

**Pemisahan TIDAK dilakukan pada giliran ini.** Butir ini hanya pengamatan agar
tidak hilang; keputusan pemisahan menunggu keputusan pemilik.

**Pembaruan ukuran (setelah bagian `## 9` ditulis):** dokumen ini kini **896
baris** (sha1 `e2741f4c94c4285b2736489021ecd30feca5e443` pada saat pengukuran
sebelum baris ini ditambahkan). Angka 833 pada paragraf di atas adalah ukuran
tepat sebelum bagian `## 9` ada, bukan ukuran akhir.

## 10. Paket D: Konsolidasi WIP Lintas Worktree

Bagian ini **aditif**. Isinya catatan hasil Paket D (baca-saja: tidak ada berkas,
worktree, atau kode yang diubah, dipindahkan, atau dibersihkan). Tidak ada commit,
push, merge, rebase, atau deploy pada paket ini.

### 10.1 Daftar 11 worktree, branch, HEAD, dan status

| # | Path | Branch | HEAD | Status `git status --porcelain` |
|---|---|---|---|---|
| 1 | `/projects/amanah-Community` | `feat/finance-module` | `76a8a854` | 23 baris (16 `M`, 7 `??`) |
| 2 | `.local/wt` | (detached) | `d6436028` | 1 baris (`?? node_modules`) |
| 3 | `.local/wt-audit-exa1` | (detached) | `c0b997c0` | 0 baris (bersih) |
| 4 | `.local/wt-audit-exa2` | (detached) | `8415ad96` | 0 baris (bersih) |
| 5 | `.local/wt-audit-finance` | (detached) | `76a8a854` | 4 baris (2 `M`, 2 `??`) |
| 6 | `.local/wt-audit-rilis` | `audit/rilis-integrasi` | `a5600698` | 0 baris (bersih) |
| 7 | `.local/wt-sponsor-display` | `feat/sponsor-display` | `76a8a854` | 7 baris (7 `??`) |
| 8 | `.local/wt-ui-buku-kas` | `feat/ui-buku-kas` | `76a8a854` | 26 baris (18 `M`, 8 `??`) |
| 9 | `.local/wt-ui-keuangan-inventaris` | `feat/ui-keuangan-inventaris` | `76a8a854` | 0 baris (bersih) |
| 10 | `/tmp/wtchk` | (detached) | `76a8a854` | 1 baris (`?? node_modules`) |
| 11 | `/tmp/wtmain` | (detached) | `a5600698` | 1 baris (`?? node_modules`) |

Empat branch (`feat/finance-module`, `feat/sponsor-display`, `feat/ui-buku-kas`,
`feat/ui-keuangan-inventaris`) menunjuk ke commit yang sama, `76a8a854`; perbedaan
antarworktree hanya ada di pohon kerja, bukan di riwayat commit.

### 10.2 `workers/index.js`: dua versi dengan perubahan SALING LEPAS (bukan superset)

Dua isi berbeda, dan **tidak ada yang merupakan superset dari yang lain**:

- sha `cf821d7b3eb798b6` — checkout utama (#1) **dan** `wt-audit-finance` (#5), identik
  byte-per-byte.
- sha `b45cd7f3c93678ab` — `wt-ui-buku-kas` (#8).

Perubahan di `cf821d7b…` yang **tidak** ada di `b45cd7f3…`:

| Hunk | Lokasi | Isi |
|---|---|---|
| 1 | `@@ -1574` | `listAccounts` mengirim `unitId: guard.context.unitId \|\| null` |
| 2 | `@@ -1726` | `listTransactions` mengirim `categoryId`, `direction`, dan `offset` (selain `limit`) |

Perubahan di `b45cd7f3…` yang **tidak** ada di `cf821d7b…`:

| Hunk | Lokasi | Isi |
|---|---|---|
| 3 | `@@ -1999` | guard inventaris mengembalikan `reason: 'NO_CONTEXT'` |
| 4 | `@@ -2012` | guard inventaris mengembalikan `reason: 'NO_UNIT'` |
| 5 | `@@ -2029` | guard inventaris mengembalikan `reason: 'NO_PERMISSION'` |
| 6 | `@@ -2055` (+50 baris) | helper `inventoryGuard` + blok `inventoryService.findItemOwner` dan `findStocktakeOwner` |
| 7 | `@@ -2108` | pemeriksaan pemilik `findItemOwner` pada aksi item |
| 8 | `@@ -2203` | pemeriksaan pemilik `findStocktakeOwner` pada aksi stocktake |
| 9 | `@@ -2248` | pemeriksaan pemilik `findStocktakeOwner` (`completeOwner`) pada penyelesaian stocktake |

**Koreksi hitungan:** `diff -u` antara kedua versi menghasilkan **9 hunk header**, bukan 7.
Angka 7 pada laporan awal Paket D berasal dari pengelompokan (hunk 3–5 dihitung satu dan
hunk 7–9 dihitung satu). Rincian per-hunk di atas adalah hitungan mentah yang benar.

**Regresi yang timbul bila salah satu dipilih mentah:**

- Memilih `b45cd7f3…` mentah (membuang perubahan `cf821d7b…`): `listAccounts` kehilangan
  penyaringan `unitId`, sehingga akun kas yang dikembalikan tidak lagi dibatasi unit
  konteks; `listTransactions` kehilangan `categoryId`, `direction`, dan `offset`,
  sehingga filter kategori/arah tidak berfungsi dan paginasi kembali ke halaman pertama
  (tidak ada `offset`).
- Memilih `cf821d7b…` mentah (membuang perubahan `b45cd7f3…`): guard inventaris kehilangan
  kode `reason`, dan tiga pemeriksaan pemilik item/stocktake hilang, sehingga operasi
  item dan stocktake tidak lagi memeriksa pemilik sebelum dijalankan.

### 10.3 Fakta rute: 48 rute `/api/...` identik di kedua versi

Daftar rute `/api/...` di `cf821d7b…` dan `b45cd7f3…` **sama persis**: 48 rute unik di
masing-masing versi, dan perbandingan dua arah menghasilkan **nol** rute yang hanya ada di
salah satu versi. Perbedaan kedua versi berada di isi handler, bukan di himpunan rute.

### 10.4 Locale: `wt-ui-buku-kas` adalah superset ketat

| Ukuran | Checkout utama | `wt-ui-buku-kas` |
|---|---|---|
| Kunci `finance.*` | 0 | 53 |
| Total kunci | 479 | 609 |
| Kunci yang hanya ada di sisi ini | **0** | **130** |

Rincian 130 kunci tambahan di `wt-ui-buku-kas`: `inventory.*` 75, `finance.*` 53,
`units.*` 2. Karena kunci yang hanya ada di checkout utama berjumlah **0** pada keempat
locale (`id`, `en`, `ar`, `zh-Hans`), isi `wt-ui-buku-kas` adalah **superset ketat**.

**Kunci yang nilainya berbeda di kedua sisi — hanya satu, di keempat locale:**
`institution.SOCIAL_ORGANIZATION`.

| Locale | Nilai checkout utama | Nilai `wt-ui-buku-kas` |
|---|---|---|
| `id` | `Organisasi sosial, kemanusiaan, bencana, dan lainnya` | `Organisasi Sosial` |
| `en` | `Social, humanitarian, disaster and other organisations` | `Social organisation` |
| `ar` | `منظمات اجتماعية وإنسانية وكوارث وأخرى` | `منظمة اجتماعية` |
| `zh-Hans` | `社会、人道、灾害及其他组织` | `社会组织` |

Artinya: penggabungan locale bukan sekadar "tambah 130 kunci" — ada satu kunci yang
nilainya harus dipilih, bukan diambil dari salah satu sisi secara otomatis.

### 10.5 `sw.js`: v27 bergantung pada `inventory-ui.js` yang belum dilacak

Tiga versi, tidak ada yang sama:

| `VERSION` | sha256 | Baris | Worktree |
|---|---|---|---|
| `amanah-v25` | `40a265b6…` | 183 | `wt-audit-finance` (#5) |
| `amanah-v26` | `58395de7…` | 183 | checkout utama (#1) |
| `amanah-v27` | `71999d75…` | 187 | `wt-ui-buku-kas` (#8) |

`v25` dan `v26` hanya berbeda pada nilai `VERSION`; daftar `SHELL` keduanya 13 entri dan
strategi listener-nya sama. `v27` menambahkan entri ke-14 `/src/inventory-ui.js` beserta
4 baris komentar; strategi listener tetap sama.

**Ketergantungan yang perlu dicatat:** `v27` mencache `/src/inventory-ui.js`, sedangkan
berkas itu berstatus `??` (belum dilacak) di `wt-ui-buku-kas`. Bila `sw.js` versi `v27`
digabungkan tanpa ikut membawa `public/src/inventory-ui.js`, precache akan menunjuk berkas
yang tidak ada di repositori.

### 10.6 Koreksi pelaksana terhadap laporan awal

- **D1:** `tests/e2e/*.mjs` dan `tests/unit/inventory-*` **hanya** ada di
  `wt-ui-buku-kas`. Worktree `wt-ui-keuangan-inventaris` **bersih total (0 baris)** dan
  tidak memegang WIP inventaris apa pun. Pemilik berdasarkan bukti: `wt-ui-buku-kas`.
- **D2:** `docs/kontrol-proyek-lintas-agent.md` **hanya** ada di `wt-ui-buku-kas` (berstatus
  `??`); checkout utama tidak memuatnya. Lokasi bukti berbeda dari laporan awal sehingga
  kepemilikannya dicatat sebagai menunggu keputusan.

### 10.7 Duplikat-root

`projects/amanah-Community/.local/wt-ui-buku-kas/tests/unit/` memuat tepat 2 berkas yang
**tidak terlihat di `git status`** karena tertutup `.gitignore:15` (`.local/`):

| Berkas | Baris | sha256 | Tanggal |
|---|---|---|---|
| `education-schema.test.js` | 374 | `7b80b12a…` | 22 Des 16:40 |
| `debug-test.js` | 70 | `9ab13211…` | 22 Des 16:44 |

Pembanding `tests/unit/education-schema.test.js` milik Paket C: 804 baris, sha `c8906e36…`.
Versi 374 memuat blok `describe('skema pendidikan — gap 0030 (temuan untuk review)')` dengan
7 tes yang menguji perilaku **sebelum** `0038`; versi 804 memuat tiga blok `describe`
(`pasca-0038` B1–B7 termasuk B6b, `upgrade 0001–0037 → 0038` dua tahap, dan idempotensi)
yang tidak ada di versi 374. Lima tes dasar (`dukungan 0030+0001`) ada di keduanya.
`debug-test.js` (70 baris) membuat DB lewat `createTestDatabase()` (di memori, bukan DB
yang dipertahankan), menjalankan satu tes `'debug pindah/naik'` berisi deret `INSERT` dan
satu `SELECT`, lalu `db.close()`. Kedua berkas: **menunggu keputusan pemilik**
(hapus, integrasikan, atau biarkan). Tidak ada yang diubah pada Paket D.

### 10.8 Status butir keputusan D1–D6

Penomoran ini adalah label butir keputusan Paket D, bukan riwayat baru.

| Butir | Isi | Status |
|---|---|---|
| D1 | Koreksi: berkas inventaris hanya di `wt-ui-buku-kas` | **diterima Controller** (koreksi faktual, tanpa perubahan berkas) |
| D2 | Koreksi: `docs/kontrol-proyek-lintas-agent.md` hanya di `wt-ui-buku-kas` | **diterima Controller** sebagai koreksi; kepemilikan tetap menunggu |
| D3 | `workers/index.js` dua versi saling lepas | **MENUNGGU KEPUTUSAN PEMILIK** |
| D4 | Locale 53 kunci `finance.*` (+130 total) di `wt-ui-buku-kas` | **MENUNGGU KEPUTUSAN PEMILIK** |
| D5 | `sw.js` tiga versi (`v25`/`v26`/`v27`) | **MENUNGGU KEPUTUSAN PEMILIK** |
| D6 | Duplikat-root `projects/.../tests/unit/` | **MENUNGGU KEPUTUSAN PEMILIK** |

### 10.9 Rekomendasi pembuangan worktree — `MENUNGGU PERSETUJUAN PEMILIK`

**Tidak ada worktree yang dibuang pada giliran ini.** Daftar ini rekomendasi, bukan tindakan.

| Path | HEAD | Alasan | Status |
|---|---|---|---|
| `.local/wt` | `d6436028` | hanya `?? node_modules` | MENUNGGU PERSETUJUAN PEMILIK |
| `/tmp/wtchk` | `76a8a854` | hanya `?? node_modules` | MENUNGGU PERSETUJUAN PEMILIK |
| `/tmp/wtmain` | `a5600698` | hanya `?? node_modules` | MENUNGGU PERSETUJUAN PEMILIK |
| `.local/wt-audit-exa1` | `c0b997c0` | bersih total (0 baris) | MENUNGGU PERSETUJUAN PEMILIK |
| `.local/wt-audit-exa2` | `8415ad96` | bersih total (0 baris) | MENUNGGU PERSETUJUAN PEMILIK |
| `.local/wt-audit-rilis` | `a5600698` | bersih; branch 0 ahead / 0 behind `origin/main`; 348 MB | MENUNGGU PERSETUJUAN PEMILIK |
| `.local/wt-ui-keuangan-inventaris` | `76a8a854` | bersih; commit identik checkout utama | MENUNGGU PERSETUJUAN PEMILIK |

**Tidak direkomendasikan dibuang** (memegang WIP): `.local/wt-ui-buku-kas` (26 baris),
`.local/wt-audit-finance` (4 baris), `.local/wt-sponsor-display` (7 `??`), dan checkout
utama `/projects/amanah-Community` (23 baris).

### 10.10 Paket F — keputusan Controller A dengan prasyarat superset

Butir ini aditif; tidak ada baris lama yang ditimpa. Pelaksanaan: 23 Des 2026, worktree
`.local/wt-ui-buku-kas`.

**Koreksi atas laporan awal:** `src/modules/finance/financeService.js` #8 (wt-ui-buku-kas,
sha `b1e33fb9…`) **bukan** identik dengan #1/#5, dan **bukan** versi yang lebih tua dari
checkout utama (sha `64e46108…`). Checkout utama adalah **superset**: #8 tidak memuat
`offset`/`categoryId`/`direction` di `listTransactions`, tidak memuat `balance` di
`listAccounts`, tidak menyaring `unitId` di `listAccounts`, dan tidak menghitung saldo di
`getAccount`.

**Hasil uji superset ketat tiga butir (prasyarat wajib sebelum penyalinan):**

| Butir | Hasil |
|---|---|
| (a) fungsi/ekspor yang ada di #8 tetapi tidak di checkout utama | **kosong** — himpunan ekspor identik: `PERIOD_STATUSES`, `PERIOD_KINDS`, `FinanceError`, `assertDate`, `monthRange`, `yearRange`, `FinanceService`; 18 metode kelas identik (`listAccounts`, `listTransactions`, `totalsInRange`, `openingBalance`, ai lain), tidak ada satu pun metode milik #8 yang hilang |
| (b) fungsi/ekspor yang ada di checkout utama tetapi tidak di #8 | **kosong** (himpunan sama; yang berbeda adalah *isi* metode, bukan keberadaannya) |
| (c) perubahan perilaku di #8 yang tidak ada di checkout utama | **kosong** — satu-satunya selisih adalah hal-hal yang **ditambahkan** di checkout utama, bukan di #8; tidak ada perilaku khas #8 yang harus dipertahankan |

**Keputusan A diterima.** Alasan penolakan alternatif:
- **B (tambal minimal)** ditolak: menambal hanya `categoryId`/`direction`/`offset` akan membuat
  `unitId` yang dikirim `workers/index.js` menjadi parameter mati, sehingga `listAccounts`
  tetap mengembalikan kas **seluruh organisasi** kepada pemegang izin unit — celah otorisasi
  lintas-unit.
- **C (tunda)** ditolak: meninggalkan keadaan setengah-merge, di mana `workers/index.js` sudah
  mengirim `unitId`/`offset` ke layanan yang mengabaikannya.

**Penyalinan.** `cp src/modules/finance/financeService.js .local/wt-ui-buku-kas/src/modules/finance/financeService.js`;
sha256 sesudah salin **`64e46108ca5350215874fa9b533cfec320b789a783ad15847a08740e9e3cd500`** pada
keduanya, `diff -q` → identik. Bukti grep di worktree:

| Simbol | Baris |
|---|---|
| `listAccounts({ organizationId, unitId = null, … })` | 607 |
| `AND (? IS NULL OR a.unit_id = ?)` | 626 |
| `offset = 0` (tanda tangan `listTransactions`) | 495 |
| `Math.max(Number(offset) || 0, 0)` (jepit ≥ 0) | 564 |
| `balance: opening + Number(r.movement \|\| 0)` (`listAccounts` / `getAccount`) | 652 / 1144 |
| `categoryId = null` / `direction = null` | 488 / 491 |

**Locale.** `institution.SOCIAL_ORGANIZATION` baris 357 pada keempat berkas disamakan dengan
checkout utama: `id` "Organisasi sosial, kemanusiaan, bencana, dan lainnya", `en` "Social,
humanitarian, disaster and other organisations", `ar` "منظمات اجتماعية وإنسانية وكوارث وأخرى",
`zh-Hans` "社会、人道、灾害及其他组织". Tidak ada kunci lain yang diubah; 130 kunci tambahan utuh.

**Duplikat-root — tiga pemeriksaan pra-hapus (lolos):**
1. `realpath` kedua berkas nested → `/projects/amanah-Community/projects/amanah-Community/.local/...`,
   **tidak** menunjuk ke worktree asli (`/projects/amanah-Community/.local/...`).
2. `stat` → `Links: 1` pada keduanya (inode 3711304 dan 5688094, device 253,44) — tidak ada
   hardlink ke worktree asli.
3. sha256 + `wc -l` dicatat tepat sebelum penghapusan (tabel di bawah).

| Berkas dihapus | Baris | sha256 |
|---|---|---|
| `projects/amanah-Community/.local/wt-ui-buku-kas/tests/unit/education-schema.test.js` | 374 | `7b80b12a1de04b2a5b727abc3741c0bff5571abf411a72051551702e809827ca` |
| `projects/amanah-Community/.local/wt-ui-buku-kas/tests/unit/debug-test.js` | 70 | `9ab132117aa1b947ae0dd78d71a7de872403d02ce70b1c31642734682836b7a2` |

Direktori `projects/amanah-Community/` **tidak** dihapus (masih memuat `.local/` dengan
`tests/unit/` kosong). Berkas 804 baris diverifikasi utuh sesudah penghapusan:
`wc -l` = 804, sha256 = `c8906e36b33b431d70a1f5f61b74b263b73b932163c083b60dd1b13938435006`.

**Hasil uji (exit code aktual):**

| Berkas | Tes | Lulus | Gagal | Exit |
|---|---|---|---|---|
| `tests/unit/education-schema.test.js` | 18 (3 suite) | 17 | 1 (B6b) | **1** |
| `tests/integration/rute-inventaris.test.js` | 26 | 26 | 0 | **0** |
| `tests/unit/inventory-service.test.js` | 19 | 19 | 0 | **0** |
| `tests/unit/inventory-permissions.test.js` | 7 | 7 | 0 | **0** |
| `tests/unit/inventory-ui.test.js` | 21 | 21 | 0 | **0** |
| `tests/integration/rute-keuangan-daftar.test.js` | — | — | — | **tidak dijalankan** |

Kegagalan B6b sesuai ekspektasi: `AssertionError` "Missing expected exception" pada
`education-schema.test.js:354` (`throws` untuk DELETE organisasi berkelas). Keempat berkas
inventaris memakai `createTestDatabase()` (DB di memori), tidak ada `listen()`/server nyata.
`tests/integration/rute-keuangan-daftar.test.js` **tidak ada** di worktree ini (hanya ada di
`.local/wt-audit-finance`, worktree lain yang dilarang disentuh), jadi tidak dijalankan.

**UTANG KONSOLIDASI (baru):** setelah Paket F, `wt-ui-buku-kas` memegang **salinan WIP finance
milik Agent finance** (`src/modules/finance/financeService.js` = checkout utama `64e46108…`).
Saat konsolidasi worktree, kepemilikan berkas ini harus diselesaikan agar tidak terjadi dua
sumber kebenaran yang menyimpang lagi.

### 10.11 GAP FINANCE — blocker Paket F (`BELUM DIVERIFIKASI`)

Aditif; tidak ada baris lama yang ditimpa. Dicatat 23 Des 2026 atas keputusan Controller A.

**Paket F mencampur dua hal: finance dan inventaris.** Hanya sisi **inventaris** yang benar-benar
teruji (rute, service, permissions, ui). Sisi **finance** hanya terverifikasi secara statis.

| Hal | Kenyataan |
|---|---|
| `tests/integration/rute-keuangan-daftar.test.js` di `wt-ui-buku-kas` | **TIDAK ADA**. Berkas itu hanya ada di checkout utama dan di `.local/wt-audit-finance` (worktree lain, dilarang disentuh pada Paket F) |
| Akibat | merge finance **tidak terverifikasi secara perilaku** |
| Bukti yang dimiliki | hanya **statis**: grep baris 607/626 (`unitId` di `listAccounts`), 495/564 (`offset` dijepit ≥ 0), 652/1144 (`balance` di `listAccounts`/`getAccount`), 488/491 (`categoryId`/`direction`) |
| Batas bukti | grep membuktikan **keberadaan kode**, bukan **perilakunya**; tidak ada satu pun tes yang menjalankan jalur `listAccounts`/`listTransactions` dengan `unitId`/`offset`/`categoryId`/`direction` |
| Status merge finance | **BELUM DIVERIFIKASI** — bukan selesai, bukan gagal |
| Konsekuensi | celah otorisasi lintas-unit yang menjadi alasan penolakan opsi B **belum terbukti tertutup** |

Sisa blocker: berkas tes finance (`rute-keuangan-daftar.test.js` beserta padanan unit untuk
`listAccounts`/`listTransactions`) harus dibawa ke `wt-ui-buku-kas` — atau tes finance dijalankan
di worktree yang memilikinya — sebelum merge finance boleh disebut terverifikasi. Larangan
menjalankan `npm test` dan suite E2E tetap berlaku: `education-schema` selalu exit 1 karena B6b,
dan `tests/e2e/*` memuat WIP Agent inventaris.

**UTANG KONSOLIDASI:** `wt-ui-buku-kas` memegang salinan WIP finance milik Agent finance
(`src/modules/finance/financeService.js`, sha `64e46108…`). Harus diselesaikan saat konsolidasi
worktree agar tidak ada dua sumber kebenaran.

### 10.12 PAKET G — verifikasi perilaku merge finance: `TERVERIFIKASI`

Aditif; tidak ada baris lama yang ditimpa. Dicatat 23 Des 2026 atas persetujuan Controller.

**Berkas uji.** Kedua berkas ada di checkout utama, keduanya memakai `createTestDatabase()`
yang di `src/core/db.js:215-219` membuka `new D1DatabaseAdapter(':memory:')` — murni DB di
memori, tanpa server nyata dan tanpa berkas `.sqlite`. Disalin ke `wt-ui-buku-kas` sebagai
salinan verifikasi berlabel, dijalankan, lalu **dihapus**.

| Berkas | Perintah | Tes | Lulus | Gagal | Exit |
|---|---|---|---|---|---|
| `tests/integration/rute-keuangan-daftar.test.js` | `node --test tests/integration/rute-keuangan-daftar.test.js` | 7 | 7 | 0 | **0** |
| `tests/unit/finance-master-data.test.js` | `node --test tests/unit/finance-master-data.test.js` | 26 | 26 | 0 | **0** |

**Cakupan bukti perilaku (nama tes, bukan grep).**

| Butir | Tes pembukti | Berkas:baris |
|---|---|---|
| (a) `unitId` menyaring `listAccounts` | `'akun unit lain tidak muncul di daftar akun'` | rute-keuangan-daftar.test.js:153 |
| (b) `offset` dijepit ≥ 0 pada `listTransactions` | `'limit dan offset memotong halaman tanpa mengubah urutan'` (memanggil `offset: -10`, hasil = halaman pertama) | finance-master-data.test.js:448 |
| (c) saringan `categoryId` dan `direction` | `'saringan direction, account_id, dan category_id bekerja dari query string'`; `'menyaring menurut status, akun, kategori, arah, dan rentang tanggal'` | rute-keuangan-daftar.test.js:180; finance-master-data.test.js:381 |

**Konteks guard pada tes (a) — diperiksa dengan probe sementara, lalu dihapus.**

Pertanyaan Controller: apakah `guard.context.unitId` non-null saat tes (a) berjalan. Jawabannya
**non-null**, jadi tes itu benar-benar menguji penyaringan unit:

1. `beriPeranUnit(bendahara.userId, unitId, 'BENDAHARA')` menulis baris `memberships` dengan
   `unit_id` terisi. `BENDAHARA` adalah peran **ber-scope `UNIT`** (`migrations/0001_sprint1_foundation.sql:154`),
   bukan peran organisasi.
2. Rute `GET /api/finance/accounts?organization_id=…&unit_id=…` meneruskan `unit_id` ke
   `financeGuard` (`workers/index.js:1507-1568`), yang memanggil
   `rbacService.resolveContext(userId, { organizationId, unitId })`.
3. `resolveContext` (`src/modules/rbac/rbacService.js:323`) mengembalikan
   `unitId: unit?.unit_id || null`; karena bendahara punya keanggotaan AKTIF di unit itu,
   nilainya terisi. Probe mengonfirmasi: `unitId = unt_…`, **bukan null**, dan sama dengan
   unit yang diminta; `unitId === null` bernilai `false`.
4. Kontrol perilaku dari probe: dua akun di dua unit berbeda dalam satu organisasi, rute
   dipanggil dengan `unit_id` unit pertama → `status 200`, akun terlihat hanya
   `["acc_probe_kas"]`; `acc_probe_unit2` tidak muncul.

Dengan `unitId` non-null, `listAccounts({ unitId })` menerima nilai itu
(`workers/index.js:1580`) dan klausul `AND (? IS NULL OR a.unit_id = ?)`
(`financeService.js`) menyaring berdasarkan unit — bukan sekadar ada di kode, tetapi
terbukti lewat rantai guard → workers → service.

**Status merge finance: `TERVERIFIKASI`.** Syarat Controller terpenuhi: (a) terbukti di tingkat
rute dengan `unitId` non-null, (b) dan (c) terbukti oleh tes unit dan tes rute. Butir 10.11
karena itu tidak lagi menjadi blocker.

**Salinan verifikasi dihapus** dari `wt-ui-buku-kas`: `tests/integration/rute-keuangan-daftar.test.js`,
`tests/unit/finance-master-data.test.js`, dan probe sementara `tests/probe-guard-konteks.mjs`
tidak lagi ada; `git status --porcelain` tidak menampilkan artefak Paket G.

**Sumber di checkout utama TIDAK tersentuh** — sha256 sebelum = sesudah:
`tests/integration/rute-keuangan-daftar.test.js` `0a310cb1d708cdc22697dc7dced235390fb77caeb4d0162dc64bee77215c212e` (277 baris),
`tests/unit/finance-master-data.test.js` `10c3a4b82821a20424a52ca75be3a580990746ded4609c998ecd42f7451f0719` (492 baris).

**Yang tidak berubah / tetap terbuka.** `education-schema.test.js` tetap exit 1 karena B6b
(bukan regresi Paket G). `npm test` dan `tests/e2e/*` tetap tidak dijalankan. Utang konsolidasi
dari 10.11 (`wt-ui-buku-kas` memegang salinan WIP finance `64e46108…`) **masih berlaku** dan
belum diselesaikan.

### 10.13 PAKET H — `organizations → RESTRICT` pada enam tabel riwayat: `TERVERIFIKASI`

Tanggal verifikasi: **2026-12-23**. Lingkup: amandemen `0038` + tes baru + penutupan
blocker B6b. **Tidak ada commit, push, atau migrasi pada DB yang dipertahankan.**

**Prasyarat sebelum amandemen (semua lolos).**

- **(a) Berkas `0038` tidak dilacak git dan tidak ada di checkout utama.** Berkas
  `migrations/0038_pendidikan_arsip_dan_restrict.sql` berstatus `??` (untracked) dan
  **hanya ada di worktree `wt-ui-buku-kas`**; checkout utama berhenti di `0037`.
  Tujuh worktree lain (`.local/wt`, `wt-audit-exa1`, `wt-audit-exa2`, `wt-audit-finance`,
  `wt-audit-rilis`, `wt-sponsor-display`, `wt-ui-keuangan-inventaris`) **tidak memuat 0038**.
  Karena itu amandemen tidak dapat merusak pekerjaan lain.
- **(b) DB persisten berhenti di `0037`.** `schema_migrations` pada `.local/dev.sqlite`
  memuat 28 baris dan **nol** entri `0038…`. 0038 **belum pernah diterapkan** ke DB mana
  pun, jadi mengubah isinya tidak menciptakan ketidakcocokan antara berkas dan DB.
- **(c) Tidak ada worktree lain yang bergantung pada 0038.** Sudah dicakup butir (a);
  tidak ada pemegang salinan yang perlu diselaraskan.

**Keenam FK anak → `organizations` diubah `CASCADE` → `RESTRICT`** (satu per tabel):

| # | Tabel | Sebelum | Sesudah |
|---|---|---|---|
| 1 | `class_sessions` | `ON DELETE CASCADE` | **`ON DELETE RESTRICT`** |
| 2 | `class_enrollments` | `ON DELETE CASCADE` | **`ON DELETE RESTRICT`** |
| 3 | `assessments` | `ON DELETE CASCADE` | **`ON DELETE RESTRICT`** |
| 4 | `assessment_scores` | `ON DELETE CASCADE` | **`ON DELETE RESTRICT`** |
| 5 | `attendance_records` | `ON DELETE CASCADE` | **`ON DELETE RESTRICT`** |
| 6 | `student_guardians` | `ON DELETE CASCADE` | **`ON DELETE RESTRICT`** |

**Yang SENGAJA tidak disentuh:** `academic_years`, `classes`, `students`, `class_teachers`;
FK `student_guardians.guardian_user_id → users(id)` tetap `CASCADE` (akun wali, bukan
riwayat siswa); `0001` dan `0030` tidak diubah. Catatan utang di header `0038` dipertahankan.

**`B6b` — HIJAU.** Tes dinamai ulang menjadi
`B6b DELETE organizations ber-riwayat ditolak RESTRICT dan seluruh riwayat utuh`, dan
diperkuat: bukan hanya menuntut penolakan, tetapi memeriksa bahwa **keenam** tabel riwayat
serta `organizations`/`classes`/`students` masih memegang barisnya, plus
`PRAGMA foreign_key_check` kosong. Ekspektasi tidak dilembutkan; yang berubah adalah
aksi FK di migrasi. Enam ekspektasi peta FK lain (B3 dan blok upgrade) ikut diselaraskan
ke `RESTRICT` karena itulah kebenaran skema yang baru.

**`B6c` — tes baru, satu tes dua assertion** (`B6c organisasi tanpa riwayat anak masih dapat dihapus (polos maupun berkelas)`):

- **Assertion 1:** organisasi polos (tanpa unit, tanpa kelas, tanpa riwayat) **dapat dihapus**
  — perilaku sengaja sampai jalur arsip API (`archived_at`) tersedia.
- **Assertion 2:** organisasi dengan unit + tahun ajaran + kelas tetapi **nol** baris riwayat
  **masih dapat dihapus**, dengan prasyarat yang ditegakkan tes itu sendiri (keenam tabel
  riwayat diperiksa kosong lebih dulu, supaya yang menolak bukan RESTRICT melainkan memang
  lubang ini). Berlabel eksplisit **`LUBANG DIKETAHUI — bukan perilaku yang diinginkan`**,
  dengan perintah bahwa assertion ini **harus dibalik** saat migrasi lanjutan menutup jalurnya,
  bukan dihapus.

**Hasil uji.**

| Perintah | Tes | Lulus | Gagal | Exit |
|---|---|---|---|---|
| `node --test tests/unit/education-schema.test.js` | **19** | **19** | **0** | **0** |

Baseline sebelum amandemen terukur 18 / 17 / 1 (satu-satunya kegagalan B6b), sehingga
kenaikan 18→19 berasal dari tes baru dan bukan dari tes yang dihapus. B1–B7 dan suite A
utuh (19 `it(` terhitung di berkas). `npm test`, `tests/e2e/*`, dan suite penuh
**tidak dijalankan** sesuai lingkup.

**LUBANG DIKETAHUI — butir terbuka.** `classes`, `students`, `academic_years` masih
`CASCADE` ke `organizations` dari `0001`/`0030`, sehingga organisasi berkelas tanpa riwayat
masih dapat dihapus. **Pemilik: paket migrasi lanjutan** yang me-rebuild `classes`,
`students`, `academic_years`, dan `class_teachers` sebagai pendamping. Status
**`MENUNGGU KEPUTUSAN PEMILIK`** untuk penjadwalan. Alasan penundaan terbukti: temuan **R6**
— tidak ada jalur `DELETE FROM organizations` di kode produksi (tidak ada rute `DELETE`
organisasi di `workers/index.js`, tidak ada `DELETE FROM organizations` di `src/`, `workers/`,
maupun `public/`), jadi lubang ini belum dapat dieksploitasi lewat aplikasi. Rincian lingkup
dan alasannya ada di **9.2.1**; urutan langkah, SQL, dan rancangan migrasinya sengaja belum
ditulis pada giliran ini.

**Blocker tersisa:** tidak ada blocker teknis pada Paket H. Satu-satunya butir terbuka
adalah hutang 9.2.1 (jadwal paket lanjutan), dan utang konsolidasi WIP finance dari 10.11
yang **masih berlaku** dan tidak disentuh giliran ini.

### 10.14 PAKET I — SUPERSEDING 9.2 + PEMBUANGAN WORKTREE

Tanggal: **2026-12-23**. Lingkup: satu blok superseding, penghapusan satu branch
lokal, dan pembuangan 6 worktree yang sudah disetujui pemilik. **Tidak ada commit,
push, merge, rebase, atau deploy.** Tidak ada berkas kode yang diubah.

#### 10.14.1 Superseding 9.2

- Blok **9.2-SUPERSEDING (2026-12-23)** ditambahkan tepat setelah badan 9.2
  (baris 899), menyatakan keputusan `organizations → RESTRICT` **telah
  dieksekusi** pada Paket H (10.13), bahwa status `MENUNGGU KEPUTUSAN PEMILIK`
  pada 9.2 **tidak lagi berlaku**, dan bahwa baris lama dipertahankan sebagai
  riwayat keputusan.
- **Verbatim terbukti.** Badan 9.2 (baris 886–898, 13 baris) tidak berubah:
  `sha1` **sebelum** dan **sesudah** append sama-sama
  **`950c4f81eb047e8e5eda927cc8addd731753cb46`**.
- Satu koreksi ikut dicatat di blok baru, bukan dengan menimpa baris lama: kalimat
  9.2 "`0038`, `0001`, dan `0030` tidak diubah" benar untuk `0001`/`0030`, tetapi
  **`0038` memang diubah** di Paket H.

#### 10.14.2 Penghapusan branch `audit/rilis-integrasi` — TEMUAN ALAT

- Tip branch **sebelum** dihapus: **`a560069`** (`a560069875cb681a10df87a66adff1645d6fd188`),
  yaitu `ci: jalankan npm test pada push dan pull request`. Tip itu **identik**
  dengan tip `origin/main` pada saat yang sama.
- **`git branch -d` MENOLAK** dengan pesan `the branch ... is not fully merged`.
  **Sebabnya bukan commit yang belum tersimpan:** `-d` membandingkan branch
  dengan **HEAD** (di sini `feat/finance-module` @ `76a8a85`), dan commit
  `a560069` **tidak** merupakan leluhur `76a8a85`. Terhadap `origin/main`
  selisihnya **0 ahead / 0 behind** dan `git branch --merged origin/main`
  memuat branch ini.
- Penghapusan dilakukan dengan **`git branch -D audit/rilis-integrasi`** setelah
  kesetaraan tip dengan `origin/main` dibuktikan.
- **Tiga syarat pasca-hapus, semuanya lulus:**
  1. `git rev-parse origin/main` → **`a560069875cb681a10df87a66adff1645d6fd188`**
     (tetap menunjuk `a560069`; commit masih terjangkau lewat ref remote);
  2. `git branch --list 'audit/*'` → **kosong**;
  3. `git worktree list` → **4 worktree terlindungi saja**.

#### 10.14.3 TEMUAN TERBUKA — `feat/finance-module` bukan turunan `origin/main`

- **Bukan blocker Paket I**, tetapi harus tercatat: branch kerja
  **`feat/finance-module` @ `76a8a85` tidak memuat `origin/main` @ `a560069`**.
  Akibatnya `git branch -d` menolak branch lain yang sudah tergabung di
  `origin/main` — gejala dari kondisi ini, bukan sebabnya.
- **Konsekuensi sebelum rilis:** branch kerja perlu **di-rebase atau di-merge**
  ke `origin/main`, lalu diverifikasi ulang terhadap CI (`npm test` pada push/PR)
  sebelum dianggap siap.
- Status: **`MENUNGGU KEPUTUSAN PEMILIK`** untuk penjadwalan rebase/merge.
  Tidak dijadwalkan pada giliran ini.

#### 10.14.4 Koreksi angka: selisih `audit/rilis-integrasi`

- Laporan Paket D (ringkasan lisan) menyebut `audit/rilis-integrasi`
  **"3 commit di belakang `origin/main`"**. **Angka itu keliru.**
- Pengukuran langsung sekarang: `git rev-list --left-right --count origin/main...audit/rilis-integrasi`
  → **`0  0`** (0 ahead / 0 behind), dan tip keduanya **identik** (`a560069`).
- Tabel worktree di **10.9** sudah mencatat **"0 ahead / 0 behind"** dan
  **tidak perlu dikoreksi**; yang dikoreksi adalah angka "3 commit" yang beredar
  di ringkasan. Dicatat di sini agar tidak dipakai lagi.

#### 10.14.5 Worktree dibuang — 6 dari 7 kandidat

Pemeriksaan wajib per worktree (`git status --porcelain`) dilakukan **sebelum**
pembuangan, satu per satu:

| # | Path | HEAD / branch terakhir | `git status --porcelain` | Cara buang | Alasan |
|---|---|---|---|---|---|
| a | `.local/wt-audit-rilis` | `a560069` / `audit/rilis-integrasi` | **0 baris** | `worktree remove` + sisa `node_modules` dibersihkan manual | bersih; 348 MB; branch 0/0 vs `origin/main` |
| b | `.local/wt-audit-exa1` | `c0b997c` / detached | **0 baris** | `worktree remove` | bersih total |
| c | `.local/wt-audit-exa2` | `8415ad9` / detached | **0 baris** | `worktree remove` | bersih total |
| d | `.local/wt-ui-keuangan-inventaris` | `76a8a85` / `feat/ui-keuangan-inventaris` | **0 baris** | `worktree remove` | bersih; commit identik checkout utama |
| e | `.local/wt` | `d643602` / detached | tepat `?? node_modules` | `worktree remove --force` | **`--force` karena hanya `node_modules`** (git menolak tanpa itu) |
| f | `/tmp/wtchk` | `76a8a85` / detached | tepat `?? node_modules` | `worktree remove --force` | idem |
| g | `/tmp/wtmain` | `a560069` / detached | tepat `?? node_modules` | `worktree remove --force` | idem |

**`--force` dipakai pada 3 worktree (e, f, g), alasan sama:** satu-satunya isi
untracked adalah `node_modules`, yang di-ignore. Worktree (a) juga menyisakan
`node_modules` (343 MB) karena `worktree remove` tidak menyentuh isi yang
di-ignore — sisa itu dibersihkan terpisah. **Tidak ada worktree yang DITAHAN**:
seluruh 7 kandidat lulus pemeriksaan pra-buang.

**Ruang dibebaskan:** `.local` **411 MB → 54 MB** (≈ **357 MB**). `wt-audit-rilis`
sendiri turun dari **348 MB** menjadi nol.

#### 10.14.6 Daftar akhir `git worktree list`

```
/projects/amanah-Community                            76a8a85 [feat/finance-module]
/projects/amanah-Community/.local/wt-audit-finance    76a8a85 (detached HEAD)
/projects/amanah-Community/.local/wt-sponsor-display  76a8a85 [feat/sponsor-display]
/projects/amanah-Community/.local/wt-ui-buku-kas      76a8a85 [feat/ui-buku-kas]
```

**4 worktree terlindungi dikonfirmasi utuh dan tidak disentuh:** checkout utama,
`.local/wt-ui-buku-kas`, `.local/wt-audit-finance`, `.local/wt-sponsor-display`.
`projects/amanah-Community/` (cangkang sisa Paket F) juga tetap ada.

**Blocker tersisa:** tidak ada pada Paket I. Terbuka: **10.14.3** (rebase/merge
`feat/finance-module` ke `origin/main`, menunggu penjadwalan pemilik), **9.2.1**
(lubang `B6c`), dan utang konsolidasi WIP finance dari **10.11** yang masih berlaku.

### 10.15 PAKET J — RENCANA INTEGRASI `origin/main` + PENGAMANAN WIP

Tanggal: **2026-12-23**. Paket ini **baca-saja** terhadap repo. Satu-satunya
tulisan di dalam repo adalah **penyisipan dokumentasi ini**; satu-satunya berkas
yang dibuat adalah **arsip di `/tmp`, DI LUAR repo**. **Tidak ada** commit, push,
merge, rebase, `branch -D`, deploy, atau migrasi pada DB yang dipertahankan.

#### 10.15.1 Topologi (arah eksplisit)

```
$ git rev-list --left-right --count origin/main...feat/finance-module
3	5
```

Arti arah, dibaca apa adanya: **3** = commit yang **hanya ada di `origin/main`**
(belum ada di lokal / *behind*); **5** = commit yang **hanya ada di
`feat/finance-module`** (belum ada di remote / *ahead*). **Bukan** 3 ahead.

```
$ git merge-base origin/main HEAD
d96e23306bd683ff24c36964e29efeb761ab5066
```

**Merge-base: `d96e233`** (`d96e23306bd683ff24c36964e29efeb761ab5066`).

**Hanya di `origin/main` — 3 commit (`git log HEAD..origin/main`):**

| Commit | Tanggal | Subjek |
|---|---|---|
| `4ff4aac` | 2026-12-20 | `feat: landing page statis untuk domain resmi` |
| `0bdefde` | 2026-12-20 | `docs: landing page menunjuk logo.svg dan status main` |
| `a560069` | 2026-12-20 | `ci: jalankan npm test pada push dan pull request` |

**Hanya di `feat/finance-module` — 5 commit (`git log origin/main..HEAD`):**

| Commit | Tanggal | Subjek |
|---|---|---|
| `bcb0701` | 2026-12-20 | `feat: landing page statis untuk domain resmi` |
| `884f157` | 2026-12-21 | `wip: fondasi keuangan, inventaris, dan pendidikan` |
| `0ee9b82` | 2026-12-21 | `feat: fungsi tulis keuangan + tes lengkap` |
| `0eaf655` | 2026-12-21 | `feat: rute keuangan + inventaris, migrasi izin, dan tes integrasi` |
| `76a8a85` | 2026-12-21 | `feat: rute keuangan master (akun+kategori), perbaikan izin KETUA, dan tes integrasi` |

Catatan: `bcb0701` dan `4ff4aac` **berjudul sama** (landing page) — riwayat
landing page ditulis **dua kali** di kedua sisi sejak merge-base. Ini sumber
irisan dangkal yang dibahas di 10.15.2.

#### 10.15.2 Permukaan konflik prospektif — 3 berkas, dan hasil ujinya

`git diff --name-only $(git merge-base origin/main HEAD)..origin/main` →
**5 berkas**: `.github/workflows/test.yml`, `docs/deployment/landing-page.md`,
`site/index.html`, `site/logo.svg`, `site/styles.css`.

Disilangkan dengan sisi HEAD (`git diff --name-only d96e233..HEAD`, **32 berkas**),
yang muncul di **kedua sisi** ada **3 berkas**:

1. `site/index.html`
2. `site/logo.svg`
3. `site/styles.css`

**Itulah permukaan konflik prospektif: 3 berkas.** Tetapi berdampingan dengan
angka itu, **hasil uji wajib dicatat**:

```
$ git merge-tree --write-tree origin/main HEAD
e00279cfbc05f5852be5c3a46c1adece95235a7c
```

**Keluar bersih, nol konflik.** Sebabnya terukur: blob ketiga berkas **identik
di kedua sisi** —

| Berkas | Blob (`HEAD` = `origin/main`) |
|---|---|
| `site/index.html` | `86b5ad905c29b21c58e3fed74ab1623b932063de` |
| `site/logo.svg` | `9a57d9672919ab3c25130af22c1304453c4871fe` |
| `site/styles.css` | `3c112e495b9f9fcfe95518b939f3f6120ae37ab9` |

Jadi "3 berkas beririsan" **bukan** berarti "3 berkas akan berkonflik". Isi
kedua sisi untuk ketiga berkas itu **sama persis**; merge teks lolos tanpa
penanda konflik. Uji ini dijalankan dengan `git merge-tree` yang **tidak
menyentuh working tree** dan tidak membuat commit.

#### 10.15.3 Interseksi nol terhadap WIP

- **Checkout utama:** **16 berkas `M` + 7 berkas `??`** (23 baris
  `git status --porcelain`).
- **`.local/wt-ui-buku-kas`:** **27 baris** (19 `M` + 8 `??`).

Disilangkan dengan 5 berkas sisi `origin/main`: **interseksi kosong di kedua
pohon — nol berkas.** Artinya tidak ada satu pun berkas yang sedang di-WIP di
checkout utama maupun di `wt-ui-buku-kas` yang juga diubah oleh 3 commit
`origin/main`. Alasan strukturalnya: perubahan `origin/main` **terkurung** di
`.github/workflows/test.yml`, `docs/deployment/landing-page.md`, dan `site/*` —
tidak satu pun wilayah finance/inventaris/worker/locale.

#### 10.15.4 Risiko penomoran migrasi

`git ls-tree --name-only origin/main -- migrations/` → **17 berkas**,
berakhir di **`0018_support_contact.sql`**. Nomor tertinggi di `origin/main`
adalah **0018**.

**(a) Apakah 0036 dan 0037 ada di `origin/main`?** **TIDAK ADA keduanya.**
Keduanya hanya ada di sisi lokal:
`0036_inventory_stocktake_approve_grants.sql`,
`0037_finance_ketua_record_grant_fix.sql`.

**(b) Nomor yang hanya ada di satu sisi:**

| Arah | Nomor |
|---|---|
| Hanya di `origin/main` | **tidak ada** (kosong) |
| Hanya di lokal (`HEAD`) | `0019`, `0020`, `0021`, `0030`, `0031`, `0032`, `0034`, `0035`, `0036`, `0037` |

**(c) Tabrakan nomor untuk `0038`?** **TIDAK ADA.** `0038` adalah nomor
berikutnya yang **bebas di kedua sisi**, karena `origin/main` berhenti di
`0018`. **Tidak ada risiko integrasi penomoran** pada paket ini.

**Satu koreksi letak berkas:** `0038_pendidikan_arsip_dan_restrict.sql`
(**17.230 byte**) hanya ada di **`.local/wt-ui-buku-kas/migrations/`**, **bukan**
di checkout utama `/projects/amanah-Community/migrations/`. Siapa pun yang
nantinya menyusun commit integrasi harus mengambil berkasnya dari worktree itu,
bukan dari checkout utama.

#### 10.15.5 Risiko sebenarnya — bukan konflik teks, melainkan CI yang belum pernah menyentuh kode ini

Tiga commit `origin/main` membawa **`.github/workflows/test.yml`**,
**`docs/deployment/landing-page.md`**, dan **`site/*`**. Artinya **workflow CI
itu baru datang bersama `origin/main`** dan **belum pernah satu kali pun**
berjalan di atas lima commit finance lokal.

Seluruh verifikasi yang kita lakukan sejauh ini adalah **`node --test` manual
pada basis data `:memory:`** di dalam worktree. Itu **bukan** CI: tidak ada
runner bersih, tidak ada matriks versi, tidak ada cache dingin, tidak ada batas
waktu, tidak ada perbedaan perilaku Node di runner.

**Setelah penyelarasan, CI akan menyentuh kode ini untuk pertama kalinya.
Hasilnya `BELUM DIVERIFIKASI`.** Ini risiko utama Paket J — bukan benturan teks
yang sudah terbukti nol, melainkan **kode yang belum pernah diuji oleh gerbang
otomatis yang akan menjadi syarat rilis**.

#### 10.15.6 Dua strategi integrasi

**Opsi 1 — `merge` `origin/main` ke `feat/finance-module`.**
- Riwayat **tidak ditulis ulang**; kedua sisi dipertahankan, lahir satu merge
  commit.
- **Konsekuensi aman:** `76a8a85` tetap ada apa adanya, sehingga
  **`.local/wt-ui-buku-kas` (masih di `feat/ui-buku-kas` @ `76a8a85`) tetap
  sah** dan tidak perlu ditindaklanjuti.
- **Ongkos:** riwayat bercabang; 5 commit finance tetap tidak linier terhadap
  `origin/main`.
- **Hasil uji:** merge ini **diprakirakan bersih** (10.15.2), tetapi itu
  prakiraan `merge-tree`, bukan jaminan setelah 23+27 baris WIP ikut di-commit.

**Opsi 2 — `rebase` `feat/finance-module` ke `origin/main`.**
- Riwayat **linier**, 5 commit diputar ulang di atas `a560069`. Ini yang paling
  bersih untuk rilis.
- **Konsekuensi berat yang wajib dicatat:** rebase **mengubah basis di bawah
  `wt-ui-buku-kas`**. Worktree itu masih berdiri di
  **`feat/ui-buku-kas` @ `76a8a85`** — sebuah commit yang **sha-nya akan
  berubah** setelah rebase. Setelah rebase, `76a8a85` menjadi commit
  **yatim/tidak lagi ujung branch mana pun**, dan `wt-ui-buku-kas` harus
  dipindahkan ke commit hasil rebase.
- **Ongkos tambahan:** 5 commit ditulis ulang sha-nya; setiap referensi ke
  `76a8a85` di dokumen/ laporan/ catatan (termasuk di checklist ini) menjadi
  **usang** dan perlu diberi catatan. Rebase juga **tidak boleh** dilakukan
  bila ada commit finance yang sudah di-push dan dipegang orang lain.
- **Prasyarat mutlak:** WIP kedua pohon **wajib di-commit lebih dulu**
  (`git stash`/commit terpisah), karena rebase dengan working tree kotor akan
  gagal atau mencampur perubahan.

**Keputusan belum diambil pada paket ini.** Keduanya menunggu gerbang 10.15.7.

#### 10.15.7 Gerbang wajib sebelum eksekusi

Eksekusi integrasi **tidak boleh** dimulai sebelum **kelima** gerbang ini lulus,
berurutan:

1. **Persetujuan commit terpisah.** WIP di-commit lebih dulu, terpisah dari
   commit integrasi; tidak dicampur dalam satu commit.
2. **Arsip backup terverifikasi** (10.15.10) — path, ukuran, dan sha256 cocok.
3. **Review migrasi.** `0019`–`0037` (dan `0038` dari `wt-ui-buku-kas`) ditinjau
   sebagai satu rangkaian berurutan, termasuk urutan `applyMigrations`
   (lihat utang 9.3.1) — bukan hanya "tidak ada tabrakan nomor".
4. **Preview.** Hasil integrasi dijalankan di lingkungan pratinjau sebelum
   menyentuh produksi.
5. **Persetujuan produksi.** Persetujuan eksplisit pemilik untuk deploy.

**Selama kelima gerbang belum lulus, `origin/main` dan `feat/finance-module`
dibiarkan seperti sekarang.**

#### 10.15.8 Kriteria rollback

Integrasi dibatalkan (bukan "diperbaiki sambil jalan") bila salah satu terpenuhi:

- CI gagal pada commit hasil integrasi **karena kode kita**, bukan karena
  masalah infrastruktur runner.
- Migrasi gagal diterapkan pada salinan DB yang dipertahankan, atau
  `applyMigrations` melaporkan skip yang salah.
- Ada berkas yang sebelumnya hijau menjadi merah tanpa penjelasan berkasnya.
- Pratinjau menunjukkan regresi pada panel keuangan/inventaris/pendidikan.
- sha256 arsip backup tidak cocok saat rollback dibutuhkan.

**Cara rollback:** karena integrasi belum di-push, rollback = `git reset`
`--hard`/`--merge` ke `76a8a85` (Opsi 1) atau ke `reflog` sebelum rebase
(Opsi 2), lalu pulihkan pohon kerja dari
`/tmp/amanah-wip-20261223.tar.gz`. **`origin/main` tidak pernah disentuh oleh
integrasi**, sehingga remote tetap menjadi jangkar yang sah.

#### 10.15.9 Status 9.2.1 dan K3

**9.2.1 (lubang `B6c`) — `DITUNDA MENUNGGU API`.** Bukan karena sulit, tetapi
karena tiga alasan yang saling menguatkan:
1. **R6** — **tidak ada jalur `DELETE organizations` di produksi**, jadi
   `CASCADE` yang masih tertinggal pada `classes`/`students`/`academic_years`
   **belum punya jalur eksekusi** yang bisa merusak data.
2. Paket itu memerlukan **rebuild tabel dasar `0030` beserta seluruh anaknya** —
   operasi skema paling berisiko di proyek ini.
3. **Manfaat nol sampai API `archived_at` ada**: tanpa jalur hapus dan tanpa
   jalur arsip, `RESTRICT` tidak mengubah perilaku apa pun yang bisa diamati.

**K3 (pemisahan checklist) — tetap `DITUNDA`, dengan AMBANG BARU:** bila
dokumen ini **melewati 1.700 baris**, pemisahan **ringkasan vs lampiran**
**wajib dijadwalkan** pada paket berikutnya. Ambang ini menggantikan ambang
sebelumnya dan **tidak** berarti pemisahan boleh ditunda tanpa batas.

**Ukuran setelah 10.15 ditulis — AMBANG SUDAH TERLEWATI:** dokumen ini
**melampaui 1.700 baris** (terukur **1.784 baris** tepat sebelum paragraf ini
disunting ulang; angka final ada di laporan Paket J, karena setiap penyuntingan
menggesernya). Itu berarti **84+ baris di atas ambang**. Sesuai aturan di atas,
**K3 naik dari `DITUNDA` menjadi `WAJIB DIJADWALKAN` pada paket berikutnya** —
bukan lagi opsional. Isi K3 tetap: pisahkan **ringkasan** (status, blocker,
gerbang) dari **lampiran** (riwayat paket A–J, tabel perbandingan, kutipan
perintah). Pemisahan itu sendiri **belum dikerjakan** pada paket ini dan
menunggu penjadwalan pemilik.

#### 10.15.10 Arsip backup — pengamanan WIP di luar repo

| Item | Nilai |
|---|---|
| Path | `/tmp/amanah-wip-20261223.tar.gz` |
| Ukuran | **101.986 byte** (100K) |
| sha256 | `390870ada0793f95a71850fe52c9986c0f215d412018575a4155082823f8707f` |
| Lokasi | **DI LUAR repo** — `/projects/amanah-Community/` tidak memuatnya |

Isi arsip (terverifikasi dengan `tar -tzf`):

- `wt-ui-buku-kas/checklist-rilis-dan-roadmap-koordinasi.md` (96.430 byte)
- `wt-ui-buku-kas/0038_pendidikan_arsip_dan_restrict.sql` (17.230 byte)
- `wt-ui-buku-kas/education-schema.test.js` (46.655 byte)
- `diffs/checkout-utama.diff` (56.881 byte) — `git diff` checkout utama
- `diffs/wt-ui-buku-kas.diff` (146.340 byte) — `git diff` `wt-ui-buku-kas`
- `diffs/checkout-utama.status.txt` (648 byte) — `git status --porcelain`
- `diffs/wt-ui-buku-kas.status.txt` (902 byte) — `git status --porcelain`

**Arsip ini BUKAN pengganti commit.** Ia hanya jaring pengaman bila pohon kerja
rusak sebelum gerbang 1 lulus; commit terpisah tetap wajib. Karena berada di
`/tmp`, arsip ini **hilang bila lingkungan direset** — jangan diperlakukan
sebagai penyimpanan permanen.

#### 10.15.11 RISIKO WIP — seluruh hasil sejak Paket C belum di-commit

**Ini risiko paling mendasar dan wajib disebut eksplisit:** seluruh hasil kerja
sejak **Paket C** — termasuk `0038`, `tests/unit/education-schema.test.js`,
panel Buku Kas, worktree dokumentasi ini, dan 23+27 baris WIP di dua pohon —
**hanya ada di pohon kerja yang belum di-commit.** Tidak ada satu pun dari
hasil itu yang bisa dipulihkan dari git.

Konsekuensinya: satu `git checkout --` yang salah, satu reset yang keliru, atau
satu reset lingkungan **menghapus semuanya** kecuali apa yang tersimpan di arsip
10.15.10. Karena itu **gerbang 1 (commit terpisah) adalah gerbang terpenting**,
dan arsip `/tmp` hanya membeli waktu, bukan menjamin keselamatan.

**Blocker tersisa setelah Paket J:**
- **10.15.7 gerbang 1** — WIP belum di-commit (menunggu persetujuan pemilik).
- **10.15.6** — pilihan merge vs rebase belum diambil (menunggu pemilik).
- **10.15.5** — CI belum pernah menyentuh kode finance: `BELUM DIVERIFIKASI`.
- **9.2.1** — `DITUNDA MENUNGGU API` (R6).
- **K3** — ambang 1.700 baris.
- **10.11** — utang konsolidasi WIP finance lintas worktree masih berlaku.

### 10.16 PAKET K — PEMISAHAN CHECKLIST (RINGKASAN + LAMPIRAN)

Tanggal: **2026-12-23**. Paket ini **hanya menulis dokumen**. Tidak ada commit,
push, merge, rebase, `branch -D`, deploy, atau migrasi pada DB yang
dipertahankan. Tidak ada berkas kode, skema, atau `sw.js` yang disentuh.

#### 10.16.1 Apa yang dijalankan

Pemisahan yang **sudah ditunda sejak 9.4 dan 10.15.9 (K3)** akhirnya
dikerjakan, tanpa memecah isi lampiran:

| Berkas | Peran | Sifat |
|---|---|---|
| **A** — `docs/status-rilis-amanah.md` | Ringkasan: status per modul, blocker aktif, keputusan menunggu pemilik, gerbang rilis | **Ditulis ulang** setiap paket |
| **B** — dokumen ini | Lampiran riwayat: seluruh entri Paket A–K apa adanya | **Append-only** |

**Tidak ada satu baris pun yang dihapus atau dipindahkan dari berkas B.** Header
append-only ditambahkan di **baris 1**; isi lama bergeser turun apa adanya.
Badan lama (sebelum header) diverifikasi **bit-identik** lewat sha1 sebelum dan
sesudah — bukan diklaim, diukur.

Berkas A dijaga **di bawah 200 baris** dan **tidak** memuat tabel bukti
per-perintah; semua rujukan bukti tetap menunjuk ke berkas B agar tidak ada
dua sumber kebenaran.

#### 10.16.2 Ambang 1.700 baris — terlewati

Ambang yang ditetapkan di **10.15.9** **terlewati**: dokumen ini terukur
**1.791 baris** sebelum Paket K. Itulah pemicu pemisahan ini. Dengan header baru
(2 baris) dokumen menjadi **1.793 baris**, dan **tidak akan dipangkas** — status
append-only melarangnya. Pertumbuhan berikutnya diterima dan sengaja: berkas A
yang menanggung beban "sering dibaca". Ukuran akhir setelah 10.16 ditulis
**tidak dicantumkan di sini** karena setiap penambahan baris menggesernya;
angka final ada di laporan Paket K.

#### 10.16.3 Tiga celah dari laporan Paket J yang wajib dicatat

Laporan Paket J (10.15) menyimpulkan integrasi "aman" karena merge bersih. Tiga
celah harus dibaca bersama kesimpulan itu, karena masing-masing membuat kata
"aman" tidak lengkap:

**Celah 1 — merge `feat/finance-module` TIDAK membawa pekerjaan pendidikan.**
`0038_pendidikan_arsip_dan_restrict.sql`, `tests/unit/education-schema.test.js`,
dan dokumen di `wt-ui-buku-kas` berstatus **untracked**. Berkas untracked **tidak
ikut** di-merge, tidak ikut di-rebase, dan tidak ada di commit mana pun di
`feat/finance-module`. Jadi merge yang bersih tetap menghasilkan pohon **tanpa
modul pendidikan** — hasil Paket C **tidak** akan muncul lewat integrasi saja.

**Celah 2 — CI tidak akan menguji `education-schema.test.js` sampai berkas itu
di-commit.** `npm test` memakai glob `tests/**/*.test.js` pada **berkas yang
terlacak**. Selama tes pendidikan untracked, CI bisa **hijau** sambil modul
pendidikan masih punya **1 tes gagal** (11 lulus, 1 gagal, `EXIT=1`, terukur
2026-12-22). CI hijau **bukan** bukti pendidikan sehat.

**Celah 3 — commit duplikat landing page `4ff4aac` vs `bcb0701`.** Keduanya
berjudul `feat: landing page statis untuk domain resmi`, satu di `origin/main`
(`4ff4aac`, 2026-12-20) dan satu di `feat/finance-module` (`bcb0701`,
2026-12-20), lahir dari merge-base yang sama `d96e233`. Blob `site/*` kebetulan
identik sehingga merge teks bersih — tetapi **pekerjaan yang sama tercatat dua
kali di riwayat**. Keputusan merapikannya (**C3**) belum diambil, dan biarkan
dicatat: penyebab "3 berkas beririsan tapi nol konflik" di 10.15.2 **adalah**
duplikasi ini.

#### 10.16.4 Status setelah Paket K

**Blocker aktif** (sama seperti 10.15, belum berkurang satu pun, ditambah
kejelasan K3):

1. WIP belum di-commit — **C1**.
2. 5 commit finance belum melewati CI — hasil **`BELUM DIVERIFIKASI`**.
3. `0038` + `education-schema.test.js` + dokumen hanya di `wt-ui-buku-kas`,
   untracked.
4. `sw.js` v27 menunggu `public/src/inventory-ui.js` dilacak.
5. Lubang `B6c` ditunda menunggu API (**R6**).

**Keputusan menunggu pemilik:** **C1** commit, **C2** merge vs rebase,
**C3** commit duplikat landing page.

**Gerbang rilis:** backup (ada), review migrasi, CI hijau, preview, persetujuan
produksi — tiga terakhir belum.

**K3 — status akhir:** `SELESAI` untuk pemisahan ringkasan (berkas A dibuat).
Utang yang tersisa **bukan** memisahkan, melainkan menjaga berkas A tetap
ditulis ulang dan tetap di bawah 200 baris pada setiap paket berikutnya.

#### 10.16.5 CI BLIND SPOT — LIMA COMMIT LOKAL BELUM PERNAH LEWAT CI

**Isi:** CI blind spot dari Paket L (2026-12-23).

- Lima commit lokal belum pernah melewati `.github/workflows/test.yml`:
  `bcb0701`, `884f157`, `0ee9b82`, `0eaf655`, `76a8a85`.
- Workflow `.github/workflows/test.yml` baru datang bersama `origin/main` di
  commit `a560069`; pada cabang `feat/finance-module` berkas itu **tidak ada**
  (`.github/` tidak terlacak di HEAD), jadi lima commit lokal itu belum pernah
  disentuh CI, sekali pun.
- Uji `19/19` hijau dijalankan **manual** dengan `node --test` pada database
  `:memory:`; bukan oleh CI.
- Setelah commit dan push, CI akan menyentuh kode ini untuk **pertama kalinya**.
- Hasilnya **BELUM DIVERIFIKASI** sampai push sungguhan dijalankan — statusnya
  tetap **`BELUM DIVERIFIKASI`**, bukan hijau.
- Gerbang rilis ke-3 (CI belum terverifikasi — belum pernah berjalan pada kode
  ini) dan gerbang rilis ke-4 (CI hijau pada commit hasil integrasi) masih
  **belum terpenuhi**.

### 10.17 PAKET L — RENCANA COMMIT C1 (YANG DIAJUKAN, BELUM DISETUJUI)

**Catatan:** ini rencana yang diajukan kepada pemilik, bukan rencana yang sudah disetujui. Tidak ada commit, push, merge, atau rebase yang dijalankan.

---

#### (a) Daftar 9 berkas ?? di `wt-ui-buku-kas` (nominatif)

1. `docs/checklist-rilis-dan-roadmap-koordinasi.md`
2. `docs/kontrol-proyek-lintas-agent.md`
3. `docs/status-rilis-amanah.md`
4. `migrations/0038_pendidikan_arsip_dan_restrict.sql`
5. `public/src/inventory-ui.js`
6. `tests/e2e/panel-inventaris.mjs`
7. `tests/unit/education-schema.test.js`
8. `tests/unit/inventory-permissions.test.js`
9. `tests/unit/inventory-ui.test.js` ← berkas ke-9, **terkonfirmasi**

#### (b) Rencana C1 — Pohon A (`/projects/amanah-Community`, 16 `M` + 7 `??`)

Commit 1 — Modul keuangan: service baru + tes
- `src/modules/finance/financeService.js` (16 hunk; kelas `FinanceService`/`FinanceError`)
- `tests/integration/rute-keuangan-daftar.test.js` (277 baris, baru)
- `tests/unit/finance-master-data.test.js` (492 baris, baru)
- `tests/unit/i18n.test.js` (kunci `institution.*` baru)
- Pesan: `feat: layanan dan data induk modul keuangan + tes`

Commit 2 — Dokumen dan panduan kontributor
- `CONTRIBUTING.md`, `README.md`, `MEMORIA.md`, `docs/dukungan-bahasa.md`, `docs/handoff-keuangan-inventaris.md`, `docs/oss/claude-for-oss.md`, `docs/pendaftaran/claude-for-oss.md`
- Pesan: `docs: dokumentasi modul keuangan dan panduan kontributor`

Commit 3 — Sumber layanan eksternal
- `CHANGELOG.md`, `docs/audit-rilis-pra-merge.md`, `docs/handoff-roadmap-dan-sponsor.md`, `docs/roadmap.md`, `docs/sponsor-rencana.md`
- Pesan: `docs: sumber rilis, audit, dan rancangan sponsor`

#### (c) Rencana C1 — Pohon B (`wt-ui-buku-kas`, 19 `M` + 9 `??`)

Commit 1 — Finance guard di `workers/index.js` (DIAPECAH: hunk 1–3)
- `workers/index.js` hunk 1–3 (`financeGuard`: `unitId`, `categoryId`, `direction`, `offset`)
- Nol referensi ke `inventoryGuard`, `findItemOwner`, `findStocktakeOwner`
- Pesan: `feat: financeGuard untuk rute keuangan (unit, kategori, arah, offset)`

Commit 2 — Inventaris guard di `workers/index.js` (DIAPECAH: hunk 4–18)
- `workers/index.js` hunk 4–18 (`inventoryGuard`: `reason`, `inventoryGuard`, `findItemOwner`, `findStocktakeOwner`)
- Nol referensi silang ke `financeGuard`
- Pesan: `feat: inventoryGuard untuk rute inventaris (alasan, pemilik barang, pemilik stoktake)`

Commit 3 — Rute dan layanan inventaris
- `src/modules/inventory/inventoryService.js` (33 baris baru)
- `tests/integration/rute-inventaris.test.js` (424 baris baru)
- Pesan: `feat: layanan dan tes rute inventaris`

Commit 4 — Server uji E2E dan dev-server
- `tests/e2e/jalankan-semua.mjs`, `tests/e2e/server-uji.mjs`, `tests/e2e/laporan-pengguna.mjs`, `tests/e2e/panel-jenis-lembaga.mjs`, `tests/e2e/panel-pemeliharaan.mjs`, `tests/e2e/panel-staf-platform.mjs`, `scripts/dev-server.mjs`
- Pesan: `feat: infrastruktur uji E2E untuk panel inventaris`

Commit 5 — UI campuran (PENGECUALIAN UI, lihat (e))
- `public/index.html`, `public/src/app.js`, `public/src/app.css`
- `public/src/locales/id.js`, `public/src/locales/en.js`, `public/src/locales/ar.js`, `public/src/locales/zh-Hans.js`
- Pesan: `feat: panel Buku Kas dan inventaris (UI + lokalisasi)`

Commit 6 — Service worker v27 + file baru terlacak
- `public/sw.js` (`VERSION amanah-v27`)
- `public/src/inventory-ui.js` (harus ada **SEBELUM atau BERSAMAAN** `sw.js` v27)
- `tests/e2e/panel-inventaris.mjs`
- `tests/unit/inventory-ui.test.js`, `tests/unit/inventory-permissions.test.js`
- Pesan: `feat: modul UI inventaris + sw.js v27`

Commit 7 — Skema dan dokumen pendidikan
- `migrations/0038_pendidikan_arsip_dan_restrict.sql` + `tests/unit/education-schema.test.js` (satu commit, lihat (g))
- `docs/status-rilis-amanah.md`, `docs/kontrol-proyek-lintas-agent.md`, `docs/checklist-rilis-dan-roadmap-koordinasi.md`
- Pesan: `feat: skema pendidikan 0038 + tes, dan dokumen rilis Paket L`

#### (d) Urutan wajib

Commit finance `workers/index.js` (Pohon B commit 1) **TIDAK boleh mendahului** commit UI (Pohon B commit 5), karena `app.js` (di dalam commit UI) memanggil endpoint keuangan yang baru akan ada setelah guard diterapkan. Urutan benar di Pohon B:

1. `workers/index.js` finance → 2. `workers/index.js` inventaris → 3. inventaris service/rute → 4. infrastruktur E2E → 5. UI campuran → 6. `inventory-ui.js` + `sw.js` v27 → 7. skema pendidikan + dokumen.

#### (e) Pengecualian UI (dokumentasi eksplisit terhadap prinsip "satu commit = satu fitur")

Empat kelompok berkas ini masuk **SATU commit UI** (Pohon B commit 5), karena hunk-nya campuran dan tidak bisa dipisah tanpa menulis ulang berkas:

- `public/index.html` — hunk 1 memuat blok Buku Kas **dan** inventaris bertempur
- `public/src/app.js` — hunk 5–7 interleaved di `renderView`
- `public/src/app.css` — satu hunk berisi blok finance lalu inventaris berurutan
- `public/src/locales/{id,en,ar,zh-Hans}.js` — kunci `finance.*` dan `inventory.*` bercampur

**Konsekuensi tertulis:** commit UI ini **tidak dapat di-revert per fitur**. Melakukan revert pada commit UI akan mencabut Buku Kas **dan** inventaris sekaligus; tidak ada cara membersihkan satu fitur saja tanpa mengubah ulang hunk campuran (dilarang). Berkas-berkas ini **tidak ditulis ulang atau dit restrukturisasi**.

#### (f) Keterkaitan `inventory-ui.js` ↔ `sw.js` v27

`public/src/inventory-ui.js` di-commit **SEBELUM atau BERSAMAAN** `public/sw.js` v27. Jika `sw.js` v27 di-commit tanpa `inventory-ui.js`, precache service worker menunjuk berkas yang belum ada dan cache-first akan gagal bagi pengguna lama.

#### (g) `0038` dan `tests/unit/education-schema.test.js`

Keduanya masuk **satu commit yang sama** (Pohon B commit 7) agar CI melihat keduanya sekaligus dan tidak ada satu yang terlewat saat penyelarasan.

#### (h) Konsolidasi cabang — setelah semua commit

Kedua cabang (`feat/finance-module` dan `feat/ui-buku-kas`) berpisah dari `76a8a85`. Untuk bertemu di `origin/main`:

**Opsi 1 — Satu branch di-merge ke yang lain, lalu satu PR**
- Contoh: `feat/ui-buku-kas` di-merge ke `feat/finance-module` (atau sebaliknya), lalu satu PR ke `origin/main`.
- Kriteria rollback: jika CI gagal atau pemilik menolak, cabang hasil merge **tidak di-push**; kembali ke `76a8a85` dan mulai ulang. Karena merge belum dijalankan, rollback hanya berarti membuang cabang hasil merge lokal (tidak ada riwayat `origin/main` yang berubah).

**Opsi 2 — Dua PR berurutan ke `origin/main`**
- PR pertama (misal `feat/finance-module` → `origin/main`), setelah ter-merge, PR kedua (`feat/ui-buku-kas` → `origin/main` yang sudah berisi finance).
- Kriteria rollback: tiap PR dapat ditutup tanpa merge sebelum pemilik menyetujui. Jika PR pertama sudah di-merge dan PR kedua gagal, rollback = revert merge PR pertama di `origin/main` (butuh akses pemilik; tidak dilakukan di sini).

**Rekomendasi:** Opsi 1 (merge cabang fitur dulu, satu PR) karena conflict surface hanya 3 berkas `site/*` dengan blob identik di kedua sisi — risiko konflik rendah.

#### (i) Catatan duplikat landing page

`4ff4aac` (remote) dan `bcb0701` (lokal) berjudul sama dan akan muncul **dua kali** di riwayat setelah merge. Perapiannya butuh rebase interaktif yang mengubah basis `wt-ui-buku-kas`; rekomendasi: **biarkan**. Ini adalah **catatan**, bukan paket terpisah.

---

**Blocker tersisa (tidak terselesaikan Paket L):**
1. WIP belum di-commit (menunggu persetujuan pemilik untuk menjalankan rencana di atas).
2. Pilihan merge vs rebase (C2) belum diambil.
3. CI belum pernah menyentuh kode finance/inventaris — hasilnya BELUM DIVERIFIKASI sampai push sungguhan.
4. `0038` pada DB nyata belum terpenuhi (prasyarat 5 butir belum dipenuhi).
5. Lubang `B6c` ditunda menunggu API (`R6`).

---

### 10.18 PAKET Q — MEKANISME DEPLOY + KESIAPAN MERGE (BACA-SAJA + DOKUMEN)

**Status paket: SELESAI SEBAGAI DOKUMEN.** Tidak ada merge, deploy, rebase, amend,
atau push ke `origin/main` yang dijalankan. Tidak ada berkas kode yang diubah —
`package.json`, `wrangler.jsonc`, dan `public/sw.js` tetap seperti sebelumnya.
Tidak ada `npm install`, `npm ci`, `npm test`, `npm run deploy`, atau eksekusi
`tests/e2e/*` dijalankan pada paket ini.

#### 10.18.1 Mekanisme deploy — perintah manual, BUKAN deploy-saat-merge

**Kesimpulan: deploy adalah perintah manual.** Bukti, semuanya dibaca langsung:

| Bukti | Isi |
|---|---|
| `package.json` `scripts.deploy` | `"deploy": "wrangler deploy"` |
| `package.json` `scripts.deploy:preview` | `"deploy:preview": "wrangler deploy --env preview"` |
| `package.json` `devDependencies.wrangler` | `4.176.0` |
| `README.md` baris 93–99 | Instruksi manual: `npx wrangler d1 migrations apply amanah-community-d1 --remote` lalu `npm run deploy` |
| Workflow deploy | **Tidak ada.** `git ls-tree -r --name-only origin/main .github/` hanya memuat `.github/workflows/test.yml` |
| `gh api repos/PICBE/amanah-community/environments` | `{"total_count":0,"environments":[]}` |
| `gh api repos/PICBE/amanah-community/deployments` | `[]` |

Karena tidak ada workflow deploy dan tidak ada environment terdaftar di GitHub,
**merge ke `main` kemungkinan besar TIDAK memicu deploy produksi.** Kata
"kemungkinan besar" dipakai dengan sengaja: check `Cloudflare Pages` yang sukses
pada `main` **belum terjelaskan**, sehingga jalur deploy otomatis lewat integrasi
Git Cloudflare tidak dapat dikesampingkan dari repo ini saja.

> DIBATALKAN oleh §10.18.1b: pemilik mengonfirmasi yang ada di Cloudflare hanya landing page.
>  Merge ke main TIDAK men-deploy Worker. Kalimat 'kemungkinan besar' di atas adalah keadaan
>  pengetahuan sebelum konfirmasi dan tidak boleh dikutip sebagai status terkini.

**Ketiga kemungkinan yang diuji, dan hasilnya:**

- **(a) Workers Builds (Git integration) — TIDAK DIDUKUNG BUKTI.** Tidak ada
  bagian konfigurasi yang mengikat Worker ke branch, tidak ada workflow, tidak
  ada environment GitHub. Check `Cloudflare Pages` pada `main` tetap menjadi
  anomali yang tidak dijelaskan oleh model ini.
- **(b) `wrangler deploy` manual — DIDUKUNG BUKTI.** Skrip `deploy` dan
  `deploy:preview` ada di `package.json`, `wrangler` 4.176.0 terpasang sebagai
  devDependency, dan README memberi urutan perintah manual. Model ini juga
  konsisten dengan catatan historis: deploy terakhir gagal karena
  `You are not authenticated`, artinya deploy memang dijalankan dari tangan,
  bukan dari CI.
- **(c) Cloudflare Pages — SEBAGIAN, HANYA UNTUK PREVIEW.** Check bernama
  `Cloudflare Pages` (app `cloudflare-workers-and-pages`) sukses pada commit
  `main` `a560069` **dan** pada commit PR #2 `6fedc3c`, tetapi
  `output_summary` pada `main` menulis
  `Preview URL: https://074bba54.amanah-community.pages.dev` — URL preview
  berhashing, bukan URL produksi. `gh api .../pages` mengembalikan `404`,
  jadi Pages tidak dikelola lewat integrasi GitHub Pages.

**Path dashboard yang harus diperiksa pemilik** (nama Worker dari
`wrangler.jsonc` adalah `amanah-community`, basis data `amanah-community-d1`):

1. **Worker `amanah-community`** → `Workers & Pages` → `amanah-community` →
   **Settings → Build** → periksa apakah ada **Git integration / Build
   configuration** beserta nama **production branch**-nya. Jika tidak ada,
   model (b) yang berlaku dan merge tidak memicu deploy.
2. **Proyek Pages `amanah-community`** → `Workers & Pages` →
   `amanah-community` (Pages) → **Settings → Build & deployments →
   Production branch**. Di sinilah tertulis branch produksi proyek Pages.
3. **Workers & Pages → `amanah-community` → Deployments** — bandingkan tanggal
   deploy terakhir dengan tanggal commit `main`. Jika ada deploy yang lebih muda
   daripada commit terakhir, berarti ada jalur otomatis.

**`wrangler.jsonc` utuh — kunci yang relevan dengan deployment:**

| Kunci | Nilai | Catatan |
|---|---|---|
| `name` | `amanah-community` | Nama Worker. Inilah yang dicari di dashboard |
| `main` | `workers/index.js` | Titik masuk Worker (router manual, API di `/api/*`) |
| `assets.directory` | `./public` | Aset statis PWA |
| `assets.binding` | `ASSETS` | |
| `assets.not_found_handling` | `single-page-application` | |
| `assets.html_handling` | `auto-trailing-slash` | |
| `assets.run_worker_first` | `false` | Aset dilayani sebelum Worker |
| `d1_databases[0].binding` | `DB` | |
| `d1_databases[0].database_name` | `amanah-community-d1` | |
| `d1_databases[0].migrations_dir` | `migrations` | |
| `triggers.crons` | `["17 3 * * *"]` | Sekali sehari, membuang `login_attempts` kedaluwarsa |
| `compatibility_date` | `2026-12-18` | |
| **`env.*`** | **TIDAK ADA** | Tidak ada bagian `[env.*]` maupun kunci `env:`; `git log -S'[env.'` atas `wrangler.jsonc` juga kosong, jadi bagian itu **tidak pernah** ada di riwayat |

**`docs/deployment/landing-page.md`** — berkas ini **RENCANA**, bukan laporan
penerapan (baris 3: "Status: RENCANA. Belum ada deploy, belum ada perubahan DNS,
belum ada secret."). Isinya:
- Menyebut perintah deploy, tetapi untuk **landing page statis** di `site/`,
  bukan untuk aplikasi: `npx wrangler deploy --config wrangler.site.jsonc`
  (baris 76), dijalankan **setelah pemilik setuju**.
- Menyebut nama Worker terpisah `amanah-community-site` (baris 115) untuk
  landing page, dibedakan dari Worker API.
- Merekomendasikan **Workers Static Assets** alih-alih Pages (baris 41–44),
  dengan alasan repo sudah 100% `wrangler`-berbasis.
- **Tidak** menyebut production branch. Tidak ada satu baris pun yang mengikat
  branch ke deploy.

**`README.md` dan `CONTRIBUTING.md`** — README baris 93–102 memberi instruksi
deploy manual (lihat tabel di atas) dan menutupnya dengan "Deploy belum pernah
dilakukan untuk proyek ini." CONTRIBUTING **tidak** memuat instruksi deploy; ia
hanya mengatur penulisan klaim (baris 64–65: alamat aplikasi selalu ditandai
"direncanakan" selama belum ada deployment; dilarang menambah klaim deployment
tanpa bukti).

#### 10.18.1b FAKTA CLOUDFLARE DARI PEMILIK — gerbang G1 TERTUTUP

**Fakta dari pemilik (otoritatif, bukan inferensi): "yang ada di Cloudflare hanya
landing page."** Satu kalimat itu menutup anomali yang sebelumnya tidak bisa
dijelaskan dari repo, dan mengubah dua kesimpulan di §10.18.1.

**Konsekuensi 1 — check `Cloudflare Pages` membangun landing page, bukan aplikasi.**
Check `Cloudflare Pages` yang sukses pada `main` `a560069` dan pada commit PR #2
`6fedc3c` membangun **`site/`** — halaman statis pemasaran — bukan Worker API.
Itu sebabnya `output_summary` menulis `Preview URL:
https://074bba54.amanah-community.pages.dev` tanpa pernah menyebut URL produksi
aplikasi: yang dibangun memang bukan aplikasinya. Kecurigaan di §10.18.1 bahwa
Pages bisa jadi jalur deploy aplikasi **tidak berlaku lagi**.

**Konsekuensi 2 — merge ke `main` TIDAK men-deploy Worker.** Tidak ada jalur
otomatis apa pun yang men-deploy aplikasi. Model (b) `wrangler deploy` manual
kini **terkonfirmasi**, bukan lagi "kemungkinan besar". Kalimat "kemungkinan
besar" pada §10.18.1 sudah tidak berlaku dan tidak boleh dikutip lagi sebagai
status terkini.

**Konsekuensi 3 — aplikasi di `mushola.qiqinas.workers.dev` di-deploy MANUAL.**
Konsisten penuh dengan `npm run deploy` di README baris 93–99: deploy dijalankan
dari tangan, bukan dari CI, dan bukan dari merge.

**TEMUAN BARU — state produksi tidak terlacak.** Yang berjalan di Worker
tersebut **tidak diketahui** apakah cocok dengan `origin/main` (`a560069`),
`feat/finance-module` (`518d1f3`), atau `feat/ui-buku-kas` (`6fedc3c`).
Tidak ada artefak di repo yang merekam commit mana yang dipakai saat deploy
terakhir. Nama Worker pada Worker yang berjalan (`"name": "mushola"` di
`legacy/mushola/wrangler.jsonc` dan `audit/mushola-inspect/wrangler.jsonc`)
juga **berbeda** dari `"name": "amanah-community"` di `wrangler.jsonc` proyek
ini, sehingga klaim "produksi = kode di repo ini" bahkan belum bisa dipastikan
dari nama saja. Statusnya: **BELUM DIVERIFIKASI**, dan tidak boleh diasumsikan
sama dengan salah satu branch.

**README baris 102 terjelaskan.** Kalimat "Deploy belum pernah dilakukan untuk
proyek ini" **bukan** kontradiksi lagi: deploy manual memang dijalankan tanpa
memperbarui README. README-nya yang tertinggal, bukan deploy-nya yang tidak ada.
Dokumen itu **tidak diubah** pada paket ini (batas keras), sehingga
ketidakcocokannya tetap tercatat sebagai utang dokumen sampai pemilik
memutuskan.

**Kontradiksi yang TETAP TERBUKA — hanya satu, `--env preview`.**
`package.json` memuat `"deploy:preview": "wrangler deploy --env preview"`,
sedangkan `wrangler.jsonc` **tidak punya bagian `env.*`** dan riwayat
membuktikan bagian itu tidak pernah ada (`git log -S'[env.' -- wrangler.jsonc`
kosong). Fakta "hanya landing page" tidak menjelaskan ini: skrip itu menunjuk
lingkungan yang tidak dideklarasikan. Butuh jawaban pemilik apakah environment
`preview` pernah dibuat di dashboard, atau skrip itu memang belum pernah jalan.

**Path dashboard yang masih perlu diperiksa pemilik** (diperkecil dari tiga
menjadi satu, sesuai fakta baru):
`Workers & Pages` → `amanah-community` → **Deployments**, lalu bandingkan
tanggal deploy terakhir dengan tanggal commit ketiga kandidat di atas. Itu satu-
satunya cara menutup temuan "state produksi tidak terlacak". Bagian
Build & deployments milik **Pages** tidak perlu diperiksa lagi untuk tujuan ini,
karena yang dibangun di sana adalah landing page.

#### 10.18.1c DUA TEMUAN DEPLOY — nama Worker dan risiko `--env preview`

Dua temuan di bawah **berdiri sendiri**: keduanya bukan konsekuensi fakta
landing page, dan keduanya belum ditutup. Tidak ada kesimpulan tentang mana yang
"benar" diambil di sini; yang dilaporkan hanya nilai persis dan akibat
mekanisnya.

**(a) Nama Worker di konfigurasi tidak cocok dengan Worker yang melayani pengguna.**

Nilai persis `"name"` di `wrangler.jsonc` proyek ini:

```
"name": "amanah-community",
```

Nilai persis `"name"` pada konfigurasi Worker yang terkait alamat
`mushola.qiqinas.workers.dev` — `legacy/mushola/wrangler.jsonc` baris 14 dan
`audit/mushola-inspect/wrangler.jsonc` baris 14:

```
"name": "mushola",
```

Perbandingan langsung:

| Berkas konfigurasi | Nilai `"name"` | Alamat yang dilayani |
|---|---|---|
| `wrangler.jsonc` (proyek ini) | `amanah-community` | `amanah-community.workers.dev` menurut `docs/deployment/domain-plan.md` baris 59 dan 82 |
| `legacy/mushola/wrangler.jsonc` | `mushola` | `mushola.qiqinas.workers.dev` menurut `MEMORIA.md` dan `audit/` |

**Konsekuensi mekanisnya:** `npm run deploy` menjalankan `wrangler deploy`
tanpa argumen `--name`, sehingga ia membaca `"name"` dari `wrangler.jsonc` di
direktori kerja — yaitu **`amanah-community`**. Jadi `npm run deploy` **tidak
menargetkan Worker yang melayani pengguna** (`mushola`). Menjalankan perintah itu
dari repo ini akan membuat atau memperbarui Worker `amanah-community`, bukan
`mushola`: dua Worker terpisah, dua basis kode yang mungkin berbeda, dan satu
alamat publik yang dilayani oleh konfigurasi di `legacy/`.

**Ini TIDAK disimpulkan** sebagai salah satu dari: (i) Worker `mushola` sudah
basi dan seharusnya diganti, (ii) Worker `amanah-community` adalah penerus yang
belum dipromosikan, atau (iii) proyek ini memang dua aplikasi. Ketiganya
mungkin, dan repo tidak memuat bukti yang memutuskan. Yang dilaporkan hanya
fakta bahwa nama tidak cocok dan akibatnya pada perintah deploy.

**(b) `deploy:preview` berpotensi men-deploy ke jalur produksi.**

`package.json` memuat:

```
"deploy:preview": "wrangler deploy --env preview"
```

`wrangler.jsonc` **tidak punya bagian `env.*`** maupun kunci `env:` — dan
riwayat membuktikan bagian itu tidak pernah ada (`git log -S'[env.' --
wrangler.jsonc` mengembalikan kosong).

**Akibat mekanisnya:** tanpa bagian `env.preview`, `wrangler` tidak menemukan
konfigurasi bertingkat untuk environment `preview`. Perilaku `wrangler` dalam
keadaan ini adalah memakai konfigurasi **top-level** dari `wrangler.jsonc` —
yaitu konfigurasi yang dipakai untuk produksi: `main: workers/index.js`,
`assets.directory: ./public`, dan `d1_databases[0].database_name:
amanah-community-d1`.

**Risiko, dinyatakan sebagai risiko bukan sebagai kepastian:** skrip yang
**berlabel pratinjau** berpotensi men-deploy ke **jalur produksi** dan menyentuh
basis data produksi `amanah-community-d1`. Siapa pun yang menjalankan
`npm run deploy:preview` dengan maksud mencoba di lingkungan aman mungkin
mendapatkan hal sebaliknya. Karena itu `npm run deploy:preview` **tidak
dijalankan** pada paket ini, dan tidak boleh dijalankan sampai pemilik
memutuskan: deklarasikan `env.preview` di `wrangler.jsonc` (beserta D1
pratinjaunya), atau hapus/ubah nama skrip itu agar tidak menjanjikan pemisahan
yang tidak ada.

`wrangler.jsonc`, `package.json`, dan `README.md` **tidak diubah** pada paket
ini — ketiganya berada di bawah batas keras.

#### 10.18.1d REPO PRODUKSI BERBEDA — yang berjalan bukan dari repo ini

**Fakta dari pemilik:** aplikasi di `mushola.qiqinas.workers.dev` berasal dari
**repo yang berbeda**. Fakta ini tidak dibaca dari isi repo, tidak disimpulkan
dari nama Worker, dan tidak diverifikasi dengan menyentuh repo tersebut — repo
produksi **tidak diakses** dan **tidak ditebak** isinya pada paket ini.

Konsekuensi yang wajib dinyatakan eksplisit, karena masing-masing mengubah arti
pekerjaan yang sudah dilakukan:

**(a) Aplikasi yang dipakai pengguna TIDAK berasal dari repo ini.**
Kode di `amanah-Community` bukan sumber aplikasi yang sedang melayani pengguna.
Kesamaan nama modul, kemiripan `sw.js`, atau kesamaan kosakata UI **tidak**
membuktikan keduanya satu garis keturunan kode.

**(b) Merge PR #1 dan PR #2 TIDAK mengubah aplikasi yang berjalan.**
Menggabungkan `feat/finance-module` dan `feat/ui-buku-kas` ke `main` **tidak
menyentuh** aplikasi di `mushola.qiqinas.workers.dev` sedikit pun. Tidak ada
efek yang sampai ke pengguna dari merge itu. Siapa pun yang mengharapkan
perbaikan terlihat setelah merge akan kecewa, dan itu bukan kegagalan merge —
itu konsekuensi dari fakta ini.

**(c) `npm run deploy` dari repo ini TIDAK menargetkan Worker produksi.**
`"name"` di `wrangler.jsonc` adalah `amanah-community`, sedangkan Worker yang
melayani pengguna bernama `mushola` (rincian nilai persis di §10.18.1c butir a).
Menjalankan `npm run deploy` dari repo ini tidak akan memperbarui aplikasi yang
berjalan; ia menargetkan Worker lain.

**(d) Seluruh verifikasi sejak Paket C memvalidasi kode yang belum pernah
melayani pengguna.**
Termasuk di dalamnya: **19/19 uji skema pendidikan**, seluruh `node --test`
manual di `:memory:`, dan **simulasi merge dua tahap** di §10.18.3. Semuanya
bernilai sebagai **fondasi** — membuktikan bahwa kode ini koheren, dapat diuji,
dan dapat digabung. Tetapi semuanya **bukan bukti kesiapan rilis untuk aplikasi
yang berjalan**, karena kode yang diuji tidak pernah menjadi kode yang dipakai
pengguna. Menyebut hasil itu "siap rilis" akan melebih-lebihkan bukti.

**(e) Status migrasi `0019`–`0038` di repo produksi TIDAK DIKETAHUI.**
Tidak ada cara mengetahui dari repo ini apakah migrasi itu **sudah diterapkan
seluruhnya, sebagian, atau belum pernah** pada basis data yang dipakai aplikasi
produksi. Ketiganya sama-sama mungkin dan ketiganya menuntut penanganan berbeda.
Karena itu tidak ada kesimpulan yang diambil, dan tidak ada tebakan yang dibuat.

**Rencana rilis berubah bentuk.** Sebelumnya urutan yang masuk akal adalah
"merge, lalu deploy". Dengan fakta ini, urutannya bukan itu lagi:

> **Bukan** "merge lalu deploy".
> **Melainkan** "tentukan hubungan repo ini dengan repo produksi lebih dulu".

Pertanyaan yang harus dijawab pemilik sebelum urutan mana pun bisa disusun:
apakah repo ini dimaksudkan menjadi **penerus** repo produksi (dan aplikasi
berjalan akan digantikan), **cabang pengembangan terpisah** (dan keduanya hidup
berdampingan), atau **upaya ulang** (dan aplikasi berjalan akan dipensiunkan)?
Tanpa jawaban itu, merge PR #1/#2 tetap boleh dikerjakan sebagai pekerjaan
teknis, tetapi tidak dapat disebut sebagai langkah menuju rilis aplikasi yang
berjalan.

**Yang TIDAK disimpulkan di sini:** isi, versi, keadaan, atau riwayat repo
produksi. Tidak ada satu baris pun di bagian ini yang menggambarkan repo itu.

#### 10.18.1e KEPUTUSAN ARSITEKTUR — amanah-community adalah INSTALASI TERPISAH

**Fakta dari pemilik:** repo produksi adalah **`https://github.com/PICBE/mushola`**
— berbeda dari **`PICBE/amanah-community`**. Dan keputusannya:
**`amanah-community` dijalankan sebagai instalasi terpisah, bukan pengganti
`mushola`.**

Isi, versi, dan keadaan `PICBE/mushola` **tidak disimpulkan** di sini. Repo itu
**tidak diakses dan tidak diaudit** pada paket ini.

**Konsekuensi yang berlaku:**

**(a) `mushola` tetap berjalan apa adanya, dengan datanya utuh.**
Pekerjaan di repo ini **tidak menyentuh** `mushola` maupun datanya. Tidak ada
deploy, tidak ada migrasi, tidak ada perubahan konfigurasi yang diarahkan ke
sana. Aplikasi yang dipakai pengguna hari ini tetap seperti hari ini.

**(b) `amanah-community` adalah instalasi baru dengan data baru.**
Tidak ada migrasi data dari `mushola`. Basis data `amanah-community-d1` dimulai
dari kosong, dan seluruh isinya nanti berasal dari pemakaian instalasi baru ini.

**(c) `"name": "amanah-community"` di `wrangler.jsonc` adalah BENAR.**
Temuan "nama Worker tidak cocok" di §10.18.1c butir a — yang menyebut
`amanah-community` tidak sama dengan `mushola` — **DIBATALKAN oleh sub-butir
ini**. Ketidakcocokan itu **bukan cacat**: dua Worker berbeda adalah
**konsekuensi yang diinginkan** dari keputusan instalasi terpisah. `npm run
deploy` menargetkan Worker instalasi baru, dan itu memang targetnya.
Yang **tetap berlaku** dari §10.18.1c hanyalah butir (b): risiko `--env preview`.

**(d) Prinsip blueprint #2 ("data lama wajib dipertahankan") TIDAK dilanggar.**
Data lama **tetap di `mushola`, tidak dihapus**. Yang tidak dilakukan adalah
**memindahkannya**. "Dipertahankan" berarti tidak hilang; ia tidak menuntut
dipindahkan ke instalasi lain. Karena itu instalasi terpisah justru **memenuhi**
prinsip itu, bukan melanggarnya.

**(e) Impor data `mushola` kelak = paket terpisah, terhadap skema yang belum diaudit.**
Bila nanti data `mushola` perlu diimpor, itu pekerjaan **tersendiri**, bukan
bagian dari rilis ini, dan harus menghadapi pertanyaan yang belum terjawab:
skema `mushola` belum diaudit di sini, sehingga bentuk, tipe, dan arti
kolomnya belum diketahui. Paket itu tidak dijadwalkan dan tidak dimulai.

**Yang berubah pada rencana.** Pertanyaan terbuka di §10.18.1d — "hubungan repo
ini dengan repo produksi" — kini **terjawab**: hubungannya adalah
**berdampingan**, bukan penggantian. Karena itu urutan rilis untuk
`amanah-community` kembali berdiri sendiri: ia tidak lagi menunggu keputusan
hubungan dua repo, melainkan menunggu **deploy pertama Worker
`amanah-community`** dan **data awal instalasi baru**, keduanya belum ada.

#### 10.18.2 Dua kontradiksi terbuka — butuh jawaban pemilik

**(i) `deploy:preview` menunjuk environment yang tidak ada.**
`package.json` memuat `"deploy:preview": "wrangler deploy --env preview"`,
tetapi `wrangler.jsonc` **tidak punya bagian `env.*`** sama sekali —
dan riwayat membuktikan bagian itu tidak pernah ada (`git log -S'[env.' --
wrangler.jsonc` kosong). Akibatnya skrip itu tidak akan menemukan konfigurasi
`preview`: `wrangler` akan menolak atau memakai nilai bawaan yang bukan
lingkungan pratinjau. **Pertanyaan untuk pemilik:** apakah environment
`preview` (beserta D1 preview-nya) memang pernah dibuat di dashboard Cloudflare
sehingga cukup dideklarasikan ulang di `wrangler.jsonc`, atau skrip itu memang
belum pernah berhasil dijalankan?

**(ii) README menulis "Deploy belum pernah dilakukan", tetapi ada aplikasi yang
berjalan di `mushola.qiqinas.workers.dev`.**
Kalimat persisnya ada di `README.md` baris 102. Alamat `mushola.qiqinas.workers.dev`
muncul di `MEMORIA.md`, `audit/AUDIT-Amanah-Community.md`, dan
`audit/mushola-inspect/` sebagai produksi.

**Temuan pemeriksaan, dan ini melemahkan kontradiksinya:** Worker yang berjalan
di alamat itu bernama **`mushola`**, bukan `amanah-community`.
`legacy/mushola/wrangler.jsonc` dan `audit/mushola-inspect/wrangler.jsonc`
keduanya memuat `"name": "mushola"`, sedangkan `wrangler.jsonc` proyek ini
memuat `"name": "amanah-community"`. Jadi keduanya adalah **dua Worker
berbeda**, dan aplikasi mushola yang lama dapat berjalan sementara
`amanah-community` sendiri memang belum pernah dideploy — tanpa saling
bertentangan.

Karena itu kontradiksi (ii) dicatat **sebagai pertanyaan terbuka, bukan sebagai
temuan pelanggaran**, dan butuh jawaban pemilik berupa satu hal: **apakah
`mushola.qiqinas.workers.dev` dianggap produksi proyek ini, atau hanya aplikasi
pendahulu yang terpisah?** Jika dianggap produksi, maka README baris 102 salah
dan harus dikoreksi. Jika tidak, README benar dan alamat itu bukan milik proyek
ini.

#### 10.18.3 Simulasi merge dua tahap (baca-saja, tanpa menyentuh worktree)

Metode: `git merge-tree --write-tree` untuk setiap tahap, ditambah
`git commit-tree` pada objek **dangling tanpa ref** sebagai penghubung tahap 1
ke tahap 2. Objek itu tidak menjadi branch, tidak di-push, dan tidak
mempengaruhi pohon kerja.

**Tahap 1 — `feat/finance-module` → `origin/main`: BERSIH, exit 0.**

```
tree = a7ff8dde43a1e1826bf6684b17ded4c260bbd82a
commit penghubung (dangling) = 3961b4ad60e035b286ebdc587613f3f2832780b6
```

**Tahap 2 — `feat/ui-buku-kas` → hasil tahap 1: KONFLIK, exit 1, tepat SATU berkas.**

```
tree = d4430b66dc02ff031306868cf5f3360b4040dc14
CONFLICT (content): Merge conflict in public/sw.js
```

Isi konfliknya hanya baris versi:

```
<<<<<<< hasil tahap 1
const VERSION = 'amanah-v26';
=======
const VERSION = 'amanah-v27';
>>>>>>> feat/ui-buku-kas
```

**Berkas yang di-auto-merge mulus** (keluaran `merge-tree`):

```
Auto-merging public/index.html
Auto-merging public/src/locales/ar.js
Auto-merging public/src/locales/en.js
Auto-merging public/src/locales/id.js
Auto-merging public/src/locales/zh-Hans.js
Auto-merging workers/index.js
```

Berkas lain yang sempat dicurigai sebagai permukaan konflik (`site/*`) ternyata
di-merge diam-diam karena blob-nya identik di kedua sisi — konsisten dengan
catatan `10.15.2`. Konflik **tidak diselesaikan** pada paket ini.

#### 10.18.4 Rekomendasi resolusi `public/sw.js` = `amanah-v27` (usulan, bukan eksekusi)

| Sumber | `VERSION` | `public/src/inventory-ui.js` ada? | Precache menyebut `inventory-ui.js` |
|---|---|---|---|
| `origin/main` | `amanah-v25` | tidak | 0 kali |
| `feat/finance-module` (PR #1) | `amanah-v26` | tidak | 0 kali |
| `feat/ui-buku-kas` (PR #2) | `amanah-v27` | **ADA** | **1 kali** |

**Rekomendasi: `amanah-v27`.** Alasannya terukur, bukan selera:
`public/src/inventory-ui.js` hanya ada di pohon `feat/ui-buku-kas`. Setelah
kedua PR digabung, berkas itu **ada** di pohon hasil. Memilih `v25` atau `v26`
menghasilkan service worker yang precache-nya tidak memuat
`inventory-ui.js`, sehingga panel inventaris gagal dimuat bagi pengguna lama
yang cache-nya masih terikat versi lama.

**Resolusi konflik ini adalah tindakan merge dan BUTUH PERSETUJUAN TERPISAH.**
Paket ini hanya mengusulkan; `public/sw.js` tidak diubah.

#### 10.18.5 Utang E2E — berkas yang tidak pernah dijalankan CI

Glob `test` di `package.json` baris 13, persis:

```
"test": "node --test \"tests/**/*.test.js\"",
```

Berkas `tests/e2e/*.mjs` berjumlah **15 di pohon induk** dan **16 di pohon anak**
(`wt-ui-buku-kas` menambah `panel-inventaris.mjs`), dan **NOL** di antaranya
tercakup glob — ekstensinya `.mjs`, polanya menuntut `.test.js`. Artinya
**tidak satu pun berkas e2e pernah dijalankan CI**, bahkan sekali.

Daftar pohon induk (15):

```
backup-restore.mjs  captura-dasbor.mjs  capturas-anchos.mjs
flujo-navegador.mjs  helper-bahasa.mjs  jalankan-semua.mjs
laporan-pengguna.mjs  panel-anggota.mjs  panel-jenis-lembaga.mjs
panel-pemeliharaan.mjs  panel-pengelola-organisasi.mjs
panel-staf-platform.mjs  pemilih-konteks.mjs  server-uji.mjs
sonda-maquetacion.mjs
```

**`backup-restore.mjs` termasuk yang tidak pernah jalan.** Itu yang paling
merugikan: jalur backup/restore adalah pengaman data lembaga, dan satu-satunya
uji perilakunya tidak pernah dieksekusi otomatis.

**Rekomendasi: workflow e2e terpisah, sebagai paket tersendiri**, dengan
pemasangan browser eksplisit (langkah `npx playwright install --with-deps
chromium` atau padanannya) dan `npm run server` sebagai prasyarat. Paket itu
belum dijadwalkan dan tidak dikerjakan di sini.

**Memperluas glob `npm test` SEKARANG akan merusak CI.** Alasannya konkret:
berkas e2e membutuhkan browser dan server uji yang hidup, membuka
`.local/dev.sqlite` langsung (sembilan skrip), dan sebagian menulis tangkapan
layar. Menyertakannya ke `node --test "tests/**/*.test.js"` membuat CI gagal
bukan karena kode salah, melainkan karena lingkungannya tidak disiapkan —
sehingga CI berhenti menjadi sinyal. Glob **tidak** diubah pada paket ini.

#### 10.18.6 Inventaris 46 berkas PR #1 per area

Sumber: `git diff --name-status origin/main...feat/finance-module`, dan
`gh pr view 1 --json changedFiles` yang juga menyebut **46**. Cocok.

| Area | Jumlah | Berkas |
|---|---|---|
| Finance — inti | 9 | `src/modules/finance/financeService.js` (A); `migrations/0019_finance_foundation.sql` (A); `0020_finance_periods.sql` (A); `0031_finance_periods.sql` (A); `0032_finance_inventory_enhancements.sql` (A); `0034_finance_org_owner_permissions.sql` (A); `0035_finance_ketua_record_permission.sql` (A); `0037_finance_ketua_record_grant_fix.sql` (A); `docs/security/keuangan-otorisasi.md` (A) |
| Finance — dokumen rencana | 1 | `docs/keuangan-wakaf-rencana.md` (A) |
| Inventory | 4 | `src/modules/inventory/inventoryService.js` (A); `migrations/0021_inventory_stocktakes.sql` (A); `migrations/0036_inventory_stocktake_approve_grants.sql` (A); `tests/integration/rute-inventaris.test.js` (A) |
| **Pendidikan — TAK TERDUGA** | **1** | **`migrations/0030_pendidikan_foundasi.sql` (A)** — migrasi pendidikan menumpang PR bernama "finance" |
| Tes (selain inventaris) | 5 | `tests/integration/rute-keuangan.test.js`; `rute-keuangan-daftar.test.js`; `rute-keuangan-master.test.js`; `tests/unit/finance-service.test.js`; `finance-master-data.test.js`; `inventory-service.test.js` (semua A) |
| Locale / shell frontend | 6 | `public/src/locales/{ar,en,id,zh-Hans}.js` (M); `public/index.html` (M); `public/sw.js` (M) |
| Backend / skrip | 3 | `workers/index.js` (M); `src/modules/backup/backupService.js` (M); `scripts/_cek-skema-finance.mjs` (A) |
| **Situs pemasaran — TAK TERDUGA** | **3** | **`site/index.html` (M); `site/styles.css` (M); `site/logo.svg` (A)** — di luar cakupan modul keuangan |
| Dokumentasi | 9 | `docs/audit-rilis-pra-merge.md` (A); `docs/handoff-keuangan-inventaris.md` (A); `docs/handoff-roadmap-dan-sponsor.md` (A); `docs/roadmap.md` (A); `docs/sponsor-rencana.md` (A); `docs/pendaftaran/claude-for-oss.md` (A); `docs/dukungan-bahasa.md` (M); `docs/oss/claude-for-oss.md` (M); `CHANGELOG.md` (A) |
| Akar / meta | 5 | `README.md` (M); `CONTRIBUTING.md` (M); `MEMORIA.md` (M); `tests/unit/i18n.test.js` (M) |

Catatan: baris "Tes" di atas memuat 6 nama karena `inventory-service.test.js`
dihitung di sana bersama lima tes keuangan; bila `rute-inventaris.test.js`
dipisah ke area Inventory (seperti pada tabel), jumlah tes finance = 5 dan
total tetap 46. Verifikasi ulang per area dianjurkan sebelum dipakai sebagai
dasar persetujuan.

**Dua kelompok berkas tak terduga yang wajib dicatat** (bukan penilaian salah
benar, hanya penanda agar tidak lolos dari tinjauan):
- `site/*` — tiga berkas situs pemasaran.
- `migrations/0030_pendidikan_foundasi.sql` — migrasi modul pendidikan.

Keduanya ikut terbawa PR #1 dan **tidak** termasuk modul keuangan. Meninjau PR
#1 sebagai "PR finance" akan melewatkan keduanya.

#### 10.18.7 Fakta tumpang tindih: 37 dari 46 berkas PR #1 juga ada di diff PR #2

`comm -12` antara daftar berkas `origin/main...feat/finance-module` dan
`origin/main...feat/ui-buku-kas` menghasilkan **37 berkas yang sama**. Hanya
**8 berkas** eksklusif PR #1. Diff PR #2 terhadap `origin/main` berukuran
**56 berkas**.

Setelah PR #1 di-merge ke `main`, diff PR #2 **menyusut ke sekitar 9 berkas** —
yaitu bagian yang benar-benar khas `wt-ui-buku-kas`: `public/src/inventory-ui.js`,
`public/src/app.js`/`app.css` (bagian UI), `migrations/0038`, tes pendidikan,
dan berkas dokumen UI. Angka "sekitar 9" adalah **perkiraan berdasarkan
subtraction** dan harus diukur ulang dengan `git diff` setelah merge sungguhan —
bukan diukur di paket ini karena merge tidak dijalankan.

Konsekuensi praktisnya: **urutan PR menentukan ukuran tinjauan.** Merge PR #1
lebih dulu membuat PR #2 menjadi tinjauan kecil. Merge PR #2 lebih dulu akan
memaksa meninjau 56 berkas sekaligus, 37 di antaranya duplikat.

#### 10.18.8 Urutan merge yang direkomendasikan

1. **PR #1 dulu** (`feat/finance-module` → `main`). Tahap 1 terbukti bersih
   (`tree a7ff8dd`, exit 0) dan membawa seluruh migrasi `0019`–`0037` serta
   layanan yang menjadi dasar panel.
2. **PR #2 kemudian**, dengan konflik `public/sw.js` diselesaikan ke
   **`amanah-v27`** pada saat itu juga. Resolusi itu tindakan merge tersendiri
   dan butuh persetujuan terpisah.
3. **CI dijalankan ulang pada hasil merge** sebelum dianggap selesai. Hijau
   pada masing-masing PR tidak membuktikan hijau pada gabungannya — dan karena
   CI belum pernah menyentuh kode finance/inventaris sama sekali, hasil pertama
   itu adalah pembuktian pertama, bukan konfirmasi ulang.

#### 10.18.9 Gerbang yang belum terpenuhi setelah Paket Q

| # | Gerbang | Status |
|---|---|---|
| G1 | **Check `Cloudflare Pages`: TERTUTUP** — pemilik mengonfirmasi yang ada di Cloudflare hanya landing page (`site/`), sehingga check itu membangun landing page, bukan aplikasi. Merge ke `main` tidak men-deploy Worker. Rujukan: §10.18.1b | ✅ **TERTUTUP** |
| G2 | **Resolusi `public/sw.js` belum disetujui** — rekomendasi `amanah-v27` baru usulan | ❌ belum |
| G3 | **Utang e2e belum dijadwalkan** — 15–16 berkas, nol tercakup CI | ❌ belum |
| G4 | **Satu kontradiksi tersisa**: `deploy:preview` memakai `--env preview` tanpa bagian `env.*` di `wrangler.jsonc` | ❌ belum |
| G5 | CI hijau pada hasil merge gabungan | ❌ belum pernah dijalankan |
| G6 | Persetujuan produksi dari pemilik | ❌ belum |
| G7 | **State produksi tidak terlacak — TERTUTUP** — `mushola` adalah repo berbeda (`PICBE/mushola`), instalasi terpisah. Rujukan: §10.18.1e | ✅ **TERTUTUP** |
| G8 | **Nama Worker — TERTUTUP** — `"name": "amanah-community"` memang untuk instalasi baru, bukan cacat. Temuan §10.18.1c butir a dibatalkan. Rujukan: §10.18.1e(c) | ✅ **TERTUTUP** |
| G9 | **Repo produksi berbeda — TERJAWAB** — `PICBE/mushola`, instalasi terpisah, `mushola` tetap berjalan dengan datanya utuh. Rujukan: §10.18.1e | ✅ **TERJAWAB** |
| G10 | **Status migrasi di repo produksi — TIDAK RELEVAN** — instalasi terpisah = data baru, bukan migrasi. Rujukan: §10.18.1e(b) | ➖ **TIDAK RELEVAN** |
| G11 | **Worker `amanah-community` belum pernah di-deploy** — belum ada deploy pertama untuk instalasi baru | ❌ **BELUM** |
| G12 | **Data awal instalasi baru belum ada** — organisasi, admin, dan tahun ajaran pertama belum diisi | ❌ **BELUM** |
| G13 | **Risiko `deploy:preview`** — memakai `--env preview` tanpa bagian `env.*`, sehingga berpotensi men-deploy ke Worker produksi `amanah-community` (bukan pratinjau). Rujukan: §10.18.1c butir b | ❌ **BELUM DIVERIFIKASI** |

#### 10.18.10 Koreksi angka

| Angka lama | Angka benar | Sumber |
|---|---|---|
| e2e "7 berkas" | **15 pohon induk / 16 pohon anak**, nol tercakup glob | `ls -1 tests/e2e/*.mjs \| wc -l` |
| PR #1 "45 berkas" | **46 berkas**. Selisihnya `MEMORIA.md` — 46 dikurangi `MEMORIA.md` = 45 | `git diff --name-only origin/main...feat/finance-module \| wc -l`; `gh pr view 1 --json changedFiles` = 46 |
| "Permukaan konflik `site/*`" (`10.15.2`) | Konflik nyata setelah tahap 1 adalah **`public/sw.js`**; `site/*` di-merge diam-diam | `merge-tree` tahap 2 |
| `rev-list --left-right` finance-module "3 / 5" | **3 / 9** | `git rev-list --left-right --count origin/main...feat/finance-module` |

Angka 46 **tidak** disesuaikan agar cocok dengan angka lama 45. Hitungan
dilaporkan apa adanya, dan penyebab selisihnya disebutkan.

#### 10.18.11 Status pohon kerja setelah Paket Q

Kedua pohon bersih sebelum paket ini. Setelah paket ini, **hanya dua berkas
dokumen** yang berubah di pohon anak, dan keduanya diharapkan masuk PR #2
sebagai commit dokumen:

- `docs/checklist-rilis-dan-roadmap-koordinasi.md` (bagian `10.18` ini)
- `docs/status-rilis-amanah.md` (koreksi angka + gerbang baru)

Pohon induk tetap bersih. Tidak ada berkas kode yang disentuh.

**Blocker tersisa setelah Paket Q:**
1. `Cloudflare Pages` pada `main` belum terjelaskan — mekanisme deploy belum
   pasti, hanya "kemungkinan besar manual".
2. Resolusi `public/sw.js` (`amanah-v27`) belum disetujui.
3. Utang e2e 15–16 berkas belum dijadwalkan sebagai workflow terpisah.
4. Dua kontradiksi deploy (env `preview` tidak ada; README vs alamat mushola)
   belum dijawab pemilik.
5. `0038` pada DB nyata belum terpenuhi (prasyarat 5 butir).
6. Lubang `B6c` ditunda menunggu API (`R6`).
7. C2 (merge vs rebase) masih terbuka — rekomendasi tetap **merge**.

> DIBATALKAN oleh §10.18.1b dan §10.19:
>  (1) 'Cloudflare Pages belum terjelaskan' — check itu membangun landing page (site/), bukan aplikasi.
>  (4) 'dua kontradiksi deploy' — README vs aplikasi berjalan terjelaskan (deploy manual; aplikasi
>      berjalan dari PICBE/mushola). Tersisa satu: --env preview tanpa env.*.
>  Butir 2, 3, 5, 6 pada daftar di atas tetap berlaku.

---

### 10.19 PAKET R — KEPUTUSAN ARSITEKTUR + TUTUP PAKET Q (DOKUMEN)

Paket R menutup pertanyaan yang dibiarkan terbuka Paket Q. Semua isinya berasal
dari **keputusan pemilik**; tidak ada repo lain yang diakses atau diaudit.

#### 10.19.1 Keputusan: instalasi terpisah

**`amanah-community` dijalankan sebagai INSTALASI TERPISAH, bukan pengganti
`mushola`.** Repo produksi yang melayani pengguna adalah
**`https://github.com/PICBE/mushola`** — berbeda dari `PICBE/amanah-community`.

Rincian konsekuensinya ada di **§10.18.1e**. Ringkasnya: `mushola` tetap
berjalan dengan datanya utuh dan tidak disentuh; `amanah-community` adalah
instalasi baru dengan data baru tanpa migrasi; `"name": "amanah-community"` di
`wrangler.jsonc` **benar** untuk instalasi baru, sehingga temuan "nama Worker
tidak cocok" di §10.18.1c butir a **dibatalkan**; blueprint #2 tidak dilanggar
karena data lama tetap ada di `mushola`, hanya tidak dipindahkan; impor data
kelak adalah paket terpisah terhadap skema yang belum diaudit.

> Rujukan: bukti CI (run 51261417587 dan 51262331862) ada di §10.19.9, bukan di bagian ini.
>  Penanda pada butir 3 daftar blocker menyebut §10.19.1 karena nomor itu sudah terpakai
>  ketika penanda ditulis.

#### 10.19.2 Peta tiga domain

Kekeliruan yang paling mudah terjadi adalah menyamakan ketiganya. Yang benar:

| Domain | Apa itu | Sumber | Deploy | Status |
|---|---|---|---|---|
| `amanah-community.com` | **Landing page**, bukan aplikasi | `site/` di repo ini | Cloudflare Pages | ✅ berjalan |
| `mushola.qiqinas.workers.dev` | **Aplikasi** yang dipakai pengguna | `PICBE/mushola` (repo berbeda) | Worker manual | ✅ berjalan |
| Worker `amanah-community` | Aplikasi dari repo ini, instalasi baru | repo ini | `npm run deploy` | ❌ **belum pernah di-deploy** |

#### 10.19.3 Fakta: `amanah-community.com` adalah landing page

**`amanah-community.com` = landing page (Cloudflare Pages), bukan aplikasi.**
Ini menutup pertanyaan Paket Q soal check `Cloudflare Pages` yang sukses pada
`main`: check itu **membangun `site/`**, dan karena itu keberhasilannya tidak
pernah membuktikan apa pun tentang aplikasi. Penutupan gerbang G1 di §10.18.1b
tetap berlaku.

#### 10.19.4 Tabel gerbang setelah Paket R

| # | Gerbang | Status | Rujukan |
|---|---|---|---|
| G1 | Check `Cloudflare Pages` | ✅ TERTUTUP | §10.18.1b |
| G2 | Resolusi `public/sw.js` (`amanah-v27`) | ❌ belum | §10.18.4 |
| G3 | Utang e2e 15–16 berkas | ❌ belum | §10.18.5 |
| G4 | Satu kontradiksi tersisa: `--env preview` tanpa `env.*` | ❌ belum | §10.18.1c(b) |
| G5 | CI hijau pada hasil merge gabungan | ❌ belum pernah dijalankan | 10.18.3 |
| G6 | Persetujuan produksi dari pemilik | ❌ belum | — |
| G7 | State produksi tidak terlacak | ✅ **TERTUTUP** | §10.18.1e |
| G8 | Nama Worker di `wrangler.jsonc` tidak cocok | ✅ **TERTUTUP** | §10.18.1e(c) |
| G9 | Repo produksi berbeda | ✅ **TERJAWAB** (`PICBE/mushola`, instalasi terpisah) | §10.18.1e |
| G10 | Status migrasi di repo produksi | ➖ **TIDAK RELEVAN** (instalasi terpisah = data baru) | §10.18.1e(b) |
| G11 | **Worker `amanah-community` belum pernah di-deploy** | ❌ **BELUM** | baru di Paket R |
| G12 | **Data awal instalasi baru belum ada** (organisasi/admin/tahun ajaran pertama) | ❌ **BELUM** | baru di Paket R |
| G13 | **`deploy:preview` memakai `--env preview` tanpa `env.*`** → berpotensi men-deploy ke Worker produksi `amanah-community` | ❌ **BELUM DIVERIFIKASI** | §10.18.1c(b) |

G2, G3, G5, dan G6 **tidak berubah** pada paket ini.

#### 10.19.5 Butir kontradiksi README dihapus dari berkas A

Berkas A sebelumnya memuat daftar **dua** kontradiksi deploy. Butir kedua —
"`README.md` baris 102 menulis deploy belum pernah dilakukan, sedangkan aplikasi
berjalan di `mushola.qiqinas.workers.dev`" — **dihapus** dari berkas A pada
paket ini.

Alasannya: bukan lagi kontradiksi. Kedua pernyataan itu benar sekaligus.
`README.md` berbicara tentang **repo ini**, dan repo ini memang belum pernah
men-deploy aplikasinya; sementara aplikasi di alamat tersebut berjalan dari
**`PICBE/mushola`**, repo lain. Yang tadinya tampak bertentangan ternyata dua
fakta tentang dua hal berbeda.

Yang **tetap** sebagai kontradiksi adalah butir pertama: `deploy:preview`
memakai `--env preview` tanpa bagian `env.*` di `wrangler.jsonc`. Daftar di
berkas A kini tunggal, dan judulnya sudah menyebut "kontradiksi" dalam bentuk
tunggal.

Di berkas A, penghapusan itu diganti satu baris penunjuk ke §10.18.1b, karena
penghapusan itu membuang fakta (adanya perbedaan antara README dan kenyataan)
yang tidak tercatat di tempat lain dengan kalimat sejelas itu.

#### 10.19.6 ATURAN TETAP — berlaku mulai Paket R

Dua aturan ini mengikat paket-paket berikutnya:

1. **Berkas A ditulis ulang setiap paket.** Butir yang terbukti salah
   **DIHAPUS**, bukan diberi penanda. Jejaknya hidup di lampiran append-only.
   Satu baris penunjuk hanya dipakai bila penghapusan itu menghilangkan fakta
   yang tidak tercatat di lampiran.
2. **Lampiran bersifat append-only.** Koreksi selalu berupa **sisipan** bertanda
   **"DIBATALKAN oleh §…"**; baris lama tidak ditimpa dan tidak dihapus.

#### 10.19.7 Blocker tersisa setelah Paket R

1. **G2** — resolusi `public/sw.js` (`amanah-v27`) belum disetujui.
2. **G3** — utang e2e 15–16 berkas belum dijadwalkan sebagai workflow terpisah.
3. **G5** — CI belum pernah berjalan pada kode ini; hijau pada hasil merge
   gabungan belum ada.

> Catatan untuk butir 3 (G5) saja — butir 1, 2, 4-9 tidak terpengaruh:
> DIBATALKAN oleh §10.19.1: G5 'CI belum pernah berjalan' tidak berlaku. CI sudah sukses
>  pada PR #1 (run 51261417587, 1m16s) dan PR #2 (run 51262331862, 445/445, 19/19 pendidikan),
>  per keterangan pemilik. Yang belum: CI pada hasil merge, dan CI setelah deploy Worker.
4. **G11** — Worker `amanah-community` belum pernah di-deploy: belum ada deploy
   pertama untuk instalasi baru.
5. **G12** — data awal instalasi baru belum ada (organisasi, admin, tahun ajaran
   pertama).
6. **G13** — `deploy:preview` berpotensi men-deploy ke Worker produksi
   `amanah-community`; skrip itu tidak boleh dijalankan sebelum diputuskan.
7. `0038` pada DB nyata belum terpenuhi (prasyarat 5 butir).
8. Lubang `B6c` ditunda menunggu API (`R6`).
9. C2 (merge vs rebase) masih terbuka — rekomendasi tetap **merge**.

#### 10.19.8 Status pohon kerja setelah Paket R

Pohon induk **bersih (0 baris)**. Pohon anak memuat **2 berkas `M`**, keduanya
dokumen: `docs/checklist-rilis-dan-roadmap-koordinasi.md` (bagian `10.19` ini)
dan `docs/status-rilis-amanah.md`. Tidak ada berkas kode yang disentuh, tidak
ada merge, deploy, rebase, amend, atau push ke `main`.

#### 10.19.9 BUKTI CI — DENGAN ATRIBUSI (koreksi G5)

> **Catatan penomoran.** Pemilik meminta bagian ini bernomor `§10.19.1`, tetapi
> `10.19.1` sudah dipakai oleh "Keputusan: instalasi terpisah" di atas. Karena
> lampiran ini append-only, nomor lama tidak boleh ditimpa; bagian ini ditulis
> sebagai `10.19.9`. **Penanda koreksi G5 di §10.19.7 yang menyebut "§10.19.1"
> merujuk ke bagian ini.**

**Status atribusi: seluruh angka di bagian ini adalah KETERANGAN PEMILIK, belum
diverifikasi ulang oleh Agent.** Agent tidak menjalankan `gh run view` dan tidak
menjalankan `npm test` pada paket ini; kedua hal itu dilarang pada batas keras
Paket R. Angka ini dicatat karena pemilik menyatakannya, bukan karena Agent
mengukurnya sendiri.

| Run | PR | Hasil | Durasi | Atribusi |
|---|---|---|---|---|
| `51261417587` | PR #1 | success | 1m16s | keterangan pemilik |
| `51262331862` | PR #2 | success — 445/445, termasuk 19/19 pendidikan | — | keterangan pemilik |

**Yang sudah berlaku karena keterangan itu:** klaim "CI belum pernah berjalan
pada kode ini" **tidak berlaku lagi** dan sudah dikoreksi di berkas A (gerbang 3,
tabel status lintas modul, dan blocker §2 butir 2).

**Yang tetap belum, dan tidak berubah oleh keterangan itu:**
1. **CI pada hasil merge kedua PR** — belum pernah dijalankan.
2. **CI pada Worker `amanah-community` setelah deploy** — belum pernah dijalankan,
   karena deploynya sendiri belum pernah terjadi (G11).

#### 10.19.10 Angka 383 — catatan manual, BUKAN bukti CI

Angka **383** yang muncul di `MEMORIA.md` baris **184** dan **192** adalah hasil
**`npm test` MANUAL** di worktree `.local/wt-ui-buku-kas`: **383 tes, 49 suite**.
Itu catatan kerja manual, **bukan bukti CI**, dan **tidak boleh dipakai di dokumen
rilis** sebagai angka kelulusan. `MEMORIA.md` tidak diubah oleh paket ini.

Pembedaan yang wajib dipegang:

| Jenis bukti | Angka | Sumber | Boleh dipakai di dokumen rilis? |
|---|---|---|---|
| **TERVERIFIKASI CI** | 19/19 pendidikan (bagian dari 445/445) | run `51262331862`, keterangan pemilik | ✅ ya, dengan atribusi |
| Catatan manual | 383 tes / 49 suite | `MEMORIA.md` baris 184/192, `npm test` di `wt-ui-buku-kas` | ❌ tidak |

Konsekuensinya: berkas A **tidak memuat** angka 383 maupun 445 sebagai klaim
kelulusan; ia hanya menyatakan **status** CI (sudah sukses pada kedua PR, belum
pada hasil merge dan belum setelah deploy), sesuai keputusan paket ini.

#### 10.19.11 Angka baris lampiran — SNAPSHOT, bukan nilai terpelihara

Angka "Lampiran (berkas B) … baris" di berkas A adalah **SNAPSHOT pada saat
paket ditulis**, bukan nilai yang dipelihara dari paket ke paket.

Angka itu **berubah setiap kali lampiran menerima sisipan**. Karena itu koreksi
berulang **tidak diperlukan**, kecuali angka tersebut dipakai untuk mengambil
keputusan. Memperbaruinya setiap paket adalah pekerjaan yang hasilnya sudah basi
begitu paket berikutnya menyisipkan satu blok.

**Riwayat koreksi angka ini** (dicatat agar polanya terlihat dan tidak diulang):

| Urutan | Nilai | Keadaan |
|---|---|---|
| 1 | **1.878** | sebelum `10.18` |
| 2 | **2.023** | setelah `10.18` |
| 3 | **2.573** | setelah beberapa sisipan `10.18` |
| 4 | **2.657** | ditulis mendahului pengukuran akhir — **bukan** keluaran `wc -l` |
| 5 | **2.625** | `wc -l` pada titik antara, sebelum `10.19` |
| 6 | **2.746** | setelah `10.19` selesai |
| 7 | **2.801** | setelah rujukan silang §10.19.1 dan penanda G5 |

Pola yang terlihat: nilai eksak di berkas A **selalu** ketinggalan satu paket.
Butir 4 adalah contoh paling jelas — angka ditulis sebelum diukur, lalu harus
dikoreksi.

**USULAN untuk paket dokumen berikutnya (BELUM dilakukan, sengaja):**
pertimbangkan mengganti angka eksak dengan formulasi yang tidak basi, misalnya
**"lihat `wc -l`"**, atau menghapus kolomnya sama sekali. Keputusan tetap di
pemilik; paket ini hanya mencatat usulannya.

> DIEKSEKUSI pada Paket R: field ukuran lampiran di berkas A kini memakai formulasi non-eksak
>  ('lihat wc -l'). Kalimat 'USULAN saja — belum dilakukan' di atas tidak lagi berlaku.
>  Angka eksak tidak lagi disimpan di berkas A; riwayat koreksinya tetap tercatat di bagian ini.

