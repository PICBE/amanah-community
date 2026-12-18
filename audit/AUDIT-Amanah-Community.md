# Audit Amanah Kas (PICBE/mushola) terhadap Blueprint v2.1

- Tanggal audit: 2026-12-18
- Objek: https://github.com/PICBE/mushola@e7a2101 (branch `main`)
- Produksi: https://mushola.qiqinas.workers.dev/
- Metode: klon repo, pembacaan kode penuh (`core.js`, `app.js`, `sw.js`, `index.html`), uji fungsi `core.js` di Node, `curl -D -` ke produksi, tangkapan layar headless Chromium.
- Batasan: tidak ada perubahan pada repo sumber, tidak ada commit/push, tidak ada deploy. Repo sumber hanya di-klon sebagai bahan audit.

---

## 1. Ringkasan eksekutif

Aplikasi saat ini adalah **PWA statis tanpa build step** untuk mencatat kas satu mushola di satu perangkat. Fondasinya rapi untuk skala itu: validasi data terpusat, escaping HTML, backup terenkripsi AES-GCM, service worker yang berhati-hati (termasuk normalisasi respons redirect), dan header cache yang benar di produksi.

Yang tidak ada: identitas pengguna, peran, server, database bersama, sinkronisasi, multi-lembaga, modul waktu ibadah, dan audit log. Semua itu adalah inti Blueprint v2.1, jadi jarak dari kondisi sekarang ke target sangat lebar — tetapi **bukan** berarti kode sekarang dibuang: lapisan validasi, enkripsi backup, dan shell PWA bisa dipakai ulang.

Risiko terbesar hari ini bukan keamanan, melainkan **kehilangan data**: satu-satunya salinan ada di `localStorage` satu browser, tanpa backup otomatis.

## 2. Kondisi teknis

| Aspek | Kondisi terbukti |
|---|---|
| Stack | HTML + CSS + JS vanilla, tanpa framework, tanpa build |
| Ukuran | `index.html` 15,8 KB (2 baris panjang), `styles.css` 19 KB, `app.js` 26 KB (251 baris), `core.js` 8,4 KB (97 baris), `vendor/qrcode.js` 2297 baris (MIT, Kazuhiko Arase) |
| Penyimpanan | satu kunci `localStorage` `amanah-kas-web-v1` |
| Server | tidak ada kode Worker (`run_worker_first: false`); Workers hanya static assets |
| Deploy | manual `npx wrangler deploy`, tanpa CI (`.github/workflows` tidak ada) |
| PWA | manifest + SW v6, semua aset shell di-precache dengan `cache: 'reload'` |
| Uji | `pruebas/*.mjs` (4 berkas) dengan `puppeteer-core` dari `/tmp/t/node_modules` |

## 3. Inventaris fitur dan menu

Menu: Ringkasan, Transaksi, Laporan, Kegiatan, Pengaturan.

- **Ringkasan**: saldo total (bisa disembunyikan), pemasukan/pengeluaran bulan berjalan, 5 transaksi terbaru, 3 kegiatan terdekat, kartu profil (nama, alamat, kontak, WhatsApp, logo).
- **Transaksi**: daftar + filter (cari, jenis, rentang tanggal), tambah/ubah/hapus, kategori tetap per jenis.
- **Laporan**: periode (bulan ini, bulan lalu, tahun ini, semua, kustom), saldo awal, pemasukan, pengeluaran, saldo akhir, tabel transaksi, cetak/PDF lewat `window.print()`.
- **Kegiatan**: daftar kegiatan (judul, tanggal, jam, catatan), tambah/ubah/hapus.
- **Pengaturan**: profil mushola, logo (base64), pengurus (nama, jabatan, alamat, telepon + tautan WhatsApp), QR (label + payload, digambar lokal, unduh PNG), backup/pemulihan terenkripsi, hapus semua data, status offline, permintaan penyimpanan persisten, petunjuk instalasi.

## 4. Peta struktur repository

