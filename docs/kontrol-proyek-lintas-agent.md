# Kontrol Proyek Lintas Agent — peta status, urutan integrasi, dan gerbang rilis

**Sifat dokumen: kontrol dan dokumentasi saja.** Tidak ada implementasi fitur, tidak ada
persetujuan rilis, tidak ada commit/push/merge/rebase/migrasi/deploy yang dihasilkan dari halaman
ini. Seluruh angka dan status di bawah berasal dari perintah **baca-saja** yang dijalankan pada
2026-12-22 di worktree koordinator; tidak ada worktree Agent lain yang ditulis, dipindahkan, atau
dibersihkan.

**Worktree koordinator:** `/projects/amanah-Community/.local/wt-ui-buku-kas` (`feat/ui-buku-kas`)
**Remote terverifikasi:** `origin https://github.com/PICBE/amanah-community.git` (`git remote -v`)

---

## 1. Status seluruh worktree (baca-saja)

`git rev-parse --abbrev-ref HEAD`, `git rev-parse --short HEAD`, `git diff --cached --stat`,
`git diff --stat`, `git ls-files --others --exclude-standard`.

| # | Path | Branch / HEAD | Staged | Modified | Untracked | Peran |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `/projects/amanah-Community` | `feat/finance-module` @ `76a8a85` | kosong | 16 berkas (+277/−106) | 7 | checkout utama; Agent Keuangan + dokumen roadmap/sponsor |
| 2 | `.local/wt-ui-buku-kas` | `feat/ui-buku-kas` @ `76a8a85` | kosong | 13 berkas (+2332/−22) | 5 | **koordinator**; UI + driver inventaris |
| 3 | `.local/wt-ui-keuangan-inventaris` | `feat/ui-keuangan-inventaris` @ `76a8a85` | kosong | 0 | 0 | bersih, tanpa laporan |
| 4 | `.local/wt-audit-finance` | detached @ `76a8a85` | kosong | 2 berkas (+124/−35) | 2 | audit keuangan |
| 5 | `.local/wt-audit-exa1` | detached @ `c0b997c` | kosong | 0 | 0 | Exa varian 1 |
| 6 | `.local/wt-audit-exa2` | detached @ `8415ad9` | kosong | 0 | 0 | Exa varian 2 |
| 7 | `.local/wt-audit-rilis` | `audit/rilis-integrasi` @ `a560069` | kosong | 0 | 0 | CI + audit rilis |
| 8 | `.local/wt` | detached @ `d643602` | kosong | 0 | 1 (`node_modules`) | keamanan akun |
| 9 | `/tmp/wtchk` | detached @ `76a8a85` | kosong | 0 | 1 (`node_modules`) | pemeriksaan sementara |
| 10 | `/tmp/wtmain` | detached @ `a560069` | kosong | 0 | 1 (`node_modules`) | pemeriksaan sementara |

**Tidak ada satu pun perubahan ter-stage di seluruh pohon.** Tidak ada berkas ignored yang relevan
selain `node_modules`.

---

## 2. Audit dokumen

| Dokumen | Lokasi | Status | Boleh dijadikan baseline? |
| --- | --- | --- | --- |
| `docs/roadmap.md` | checkout utama | **untracked = WIP Agent lain** (209 baris) | Tidak boleh disunting. Boleh **dibaca** sebagai rujukan |
| `docs/handoff-roadmap-dan-sponsor.md` | checkout utama | **untracked WIP Agent lain** (176 baris) | Dibaca saja |
| `docs/sponsor-rencana.md` | checkout utama | **untracked WIP Agent lain** (rancangan, §9 = keputusan pemilik) | Dibaca saja |
| `docs/audit-rilis-pra-merge.md` | checkout utama | **untracked WIP Agent lain** | Dibaca saja |
| `CHANGELOG.md` | checkout utama | **untracked WIP Agent lain**; menyatakan versi `package.json` bukan versi rilis | Dibaca saja |
| `docs/checklist-rilis-dan-roadmap-koordinasi.md` | **worktree koordinator** | **milik kita**, untracked, belum terintegrasi | Ya — baseline koordinasi |
| `.github/workflows/test.yml` | `wt-audit-rilis` | sudah **di-commit** di `a560069` | Ya, untuk CI |

