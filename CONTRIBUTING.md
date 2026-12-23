# Berkontribusi pada Amanah Community

Terima kasih atas minatnya. Dokumen ini menjelaskan alur yang benar-benar dipakai proyek ini, bukan alur umum.

## Sebelum mulai

- Baca [`SECURITY.md`](SECURITY.md) lebih dulu. **Jangan** membuka issue publik untuk masalah keamanan.
- Untuk perubahan besar (skema basis data, lapisan otorisasi, mekanisme sesi), buka issue diskusi dahulu. Perubahan semacam itu menyentuh banyak tes dan lebih baik disepakati arahnya sebelum ditulis.
- Proyek ini berada pada tahap awal: fondasi Sprint 1–5. Fitur yang **belum ada** (keuangan/kas, inventaris, wakaf) adalah rencana, bukan celah yang perlu segera ditambal.

## Menyiapkan lingkungan

Butuh Node.js 22.6 atau lebih baru.

```bash
git clone https://github.com/PICBE/amanah-community.git
cd amanah-community
npm install
npm run dev     # http://127.0.0.1:8787 — static + API + SQLite lokal
```

Dev server membuat dan memigrasikan basis data lokal di `.local/dev.sqlite` secara otomatis. Berkas itu tidak boleh di-commit.

## Menjalankan tes

Semua perubahan harus lulus tes sebelum diajukan.

```bash
npm test
```

Di commit `76a8a85` (cabang ini) suite berisi 383 tes dan semuanya lulus. Jangan mengirim perubahan yang menurunkan angka itu, dan jangan menonaktifkan tes dengan `skip` untuk membuat suite hijau.

> Selalu sebutkan baseline saat mengutip angka tes. `main` (`a560069`) = 290 tes; HEAD cabang `feat/finance-module` (`76a8a85`) = 383 tes; pohon kerja yang memuat perubahan modul keuangan belum di-commit menguji 416 tes. Angka 416 belum masuk `main`, belum lewat CI, dan tidak boleh disebut hasil `main`.

Tes E2E berjalan di atas dev server yang sedang hidup:

```bash
npm run dev &
node tests/e2e/flujo-navegador.mjs http://127.0.0.1:8787
node tests/e2e/panel-anggota.mjs http://127.0.0.1:8787
node tests/e2e/panel-jenis-lembaga.mjs http://127.0.0.1:8787
node tests/e2e/panel-pemeliharaan.mjs http://127.0.0.1:8787
node tests/e2e/backup-restore.mjs http://127.0.0.1:8787
```

Butuh Chromium; setel variabel `CHROME` ke jalur binernya bila tidak ditemukan otomatis.

## Gaya penulisan kode

- **ES modules**, tanpa framework. Antarmuka memakai HTML, CSS, dan JavaScript biasa.
- **JavaScript:** 2 spasi, tanda kutip tunggal, titik koma di akhir pernyataan, dan baris maksimum sekitar 100 karakter. Ikuti berkas di sekitarnya bila ada perbedaan kecil.
- **Penamaan:** `camelCase` untuk variabel dan fungsi, `PascalCase` untuk kelas dan layanan (`AuthService`, `OrgService`).
- **Komentar dalam Bahasa Indonesia**, menjelaskan **mengapa**, bukan mengulang apa yang sudah terbaca dari kode. Komentar yang hanya menerjemahkan satu baris kode tidak diperlukan.
- **Basis data:** perubahan skema selalu berupa migrasi bernomor baru di `migrations/` (`0009_...sql`). **Jangan** mengubah migrasi yang sudah ada — basis data nyata sudah menjalankannya.
- **Kueri:** selalu pakai parameter terikat (`?`), jangan menyusun SQL dengan penggabungan teks.
- **Otorisasi diperiksa di server.** Pemeriksaan peran di klien hanya untuk tampilan; setiap endpoint yang mengubah data memeriksa sesi dan peran sendiri.
- **Header keamanan** dipasang terpusat di `workers/index.js`. Jangan melonggarkan CSP tanpa alasan yang ditulis jelas di deskripsi pull request.

## Gaya dokumen

- Dokumen dalam Bahasa Indonesia, kecuali nama berkas, kunci JSON, dan kode.
- Tulis status apa adanya: bedakan tegas antara yang **sudah ada di kode** dan yang **masih rencana**. Lihat [`docs/oss/claude-for-oss.md`](docs/oss/claude-for-oss.md) sebagai contoh pemisahan itu.
- Alamat resmi ditulis konsisten: domain `https://amanah-community.com/`, aplikasi `https://app.amanah-community.com/` — subdomain aplikasi **selalu** disertai penanda "direncanakan" selama belum ada deployment. Jangan memasang tautan "Buka aplikasi" ke alamat yang belum menyajikan apa pun.
- Jangan menambah klaim berupa angka pengguna, mitra, atau deployment produksi tanpa bukti yang dapat diperiksa.

## Larangan yang tegas

Jangan pernah menyertakan di commit, issue, atau pull request:

- Kredensial apa pun: kunci VAPID privat, token API, kata sandi, berkas `.env` berisi rahasia
- Basis data lokal (`.local/`), cadangan pengguna, atau unggahan anggota
- Data pribadi siapa pun: nama, email, nomor telepon, alamat anggota lembaga
- Berkas debug sementara atau tangkapan layar berisi data nyata

Kalau kredensial tidak sengaja ter-commit, anggap sudah bocor: ganti kunci tersebut dan beri tahu pemelihara. Menghapusnya di commit berikutnya tidak cukup karena riwayat masih menyimpannya.

## Alur pull request

1. Buat branch dari `main` dengan nama yang menjelaskan isinya, mis. `perbaikan/pencabutan-sesi` atau `fitur/ekspor-cadangan`.
2. Jaga pull request tetap fokus pada satu hal. Perubahan yang tidak berkaitan sebaiknya dipisah.
3. Sertakan tes untuk perilaku baru. Untuk perbaikan bug, sertakan tes yang **gagal sebelum** perbaikan dan lulus sesudahnya.
4. Tulis deskripsi berisi: masalah yang diselesaikan, pendekatan yang diambil, dan cara memverifikasinya.
5. Bila menyentuh otorisasi, sesi, atau isolasi antar unit, jelaskan dampaknya secara eksplisit terhadap keamanan.
6. Pastikan `npm test` lulus sebelum meminta tinjauan.

## Lisensi kontribusi

Proyek ini memakai lisensi [MIT](LICENSE). Dengan mengirim kontribusi, Anda menyatakan bahwa karya tersebut milik Anda dan boleh disebarkan di bawah lisensi yang sama.
