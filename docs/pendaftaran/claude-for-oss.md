# Draf jawaban formulir Claude for Open Source

Status berkas: **DRAF — belum dikirim.** Tidak ada jawaban yang diisi ke formulir, tidak ada ketentuan yang diterima, dan tidak ada akun yang didaftarkan atas nama pemilik dalam penyusunan dokumen ini.

Alamat formulir: https://claude.com/contact-sales/claude-for-oss
Syarat dan ketentuan: https://www.anthropic.com/claude-for-oss-terms
Tanggal penyusunan draf: 2026-12-20

> Sebelum menekan **Apply**, baca bagian 5 (Pemeriksaan pemilik). Dua bidang di bawah — **«How are you backed?»** dan **«What are you building?»** — sengaja tidak diisi jawaban final. Itu dua tempat pemilik harus menulis dengan kata-katanya sendiri, karena isinya menyangkut keadaan pribadi dan niat proyek yang tidak dapat disimpulkan dari kode.

## 1. Data faktual (boleh disalin apa adanya)

Semua nilai di bawah sudah dicocokkan dengan keadaan repositori pada 2026-12-20.

| Bidang | Nilai |
|---|---|
| Nama proyek | Amanah Community |
| Repositori | https://github.com/PICBE/amanah-community |
| Akun GitHub | `PICBE` |
| Lisensi | MIT (`SPDX: MIT`, terdeteksi GitHub) |
| Status repositori | publik, tidak diarsipkan |
| Bahasa pemrograman utama | JavaScript (HTML/CSS tanpa kerangka) |
| Runtime | Cloudflare Workers + D1 (SQLite) |
| Jumlah commit di `main` | lihat `git rev-list --count HEAD` |
| Tes otomatis | 383 tes di `feat/finance-module` `76a8a85`; 290 di `main` `a560069` (`npm test`, 2026-12-21) |
| Berkas tes | 8 unit, 21 integrasi, 15 berkas E2E `.mjs` (jalankan manual) |
| Migrasi basis data | 27 berkas SQL bernomor di cabang ini; 17 di `main` |
| Bahasa antarmuka | 4 (Indonesia, Inggris, Arab/RTL, Mandarin Sederhana) |
| Ukuran kode | ±6.300 baris `public/`, ±9.900 baris `src/` + `workers/` |
| Deployment produksi | **belum ada** |
| Pengguna aktif terverifikasi | **belum ada** |

Kalau ada angka di draf ini yang tidak lagi cocok saat pemilik mengirim, perbarui dulu — jangan kirim angka lama.

## 2. Jalur yang diajukan

**Jalur Dampak Ekosistem (bagian 2.2)**, bukan jalur Maintainer (2.1).

Alasan jujur: jalur 2.1 menuntut 500+ repositori dependen, 100+ paket dependen, atau 200.000+ unduhan bulanan. Amanah Community adalah aplikasi, bukan pustaka, dengan 0 dependen dan 0 unduhan paket. Menuliskan angka itu sebagai "akan tercapai" tidak benar. Yang diajukan adalah penjelasan dampak, sesuai kalimat di halaman program: *"Don't quite fit? If you maintain something the ecosystem quietly depends on, apply anyway and tell us about it."*

## 3. Draf «What are you building?»

> **Perlu ditinjau pemilik.** Teks di bawah disusun dari README dan white paper; kalau ada niat yang belum tertulis di kode, pemilik yang harus menambahkannya.

Amanah Community adalah platform PWA sumber terbuka (MIT) untuk pengelolaan lembaga keagamaan dan pendidikan Islam di Indonesia — masjid, mushola, TPQ, madrasah, dan pesantren.

Masalahnya struktural, bukan kosmetik. Di lapangan, satu orang biasanya menjadi pengurus di beberapa lembaga sekaligus: bendahara masjid, sekretaris TPQ, anggota takmir mushola. Perangkat lunak yang tersedia memaksa model "satu akun = satu organisasi", sehingga orang itu terpaksa memakai beberapa akun dengan kata sandi yang sama, atau mencampur kewenangan yang seharusnya terpisah.

Model data proyek ini mengambil arah sebaliknya: keanggotaan melekat pada **unit lembaga**, bukan pada akun. Satu akun dapat memegang peran berbeda di beberapa unit, dan setiap izin diperiksa per unit di sisi server. Peran yang tersedia: `OWNER`, `KETUA`, `BENDAHARA`, `ANGGOTA`, ditambah peran platform `PLATFORM_AUDITOR` untuk pengawasan lintas unit.

Fondasi yang sudah berjalan dan tercakup tes otomatis:

- RBAC per unit dengan pemeriksaan di server dan tanpa cache izin
- Undangan anggota berbasis token; token mentah tidak pernah ditulis ke log
- Pencabutan sesi menyeluruh saat anggota dicabut
- Backup dan pemulihan per organisasi, tanpa hash kata sandi, token, atau kunci VAPID di dalam berkas
- Notifikasi platform dan Web Push
- Panel pemeliharaan platform
- Bantuan & Masukan dengan nomor laporan dan catatan internal staf
- Pembatas percobaan login dengan jeda bertingkat
- Antarmuka empat bahasa, termasuk Arab dengan tata letak kanan-ke-kiri
- PWA dengan service worker shell offline; respons API tidak pernah di-cache

Yang **belum** ada dan tidak diklaim ada: pencatatan keuangan/kas, inventaris aset, dan pengelolaan wakaf. Itu rencana.