**Konflik status yang ditemukan:** dokumen koordinasi kita menandai CI sebagai "tidak ada dalam
cakupan worktree ini" — benar. CI **ada** di branch `audit/rilis-integrasi`
(`.github/workflows/test.yml`: Node 22, `npm ci` lalu `npm test`), tetapi **belum di `main`** dan
tidak ada di checkout utama maupun worktree koordinator.

**Dokumen koordinasi kita sudah memuat:** kebutuhan direktori organisasi (§2, termasuk D1–D4) dan
modul pendidikan (§3, poin A–G + tahapan P0–P4 + tujuh uji penerimaan). Keduanya terverifikasi ada
di berkas.

---

## 3. Status per Agent

| Kelompok | Worktree / branch | Berkas utama | Tujuan | Tes dilaporkan | Tes terverifikasi | Blocker | Kesiapan |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Keuangan utama** | checkout utama, `feat/finance-module` @ `76a8a85` | `src/modules/finance/financeService.js`, `workers/index.js`, `public/src/app.js`, 4 locale, `sw.js`, `src/modules/finance/financeService.js`, + docs | modul kas: akun, kategori, transaksi, periode | tidak ada laporan di sesi ini | **BELUM DIVERIFIKASI** (tidak dijalankan; 16 berkas WIP belum di-review) | 16 berkas WIP tanpa review; 5 dokumen untracked | Belum siap diintegrasikan |
| **UI Buku Kas / Inventaris** | `.local/wt-ui-buku-kas`, `feat/ui-buku-kas` | `public/src/inventory-ui.js` (baru), `public/src/app.css`, `app.js`, 4 locale, `sw.js`, `workers/index.js`, `src/modules/inventory/inventoryService.js`, `tests/e2e/panel-inventaris.mjs` (baru), 2 tes unit baru, `tests/integration/rute-inventaris.test.js` | panel inventaris + izin + E2E | `npm test` 426/426 exit 0; E2E 29/29 exit 0 (sesi sebelumnya) | bukti kode ada & dibaca; **angka tes tidak diulang sesi ini** | movement & stok awal belum ada; runner E2E global belum terisolasi | Siap **ditinjau** (belum diintegrasikan) |
| **Registrasi Exa** | `.local/wt-audit-exa1` @ `c0b997c` / `.local/wt-audit-exa2` @ `8415ad9` | exa1: `0017_exa_search.sql`, `src/modules/exa/exaSearchService.js` (593 baris), 2 berkas tes, `workers/index.js`, `wrangler.jsonc`. exa2: `0017_exa_search_cache.sql` (22 baris), service 199 baris | pencarian Exa opsional | exa1 punya tes (`rute-exa-search.test.js`, `exa-search-service.test.js`); exa2 **0 rute** (`belum dirutekan`) | **BELUM DIVERIFIKASI** (tes tidak dijalankan) | **tabrakan nomor migrasi `0017`** dengan isi berbeda — tidak boleh keduanya masuk | Berisiko konflik; harus pilih satu |
| **Registrasi Claude** | checkout utama | `docs/pendaftaran/claude-for-oss.md`, `docs/oss/claude-for-oss.md` | draf formulir Claude for OSS | — (dokumen, bukan kode) | Status dokumen: **DRAF, belum dikirim** | butuh keputusan pemilik untuk mengirim | Tidak menyentuh kode; tidak memblokir |
| **Audit rilis/integrasi** | `.local/wt-audit-rilis`, `audit/rilis-integrasi` @ `a560069` | `.github/workflows/test.yml` | CI `npm test` pada push/PR | — | Workflow terbaca; **belum pernah berjalan di GitHub** | `main` belum memuat workflow | Siap diintegrasikan lebih dulu (paling murah) |
| **Keamanan akun** | `.local/wt` @ `d643602` | commit `Keamanan akun, konteks organisasi, dan perbaikan otorisasi anggota` | perbaikan otorisasi | tidak ada | **BELUM DIVERIFIKASI** | commit lebih lama dari `76a8a85`; belum dipindahkan ke branch | Belum siap diintegrasikan |
| **Pemeriksaan sementara** | `/tmp/wtchk`, `/tmp/wtmain` | — (hanya `node_modules`) | pemeriksaan | — | — | di luar direktori proyek, tidak boleh diandalkan | Bukan Agent |

