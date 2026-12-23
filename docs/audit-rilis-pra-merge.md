# Audit Pra-Rilis & Pra-Merge

Diperiksa: 2026-12-21 (UTC). Dokumen ini **hasil pemeriksaan**, bukan rencana.
Semua angka di bawah keluar dari menjalankan perintah pada salinan bersih tiap
commit — bukan dari catatan lama. Kalau ada yang bertentangan dengan
`handoff-keuangan-inventaris.md`, yang berlaku adalah dokumen ini.

Cara memeriksa (tanpa menyentuh pohon kerja utama): setiap commit dibuka dengan
`git worktree add --detach .local/wt-audit-*`, lalu `npm test` dijalankan di
sana. Pohon kerja sumber tidak diubah sama sekali.

## 1. Baseline uji yang terbukti

| Commit | Isi | `npm test` |
| --- | --- | --- |
| `a560069` | `main` (CI + landing + tag `v0.1.0`) | **290 lulus / 31 suite**, exit 0 |
| `76a8a85` | ujung `feat/finance-module` | **383 / 49 suite**, exit 0 |
| `76a8a85` + WIP belum di-commit | keuangan + inventaris + uji lokal | **416 / 54 suite**, exit 0 |
| `c0b997c` | ujung `feat/exa-search` | **319 / 37 suite**, exit 0 |
| `8415ad9` | ujung `feat/exa-search-kode` | **285 / 32 suite**, exit 0 |

Catatan: 416 dicapai dengan menyalin empat berkas WIP (`financeService.js`,
`workers/index.js`, dan dua berkas uji baru) ke worktree `76a8a85`. Artinya
angka itu **nyata dan bisa diulang**, tapi belum ada di commit mana pun.

`npm ci` pada `a560069` juga diuji ulang: **110 paket, exit 0**. Lockfile
sinkron dengan CI (`Node 22`, `actions/setup-node@v4`, `cache: npm`,
timeout 10 menit). Satu-satunya peringatan: `node-domexception@1.0.0`
deprecated (tidak memblokir).

## 2. Kesiapan merge (percobaan `git merge-tree`, tanpa menulis apa pun)

| Pasangan | Konflik | Keterangan |
| --- | --- | --- |
| `main` ← `feat/finance-module` | **0** | Aman. Titik cabang `d96e233`; finance belum memuat `a560069` (CI/landing) — perlu `rebase` dulu, bukan wajib |
| `main` ← `feat/exa-search` | **0** | Titik cabang sudah di `a560069` |
| `feat/finance-module` ← `feat/exa-search` | **1** | `workers/index.js`: keduanya menambah blok rute di badan yang sama. Konflik sunting, bukan logika — selesaikan dengan menaruh kedua blok berdampingan |

Urutan yang paling murah: **finance dulu** (paling matang, 416 uji), lalu Exa
di atasnya, karena Exa yang harus menyelesaikan satu konflik itu.

Yang harus diperhatikan saat merge finance:

- `0ee9b82` ("fungsi tulis keuangan + tes lengkap") ikut menambahkan
  `docs/pendaftaran/claude-for-oss.md`. Berkas itu **tidak ada di `main`**, dan
  isinya soal pendaftaran program OSS, bukan keuangan. Sebelum merge, putuskan
  mau ikut masuk atau dipindah ke commit dokumen tersendiri.
- Finance memuat `migrations/0018_support_contact.sql` (dari `d96e233`), jadi
  merge ke `main` tidak menghilangkan migrasi kontak pelapor. Sudah diperiksa:
  tidak ada migrasi yang terhapus.

## 3. Temuan yang menghalangi: dua `0017` Exa yang bertabrakan

Ada **dua rama Exa** dan keduanya memakai nomor migrasi yang sama dengan dua
bentuk tabel yang **tidak cocok**:

| | `feat/exa-search` (`c0b997c`) | `feat/exa-search-kode` (`8415ad9`) |
| --- | --- | --- |
| Berkas migrasi | `migrations/0017_exa_search.sql` | `migrations/0017_exa_search_cache.sql` |
| Kolom cache | `results_json` | `response_json` |
| Tabel kuota | `exa_usage` (dipakai, 4 tempat) | **tidak ada** |
| Tabel log | `exa_search_log` (dipakai) | **tidak ada** |
| Uji | 2 berkas (`unit` + `integration`) | tidak ada |
| Rute HTTP | sudah ada di `workers/index.js` | belum dirutekan |
| Di atas `main` terbaru? | ya (`a560069`) | **tidak** (titik cabang `f5b9256`, masih menghapus `.github/workflows/test.yml`, belum punya `0018_support_contact.sql`) |

