# Status Rilis Amanah Community — RINGKASAN

**Dokumen ini ditulis ulang setiap paket.** Isinya keadaan terkini, bukan riwayat.
Riwayat lengkap, bukti perintah, dan tabel perbandingan ada di lampiran:
**`docs/checklist-rilis-dan-roadmap-koordinasi.md`** (append-only).

Terakhir ditulis: **2026-12-23** (Paket L).
Basis pembacaan: `feat/finance-module` @ `76a8a85` + WIP belum di-commit.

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
| CI (GitHub Actions) | **BELUM DIVERIFIKASI** — workflow ada di `origin/main`, belum pernah menyentuh kode finance maupun inventaris |
| E2E penuh (`jalankan-semua.mjs`) | **DIBLOKIR** — sembilan skrip membuka `.local/dev.sqlite` langsung |
| Sesi/token | **BELUM** — masih `localStorage`, belum `HttpOnly` |

---

## 2. Blocker aktif

1. **WIP belum di-commit.** Seluruh hasil sejak Paket C hanya ada di pohon
   kerja. Satu reset yang salah menghapus semua. Ini blocker nomor satu.
2. **5 commit lokal belum pernah melewati CI.** `.github/workflows/test.yml`
   datang bersama 3 commit `origin/main`; pada `feat/finance-module` berkas itu
   **tidak ada** (`.github/` tidak terlacak di HEAD). Lima commit lokal itu
   belum pernah melewati workflow tersebut, bahkan sekali. Hasil CI:
   **BELUM DIVERIFIKASI** sampai push sungguhan dijalankan.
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
| 3 | **CI belum terverifikasi — belum pernah berjalan pada kode ini** | ❌ **BELUM**. Lima commit lokal tidak mengandung `.github/workflows/test.yml`; berkas itu hanya ada di `origin/main`. Uji 19/19 hijau dijalankan **manual** di `:memory:`, **bukan oleh CI**. CI akan menyentuh kode ini untuk **pertama kali** setelah push sungguhan. Sampai itu terjadi, statusnya **BELUM DIVERIFIKASI** — bukan hijau |
| 4 | **CI hijau** pada commit hasil integrasi | ❌ belum pernah dijalankan |
| 5 | **Preview** (jalankan di lingkungan pratinjau) | ❌ belum |
| 6 | **Persetujuan produksi** dari pemilik | ❌ belum |

Catatan gerbang 1: arsip berada di `/tmp`, **di luar repo**, dan **bukan
pengganti commit**. Bila lingkungan direset, arsip hilang.

---

## 5. Angka kunci (keadaan 2026-12-23)

| Ukuran | Nilai |
|---|---|
| `git rev-list --left-right --count origin/main...feat/finance-module` | **3** (hanya remote) / **5** (hanya lokal) |
| Merge-base | `d96e23306bd683ff24c36964e29efeb761ab5066` |
| Uji merge (`git merge-tree --write-tree`) | **bersih, nol konflik** |
| Permukaan konflik prospektif | 3 berkas `site/*` — blob **identik** di kedua sisi |
| Migrasi di `origin/main` | berakhir di **`0018_support_contact.sql`** (17 berkas) |
| Tabrakan nomor migrasi | **tidak ada**; `0038` bebas di kedua sisi |
| `0036` / `0037` di `origin/main` | **tidak ada** — hanya di sisi lokal |
| **Jumlah worktree** | **4** — `amanah-Community` (utama, `feat/finance-module` @ `76a8a85`), `wt-audit-finance` (detached), `wt-sponsor-display` (`feat/sponsor-display`), `wt-ui-buku-kas` (`feat/ui-buku-kas`). Angka 11 pada `10.1` lampiran adalah riwayat pra-`10.14`, bukan keadaan kini |
| WIP checkout utama | 16 `M` + 7 `??` |
| WIP `wt-ui-buku-kas` | **19 `M` + 9 `??`** (termasuk `0038`, `inventory-ui.js`, dan `docs/status-rilis-amanah.md`) |
| `sw.js` `VERSION` | utama `amanah-v26`; `wt-ui-buku-kas` `amanah-v27` |
| Lampiran (berkas B) | **2.023 baris** |

---

## 6. Utang dokumen

**K3 — pemisahan ringkasan vs lampiran: SELESAI pada Paket K** untuk berkas
ringkasan; berkas B tetap utuh sebagai lampiran append-only. Ambang 1.700 baris
terlewati (**1.878** baris) dan itulah yang memicu pemisahan ini. Yang **belum**:
berkas B masih memuat riwayat sangat panjang dan tidak dipangkas — dan memang
tidak boleh dipangkas, ia append-only.

---

**Riwayat lengkap:** `docs/checklist-rilis-dan-roadmap-koordinasi.md`,
bagian `## 10.15` (Paket J), `## 10.16` (Paket K), dan `## 10.17` (Paket L).
