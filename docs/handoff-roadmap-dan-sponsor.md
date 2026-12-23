# Serah Terima: roadmap, kategori organisasi, dan rancangan sponsor

Ditulis 2026-12-21 di branch `feat/finance-module`, commit `76a8a85`. Tujuan dokumen ini: agen atau
orang berikutnya bisa melanjutkan **tanpa** membuka percakapan sebelumnya dan **tanpa** mengulang
pekerjaan yang sudah selesai.

Dokumen terkait: [`roadmap.md`](roadmap.md) (ringkasan urutan kerja), [`sponsor-rencana.md`](sponsor-rencana.md)
(rancangan sponsor), [`audit-rilis-pra-merge.md`](audit-rilis-pra-merge.md) (audit sebelum merge),
[`handoff-keuangan-inventaris.md`](handoff-keuangan-inventaris.md) (serah terima modul keuangan).

---

## 0. Keadaan pohon kerja saat dokumen ini ditulis (bukti aktual)

| Perintah | Hasil |
| --- | --- |
| `pwd` | `/projects/amanah-Community` |
| `git branch --show-current` | `feat/finance-module` |
| `git rev-parse HEAD` | `76a8a85` |
| `git diff --cached --stat` | kosong (tidak ada staged change) |
| `git status --short` | 16 berkas `M`, 5 berkas `??` sebelum dokumen ini ditulis (daftar di §1; sesudahnya `??` bertambah jadi 7 karena `roadmap.md` yang sudah ditulis ulang ikut sebagai untracked, plus dokumen ini dan `sponsor-rencana.md`) |
| `npm test` (pohon kerja ini) | **417 uji / 54 suite, 0 gagal**, 2026-12-21 |
| `git worktree list` | pohon utama + `.local/wt` (`d643602`), `.local/wt-audit-exa1` (`c0b997c`), `.local/wt-audit-exa2` (`8415ad9`), `.local/wt-audit-finance` (`76a8a85`), `.local/wt-audit-rilis` (`a560069`, branch `audit/rilis-integrasi`), plus `/tmp/wtchk` (`76a8a85`) dan `/tmp/wtmain` (`a560069`) |

Angka 417 **tidak** ada di commit mana pun: ia hidup hanya di pohon kerja ini. Siapa pun yang
mengkloning repositori akan mendapat 383 (di `76a8a85`) atau 290 (di `main`).

---

## 1. Ikhtisar

Satu putaran kerja menyelesaikan empat hal, semuanya dokumentasi dan tampilan — **tidak** ada modul
fitur baru:

1. **Kategori Tingkatan 4 bisa dipilih di formulir.** Dua `<option>` baru (`SOCIAL_ORGANIZATION`,
   `OTHER`) ditambahkan ke `<select id="unit-type">`. Keduanya **sudah** diizinkan
   `CHECK (institution_type IN (...))` di migrasi `0001`, jadi tidak perlu migrasi baru — sebelumnya
   formulir hanya menawarkan sebagian dari 16 nilai yang sah.
2. **Label empat bahasa** untuk kedua kode diperluas agar menyebut lingkup sebenarnya (sosial,
   kemanusiaan, kebencanaan), dan uji baru mengikat opsi formulir ke skema + kamus.
3. **Roadmap dirombak** menjadi dokumen status berbukti, urutan berdasarkan dependensi, matriks
   selesai/parsial/terhambat/belum, posisi sponsor dan Exa, serta aturan koordinasi antar-agen.
4. **Rancangan sponsor ditulis** (`sponsor-rencana.md`) dengan batas keras: label, periode tayang,
   validasi URL/HTML, tanpa data pribadi ke sponsor, slot hilang tanpa celah saat materi mati,
   terpisah dari kas lembaga, dan slot jadwal salat menunggu modul jadwal.

---

## 2. Berkas yang berubah di pohon kerja ini

Terkait putaran ini (dari `git status --short`):

