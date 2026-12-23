# Status Rilis Amanah Community — RINGKASAN

**Dokumen ini ditulis ulang setiap paket.** Isinya keadaan terkini, bukan riwayat.
Riwayat lengkap, bukti perintah, dan tabel perbandingan ada di lampiran:
**`docs/checklist-rilis-dan-roadmap-koordinasi.md`** (append-only).

Terakhir ditulis: **2026-12-23** (Paket Q — aditif; bagian 1–6 tidak ditulis ulang).
Basis pembacaan: `feat/finance-module` @ `518d1f3`, `feat/ui-buku-kas` @ `6fedc3c`,
`origin/main` @ `a560069`. Kedua pohon kerja **bersih** saat Paket Q ditulis.
> Aplikasi yang berjalan di mushola.qiqinas.workers.dev berasal dari REPO BERBEDA. Lihat paragraf pembuka.

---

## 0. Peringatan pembuka — tiga domain, dua repo, satu instalasi baru

Keputusan pemilik (Paket R, lampiran `10.18.1e`): **`amanah-community` dijalankan
sebagai instalasi terpisah, bukan pengganti `mushola`.** Karena itu ada **tiga
domain** yang harus dibedakan, dan mencampurnya adalah sumber kesalahpahaman
utama di dokumen ini:

| Domain | Apa itu | Sumbernya | Cara deploy | Status |
|---|---|---|---|---|
| **(a) `amanah-community.com`** | **Landing page** — bukan aplikasi | `site/` di **repo ini** | **Cloudflare Pages** (check `Cloudflare Pages` membangun ini) | ✅ **berjalan** |
| **(b) `mushola.qiqinas.workers.dev`** | **Aplikasi** yang dipakai pengguna sekarang | **`PICBE/mushola`** — repo **BERBEDA** | Worker, deploy **manual** | ✅ **berjalan** |
| **(c) Worker `amanah-community`** | Aplikasi dari **repo ini** — instalasi baru, data baru | repo ini | `npm run deploy` | ❌ **BELUM PERNAH DI-DEPLOY** |

Isi, versi, dan keadaan `PICBE/mushola` **tidak disimpulkan** di dokumen ini dan
tidak diaudit.

Akibatnya, hal berikut berlaku dan harus dibaca sebelum angka apa pun di bawah:

1. **Merge PR #1 dan PR #2 TIDAK mengubah aplikasi yang berjalan.** Menggabungkan
   `feat/finance-module` dan `feat/ui-buku-kas` ke `main` tidak menyentuh
   aplikasi di `mushola.qiqinas.workers.dev`. Yang dibangun oleh merge adalah
   kode untuk domain (c), yang belum pernah di-deploy.
2. **Seluruh verifikasi sejak Paket C memvalidasi kode yang belum pernah
   melayani pengguna** — termasuk 19/19 uji skema pendidikan, seluruh
   `node --test` manual di `:memory:`, dan simulasi merge dua tahap. Semua itu
   bernilai sebagai **fondasi**, **bukan bukti kesiapan rilis** aplikasi yang
   berjalan.
3. **Rencana rilis berdiri sendiri untuk instalasi baru:** bukan "merge lalu
   deploy" ke `mushola` — `mushola` tidak disentuh sama sekali — melainkan
   menyiapkan **deploy pertama Worker `amanah-community`** dan **data awal**
   instalasi baru.

> **Dibatalkan:** butir "state produksi tidak terlacak" dan "repo produksi tidak
> diketahui" dibatalkan oleh §10.18.1e (keputusan instalasi terpisah). Keduanya
> sudah terjawab dan tidak boleh dikutip lagi.

Rincian dan buktinya ada di lampiran `10.18.1c` (risiko `--env preview`) dan
`10.18.1e` (keputusan arsitektur).

---

## 1. Status per modul

Label yang dipakai: **SELESAI TERVERIFIKASI** — ada bukti perintah/lulus uji.
**SEBAGIAN** — sebagian jalur ada, sebagian belum. **BELUM** — tidak ada.
**BELUM DIVERIFIKASI** — kode ada tetapi belum pernah diuji di jalur yang
berlaku. **DIBLOKIR** — butuh sesuatu dari luar dulu. **MENUNGGU KEPUTUSAN** —
menunggu pemilik.