```
/index.html              1 dokumen, markup padat 1 baris per bagian
/styles.css              seluruh gaya, mobile-first, sidebar → bottom nav
/core.js                 kontrak data: fresh, validate, totals, period, esc, whatsapp, encrypt, decrypt
/app.js                  seluruh UI: render, modal, form, SW registration, backup
/sw.js                   service worker (cache shell, navigasi → index dari cache)
/vendor/qrcode.js        generator QR (MIT)
/manifest.webmanifest    manifest PWA
/icons/*                 ikon 192/512/maskable/apple-touch
/_headers                header Netlify / Cloudflare Pages
/vercel.json             header + rewrite SPA untuk Vercel
/wrangler.jsonc          Workers Static Assets (directory "./")
/.assetsignore           pengecualian aset Workers
/pruebas/*.mjs           uji headless (puppeteer)
/docs, DEPLOY-PWA.md     dokumentasi deploy
```

## 5. Peta penyimpanan dan database

Satu dokumen JSON di `localStorage`:

```
amanah-kas-web-v1 = {
  version: 1,
  profile:    { name, address, contact, whatsapp, logo (data URL ≤ 800 KB) },
  committee:  [{ id, name, role, address, phone }],
  transactions:[{ id, type: 'income'|'expense', amount (rupiah bulat), date (YYYY-MM-DD), category, party, note }],
  events:     [{ id, title, date, time, note }],
  qr:         { label, payload },
  lastBackup: ISO string
}
```

Batas yang divalidasi `core.js`: transaksi ≤ 50.000, kegiatan ≤ 10.000, pengurus ≤ 500, nominal ≤ 1e12, total nominal harus aman sebagai bilangan bulat.

Tidak ada IndexedDB, tidak ada skema server, tidak ada tabel relasional.

## 6. Data yang wajib dipertahankan saat migrasi

1. Seluruh transaksi (id, jenis, nominal, tanggal, kategori, pihak, catatan) **tanpa pembulatan atau konversi mata uang**.
2. Nama, alamat, kontak, WhatsApp, logo mushola.
3. Daftar pengurus beserta perannya.
4. Kegiatan.
5. Isi QR (label + payload) apa adanya.
6. `id` setiap record — jangan dibuat ulang, agar tautan/rujukan dan riwayat tetap sah.
7. Kemampuan memulihkan file backup `amanah-web v1` (format: AES-GCM, PBKDF2-SHA256 310.000 iterasi) **minimal sampai ada penggantinya yang teruji**.

## 7. Temuan keamanan

### K-01 — Tidak ada isolasi multi-lembaga (CRITICAL untuk blueprint)
- Lokasi: seluruh arsitektur penyimpanan.
- Kondisi: satu perangkat = satu dataset = satu komunitas. Tidak ada konsep organisasi, unit, anggota, peran.
- Bukti: `core.js` `fresh()` mengembalikan satu objek; `app.js` hanya membaca satu kunci `localStorage`.
- Dampak: blueprint multi-lembaga mustahil tanpa menulis ulang lapisan data; bila dipaksakan dengan `localStorage` per lembaga, otorisasi tetap tidak bisa ditegakkan (semua ada di klien).
- Risiko: Critical (terhadap target, bukan terhadap pemakaian sekarang).
- Rekomendasi: tetapkan dulu model `organizations` / `units` / `memberships` + otorisasi di server sebelum menambah modul.
- Perlu keputusan pemilik: ya.

### K-02 — Tidak ada autentikasi, sesi, atau otorisasi (HIGH)
- Kondisi: aplikasi tanpa akun; siapa pun yang membuka perangkat melihat dan mengubah semua angka kas.
- Dampak: data keuangan masjid terbuka bagi siapa pun yang memegang perangkat/browser.
- Rekomendasi: minimal PIN/biometrik lokal untuk membuka aplikasi bila perangkat dipakai bergiliran; jangka panjang autentikasi server.
- Perlu keputusan pemilik: ya.

### K-03 — Escaping `"` tidak di-escape (MEDIUM, sudah diperbaiki di salinan kerja)
- Lokasi: `core.js` fungsi `esc`.
- Kondisi: `"` dipetakan ke `"` (tidak berubah), hanya `& < >` dan `'` di-escape.
- Dampak: setiap nilai yang disisipkan ke atribut ber-kutip ganda berpotensi keluar dari atribut (pola XSS) bila suatu saat ada data yang dikendalikan penyerang. Saat audit tidak ditemukan interpolasi yang rentan, jadi ini **jebakan**, bukan celah aktif.
- Status: diperbaiki menjadi `&quot;` + komentar penjelasan.