Tumpukan teknologi dipilih karena kendala penggunanya, bukan karena tren: Cloudflare Workers + D1 berarti biaya operasional mendekati nol dan tidak ada server yang harus dirawat sendiri oleh lembaga dengan anggaran terbatas. PWA dipilih agar dapat dipasang tanpa toko aplikasi, karena banyak pengurus memakai perangkat kelas bawah dengan penyimpanan terbatas.

Status hari ini: tahap awal, fondasi Sprint 1–5, 383 tes otomatis lulus di cabang kerja (`main` = 290), belum ada deployment produksi dan belum ada pengguna aktif yang terverifikasi.

## 4. Draf «How are you backed?»

**WAJIB diisi pemilik sendiri.** Draf ini sengaja berupa kerangka, bukan jawaban siap pakai, karena bidang ini menanyakan keadaan finansial — hal yang tidak dapat disimpulkan dari repositori dan tidak boleh dikarang.

Petunjuk pengisian, pilih yang benar dan hapus sisanya:

- Proyek ini **tidak menerima dana, hibah, sponsor, atau investor**. Dikerjakan perseorangan atas biaya sendiri, tanpa entitas badan hukum, tanpa karyawan, dan tanpa penerimaan.
- Biaya operasional saat ini mendekati nol karena belum ada deployment produksi. Tumpukan Cloudflare Workers + D1 dipilih justru agar biaya bulanan tetap kecil saat nanti diterapkan.
- Tidak ada rencana monetisasi yang berjalan. Lisensi MIT dipilih sadar, termasuk konsekuensi bahwa pihak lain boleh menjalankannya sebagai layanan.
- Kalau pemilik kelak menerima dukungan dana, sumbangan, atau kerja berbayar terkait proyek ini, bagian ini **harus diperbarui** sebelum mengirim.

Bagian yang harus dijawab pemilik dengan kalimatnya sendiri: sumber penghidupan utama saat ini, dan berapa jam per minggu yang realistis dialokasikan untuk proyek ini.

## 5. Pemeriksaan pemilik sebelum menekan «Apply»

Tidak ada satu pun butir di bawah yang bisa diselesaikan dari dalam repositori.

- [ ] **Usia akun GitHub ≥ 2 tahun.** Buka https://github.com/settings/profile — lihat "Joined on". Kalau belum dua tahun, lamaran akan gugur di syarat umum 2.3 butir 4.
- [ ] **Usia ≥ 18 tahun** dan berdomisili di negara tempat Claude.ai tersedia.
- [ ] **Bukan** karyawan, kontraktor, agen Anthropic, atau keluarga serumah pihak tersebut.
- [ ] **Bidang «How are you backed?» sudah ditulis sendiri**, bukan kerangka bagian 4.
- [ ] **Bidang «What are you building?» sudah dibaca ulang.** Hapus klaim apa pun yang tidak dapat dibuktikan dari repo.
- [ ] **Batas 500 kata** pada penjelasan dampak dipatuhi. Hitung ulang setelah suntingan.
- [ ] **Hanya satu lamaran.** Lamaran ganda lewat surel atau akun berbeda diabaikan.
- [ ] **Alamat surel** yang dipakai adalah alamat yang benar-benar dipantau; pemberitahuan penerimaan dikirim ke sana.
- [ ] **Syarat dan ketentuan sudah dibaca pemilik sendiri** di https://www.anthropic.com/claude-for-oss-terms — termasuk bahwa langganan berhenti setelah enam bulan dan akun kembali ke paket gratis.

## 6. Yang memperkuat lamaran kalau dikerjakan lebih dulu

Bukan syarat, tetapi menaikkan peluang karena peninjau membuka repositori:

- **CI yang menjalankan tes sudah ada.** Workflow `test` (`.github/workflows/test.yml`, commit `a560069` di `main`) menjalankan `npm test` pada setiap push ke `main` dan setiap pull request; run pertamanya (2026-12-20) selesai sukses. Centang hijaunya membuktikan **290 tes di `main`**. Angka 383 berasal dari cabang `feat/finance-module` yang belum di-merge dan belum pernah lewat CI, jadi jangan mengutipnya sebagai hasil CI sampai cabang itu masuk `main`.
- **Belum ada GitHub Release.** Tag `v0.1.0` sudah ada di `main` dan sudah ter-push ke origin (`git ls-remote --tags`), tetapi `gh release list` kosong dan `gh release view v0.1.0` menjawab *release not found*. Menerbitkan Release dari tag itu memberi peninjau satu titik waktu yang pasti untuk dibaca dan memenuhi unsur "rilis" pada syarat aktivitas 90 hari.
- **`homepage` repositori menunjuk ke repositori itu sendiri**, bukan ke situs. Setelah `site/` benar-benar terbit di domain, ganti field ini.
- **Deployment staging.** Selama belum ada URL yang hidup, deskripsi repo tetap berakhir dengan "no production deployment yet". Satu instance D1 staging sudah cukup untuk mengubah kalimat itu.

## 7. Yang tidak dilakukan

- Tidak mengirim formulir dan tidak membuat akun apa pun.
- Tidak menerima syarat dan ketentuan atas nama pemilik.
- Tidak mengisi bidang «How are you backed?» dengan jawaban final.
- Tidak mengarang angka pengguna, lembaga terdaftar, mitra, atau deployment.
