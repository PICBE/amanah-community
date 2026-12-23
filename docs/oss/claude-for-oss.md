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

Dinilai jujur per 2026-12-20. Jangan mengarang angka.

| Syarat | Status | Bukti |
|---|---|---|
| Jalur Maintainer 2.1 (angka dependen/unduhan/PR/kontributor) | **Tidak terpenuhi** | Repositori baru, 0 dependen, 0 unduhan paket (aplikasi, bukan pustaka), kontributor eksternal 0 |
| Jalur Dampak Ekosistem 2.2 | **Dapat diajukan** — ini jalur yang realistis | Proyek menyasar kebutuhan operasional masjid, mushola, TPQ, madrasah, dan pesantren; bukan dependensi teknis bagi pengembang lain |
| Akun GitHub ≥ 2 tahun | Perlu dipastikan pemilik | Akun `PICBE` — periksa tanggal pembuatan sendiri di pengaturan GitHub |
| Aktivitas open source publik 90 hari terakhir | **Terpenuhi** | Repositori sudah publik sejak 2026-12-18; commit `26eeb29` dan riwayat sebelumnya terlihat publik |
| Proyek berlisensi OSI | **Terpenuhi** | `LICENSE` berisi MIT; `package.json` menyatakan `"license": "MIT"`; GitHub mendeteksi SPDX `MIT` |
| Orang perseorangan, 18+, bukan pihak Anthropic | Perlu konfirmasi pemilik | — |

**Kesimpulan:** repositori sudah publik dan berlisensi MIT terdeteksi GitHub, jadi syarat 2.3 butir 5 dan 6 terpenuhi. Jalur 2.1 tidak mungkin dipenuhi dalam waktu dekat. Yang diajukan adalah **jalur 2.2 (Dampak Ekosistem)** dengan penjelasan bagian 5. Yang masih harus pemilik pastikan sendiri: usia akun GitHub ≥ 2 tahun dan usia ≥ 18 tahun.

Catatan kepatuhan: syarat 2.3 butir 6 menyebut "proyek berlisensi disetujui OSI". MIT adalah lisensi yang disetujui OSI, jadi sebutan "MIT-licensed" atau "open source" sekarang sah — tetapi **hanya** untuk repositori ini, bukan untuk proyek lama `PICBE/mushola` yang lisensinya tidak diketahui.

## 5. Kerangka penjelasan jalur Dampak Ekosistem (maks. 500 kata)

Teks berikut adalah kerangka untuk pemilik kembangkan dengan kata-kata sendiri. Batas 500 kata berlaku pada formulir.

> **Amanah Community** adalah platform PWA untuk pengelolaan lembaga keagamaan dan pendidikan Islam di Indonesia: masjid, mushola, TPQ (taman pendidikan Qur'an), madrasah, dan pesantren. Masalah yang diselesaikan bersifat struktural: satu orang biasanya menjadi pengurus di beberapa lembaga sekaligus, tetapi perangkat lunak yang ada memaksa satu akun = satu organisasi, sehingga peran, data, dan kewenangan bercampur atau terpaksa dipisah dengan banyak akun dan kata sandi yang sama.
>
> Proyek ini mengambil pendekatan berbeda: keanggotaan bersifat per unit, bukan global; peran dan izin diperiksa per unit di sisi server; satu akun dapat memegang peran berbeda di beberapa unit tanpa kebocoran data antar unit. Fondasi yang sudah berjalan mencakup RBAC per unit, undangan anggota berbasis token dengan pencabutan sesi menyeluruh, backup dan pemulihan per organisasi yang tidak memuat kredensial, notifikasi platform lintas unit, dan antarmuka empat bahasa termasuk Arab dengan tata letak kanan-ke-kiri.
>
> Signifikansi ekosistemnya bukan pada ketergantungan teknis bagi pengembang lain, melainkan pada jenis pengguna yang dilayani: lembaga kecil dengan pengurus bergiliran, perangkat sederhana, dan koneksi tidak stabil. Kode dirancang untuk berjalan di Cloudflare Workers dengan basis data D1 — biaya operasional mendekati nol dan tanpa server yang harus dirawat, sehingga lembaga dengan anggaran terbatas dapat menjalankannya sendiri. PWA dipilih agar dapat dipasang tanpa toko aplikasi.
>
> Proyek berada pada tahap awal: fondasi Sprint 1–5, 383 tes otomatis lulus di cabang kerja (`main` = 290), belum ada deployment produksi dan belum ada pengguna aktif yang terverifikasi. Fitur keuangan/kas, inventaris, dan wakaf masih rencana, bukan fitur yang sudah ada. Domain resmi telah ditetapkan di https://amanah-community.com/ dan aplikasi direncanakan pada https://app.amanah-community.com/.
>
> Lisensi yang dipilih adalah MIT (lihat `LICENSE`).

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

## 7. Lisensi: sudah diputuskan (MIT)

Pemilik memilih **MIT** pada 2026-12-18. Berkas yang sudah dibuat atau diperbarui:

1. `LICENSE` — teks MIT lengkap, hak cipta 2026 PICBE (baru).
2. `README.md` — bagian "Lisensi" dan tabel identitas menyebut MIT.
3. `package.json` — kunci `license` disetel ke `MIT`.
4. `docs/oss/claude-for-oss.md` — bagian 4, 5, dan 7 diperbarui.

Konsekuensi yang perlu disadari pemilik, karena ini pilihan yang mengikat:

- Siapa pun boleh memakai Amanah Community, termasuk di dalam produk tertutup, dan boleh menjual layanan berbasis kode ini, **tanpa** berkewajiban membuka perubahan mereka.
- Kewajiban satu-satunya bagi pihak yang memakai ulang: menyertakan berkas lisensi dan pemberitahuan hak cipta.
- Kalau nanti muncul kekhawatiran tentang pihak lain menjalankan versi modifikasi sebagai layanan tanpa memberi balik, MIT **tidak** mencegahnya. Mengubah lisensi setelah ada kontributor lain memerlukan persetujuan mereka, jadi keputusan ini lebih baik dipertahankan.

Yang belum dilakukan: mengubah deskripsi repositori di GitHub dan mempublikasikan repositori. Keduanya tindakan yang mengubah keadaan publik, jadi menunggu perintah pemilik.

## 8. Draf jawaban formulir

Draf jawaban per bidang formulir ada di [`docs/pendaftaran/claude-for-oss.md`](../pendaftaran/claude-for-oss.md). Berkas itu memuat data faktual yang boleh disalin, draf «What are you building?», kerangka «How are you backed?» yang **wajib** diisi pemilik sendiri, dan daftar periksa sebelum menekan «Apply».

## 9. Yang tidak dilakukan dalam tugas ini

- Tidak mengirim formulir.
- Tidak menerima ketentuan apa pun atas nama pemilik.
- Tidak menyalin klaim paket, ambang, atau manfaat dari laporan sebelumnya tanpa verifikasi — semua angka di bagian 2 dan 3 diambil dari halaman syarat resmi pada 2026-12-18.
- Tidak menyebut proyek "OSI-licensed".