| Modul | Status | Inti keadaan |
|---|---|---|
| **Pendidikan** | **SEBAGIAN** — belum siap pratinjau | Skema `0030` + `0038` siap di `:memory:`. `tests/unit/education-schema.test.js`: **19 tes, 19 lulus, 0 gagal, exit 0** (Paket H, 2026-12-23). API/UI **BELUM** (`src/modules/education/` tidak ada). Rilis: **belum** |
| **Keuangan — merge finance** | **TERVERIFIKASI** (Paket G) | Perilaku merge `origin/main` → `feat/finance-module` terverifikasi di tingkat rute: `unitId` non-null terbukti mengalir `financeGuard` → `workers/index.js` → `listAccounts`; `categoryId`/`direction`/`offset` sampai ke `listTransactions`. `git merge-tree --write-tree`: **bersih, nol konflik** |
| **Keuangan — modul** | **SEBAGIAN** | Rute master akun+kategori, rute tulis, panel Buku Kas, izin KETUA sudah ada. Verifikasi hanya `node --test` manual di `:memory:`; **belum** pernah lewat CI. Endpoint lain modul keuangan belum lengkap |
| **Inventaris** | **SEBAGIAN** | Items + stocktakes + complete **SELESAI TERVERIFIKASI**. Endpoint movement masuk/keluar/koreksi **BELUM**; stok awal saat buat barang **BELUM** |
| **Sponsor** | **MENUNGGU KEPUTUSAN** | Tidak ada kode sponsor aktif. Rancangan ada di `docs/sponsor-rencana.md` (untracked) |
| **Direktori organisasi** | **MENUNGGU KEPUTUSAN** | Requirement D1–D4 belum dijawab pemilik. Tidak ada kode |
| **Marketplace** | **BELUM** — di luar lingkup | Status benar: `TIDAK ADA AKSI`. Bukan penundaan, memang di luar cakupan |

### Status lintas modul

| Aspek | Status |
|---|---|
| Skema migrasi `0019`–`0037` | **SELESAI TERVERIFIKASI** di `:memory:` (bukan di DB nyata) |
| `0038` pada DB nyata | **BELUM** — prasyarat 5 butir belum dipenuhi |
| Uji skema `0038` (`education-schema.test.js`) | **19/19 lulus, exit 0** — **manual**, di `:memory:`, **bukan oleh CI** |
| CI (GitHub Actions) | **SEBAGIAN** — CI **sudah sukses** pada PR #1 dan PR #2. Yang belum: CI pada hasil merge kedua PR, dan CI pada Worker `amanah-community` setelah deploy |
| E2E penuh (`jalankan-semua.mjs`) | **DIBLOKIR** — sembilan skrip membuka `.local/dev.sqlite` langsung |
| Sesi/token | **BELUM** — masih `localStorage`, belum `HttpOnly` |

---

## 2. Blocker aktif

1. **WIP belum di-commit.** Seluruh hasil sejak Paket C hanya ada di pohon
   kerja. Satu reset yang salah menghapus semua. Ini blocker nomor satu.
2. **CI sukses pada kedua PR, tetapi belum pada hasil merge.** CI
   **sudah berjalan dan sukses** pada PR #1 dan PR #2. Yang **belum**:
   CI pada **hasil merge kedua PR**, dan CI pada Worker `amanah-community`
   **setelah deploy**. Dua jalur itu belum pernah dijalankan, jadi belum ada
   bukti hijau untuk keduanya.
3. **`0038` + `education-schema.test.js` + dokumen hanya di `wt-ui-buku-kas`,
   untracked.** Tidak ada di checkout utama, tidak terlihat oleh commit mana pun
   di `feat/finance-module`.
4. **`sw.js` v27 menunggu `public/src/inventory-ui.js` dilacak.** `v27`
   mencache `/src/inventory-ui.js`, berkas itu masih `??`. Menggabungkan `v27`
   tanpa berkasnya = precache menunjuk berkas yang tidak ada. Urutan commit
   wajib: `inventory-ui.js` **sebelum atau bersamaan** dengan `sw.js` v27.
5. **Lubang `B6c` ditunda menunggu API.** `CASCADE` masih tertinggal di
   `classes`/`students`/`academic_years` (dan `class_teachers`). Ditunda karena
   **R6**: tidak ada jalur `DELETE organizations` di produksi, rebuild `0030`
   berisiko, manfaat nol sampai API `archived_at` ada.