| Berkas | Perubahan |
| --- | --- |
| `public/index.html` | +2 `<option>`: `SOCIAL_ORGANIZATION`, `OTHER` |
| `public/src/locales/id.js` | label `institution.SOCIAL_ORGANIZATION` → «Organisasi sosial, kemanusiaan, bencana, dan lainnya» |
| `public/src/locales/en.js` | versi Inggris label yang sama |
| `public/src/locales/ar.js` | versi Arab |
| `public/src/locales/zh-Hans.js` | versi Mandarin Sederhana |
| `public/sw.js` | `VERSION` `amanah-v25` → `amanah-v26` (wajib naik tiap aset shell berubah) |
| `tests/unit/i18n.test.js` | uji baru: setiap `<option value>` ada di `CHECK` migrasi `0001` **dan** punya label di 4 bahasa |
| `README.md` | bagian "Apa yang tidak ada" menyebut Tingkatan 4 baru rencana + tautan `docs/roadmap.md` |
| `docs/roadmap.md` | ditulis ulang (§1 di atas) |
| `docs/sponsor-rencana.md` | **baru** — rancangan sponsor |
| `docs/handoff-roadmap-dan-sponsor.md` | **baru** — dokumen ini |
| `docs/dukungan-bahasa.md`, `CONTRIBUTING.md`, `docs/oss/claude-for-oss.md`, `docs/pendaftaran/claude-for-oss.md`, `docs/handoff-keuangan-inventaris.md` | koreksi angka uji dan status (dari putaran audit) |

Berkas dari putaran sebelumnya yang **masih belum di-commit** (jangan dihapus, jangan di-commit
sendiri tanpa membaca §6): `src/modules/finance/financeService.js`, `workers/index.js`,
`tests/unit/finance-master-data.test.js`, `tests/integration/rute-keuangan-daftar.test.js`,
`CHANGELOG.md`, `docs/audit-rilis-pra-merge.md`.

---

## 3. Kategori Tingkatan 4: apa yang berubah dan apa yang tidak

**Berubah:** pengurus lembaga sosial, komunitas relawan, atau posko bencana kini bisa memilih jenis
lembaga yang jujur pada saat mendaftar, dalam empat bahasa. Sebelumnya mereka harus memilih kode yang
tidak mewakili, atau `COMMUNITY`.

**Tidak berubah, dan penting untuk tidak diklaim:**

- Tidak ada modul bantuan, logistik, relawan, atau data penerima bantuan. Nol kode.
- `CHECK (institution_type IN (...))` **tidak** disentuh: 16 nilai, sama seperti sebelumnya.
  Menambah kode baru tetap butuh migrasi, dan itu keputusan pemilik.
- Jenis lembaga masih hanya untuk **label tampilan dan penargetan notifikasi**; template menu per
  jenis lembaga belum ada (`src/modules/institutions/` kosong).
- Migrasi tidak dijalankan dan deploy tidak dilakukan. Tidak ada asumsi bahwa D1 produksi sudah
  menerima apa pun.

---

## 4. Rancangan sponsor: ringkasannya

Rinciannya di [`sponsor-rencana.md`](sponsor-rencana.md). Yang paling mudah terlewat:

1. **Slot, bukan blok bebas** — `footer.text`, `banner.image`, `prayer.slot`, `unit.sidebar`.
   `prayer.slot` **tidak** dibuat sebelum modul jadwal salat ada.
2. **Tanpa celah saat kosong** — slot yang tidak aktif atau gagal dimuat hilang dari DOM, tanpa
   bingkai, tanpa jarak tersisa; uji tampilan membandingkan tinggi halaman (selisih 0 px).
3. **HTML tidak disuntikkan** — teks di-escape (`escapeHtml()` di `public/src/app.js`), gambar lewat
   `<img>`, URL hanya `https:` dan host di daftar izin, `rel="noopener noreferrer sponsored"`.
   SVG pihak ketiga ditolak sampai pemilik memutuskan.
4. **Tanpa data pribadi ke sponsor** — tidak ada piksel pelacak, `iframe`, skrip pihak ketiga, atau
   parameter per pengguna. Aset disajikan same-origin supaya `img-src` tetap sempit dan IP anggota
   tidak bocor.
5. **Tidak dicampur kas lembaga** — sponsor adalah pemasukan platform, bukan baris di buku kas atau
   laporan keuangan, dan tidak masuk backup organisasi.
6. **Selalu bisa ditolak pengguna** — preferensi sembunyikan sponsor disimpan di perangkat
   (`localStorage`), tanpa mengirim apa pun ke server.
7. **PWA** — materi sponsor tidak masuk `SHELL` di `public/sw.js`; cache terpisah dan berbatas waktu.
   Rute `/api/` memang tidak pernah di-cache (lihat `sw.js`: langsung `return`).
8. **Delapan keputusan pemilik** di §9 dokumen itu **belum** diambil. Selama belum, tidak ada kode
   sponsor yang ditulis.

---

## 5. Keputusan yang menggantung (jangan diputuskan oleh agen)