---

## 4. Kontrol fitur inventaris (dari kode, bukan laporan)

Rujukan: `workers/index.js` dan `src/modules/inventory/inventoryService.js` di worktree koordinator.

| Butir | Status | Bukti |
| --- | --- | --- |
| Rute movement **masuk** | BELUM | Tidak ada rute. Pencarian `movements` di `workers/index.js` = 0 |
| Rute movement **keluar** | BELUM | idem (`TRANSFER_OUT`, `DISTRIBUTION` hanya dikenal layanan, `inventoryService.js:28–41`) |
| Rute **koreksi** | BELUM | Koreksi hanya terjadi lewat `ADJUSTMENT` hasil stok opname (`/stocktakes/:id/complete`, `workers/index.js:2322–2365`) |
| **Stok awal** saat create item | BELUM | `createItem` (`inventoryService.js:236–296`) tidak menerima stok awal; `INSERT` hanya kolom induk |
| Otorisasi movement | BELUM (tidak ada rutenya) | — |
| Audit movement | SEBAGIAN | Aktor (`approvedBy`) dan alasan selisih tercatat, tetapi hanya pada alur opname |
| BENDAHARA ditolak **403** saat complete | SELESAI TERVERIFIKASI | `tests/integration/rute-inventaris.test.js:300` |
| Izin approve hanya OWNER & KETUA | SELESAI TERVERIFIKASI | `tests/unit/inventory-permissions.test.js:59`, `:63`, `:67`, `:77` |
| Pencegahan eskalasi role oleh diri sendiri | **BELUM (tidak ditemukan)** | Tidak ada uji bernama demikian; yang ada `role:assign` milik OWNER (`member-otorisasi.test.js:19`) dan uji lintas organisasi `:206` |
| Isolasi tenant/unit | SELESAI TERVERIFIKASI | `rute-inventaris.test.js:345`, `:545`, `:554`, `:598`, `:627`; konteks klien → 409 (`workers/index.js:2350`) |
| E2E inventaris 29/29 exit 0 | **Dilaporkan sesi sebelumnya**, tidak diulang | `tests/e2e/panel-inventaris.mjs` ada; isolasi DB via `AMANAH_DB_FILE: '.local/uji-inventaris.sqlite'` (`:48`) |
| `npm test` 426/426 exit 0 | **Dilaporkan sesi sebelumnya**, tidak diulang | skrip `node --test "tests/**/*.test.js"` |
| Full E2E runner | **DIBLOKIR** | Sembilan skrip membuka `.local/dev.sqlite`; hanya `panel-inventaris.mjs` yang memakai DB disposable |

---

## 5. Kontrol modul pendidikan

| Butir | Status | Bukti |
| --- | --- | --- |
| Migrasi pendidikan ada | **YA** | `migrations/0030_pendidikan_foundasi.sql` (337 baris): `academic_years`, `classes`, `students`, `student_guardians`, `class_teachers`, `class_enrollments`, `class_sessions`, `attendance_records`, `assessments`, `assessment_scores`; izin `assessment:view`, `report:publish` (`:296–333`) |
| API/endpoint pendidikan | **BELUM** | `api/education` = **0** kemunculan di `workers/index.js` (diperiksa di **sepuluh** pohon) |
| Direktori modul | **BELUM** | `src/modules/education/` tidak ada di satu pun pohon |
| UI pendidikan | **BELUM** | `public/src/app.js` dan `inventory-ui.js` = 0 sebutan santri/pendidikan |
| Modul absensi pendidikan | **BELUM** | tabel `attendance_records` ada, layanan/rute tidak |
| Daftar pelajaran & jadwal | **BELUM** | `class_sessions` ada di skema saja |
| Kegiatan | **BELUM** | tidak ada tabel maupun modul kegiatan |
| Penilaian | **SEBAGIAN** | `assessments` + `assessment_scores` + izin ada di skema; tanpa layanan |
| Kartu hasil belajar/rapor | **BELUM** | hanya izin `report:publish` |
| Tes pendidikan | **BELUM** | tidak satu pun berkas `tests/` menyebut pendidikan |

