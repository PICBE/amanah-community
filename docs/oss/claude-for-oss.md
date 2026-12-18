# Bahan pendaftaran Claude for Open Source

Dokumen kerja untuk pemilik. **Tidak ada formulir yang dikirim dan tidak ada ketentuan yang diterima atas nama pemilik** dalam penyusunan dokumen ini.

## 1. Sumber yang diverifikasi

| Item | Nilai |
|---|---|
| Tanggal verifikasi | 2026-12-18 |
| Halaman program | https://claude.com/open-source-max (dialihkan ke https://claude.com/contact-sales/claude-for-oss) |
| Syarat dan ketentuan | https://www.anthropic.com/claude-for-oss-terms |
| Hasil pengambilan | Halaman syarat terbaca utuh (HTTP 200). Isi di bawah dikutip dari halaman itu, bukan dari ingatan. |

Semua angka dan ambang di bawah berasal dari teks syarat yang dapat dibuka pada tanggal tersebut. Anthropic dapat mengubah, menangguhkan, atau menutup program kapan saja tanpa pemberitahuan; periksa ulang halaman sebelum mengirim.

## 2. Manfaat

Langganan **Claude Ultra gratis selama enam bulan** ("Benefit Period"), tanpa biaya bagi pemohon. Program dibatasi **10.000 penerima** yang disetujui, kecuali Anthropic menaikkan batas itu. Satu orang hanya boleh memegang satu langganan aktif; lamaran ganda — termasuk lewat alamat surel atau akun berbeda — diabaikan.

## 3. Persyaratan aktual

Pemohon harus memenuhi **minimal satu** dari jalur berikut **dan** semua syarat umum.

### Jalur Maintainer (bagian 2.1) — salah satu saja:

- Proyek yang dipelihara memiliki, secara agregat, **500 atau lebih repositori dependen** atau **100 atau lebih paket dependen** menurut grafik dependensi GitHub atau registri paket publik (npm, PyPI, crates.io, RubyGems, Packagist, Maven, atau sejenis).
- Paket yang dipelihara memiliki, secara agregat, **200.000 atau lebih unduhan bulanan** di registri paket publik mana pun.
- Terdaftar sebagai committer atau maintainer proyek yayasan atau proyek bahasa yang diakui.
- Telah menulis **100 atau lebih pull request yang di-merge** ke repositori publik yang tidak dimiliki sendiri dalam 12 bulan sebelum lamaran.
- Repositori yang dipelihara memiliki **20 atau lebih kontributor eksternal unik** dengan pull request yang di-merge dalam 12 bulan sebelum lamaran.
- Repositori yang dipelihara memiliki **OpenSSF criticality score 0.4 atau lebih**.

### Jalur Dampak Ekosistem (bagian 2.2) — diskresi

Bila tidak memenuhi angka di atas, masih dapat melamar bila memelihara atau berkontribusi signifikan pada proyek yang menjadi tumpuan ekosistem open source. Pemohon **wajib** menuliskan penjelasan singkat tentang signifikansi proyek. Penilaian melihat jumlah dependen hilir, luas pemakaian, kekritisan fungsi, dan peran pemohon dalam pemeliharaan.

### Syarat umum (bagian 2.3) — semua wajib:

1. Orang perseorangan, bukan badan hukum.
2. Berusia minimal 18 tahun atau usia dewasa di yurisdiksi pemohon.
3. Berdomisili sah di negara/wilayah tempat Claude.ai tersedia, dan bukan pihak yang terkena pembatasan ekspor atau sanksi AS.
4. Memiliki akun GitHub yang berstatus baik dan **berusia minimal dua tahun**.
5. Memiliki **aktivitas kontribusi open source publik** (commit, pull request, tinjauan, atau rilis) dalam **90 hari** sebelum pengiriman.
6. Memelihara atau berkontribusi pada **minimal satu proyek berlisensi yang disetujui OSI** (mis. MIT, Apache 2.0, BSD, GPL).
7. Bukan karyawan, kontraktor, atau agen Anthropic maupun afiliasinya, dan bukan anggota keluarga serumah dari pihak tersebut.