### K-04 — Tidak ada Content-Security-Policy (MEDIUM, sudah diperbaiki di salinan kerja)
- Lokasi: `_headers`, `vercel.json`.
- Dampak: bila suatu saat ada injeksi HTML, tidak ada lapisan kedua yang menahan skrip.
- Status: ditambahkan `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; ...; frame-ancestors 'none'; object-src 'none'`, plus `Referrer-Policy: no-referrer` dan `X-Frame-Options: DENY`.

### K-05 — Data lokal tidak terenkripsi (MEDIUM, terdokumentasi jujur di UI)
- Kondisi: hanya file backup yang dienkripsi; `localStorage` terbaca oleh skrip mana pun di origin yang sama dan oleh siapa pun dengan akses ke profil browser.
- Dampak: pada perangkat bersama, riwayat kas terbaca.
- Rekomendasi: dokumentasikan sebagai keputusan sadar; enkripsi lokal berbasis passphrase adalah opsi, tapi mengorbankan pemulihan mandiri.
- Perlu keputusan pemilik: ya.

### K-06 — Rahasia/kunci: tidak ada (LOW/Nihil)
- Diverifikasi: tidak ada token, API key, atau password di repo. Tidak ada panggilan jaringan sama sekali (`fetch` hanya di service worker untuk aset sendiri). Ini kondisi baik dan harus dipertahankan.

### K-07 — Dua jalur deploy hidup berdampingan (LOW)
- Kondisi: `wrangler.jsonc` (dipakai sekarang) + `vercel.json`/`_headers` (disiapkan untuk host lain).
- Dampak: risiko drift konfigurasi header antar host — sudah terjadi sekali (CSP belum ada di keduanya). Mitigasi: kedua berkas kini memuat set header yang sama; jaga tetap sinkron.

## 8. Audit PWA dan offline-first

- Manifest lengkap (nama, ikon 192/512/maskable/apple-touch, `display`, `start_url`). MIME di produksi `application/manifest+json` — benar.
- `sw.js`: precache semua aset shell dengan `cache: 'reload'`, normalisasi respons redirect (penting karena `/index.html` → 307 ke `/`), `activate` hanya menghapus cache milik aplikasi, navigasi selalu dilayani `index.html` dari cache, aset shell cache-first tanpa entri baru.
- Registrasi memakai `updateViaCache: 'none'` — benar, mencegah SW basi dari CDN.
- Header `sw.js` di produksi: `cache-control: public, max-age=0, must-revalidate`, `service-worker-allowed: /` — terverifikasi dengan curl.
- **Risiko**: tidak ada mekanisme memberi tahu pengguna untuk menutup semua tab saat versi baru terpasang — sudah ada toast, tapi tab lama tetap memakai shell lama sampai ditutup (keputusan desain yang sadar, bukan bug).
- **Risiko data hilang**: tidak ada backup otomatis. `navigator.storage.persist()` hanya atas permintaan pengguna.
- Tidak ada antrean sinkronisasi, retry, atau resolusi konflik karena belum ada server.

## 9. Kesenjangan terhadap Blueprint v2.1

| Tahap blueprint | Status | Catatan |
|---|---|---|
| 1–2 Fondasi & model organisasi | Belum ada | satu dataset tunggal |
| 3 Multi-lembaga & multi-unit | Belum ada | lihat K-01 |
| 4 Identitas & anggota | Belum ada | tidak ada akun |
| 5 Peran & hak akses | Belum ada | semua orang = admin |
| 6 Modul dinamis & menu | Belum ada | menu statis 5 halaman |
| 7 Mesin keuangan | **Sebagian** | kas masuk/keluar + kategori tetap; belum ada dana terikat, persetujuan, transaksi pembalik, bukti |
| 8 Perlindungan data anak | Belum relevan | tidak ada data santri |
| 9 Waktu ibadah & notifikasi | Belum ada | tidak ada jadwal, tidak ada push |
| 10 Sinkronisasi offline | Belum ada | offline sudah jalan, sinkronisasi belum |
| 11–12 Keamanan & audit log | Belum ada | tidak ada log perubahan |
| 13–14 Sponsor & kepatuhan | Belum ada | tidak ada donasi publik (sesuai larangan blueprint) |
| 15 Cloudflare & biaya | **Sesuai arah** | static assets saja; belum ada D1/R2/Cron |
| 16–18 Uji & kriteria | Sebagian | uji headless ada tapi tidak portabel |

## 10. Temuan pendukung (bukan keamanan)