Keduanya tidak bisa masuk bersamaan: nomor migrasi sama, kolom kunci sama,
tipe data berbeda. **Pilih satu sebelum Exa di-merge.** Rekomendasi: buang
`feat/exa-search-kode` (lebih tua, tanpa uji, tanpa kuota/log) dan pakai
`feat/exa-search`, yang sudah punya uji dan tabel pemakaian.

Selain itu, `feat/exa-search` menyentuh `wrangler.jsonc` — pastikan tidak
menimpa `database_id` dan blok `triggers.crons` yang sekarang ada di `main`.

## 4. Temuan rilis

1. **Tidak ada rilis di GitHub.** Tag `v0.1.0` (anotasi `134cf5c`) sudah
   ter-push dan menunjuk `a560069`, tapi `gh release list` kosong: tidak ada
   catatan rilis, tidak ada berkas terpasang. Kalau tag memang untuk diumumkan,
   rilisnya belum dibuat.
2. **`wrangler.jsonc` masih placeholder.** `database_id` =
   `00000000-0000-0000-0000-000000000000`. `wrangler d1` / `deploy` akan gagal
   atau menunjuk database yang salah sampai id D1 asli diisi. Ini memang
   placeholder sejak awal, bukan regresi — tapi tidak boleh tertinggal saat
   rilis.
3. **Rama fitur tidak ada di origin.** Hanya `main` dan
   `backup/pre-author-rewrite` di remote. Semua kerja keuangan (416 uji) dan
   Exa hanya lokal di mesin ini. Belum ada cadangan di GitHub.
4. **Berkas rilis standar.** `LICENSE` (MIT), `SECURITY.md`,
   `package-lock.json`, dan CI sudah ada. `CHANGELOG.md` **sudah ditulis**
   (2026-12-21): bagian `[0.1.0]` untuk `a560069` dan bagian
   `[Belum dirilis]` untuk finance, dengan peringatan bahwa `npm test` = 290 /
   383 / 416 bergantung commit yang diuji. Yang masih belum ada:
   `CODE_OF_CONDUCT.md` dan `.github/PULL_REQUEST_TEMPLATE.md`.
   **Jebakan baru (2026-12-21):** `.github/` hanya ada di `main`. Di ujung
   `feat/finance-module` (`76a8a85`) direktori itu **tidak ada sama sekali** —
   jadi bila rama ini di-merge sebelum `rebase`, riwayatnya tidak memuat CI
   (perilaku `git merge`: berkas yang tidak disentuh finance tetap dibawa dari
   `main`). `rebase` dulu seperti butir §6.2, baru CI terlihat di rama ini.
5. **Status rilis palsu di dokumen lama.** `handoff-keuangan-inventaris.md`
   masih menyebut «0 rute HTTP», «0 uji khusus modul ini» (padahal
   `workers/index.js` memuat 157 kemunculan `finance`/`inventory` dan ada empat
   berkas uji modul), serta angka 361/348/325. Sudah dikoreksi ke angka di §1.

## 5. Yang sudah aman

- CI hanya menjalankan `npm test`; **tidak ada deploy, tidak ada secret** di
  workflow. `permissions: contents: read`.
- `package-lock.json` ada dan `npm ci` berhasil di salinan bersih.
- Tidak ada berkas Exa yang tertinggal di pohon kerja sumber (bersih), jadi
  risiko Exa ikut ter-commit ke finance saat ini nol.
- Cadangan pra-rewrite (`backup/pre-author-rewrite`) masih ada di origin
  dengan hash lama (`2e8c15b`) sesuai catatan MEMORIA — jangan dihapus.

## 6. Langkah berikutnya, urut biaya termurah

1. Putuskan nasib dua rama Exa (§3). Tanpa keputusan ini, merge kedua sama-sama
   menyisakan konflik skema yang mahal.
2. `rebase` `feat/finance-module` ke `main`, lalu `npm test` lagi (harus tetap
   ≥ 383 di HEAD, 416 setelah WIP di-commit).
3. Commit WIP keuangan (empat berkas) supaya 416/416 punya rumah; pohon kerja
   yang menyimpan hasil uji tertinggi adalah risiko kehilangan.
4. Merge finance → `main`, jalankan CI, lihat hijau di GitHub (bukan hanya
   lokal).
5. Baru Exa, setelah konflik `workers/index.js` diselesaikan dan migrasi `0017`
   dipilih satu.
6. Isi `database_id` D1 asli + buat rilis `v0.1.0` (atau tag berikutnya) dengan
   catatan rilis.