**Kesimpulan modul pendidikan: SEBAGIAN (skema saja).** Tidak boleh disebut siap digunakan.
Catatan tambahan: `migrations/0030` **tidak ada** di `wt-audit-exa1` karena pohon itu berbasis commit
lebih lama — klaim "skema ada" harus selalu menyebut basis commit-nya.

---

## 6. Kontrol direktori organisasi (menu Developer)

Tercatat lengkap di `docs/checklist-rilis-dan-roadmap-koordinasi.md` §2: jumlah organisasi, nama,
jenis lembaga, wilayah, kontak resmi; akses panel Developer dengan **MFA + akun individual +
role-permission + audit log**; pemisahan data direktori dari data sponsor; sponsor tidak memperoleh
data pribadi/direktori secara otomatis.

**MENUNGGU KEPUTUSAN pemilik (jangan diputuskan agen):** publik vs hanya lembaga terdaftar; kontak
yang boleh ditampilkan; agregat vs rinci; pemilik verifikasi kontak; periode pembaruan.
Tidak menetapkan akses publik secara otomatis.

---

## 7. Urutan integrasi yang aman

| Fase | Isi | Prasyarat | Pemilik | Bukti selesai | Blocker |
| --- | --- | --- | --- | --- | --- |
| **P0** | Backup & verifikasi baseline | tidak ada | koordinator | arsip `.local` + tag/commit penanda; `npm test` hijau di baseline | belum ada backup teruji |
| **P1** | Penyelesaian konflik + review perubahan Agent | P0 | pemilik + tiap Agent | review per berkas; catatan konflik 0017 diselesaikan | dua dokumen roadmap (main vs koordinator) dan WIP 16 berkas belum di-review |
| **P2** | Inventory movement, stok awal, otorisasi, audit | P1 | Agent inventaris | rute movement masuk/keluar/koreksi + uji integrasi; stok awal teruji | rute belum ada |
| **P3** | Uji keamanan role escalation | P1 | Agent keamanan | uji eksplisit "pengguna tidak bisa menaikkan perannya sendiri" lulus | uji belum ada |
| **P4** | Isolasi DB seluruh runner E2E | P2 | Agent pengujian | sembilan skrip memakai `AMANAH_DB_FILE` disposable + pembersihan; full runner hijau | `.local/dev.sqlite` masih dipakai |
| **P5** | Review modul pendidikan + keputusan scope | P1 | pemilik | keputusan scope tertulis; jika lanjut, service+rute+tests | baru skema; scope belum diputuskan |
| **P6** | Review direktori organisasi Developer | P1 | pemilik | D1–D4 diputuskan; rancangan teknis disetujui | 5 keputusan terbuka |
| **P7** | Integrasi dokumentasi | P1 | koordinator | satu roadmap kanonik; dokumen Agent lain direkonsiliasi | `docs/roadmap.md` masih untracked milik Agent lain |
| **P8** | Tes lengkap pada DB disposable | P2–P7 | koordinator | `npm test` + full E2E hijau, exit code tercatat | menunggu P4 |
| **P9** | Preview | P8 + persetujuan pemilik | pemilik | preview ditinjau pemilik | belum ada persetujuan |
| **P10** | Persetujuan produksi eksplisit | P9 | pemilik | persetujuan tertulis terpisah | "lanjut sampai rilis" **bukan** izin produksi |

---

## 8. Kontrol rilis — belum ada satu pun yang boleh disebut siap