6. **Commit UI tidak dapat di-revert per fitur.** `public/index.html`,
   `public/src/app.js`, `public/src/app.css`, dan keempat berkas
   `public/src/locales/*.js` memuat perubahan Buku Kas **dan** inventaris
   bercampur dalam hunk yang sama. Revert commit UI mencabut keduanya sekaligus.

**Status `B6b`: HIJAU — ditutup pada Paket H** (`organizations → RESTRICT` pada
enam tabel riwayat; 19/19 lulus exit 0). Penanda lama "`SELALU exit 1 karena
B6b`" **tidak lagi berlaku** sejak 2026-12-23.

---

## 3. Keputusan yang menunggu pemilik

| Kode | Keputusan | Status |
|---|---|---|
| **C1** | Rencana commit terpisah untuk WIP (checkout utama + `wt-ui-buku-kas`) | **SELESAI** — Controller memilih **OPSI C**: satu rangkaian lintas-pohon, pengecualian UI terdokumentasi. Lihat lampiran `10.17` |
| **C2** | Pilih **merge** atau **rebase** `origin/main` → `feat/finance-module` | **MASIH TERBUKA** — rekomendasi: **merge** |
| **C3** | Commit duplikat landing page: `4ff4aac` (remote) vs `bcb0701` (lokal) | **CATATAN, BUKAN PAKET** — rekomendasi: **biarkan**. Perapiannya butuh rebase interaktif yang mengubah basis `wt-ui-buku-kas`. Setelah merge, duplikat akan muncul dua kali di riwayat dan itu diterima sebagai ongkos |

Catatan **C2**: rebase akan **mengubah basis di bawah `wt-ui-buku-kas`**, yang
masih berdiri di `feat/ui-buku-kas` @ `76a8a85`. Setelah rebase, `76a8a85`
menjadi yatim dan worktree itu harus dipindahkan. Merge tidak punya ongkos itu.

---

## 4. Gerbang rilis

Wajib lulus **berurutan**. Tidak boleh ada gerbang yang dilewati.

| # | Gerbang | Status |
|---|---|---|
| 1 | **Backup** terverifikasi (arsip + sha256 cocok) | ✅ ada: `/tmp/amanah-wip-20261223.tar.gz`, 101.986 byte, `390870ad…` |
| 2 | **Review migrasi** `0019`–`0038` sebagai rangkaian berurutan | ❌ belum |
| 3 | **CI sudah berjalan pada kedua PR dan sukses; BELUM pada hasil merge kedua PR, dan BELUM pada Worker `amanah-community` setelah deploy** | ⚠️ **SEBAGIAN**. CI sukses pada PR #1 dan PR #2 — itu bukan lagi pertanyaan. Yang **belum**: CI pada hasil merge kedua PR, dan CI pada Worker `amanah-community` setelah deploy. Keduanya belum pernah dijalankan |
| 4 | **CI hijau** pada commit hasil integrasi | ❌ belum pernah dijalankan |
| 5 | **Preview** (jalankan di lingkungan pratinjau) | ❌ belum — dan skrip `deploy:preview` menunjuk `--env preview` yang **tidak ada** di `wrangler.jsonc` (lihat catatan kontradiksi di bawah) |
| 6 | **Persetujuan produksi** dari pemilik | ❌ belum |
| 7 | **Mekanisme deploy**: deploy manual (`npm run deploy`); merge ke `main` **TIDAK** men-deploy aplikasi | ❌ belum siap. Bukti: `"deploy": "wrangler deploy"` + `deploy:preview` di `package.json`, `wrangler` 4.176.0, README baris 93–99, tidak ada workflow deploy, `environments` total_count **0**, `deployments` kosong. Check `Cloudflare Pages` **sudah terjelaskan**: ia membangun landing page (`site/`), bukan aplikasi (lampiran `10.18.1b`) |
| 8 | **Utang e2e**: 15–16 berkas tidak tercakup CI | ❌ belum dijadwalkan. Glob `"test": "node --test \"tests/**/*.test.js\""` tidak menyentuh satu pun berkas `.mjs`; **nol** e2e pernah jalan. Lihat lampiran `10.18.5` |
| 9 | **Worker `amanah-community` belum pernah di-deploy** — instalasi baru belum punya deploy pertama | ❌ **BELUM** |
| 10 | **Data awal instalasi baru belum ada** — organisasi, admin, dan tahun ajaran pertama belum diisi | ❌ **BELUM** |

**Fakta domain** (rincian di `## 0` dan lampiran `10.18.1e`):
**`amanah-community.com` = landing page (Cloudflare Pages), bukan aplikasi.**
Aplikasi hanya ada di dua tempat: `mushola.qiqinas.workers.dev` (dari
`PICBE/mushola`, repo berbeda) dan Worker `amanah-community` (repo ini, **belum
pernah di-deploy**).