| # | Keputusan | Akibat bila salah diasumsikan |
| --- | --- | --- |
| 1 | Sponsor masuk rilis atau sesudahnya | mengubah urutan dan gerbang rilis |
| 2 | GIF diizinkan atau tidak | performa PWA di Android kelas bawah |
| 3 | URL eksternal langsung atau semua same-origin | privasi IP anggota |
| 4 | Pengukuran klik dan dasar persetujuannya | hukum/privasi |
| 5 | Sponsor per lembaga (`unit.sidebar`) untuk MVP | tata kelola per lembaga |
| 6 | Sponsor di panel jadwal salat, dan di posisi mana | menghormati informasi ibadah |
| 7 | Siapa menyetujui materi (staf platform saja atau pemilik lembaga) | peran dan audit |
| 8 | Daftar akhir kategori sponsor yang dilarang | kebijakan, bukan kode |
| 9 | Nasib dua rama Exa (`feat/exa-search` vs `feat/exa-search-kode`) | dua migrasi `0017` bertabrakan |

Untuk butir 9, rekomendasi di `audit-rilis-pra-merge.md` §3 masih berlaku: buang `feat/exa-search-kode`.

---

## 6. Urutan langkah berikutnya (berurutan, tiap langkah punya bukti)

1. **Rapikan pohon kerja.** Periksa dulu tidak ada agen lain yang menulis (§0 di `roadmap.md`).
   Lalu pisahkan usulan perubahan jadi dua commit: (a) dokumen status/roadmap/sponsor, (b) kode
   keuangan yang belum di-commit + ujinya. Jangan mencampur keduanya.
2. **Jalankan `npm test` sekali lagi setelah commit** dan rekam angka barunya — angka 417 hanya sah
   untuk pohon kerja, bukan untuk commit.
3. **Putuskan nasib dua rama Exa**, lalu selesaikan satu konflik `workers/index.js` dan nomor migrasi
   `0017` yang bertabrakan.
4. **Merge `main` ← `feat/finance-module`** setelah konflik nol dan CI hijau (ingat: `.github/` hanya
   ada di `main`).
5. **Isi `database_id` sungguhan** di `wrangler.jsonc` (sekarang
   `00000000-0000-0000-0000-000000000000`) sebelum ada pembicaraan deploy.
6. **Kerjakan prasyarat produksi** (white paper §5): cookie `HttpOnly` menggantikan sesi di
   `localStorage` (`public/src/app.js` baris 846) dan pemulihan kata sandi. Ini yang menahan semua
   fitur lain dari produksi.
7. **Baru sponsor**, dan hanya bila butir 1–8 di §5 sudah dijawab pemilik.

Yang **tidak** perlu dikerjakan lagi: opsi jenis lembaga di formulir, label empat bahasa, uji yang
mengikat opsi ke skema, kenaikan `VERSION` cache, dan dokumen roadmap/sponsor/serah terima ini.

---

## 7. Jebakan yang mudah terulang

- **`npm test` mengikuti pohon kerja, bukan commit.** Dua agen di pohon yang sama akan saling
  menimpa perubahan. Bila ragu, audit saja, jangan menulis.
- **`.github/` hanya ada di `main`.** Di ujung `feat/finance-module` direktori itu tidak ada; jangan
  menyimpulkan "CI hilang" dari `ls .github/` saat berada di rama ini.
- **Nomor migrasi tidak deterministik dari nama berkas.** `0019` ada, `0017` hanya di rama Exa,
  `0022`–`0029` dan `0033` memang kosong. Jangan menomori migrasi baru dengan menebak.
- **`CHECK` di migrasi adalah sumber kebenaran jenis lembaga.** Menambah `<option>` tanpa memeriksa
  `migrations/0001_sprint1_foundation.sql` menghasilkan galat 500 (pelanggaran CHECK) di server, bukan
  400 yang jujur. Uji `tests/unit/i18n.test.js` sekarang menangkapnya lebih awal.
- **`VERSION` di `public/sw.js` wajib naik** setiap `index.html`, `app.js`, `app.css`, atau kamus
  bahasa berubah. Kalau tidak, pengguna lama tetap melihat versi cache lama. `skipWaiting()` +
  `clients.claim()` sudah ada, jadi kenaikan versi memang langsung berlaku.
- **Jangan menyimpulkan klaim pemasaran dari kode.** `site/index.html` dan README sengaja menyebut
  lingkup sosial/kemanusiaan sebagai *rencana*; modulnya belum ada.
- **`npm test` butuh ± 86 detik.** Batas `run_command` 3 menit — jalankan sekali, jangan diulang
  hanya untuk memastikan.