## 4. Status Amanah Community terhadap persyaratan

Dinilai jujur per 2026-12-18. Jangan mengarang angka.

| Syarat | Status | Bukti |
|---|---|---|
| Jalur Maintainer 2.1 (angka dependen/unduhan/PR/kontributor) | **Tidak terpenuhi** | Repositori baru, 0 dependen, 0 unduhan paket (aplikasi, bukan pustaka), kontributor eksternal 0 |
| Jalur Dampak Ekosistem 2.2 | **Dapat diajukan** — ini jalur yang realistis | Proyek menyasar kebutuhan operasional masjid, mushola, TPQ, madrasah, dan pesantren; bukan dependensi teknis bagi pengembang lain |
| Akun GitHub ≥ 2 tahun | Perlu dipastikan pemilik | Akun `PICBE` — periksa tanggal pembuatan sendiri di pengaturan GitHub |
| Aktivitas open source publik 90 hari terakhir | **Belum**, sampai repositori dipublikasikan | Repositori masih privat; setelah publik, commit dan rilis terhitung |
| Proyek berlisensi OSI | **Belum terpenuhi** | Tidak ada berkas `LICENSE`. Ini penghalang paling nyata. |
| Orang perseorangan, 18+, bukan pihak Anthropic | Perlu konfirmasi pemilik | — |

**Kesimpulan:** dua hal menghalangi, dan keduanya dapat diselesaikan: (a) repositori harus publik, (b) lisensi OSI harus dipasang. Selebihnya adalah penulisan penjelasan jalur 2.2 yang kuat.

Penting: syarat 2.3 butir 6 menyebut "proyek berlisensi disetujui OSI". Selama `LICENSE` belum ada, proyek **tidak** boleh disebut "OSI-licensed" di mana pun, termasuk di README, deskripsi repositori, atau jawaban wawancara.

## 5. Kerangka penjelasan jalur Dampak Ekosistem (maks. 500 kata)

Teks berikut adalah kerangka untuk pemilik kembangkan dengan kata-kata sendiri. Batas 500 kata berlaku pada formulir.