**Catatan risiko `--env preview`** (rincian di lampiran `10.18.1c` butir b):
`deploy:preview` memakai `--env preview` padahal `wrangler.jsonc` **tidak punya
bagian `env.*`**. Tanpa bagian itu `wrangler` memakai konfigurasi top-level —
yaitu konfigurasi produksi — sehingga skrip berlabel pratinjau **berpotensi
men-deploy ke Worker produksi `amanah-community`**, bukan ke lingkungan
pratinjau. Perintah itu belum pernah dijalankan dan tidak boleh dijalankan
sampai pemilik memutuskan.

**Kontradiksi deploy yang belum dijawab pemilik** (rincian di lampiran
`10.18.2`):
1. `deploy:preview` memakai `--env preview`, padahal `wrangler.jsonc` **tidak
   punya bagian `env.*`** dan riwayat membuktikan bagian itu tidak pernah ada.

Butir kontradiksi README vs aplikasi berjalan dihapus — terjelaskan di §10.18.1b
(deploy manual; aplikasi berjalan dari PICBE/mushola).

Catatan gerbang 1: arsip berada di `/tmp`, **di luar repo**, dan **bukan
pengganti commit**. Bila lingkungan direset, arsip hilang.

---

## 5. Angka kunci (keadaan 2026-12-23)

| Ukuran | Nilai |
|---|---|
| `git rev-list --left-right --count origin/main...feat/finance-module` | **3** (hanya remote) / **9** (hanya lokal) — dikoreksi pada Paket Q; angka lama 3 / 5 sudah basi |
| Merge-base | `d96e23306bd683ff24c36964e29efeb761ab5066` |
| Uji merge (`git merge-tree --write-tree`) | **bersih, nol konflik** |
| Permukaan konflik prospektif | 3 berkas `site/*` — blob **identik** di kedua sisi |
| Migrasi di `origin/main` | berakhir di **`0018_support_contact.sql`** (17 berkas) |
| Tabrakan nomor migrasi | **tidak ada**; `0038` bebas di kedua sisi |
| `0036` / `0037` di `origin/main` | **tidak ada** — hanya di sisi lokal |
| **Jumlah worktree** | **4** — `amanah-Community` (utama, `feat/finance-module` @ `76a8a85`), `wt-audit-finance` (detached), `wt-sponsor-display` (`feat/sponsor-display`), `wt-ui-buku-kas` (`feat/ui-buku-kas`). Angka 11 pada `10.1` lampiran adalah riwayat pra-`10.14`, bukan keadaan kini |
| WIP kedua pohon | **pohon induk bersih (0 baris); pohon anak 2 berkas M** (dokumen Paket Q/R) |
| `sw.js` `VERSION` | utama `amanah-v26`; `wt-ui-buku-kas` `amanah-v27` |
| Lampiran (berkas B) | lihat `wc -l docs/checklist-rilis-dan-roadmap-koordinasi.md` (berubah setiap paket) |

---

## 6. Utang dokumen

**K3 — pemisahan ringkasan vs lampiran: SELESAI pada Paket K** untuk berkas
ringkasan; berkas B tetap utuh sebagai lampiran append-only. Ambang 1.700 baris
terlewati (**1.878** baris) dan itulah yang memicu pemisahan ini. Yang **belum**:
berkas B masih memuat riwayat sangat panjang dan tidak dipangkas — dan memang
tidak boleh dipangkas, ia append-only.

---

**Riwayat lengkap:** `docs/checklist-rilis-dan-roadmap-koordinasi.md`,
bagian `## 10.15` (Paket J), `## 10.16` (Paket K), `## 10.17` (Paket L),
`## 10.18` (Paket Q), dan `## 10.19` (Paket R).
