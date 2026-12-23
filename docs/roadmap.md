# Roadmap — urutan kerja, status berbukti, dan keputusan yang menggantung

**Status: RENCANA, bukan janji waktu.** Tidak ada tanggal janji di halaman ini, dan tidak ada yang
boleh menambahkannya; tanggal yang muncul hanya menandai *kapan sesuatu diukur*, bukan kapan akan
selesai. Uraian panjang tetap di
[`white-paper/white-paper-v1.1.id.md` §7](white-paper/white-paper-v1.1.id.md#7-roadmap--catatan-perubahan-dari-v10)
(empat bahasa) dan [`audit-temuan.md`](audit-temuan.md). Rancangan sponsor ada di
[`sponsor-rencana.md`](sponsor-rencana.md); checklist serah terima di
[`handoff-roadmap-dan-sponsor.md`](handoff-roadmap-dan-sponsor.md).

---

## 0. Aturan koordinasi untuk agen berikutnya — baca sebelum menyunting

Dokumen ini dan dokumen serah terima boleh disunting lebih dari satu agen dari tab berbeda, dan
mereka tidak saling melihat percakapan. Sebelum mengedit apa pun:

1. Laporkan `pwd`, branch, `git rev-parse HEAD`, `git status --short`, `git diff --stat`,
   `git diff --cached --stat`, berkas untracked, dan `git worktree list`.
2. **Jangan menulis bersamaan pada pohon kerja yang sama.** Bila tidak bisa dipastikan tidak ada agen
   lain yang sedang menulis, lakukan audit saja dan laporkan hasilnya.
3. Jangan menghapus, mengembalikan, atau merapikan perubahan agen lain. Perubahan yang belum di-commit
   **hanya** ada di pohon kerja — menyalinnya ke worktree/branch lain tidak otomatis terjadi.
4. Jangan stage, commit, push, merge, rebase, stash, reset, clean, atau deploy tanpa izin pemilik.
5. Satu perubahan perilaku = satu baris diperbarui di sini **dan** §7 white paper **dan** `README.md`
   bagian "Apa yang tidak ada", pada usulan yang sama. Kalau ketiganya berbeda, yang benar adalah
   white paper; halaman ini ringkasan.

---

## 1. Apa yang dikerjakan Amanah Community, dan apa yang tidak

Yang diseragamkan adalah **fondasi** — data siapa anggotanya, peran dan izinnya, batas data antar
lembaga, dan jejak audit. Yang **tidak** dipaksakan adalah isi menunya: masjid dan organisasi
kemanusiaan tidak wajib melihat menu yang sama.

Amanah Community **bukan**:

- sistem akuntansi yang menggantikan pembukuan resmi lembaga;
- pengganti aplikasi pesan atau media sosial komunitas;
- pengelola dana zakat/infak/sedekah/wakaf pada tingkat penerima manfaat. Pencatatan dana terikat
  boleh ada, tetapi keputusan penerima manfaat dan penyalurannya tetap di lembaga, di luar aplikasi;
- kanal penggalangan dana publik. Itu tetap tidak aktif (white paper §6), termasuk bila kelak ada
  fitur sponsor.

---

## 2. Empat tingkatan sasaran

Urutannya bukan urutan "yang penting", melainkan urutan tenaga: tiap tingkatan hanya dibuka setelah
fondasi di bawahnya terbukti.

| Tingkatan | Contoh lembaga | `institution_type` hari ini | Modul inti yang dibutuhkan | Keadaan (bukti) |
| --- | --- | --- | --- | --- |
| **1. Rumah ibadah** | masjid, mushola, langgar/surau | `MASJID`, `MUSHOLA` | keanggotaan, peran, pengumuman, jadwal, inventaris aset | keanggotaan/peran **ada** (`src/modules/members`, `rbac`); inventaris **ada di kode** (`src/modules/inventory/inventoryService.js`, migrasi `0019`/`0021`); jadwal salat **belum** (hanya preferensi notifikasi) |
| **2. Pendidikan Al-Qur'an & keislaman** | TPQ/TPA, madrasah diniyah, MI/MTs/MA, pesantren | `TPQ`, `TPA`, `LPQ_OTHER`, `MADRASAH_*`, `PESANTREN` | data santri **terlindungi**, absensi, penilaian, iuran, pengajar | **skema ada, rute belum**: `migrations/0030_pendidikan_foundasi.sql` membuat `students`, `attendance_records`, `assessments`, dst.; belum ada `src/modules/education/` dan belum ada rute `/api/education/*` |
| **3. Komunitas warga** | RT/RW, paguyuban, komunitas majelis | `COMMUNITY`, `RT_RW` | iuran warga, kas sederhana, agenda, data keluarga | kas/keuangan **ada di kode, belum di produksi** (`src/modules/finance/financeService.js`, rute `/api/finance/*`); data warga/keluarga **belum** |
| **4. Organisasi sosial, kemanusiaan & kebencanaan** | lembaga sosial, komunitas relawan, posko bencana | `SOCIAL_ORGANIZATION`, `OTHER` | stok bantuan & logistik, penerima bantuan (tanpa data sensitif), relawan, laporan penyaluran | **hanya label**: kode `SOCIAL_ORGANIZATION` dan `OTHER` dapat dipilih di formulir dan sudah diizinkan skema, tetapi **tidak ada** modul bantuan, logistik, relawan, atau data penerima bantuan |

Catatan penting untuk Tingkatan 4 (dan sebagian Tingkatan 3):

- Kedua kode itu **sudah** diizinkan `CHECK (institution_type IN (...))` di
  [`migrations/0001_sprint1_foundation.sql`](../migrations/0001_sprint1_foundation.sql) (16 nilai,
  termasuk `OTHER`). Jadi memilihnya hari ini tidak memerlukan migrasi; yang belum ada adalah
  **modulnya**. Menambah kode baru (mis. `DISASTER_RELIEF` terpisah) barulah butuh migrasi yang
  mengubah `CHECK`, dan itu diputuskan pemilik.
- Jenis lembaga hari ini hanya dipakai untuk **label tampilan dan penargetan notifikasi**. Template
  menu per jenis lembaga belum ada; `src/modules/institutions/` masih kosong.
- Data penerima bantuan lebih sensitif daripada data anggota biasa (identitas, kondisi darurat,
  kesehatan). Karena itu Tingkatan 4 **tidak** dikerjakan sebelum dua hal ini ada: peran yang
  memisahkan petugas lapangan dari pembaca laporan, dan aturan penyimpanan yang tidak menyalin data
  pribadi ke luar lembaga (termasuk tidak dikirim ke layanan pihak ketiga).

---

## 3. Dua pintu yang sama-sama penting

1. **Tata kelola** — siapa anggotanya, apa perannya, apa yang tercatat dan bisa diaudit. Ini yang
   sudah berjalan sejak Sprint 1 dan menjadi alasan proyek ini ada.
2. **Waktu ibadah** — jadwal salat, pengingat, dan pengumuman jadwal kajian. Ini **belum ada**:
   kanal notifikasi dan preferensi `prayer_reminders` sudah tersedia, tetapi perhitungan jadwal dan
   pengirim terjadwal (`scheduled()`) belum ditulis. Lihat §7.1 butir 6 white paper.

Untuk masjid, pintu kedua sering lebih terasa manfaatnya daripada pintu pertama. Itu tidak mengubah
urutan pengerjaan: waktu ibadah tidak dikerjakan dengan mengorbankan prasyarat keamanan di
[`white-paper §5`](white-paper/white-paper-v1.1.id.md#5-keterbatasan--prasyarat-produksi).

**Konsekuensi untuk sponsor:** slot sponsor di panel jadwal salat tidak boleh dirancang sebelum
modul jadwal ada. Lihat [`sponsor-rencana.md` §11](sponsor-rencana.md#11-slot-jadwal-salat-syarat-tambahan).

---

## 4. Urutan berdasarkan dependensi

Urutan ini bukan pilihan selera: baris di bawah **bergantung** pada baris di atasnya. Kolom status
diisi dari bukti yang diperiksa di repositori, bukan dari ingatan.

| Tahap | Isi | Bergantung pada | Keadaan | Bukti |
| --- | --- | --- | --- | --- |
| 0 | Audit dan inventarisasi kondisi nyata | — | **selesai** | `docs/audit-temuan.md`, `docs/audit-rilis-pra-merge.md`, `MEMORIA.md`, `docs/decisions/` |
| 1 | Fondasi organisasi, lembaga, peran, izin, pemisahan data | 0 | **hampir selesai** — peran tingkat organisasi masih usulan | `src/modules/rbac/`, ADR `0002-peran-organisasi.md` (masih usulan) |
| 2 | Keamanan sesi & pemulihan akun (`HttpOnly`, lupa sandi, verifikasi surel) | 1 | **belum** — prasyarat produksi | sesi masih `localStorage` (`public/src/app.js` baris 846); `docs/security/lupa-password.md` = rancangan |
| 3 | Mesin kas & keuangan per lembaga | 2 (untuk produksi) | **ada di kode, belum di produksi** | `src/modules/finance/financeService.js`, rute `/api/finance/*` di `workers/index.js`, migrasi `0019`/`0020`/`0031`/`0032`/`0034`/`0035`/`0037` |
| 3b | Inventaris & stok opname | 3 | **ada di kode, belum di produksi** | `src/modules/inventory/inventoryService.js`, migrasi `0021`/`0032`/`0036` |
| 4 | Kegiatan, agenda | 3 | **belum dimulai** | tidak ada modul/rute agenda |
| 5 | Pendidikan (Tingkatan 2) | 2 + perlindungan data anak | **skema saja** | `migrations/0030_pendidikan_foundasi.sql`; tidak ada layanan/rute |
| 6 | Waktu ibadah & `scheduled()` | 1 | **separuh** | kanal notifikasi + preferensi `prayer_reminders`; tidak ada perhitungan jadwal |
| 7 | Sinkronisasi offline (IndexedDB + outbox) | 2, 3 | **belum dirancang dalam kode** | `public/sw.js` masih shell-cache saja |
| 8 | Penguatan: audit lanjutan, self-host, pemantauan kuota, uji perangkat nyata | semua | **sebagian** | `docs/security/`, `docs/deployment/`; belum ada pengujian perangkat nyata |
| 9 | **Sponsor opsional** (platform, bukan kas lembaga) | 2, 6 (untuk slot jadwal), keputusan pemilik | **rancangan saja** | [`sponsor-rencana.md`](sponsor-rencana.md); nol kode |
| 10 | **Exa Search** sebagai integrasi opsional yang bisa dilepas | audit teknis + pilih satu dari dua rama | **belum boleh masuk `main`** | `docs/security/exa-integration.md`, [`audit-rilis-pra-merge.md` §3](audit-rilis-pra-merge.md) |
| 11 | Gerbang rilis: semua fitur terpilih selesai, migrasi tervalidasi, backup/restore diuji, CI lulus, pratinjau ditinjau, persetujuan produksi eksplisit | semua di atas | **belum** | `docs/deployment/domain-plan.md`, white paper §7.3 |

Tahap 3 dan seterusnya **tidak** naik ke produksi sebelum prasyarat white paper §5 terpenuhi.

**Posisi sponsor (tahap 9):** opsional, dan hanya masuk ruang lingkup bila pemilik memasukkannya
(lihat keputusan #1 di [`sponsor-rencana.md` §9](sponsor-rencana.md#9-keputusan-pemilik-yang-belum-diambil-jangan-diputuskan-oleh-agen)).
Urutannya: **setelah** penetapan model sponsor/platform (termasuk peninjauan hukum/fikih pada white
paper §6, §7.3 butir 6) dan **sebelum** gerbang rilis — supaya bila dipilih, ia ikut diuji bersama
yang lain, bukan diselipkan sesudah rilis.

**Posisi Exa (tahap 10):** integrasi sponsor/plugin **opsional yang dapat dinonaktifkan/dilepas**,
bukan dependensi inti. Tidak ada kode Exa di `main` sampai (a) satu dari dua rama Exa dipilih —
`feat/exa-search` atau `feat/exa-search-kode`, keduanya memakai nomor migrasi `0017` yang berbeda
isinya — dan (b) audit teknis selesai. Kegagalan Exa kelak tidak boleh menghentikan aplikasi.

---

## 5. Matriks status: selesai, parsial, terhambat, belum dimulai

| Keadaan | Yang termasuk | Bukti / alasan |
| --- | --- | --- |
| **Selesai** | fondasi keanggotaan & RBAC per unit; undangan; pencabutan sesi; backup per organisasi; notifikasi platform & Web Push; panel pemeliharaan; Bantuan & Masukan; antarmuka empat bahasa; PWA shell offline | `README.md` §"Apa yang sudah tersedia", `npm test` (lihat §7), `docs/audit-temuan.md` |
| **Parsial** | keuangan & inventaris (kode + rute + migrasi, belum produksi); waktu ibadah (kanal saja); peran tingkat organisasi (usulan ADR 0002); pendidikan (skema saja) | §4 di atas |
| **Terhambat** | rilis mana pun — menunggu prasyarat §5 white paper (sesi `HttpOnly`, lupa sandi, uji perangkat nyata, tinjauan hukum/fikih) | `docs/security/lupa-password.md`, white paper §7.3 |
| **Terhambat (keputusan)** | Exa — dua rama bertabrakan pada migrasi `0017`; sponsor — 8 keputusan pemilik belum diambil | `audit-rilis-pra-merge.md` §3, `sponsor-rencana.md` §9 |
| **Belum dimulai** | agenda/kegiatan; data warga/keluarga; modul Tingkatan 4 (bantuan, logistik, relawan, penerima bantuan); sinkronisasi offline; template menu per jenis lembaga | tidak ada modul/rute |

---

## 6. Kriteria selesai yang bisa diuji

Setiap pekerjaan baru wajib punya kriteria yang bisa diperiksa perintah, bukan kalimat. Contoh yang
sudah berlaku dan harus ditiru:

| Pekerjaan | Kriteria selesai (dapat diuji) |
| --- | --- |
| Opsi jenis lembaga di formulir | `npm test` lulus **dan** uji `tests/unit/i18n.test.js` membuktikan setiap `<option value>` ada di `CHECK (institution_type IN ...)` migrasi `0001` dan punya label di empat bahasa |
| Modul keuangan/inventaris | uji unit + uji integrasi rute `/api/finance/*` dan `/api/inventory/*` lulus; isolasi antar-tenant terbukti (404, bukan 403, untuk data lembaga lain) |
| Sponsor (bila diputuskan) | 12 kasus penerimaan di [`sponsor-rencana.md` §12](sponsor-rencana.md#12-pengujian-penerimaan-harus-lulus-sebelum-fitur-dianggap-selesai) masing-masing menjadi uji otomatis |
| Rilis | white paper §7.3 butir 1–6 semua terbukti, bukan diasumsikan |

Aturan: jangan menyebut sesuatu "terverifikasi" tanpa menjalankan perintahnya dan merekam hasil
aktual (perintah, commit/pohon kerja yang diuji, exit code, angka lulus/gagal).

---

## 7. Catatan angka uji (bukti, bukan target)

Angka ini dicatat sebagai bukti keadaan, bukan sasaran yang dikejar dengan mengubah kode:

| Pohon kerja / commit | `npm test` |
| --- | --- |
| `main` `a560069` | 290 uji, 31 suite |
| `feat/finance-module` `76a8a85` (ujung rama) | 383 uji, 49 suite |
| `76a8a85` + perubahan lokal yang belum di-commit | **417 uji, 54 suite** (diukur 2026-12-21) |

Angka terakhir **tidak** ada di Git mana pun sampai perubahannya di-commit. Kalau membaca dokumen ini
dari clone bersih, yang berlaku adalah angka commit yang sedang diperiksa — jalankan `npm test`
sendiri, jangan percaya angka di tabel ini.

---

## 8. Kategori organisasi baru (Tingkatan 4) sebagai pekerjaan prioritas rendah

Ini pekerjaan yang tersisa, dan semuanya dokumentasi/tampilan — bukan modul bantuan:

| Butir | Keadaan | Bukti |
| --- | --- | --- |
| Opsi `SOCIAL_ORGANIZATION` dan `OTHER` di formulir unit | **selesai di pohon kerja** (belum di-commit) | `public/index.html`, dua `<option>` baru |
| Label empat bahasa | **selesai di pohon kerja** | `public/src/locales/{id,en,ar,zh-Hans}.js` |
| Uji yang mengikat opsi ke skema | **selesai di pohon kerja** | `tests/unit/i18n.test.js`, uji "seluruh jenis lembaga" |
| Naikkan `VERSION` cache | **selesai di pohon kerja** (`amanah-v25` → `v26`) | `public/sw.js` |
| README menyatakan Tingkatan 4 baru rencana | **selesai di pohon kerja** | `README.md` §"Apa yang tidak ada" |
| Whitepaper (4 bahasa) menyebut tingkatan sasaran | **belum** — sengaja, karena harus serentak di empat bahasa | §7.2 white paper masih menyebut Tahap 3 "Belum dimulai", padahal kode finance/inventaris sudah ada: **selisih yang diketahui**, lihat §8 di bawah |
| Landing page menyebut lingkup sosial/kemanusiaan | **belum** — `site/index.html` masih menyebut masjid, mushola, TPQ, madrasah, pesantren | `site/index.html` §Indonesia/English/Arabic/中文 |

Yang **belum** dan tetap prioritas rendah: kode Tingkatan 4 (bantuan, logistik, relawan, penerima
bantuan). Itu menunggu keputusan pemilik dan prasyarat data sensitif di §2 di atas.

### 8.1 Selisih yang diketahui (jangan "diperbaiki" setengah jalan)

| Letak | Yang tertulis | Keadaan sebenarnya |
| --- | --- | --- |
| White paper §7.2, keempat bahasa | Tahap 3 (kas & keuangan) dan Tahap 4 (kegiatan/agenda/inventaris) = "Belum dimulai" | Kode finance dan inventaris **ada** (`src/modules/finance/`, `src/modules/inventory/`, rute `/api/finance/*`, `/api/inventory/*`), belum di produksi; agenda memang belum ada |
| White paper §3, keempat bahasa | `institution_type` 16 nilai, disebut lengkap | Benar: 16 nilai termasuk `SOCIAL_ORGANIZATION` dan `OTHER`; formulir sekarang menawarkan semuanya |
| `site/index.html`, empat bahasa | Lingkup disebut sampai pesantren | Lingkup sosial/kemanusiaan baru dijelaskan di `README.md` dan halaman ini |

Mengoreksi §7.2 berarti menyunting **empat** berkas white paper sekaligus (id, en, ar, zh-Hans) agar
tidak saling bertentangan; sampai itu dilakukan, halaman ini yang menjadi catatan selisihnya.


---

## 9. Cara mengubah halaman ini

Satu perubahan perilaku = satu baris yang diperbarui di sini **dan** di §7 white paper **dan** di
`README.md` bagian "Apa yang tidak ada", pada usulan yang sama. Kalau ketiganya berbeda, yang benar
adalah white paper; halaman ini hanya ringkasan.