- **T-01**: `pruebas/*.mjs` menunjuk `puppeteer-core` di `/tmp/t/node_modules` dan Chromium ARM64 absolut → tidak jalan di mesin lain, dan repo tidak punya `package.json`. Rekomendasi: `package.json` + `devDependencies` + path Chromium dari env.
- **T-02**: `index.html` ditulis sebagai satu blok panjang per bagian — sangat sulit di-review/di-diff. Rekomendasi: biarkan saat ini, pecah saat ada editor yang memadai.
- **T-03**: Kategori transaksi hardcoded di `core.js` (`CATEGORIES`) — cukup untuk satu jenis lembaga, tidak cukup untuk blueprint (kategori per tipe lembaga).
- **T-04**: `vendor/qrcode.js` tidak tercatat di berkas lisensi terpusat (meski header MIT ada di berkasnya). Rekomendasi: tambahkan `CREDITOS.md`.

## 11–18. Rancangan (ringkas, sesuai urutan blueprint)

**Arsitektur multi-organisasi**: `organizations` (yayasan/induk) → `units` (masjid, mushola, TPQ, madrasah, pesantren) → `memberships` (orang × unit × peran). Identitas orang tunggal (`persons`) agar satu orang bisa mengurus beberapa unit. Isolasi data lewat `unit_id` di setiap tabel operasional, ditegakkan di server, bukan di klien.

**ERD konseptual**: persons —< memberships >— units —< transactions; units —< events; units —< finance_accounts —< transactions; transactions —< attachments; audit_logs (actor, aksi, entitas, sebelum/sesudah, waktu, perangkat).

**Role-permission**: pemilik (semua), bendahara (transaksi unitnya, tanpa hapus audit), sekretaris (kegiatan, pengurus), pengurus (baca saja), wali (hanya data anaknya). Matriks detail mengikuti §7 blueprint.

**Mesin keuangan**: satu tabel `transactions` dengan `unit_id`, `account_id`, `type`, `amount`, `category_id`, `status` (draft/menunggu/disetujui/ditolak/dibatalkan), `reversal_of` untuk pembatalan berpasangan (bukan hapus), `created_by/approved_by`, `attachment_id`. Saldo dihitung, bukan disimpan.

**Waktu ibadah**: jadwal di-cache per unit (tanggal + lokasi + timezone), notifikasi T-5 dan saat masuk waktu lewat Web Push + Cron Trigger, idempoten per (unit, tanggal, waktu sholat). Adzan audio tunduk pada batasan autoplay browser.

**Sinkronisasi offline**: IndexedDB + outbox operasi idempoten (`op_id` unik), status PENDING_SYNC/SYNCING/SYNCED/CONFLICT/FAILED, sinkronisasi inkremental dengan `updated_at` + versi, konflik keuangan **tidak** diselesaikan last-write-wins tapi masuk antrean review.

**Cloudflare & biaya**: Static Assets (sekarang) → Workers + D1 untuk data bersama → R2 untuk lampiran → Cron untuk push. Semua masih dalam batas gratis pada skala komunitas, tapi kuota akun dibagi bersama aplikasi lain; verifikasi harga terbaru sebelum produksi.

## 19. Strategi backup, migrasi, rollback

1. **Beku**: salinan `audit/baseline/mushola-pre-community-e7a2101.tar.gz` + commit `e7a2101` di repo sumber.
2. **Migrasi data lokal**: baca `amanah-kas-web-v1` → validasi dengan `core.js` lama → tulis ke IndexedDB dengan `id` yang sama → **jangan** hapus `localStorage` sampai pengguna melihat datanya utuh → tandai `migrated_at`.
3. **Rollback**: selama migrasi, aplikasi tetap bisa membaca `localStorage` (adapter sumber ganda). Bila gagal, hapus IndexedDB dan mulai ulang; tidak ada yang hilang.
4. **Backup file**: format `amanah-web v1` tetap bisa dipulihkan minimal satu versi ke depan.

## 20. Risiko dan mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Data hilang karena pengguna menghapus data browser | Total | Backup otomatis mingguan ke file + pengingat di UI |
| Sinkronisasi ganda (transaksi dobel) | Angka kas salah | `op_id` idempoten di server, unik per operasi |
| Konflik edit bersamaan | Angka kas salah | Antrean review, bukan last-write-wins |
| Uji tidak portabel | Regresi lolos | `package.json` + Chromium dari env |
| CSP terlalu ketat mematikan fitur | Aplikasi rusak di produksi | Uji di preview dulu; `connect-src` didaftarkan saat API baru ditambah |
| Data anak (TPQ) terbocor | Sangat tinggi (hukum/reputasi) | RLS/otorisasi server, ekspor dibatasi, audit log |