> **Amanah Community** adalah platform PWA untuk pengelolaan lembaga keagamaan dan pendidikan Islam di Indonesia: masjid, mushola, TPQ (taman pendidikan Qur'an), madrasah, dan pesantren. Masalah yang diselesaikan bersifat struktural: satu orang biasanya menjadi pengurus di beberapa lembaga sekaligus, tetapi perangkat lunak yang ada memaksa satu akun = satu organisasi, sehingga peran, data, dan kewenangan bercampur atau terpaksa dipisah dengan banyak akun dan kata sandi yang sama.
>
> Proyek ini mengambil pendekatan berbeda: keanggotaan bersifat per unit, bukan global; peran dan izin diperiksa per unit di sisi server; satu akun dapat memegang peran berbeda di beberapa unit tanpa kebocoran data antar unit. Fondasi yang sudah berjalan mencakup RBAC per unit, undangan anggota berbasis token dengan pencabutan sesi menyeluruh, backup dan pemulihan per organisasi yang tidak memuat kredensial, notifikasi platform lintas unit, dan antarmuka empat bahasa termasuk Arab dengan tata letak kanan-ke-kiri.
>
> Signifikansi ekosistemnya bukan pada ketergantungan teknis bagi pengembang lain, melainkan pada jenis pengguna yang dilayani: lembaga kecil dengan pengurus bergiliran, perangkat sederhana, dan koneksi tidak stabil. Kode dirancang untuk berjalan di Cloudflare Workers dengan basis data D1 — biaya operasional mendekati nol dan tanpa server yang harus dirawat, sehingga lembaga dengan anggaran terbatas dapat menjalankannya sendiri. PWA dipilih agar dapat dipasang tanpa toko aplikasi.
>
> Proyek berada pada tahap awal: fondasi Sprint 1–5, 103 tes otomatis lulus, belum ada deployment produksi dan belum ada pengguna aktif yang terverifikasi. Fitur keuangan/kas, inventaris, dan wakaf masih rencana, bukan fitur yang sudah ada. Domain resmi telah ditetapkan di https://amanah-community.com/ dan aplikasi direncanakan pada https://app.amanah-community.com/.
>
> Lisensi yang dipilih adalah [MIT / AGPL-3.0 — isi setelah pemilik memutuskan].

Catatan penulisan: sebutkan status tahap awal secara eksplisit. Jangan mencantumkan jumlah pengguna, jumlah lembaga terdaftar, atau klaim deployment produksi tanpa bukti yang dapat diperiksa.

## 6. Pemisahan fitur yang ada dan rencana

Wajib dijaga saat mengisi formulir atau menjawab pertanyaan lanjutan.

**Sudah ada di kode dan tercakup tes:**
- Multi-unit lembaga dan keanggotaan per unit
- RBAC per unit (`OWNER`, `KETUA`, `BENDAHARA`, `ANGGOTA`) dan peran platform (`PLATFORM_AUDITOR`)
- Undangan anggota berbasis token, dengan penolakan bila penerima tidak cocok
- Pencabutan sesi menyeluruh saat anggota dicabut
- Backup dan pemulihan per organisasi tanpa kredensial di dalamnya
- Notifikasi platform, Web Push (VAPID), dan panel pemeliharaan
- Antarmuka empat bahasa: Indonesia, Inggris, Arab (RTL), Mandarin Sederhana
- PWA dengan service worker shell offline

**Rencana, belum ada:**
- Pencatatan keuangan dan kas
- Inventaris aset lembaga
- Pengelolaan wakaf
- Sinkronisasi outbox lewat IndexedDB
- Migrasi sesi ke cookie HttpOnly (usulan terpisah, lihat `docs/security/sesi-dan-token.md`)

## 7. Pilihan lisensi yang menunggu keputusan pemilik

Belum diputuskan. Dua kandidat, dengan konsekuensi nyata:

| | MIT | AGPL-3.0 |
|---|---|---|
| Sifat | Permisif | Copyleft kuat, termasuk pemakaian lewat jaringan |
| Siapa pun boleh memakai di produk tertutup | ya | tidak; versi modifikasi yang dijalankan sebagai layanan wajib membuka kodenya |
| Cocok bila | ingin pemakaian seluas mungkin, termasuk oleh vendor yang membangun layanan di atasnya | ingin mencegah pihak lain menjalankan versi modifikasi sebagai layanan tanpa memberi balik |
| Beban bagi lembaga pengguna | tidak ada | tidak ada, selama mereka tidak menjalankan versi modifikasi sebagai layanan publik |
| Penerimaan OSI | ya | ya |

Keduanya memenuhi syarat butir 2.3.6. Setelah pemilik memilih, berkas yang akan dibuat atau diperbarui:

1. `LICENSE` — teks lisensi lengkap (baru).
2. `README.md` — bagian "Lisensi" diganti dari "belum ditetapkan" menjadi lisensi terpilih, plus satu baris hak cipta.
3. `package.json` — tambah kunci `license` (`MIT` atau `AGPL-3.0-only`).
4. `docs/oss/claude-for-oss.md` — bagian 4 dan 7 diperbarui; kalimat penutup kerangka di bagian 5 diisi.
5. Deskripsi repositori GitHub — boleh menyebut lisensi hanya setelah berkas terpasang.

## 8. Yang tidak dilakukan dalam tugas ini

- Tidak mengirim formulir.
- Tidak menerima ketentuan apa pun atas nama pemilik.
- Tidak menyalin klaim paket, ambang, atau manfaat dari laporan sebelumnya tanpa verifikasi — semua angka di bagian 2 dan 3 diambil dari halaman syarat resmi pada 2026-12-18.
- Tidak menyebut proyek "OSI-licensed".