| Syarat | Status |
| --- | --- |
| Data lama utuh | BELUM diverifikasi |
| Migrasi dapat diulang pada salinan | BELUM (tidak ada uji migrasi; `scripts/migrate.mjs` menargetkan `.local/dev.sqlite`) |
| Backup & restore teruji | SEBAGIAN (modul ada; E2E-nya tidak memakai DB disposable) |
| Isolasi tenant | SELESAI TERVERIFIKASI untuk inventaris; keuangan **BELUM DIVERIFIKASI** |
| Role-permission | SEBAGIAN (izin terikat peran terbukti; eskalasi diri belum diuji) |
| Transaksi keuangan tidak hilang/duplikat | BELUM diverifikasi |
| Kebijakan offline | BELUM (`sw.js` shell-cache saja) |
| Data anak tidak publik | BELUM (modul belum ada; kebijakan retensi belum ada) |
| Secret scan | BELUM dijalankan; dokumen ini tidak memuat nilai rahasia apa pun |
| Build/lint/test | SEBAGIAN (tidak ada langkah lint di skrip; `npm test` dilaporkan hijau) |
| Seluruh E2E memakai DB disposable | BELUM (DIBLOKIR) |
| Sponsor/pembayaran/donasi publik tidak aktif | SELESAI TERVERIFIKASI (tidak ada kode sponsor; hanya rancangan) |

**Status rilis: BELUM SIAP.**

---

## 9. Berkas WIP yang harus dipertahankan

**Checkout utama (Agent Keuangan + dokumen):** 16 modified (termasuk `CONTRIBUTING.md`,
`MEMORIA.md`, `README.md`, `docs/dukungan-bahasa.md`, `docs/handoff-keuangan-inventaris.md`,
`docs/oss/claude-for-oss.md`, `docs/pendaftaran/claude-for-oss.md`, `public/index.html`, 4 locale,
`public/sw.js`, `src/modules/finance/financeService.js`, `tests/unit/i18n.test.js`,
`workers/index.js`) + 7 untracked (`CHANGELOG.md`, `docs/audit-rilis-pra-merge.md`,
`docs/handoff-roadmap-dan-sponsor.md`, `docs/roadmap.md`, `docs/sponsor-rencana.md`,
`tests/integration/rute-keuangan-daftar.test.js`, `tests/unit/finance-master-data.test.js`).

**Worktree koordinator (inventaris):** 13 modified + 5 untracked (`public/src/inventory-ui.js`,
`tests/e2e/panel-inventaris.mjs`, `tests/unit/inventory-permissions.test.js`,
`tests/unit/inventory-ui.test.js`, `docs/checklist-rilis-dan-roadmap-koordinasi.md`).

**`wt-audit-finance`:** 2 modified + 2 untracked. **`wt`:** 1 untracked (`node_modules`).

---

## 10. Blocker

1. Tabrakan migrasi **`0017`** antara dua cabang Exa — harus pilih satu sebelum keduanya menyentuh `main`.
2. Full E2E runner masih membuka `.local/dev.sqlite` (sembilan skrip).
3. Rute inventory movement (masuk/keluar/koreksi) belum ada.
4. Stok awal saat create item belum ada.
5. Uji eksplisit larangan eskalasi peran sendiri belum ada.
6. Sesi masih `localStorage`, belum `HttpOnly`.
7. Migrasi & backup/restore belum diuji pada salinan disposable.
8. CI hanya ada di branch `audit/rilis-integrasi`, belum di `main`.
9. Dua dokumen roadmap berpotensi divergen (main = WIP Agent lain; koordinator = milik kita).

## 11. Keputusan pemilik yang masih diperlukan

- D1 akses direktori (publik / pengguna terdaftar / lembaga terdaftar / staf platform saja).
- D2 kontak yang boleh ditampilkan.
- D3 jumlah agregat atau rinci.
- D4 pemilik verifikasi kontak dan periode pembaruan.
- Scope modul pendidikan: backlog atau kandidat rilis.
- Memilih satu varian Exa atau menunda keduanya.
- Model sponsor (atau menundanya).
- Persetujuan pratinjau, lalu **persetujuan produksi eksplisit yang terpisah**.

---

## 12. Aturan untuk tahap berikutnya

1. Jangan menulis ke worktree Agent lain; semua pemeriksaan baca-saja.
2. Jangan mengubah status "BELUM DIVERIFIKASI" menjadi SELESAI tanpa bukti dari pohon pemiliknya.
3. Jangan menjalankan full E2E sebelum isolasi database terbukti per skrip.
4. Jangan menjalankan migrasi pada database yang dipertahankan.
5. Jangan menggabungkan dokumen Agent lain ke checkout utama tanpa rencana integrasi yang disetujui.