## 21. Roadmap bertahap

1. **Sekarang (tanpa sentuh data)**: CSP + header (selesai), `esc` (selesai), `CREDITOS.md`, `package.json` untuk uji.
2. **Fondasi data**: IndexedDB dengan adapter baca `localStorage`, migrasi sekali jalan, uji pulang-pergi.
3. **Autentikasi & peran minimal** (server: Workers + D1), sinkronisasi outbox untuk `transactions`.
4. **Multi-unit**: `organizations`/`units`/`memberships`, UI pemilih unit.
5. **Mesin keuangan lanjutan**: status persetujuan, pembalik, lampiran (R2), audit log.
6. **Waktu ibadah + push** (Cron + Web Push).
7. **Modul lain** (TPQ, madrasah) setelah fondasi stabil.

## 22. Rencana pengujian dan kriteria penerimaan

- Uji unit `core.js` di Node (sudah ada `pruebas/uji-fungsi.mjs`): validasi, periode, total, enkripsi/dekripsi pulang-pergi.
- Uji PWA: setiap aset shell 200 + MIME benar; offline mode memuat dari cache; SW baru terdeteksi.
- Uji migrasi: dataset 1.000 transaksi → migrasi → jumlah dan total identik, `id` utuh.
- Uji header: `curl -I` memastikan CSP aktif di host target **sebelum** dianggap selesai.
- Kriteria penerimaan: tidak ada kehilangan data pada uji migrasi; angka kas sebelum dan sesudah identik sampai rupiah terakhir.

## 23. Keputusan yang perlu pemilik proyek

1. Model induk: satu yayasan dengan banyak unit, atau banyak organisasi mandiri?
2. Apakah data sekarang di perangkat pengguna perlu dimigrasikan otomatis, atau cukup impor manual sekali?
3. Autentikasi: akun email/telepon, atau tautan akses sekali pakai per unit?
4. Apakah kas perlu persetujuan dua orang (bendahara + ketua)?
5. Batas retensi data dan kebijakan hapus akun.
6. Apakah modul waktu ibadah masuk tahap 1 atau menyusul.

## 24. Perbaikan yang sudah diterapkan di proyek «Amanah Community»

Tahap 1 roadmap (perbaikan yang tidak menyentuh data pengguna) sudah dikerjakan di salinan kerja. Repo sumber tidak diubah.

| Butir | Berkas | Perubahan | Bukti |
|---|---|---|---|
| K-03 escaping | `core.js` | `"` → `&quot;` di `esc()` + komentar | uji Node: `esc('a"b<c')` → `a&quot;b&lt;c`, `validate(fresh())` tetap lolos |
| K-04 CSP | `_headers`, `vercel.json` | CSP ketat + `Referrer-Policy: no-referrer` + `X-Frame-Options: DENY` | `pruebas/uji-csp.mjs` → **LULUS**, 0 pelanggaran, 0 error konsol, 5 tab bisa dibuka |
| K-07 sinkron header | `_headers` = `vercel.json` | set header identik di dua jalur deploy | berkas dibandingkan berdampingan |
| Cache shell | `sw.js` | `amanah-kas-shell-v6` → `v7` (karena `core.js` berubah) | grep `sw.js` baris 3; cache lama dihapus di `activate` |
| T-04 lisensi | `CREDITOS.md` | tabel lisensi `vendor/qrcode.js` (MIT) | berkas ada |
| T-01 uji portabel | `pruebas/entorno.mjs`, `package.json`, `.gitignore` | jalur puppeteer/Chromium dari env, `npm install` | `node pruebas/uji-fungsi.mjs` → semua tab + offline OK |

Uji yang dijalankan setelah perubahan: `uji-csp` (LULUS) dan `uji-fungsi` (navigasi, data tersimpan, offline, 0 error konsol) — keduanya di salinan kerja, bukan produksi.

**Belum dikerjakan dan sengaja ditahan** sampai keputusan §23 diambil: autentikasi, multi-unit, D1/Workers API, sinkronisasi, modul waktu ibadah. Semua itu mengubah model data dan tidak bisa ditebak.
