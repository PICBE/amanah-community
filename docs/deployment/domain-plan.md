# Rencana domain dan subdomain (tanpa deployment)

Dokumen ini **rencana**, bukan laporan penerapan. Tidak ada DNS, custom domain, route produksi, atau akun Cloudflare yang diubah saat dokumen ini ditulis. Semua langkah di bawah menunggu persetujuan pemilik.

Tanggal verifikasi: 2026-12-18.

## 1. Status domain: bukti, bukan asumsi

Diperiksa dengan permintaan HTTP langsung dan resolusi DNS dari mesin pengembangan.

| Alamat | Hasil | Tafsir |
|---|---|---|
| `https://amanah-community.com/` | `curl` gagal: `Could not resolve host`; `getent hosts` tidak menemukan record | **Apex belum punya record A/AAAA.** Tidak ada apa pun yang dapat dibuka. |
| `https://www.amanah-community.com/` | `HTTP 525` | Record ada dan di-proxy Cloudflare, tetapi jabat tangan TLS ke origin gagal (origin belum siap / sertifikat origin tidak valid). Belum ada situs. |
| `https://app.amanah-community.com/` | `HTTP 530` | Record ada dan di-proxy Cloudflare, tetapi hostname origin tidak dapat di-resolve. Belum ada aplikasi. |
| `https://amanah-community.com/manifest.webmanifest` | gagal resolve | Tidak ada apa pun tersaji. |

Kesimpulan yang boleh diklaim: **domain resmi sudah ditetapkan dan dikelola melalui Cloudflare, tetapi belum menyajikan situs maupun aplikasi.**

Yang **tidak** boleh disimpulkan:

- Respons HTTP 525/530 **bukan** bukti kepemilikan domain. Itu hanya menunjukkan ada record DNS yang di-proxy di depan origin yang belum berfungsi.
- Keberhasilan resolve DNS **bukan** bukti kepemilikan.
- Kepemilikan hanya terbukti lewat akses ke akun Cloudflare tempat zona berada, atau lewat verifikasi yang disediakan registrar.

Karena itu, di seluruh dokumentasi dan materi pendaftaran, subdomain aplikasi ditulis dengan penanda **"direncanakan"** atau **"belum tersedia"**. Tidak ada tombol "Buka aplikasi" yang mengarah ke `app.amanah-community.com` sampai ada deployment yang benar-benar menyajikan aset PWA.

## 2. Pemisahan situs pengenalan dan aplikasi

| Peran | Alamat | Isi | Status |
|---|---|---|---|
| Situs pengenalan | `amanah-community.com` | Halaman statis: apa itu Amanah Community, tangkapan layar, tautan repositori, status pengembangan, kebijakan privasi | belum dibuat |
| Aplikasi PWA | `app.amanah-community.com` | Seluruh isi `public/` saat ini: `index.html`, `src/`, `sw.js`, `manifest.webmanifest`, `/api/*` |
| API | same-origin pada `app.amanah-community.com/api/*` | `workers/index.js` | belum diterapkan |
| Panel developer | di dalam aplikasi yang sama | Route `/api/*` dengan peran `PLATFORM_AUDITOR` diperiksa **di sisi server** | sudah ada di kode |

**Panel developer tidak perlu aplikasi terpisah.** Otorisasi platform saat ini sudah server-side: `workers/index.js` memanggil `validateSession` lalu memeriksa peran pada setiap endpoint platform. Memisahkan panel ke hostname lain justru akan menambah kebutuhan CORS dan permukaan serangan tanpa manfaat pada tahap ini. Yang perlu dipastikan hanya bahwa endpoint panel tidak dapat diakses dengan peran unit biasa — dan itu sudah tercakup tes otorisasi.

Situs pengenalan sebaiknya **tidak** memakai Worker/D1 yang sama. Cukup aset statis (Cloudflare Pages atau Worker assets terpisah). Alasannya: situs pemasaran tidak butuh basis data, dan memisahkannya membuat kegagalan pada situs tidak menyentuh aplikasi.

## 3. Konfigurasi domain untuk deployment saat ini

Bentuk deployment proyek: **satu Worker** (`wrangler.jsonc`, `name: "amanah-community"`) yang menyajikan aset statis dari `./public` melalui binding `ASSETS` sekaligus menangani `/api/*` di `workers/index.js`. Karena aplikasi dan API satu Worker, satu hostname sudah cukup untuk keduanya.

`wrangler.jsonc` saat ini **tidak** memuat bagian `routes` atau `workers_dev`. Langkah yang diperlukan (belum dijalankan):

```jsonc
{
  "name": "amanah-community",
  "routes": [
    { "pattern": "app.amanah-community.com", "custom_domain": true }
  ]
}
```

Catatan penting:

- `custom_domain: true` membuat Cloudflare mengelola record DNS dan sertifikat untuk hostname itu. Record `app` yang sekarang menghasilkan 530 akan digantikan oleh record yang benar. Ini **mengubah DNS** dan karenanya berada di luar lingkup dokumen ini.
- Worker tetap menyajikan di `amanah-community.workers.dev` kecuali `workers_dev: false` disetel. Alamat itu adalah alamat uji, bukan alamat resmi, dan tidak boleh dipromosikan di README atau materi pendaftaran.
- Migrasi D1 harus dijalankan pada basis data remote **sebelum** trafik masuk: `npx wrangler d1/migrations apply amanah-community-d1 --remote`.

## 4. Origin API: same-origin diutamakan

Aplikasi memanggil `/api/*` dengan path relatif (terlihat di `public/src/app.js`). Ini **sudah** same-origin, dan itu pilihan yang benar di sini:

1. **CSP tidak perlu dilonggarkan.** Kebijakan yang dipasang `workers/index.js` adalah `default-src 'self'; connect-src 'self'`. Selama API berada di origin yang sama dengan halaman, tidak ada perubahan CSP. Kalau API diletakkan di hostname terpisah (mis. `api.amanah-community.com`), `connect-src` harus menyebut host itu, dan setiap pekerjaan berikutnya harus ingat memperbaruinya.
2. **Tanpa CORS.** `handleApiRequest` tidak memasang header `Access-Control-Allow-Origin`; ia hanya menjawab `OPTIONS` dengan 204. Itu cukup karena tidak ada permintaan lintas origin. Memisahkan API akan memaksa konfigurasi CORS yang harus dibatasi ke satu origin persis — satu kesalahan kecil di sana membuka API ke situs lain.
3. **Token ikut aturan origin.** Selama same-origin, tidak ada kredensial yang menyeberang batas situs.
4. **Biaya dan kompleksitas.** Satu Worker, satu basis data, satu set variabel lingkungan.

Jadi: **API tetap same-origin pada `app.amanah-community.com`.** Pemisahan API ke hostname sendiri baru dipertimbangkan bila ada kebutuhan nyata (mis. aplikasi mobile native yang butuh endpoint independen), dan itu pekerjaan tersendiri.

## 5. HTTPS, CSP, allowed origins, dan redirect

**HTTPS.** Cloudflare menyediakan sertifikat edge untuk hostname yang di-proxy. Origin di balik Worker tidak perlu sertifikat sendiri karena Worker bukan server tradisional. Karena itu, setelah `custom_domain` dipasang, status 525/530 seharusnya hilang tanpa konfigurasi sertifikat manual. **Jangan** mengaktifkan "Full (strict)" ke origin yang tidak ada — Worker tidak punya origin seperti itu.

**Redirect.** Yang diperlukan setelah aplikasi hidup:

| Dari | Ke | Alasan |
|---|---|---|
| `http://app.amanah-community.com/*` | `https://app.amanah-community.com/*` | Paksa HTTPS (bisa lewat setting Cloudflare "Always Use HTTPS") |
| `amanah-community.workers.dev` | `https://app.amanah-community.com` | Cegah dua origin hidup bersamaan; origin ganda memecah `localStorage`, cache, dan subscription push |
| `www.amanah-community.com` | `https://amanah-community.com` | Satu hostname kanonik untuk situs pengenalan |

Redirect `workers.dev` lebih baik diselesaikan dengan `workers_dev: false` daripada dengan aturan redirect di Worker, supaya alamat uji tidak lagi menjawab sama sekali.

**Header keamanan.** Sudah dipasang di `workers/index.js` untuk setiap respons aset: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`. Berkas `public/_headers` memuat catatan bahwa Cloudflare Workers Static Assets tidak membacanya — itu benar, dan header dari Worker yang berlaku. Tidak ada perubahan yang dibutuhkan untuk pindah hostname, karena semua nilai berbasis `'self'`.

**Allowed origins.** Tidak ada daftar origin yang perlu diisi selama API same-origin. Yang harus dipastikan saat deployment: `VAPID_SUBJECT` (dipakai `src/modules/notifications/webpush.js`) diisi alamat resmi, mis. `mailto:admin@amanah-community.com` atau `https://amanah-community.com`. Nilai itu ikut menentukan identitas pengirim push; kalau diisi alamat uji, penerima melihat pengirim yang salah dan sebagian layanan push menolaknya.

## 6. Scope Service Worker

`public/src/app.js` mendaftarkan `navigator.serviceWorker.register('/sw.js')` tanpa opsi `scope`, jadi scope-nya adalah direktori skrip: `/`. Di dalam `public/sw.js`, handler `fetch` sudah membatasi diri pada `url.origin === self.location.origin` dan membiarkan `/api/*` lewat tanpa cache.

Konsekuensi yang menguntungkan: **karena aplikasi berada pada hostname sendiri (`app.amanah-community.com`), service worker tidak dapat mengendalikan `amanah-community.com`.** Origin adalah batas keras untuk service worker; tidak ada konfigurasi tambahan yang diperlukan untuk memisahkan keduanya.

Yang harus **dihindari**:

- Menaruh aplikasi di path pada domain utama (mis. `amanah-community.com/app/`) lalu mendaftarkan scope `/`. Scope itu akan membuat service worker ikut menangani navigasi situs pengenalan, dan situs pemasaran bisa tersaji dari cache aplikasi — termasuk halaman lama atau halaman galat.
- Kalau suatu saat aplikasi memang harus berada di path, `register('/app/sw.js', { scope: '/app/' })` wajib dipakai dan `manifest.webmanifest` harus menyesuaikan `scope`.

Karena rencananya hostname terpisah, **tidak ada perubahan kode yang dibutuhkan untuk scope.** Ini satu alasan kuat memilih subdomain daripada path.

## 7. Manifest dan identitas PWA

Isi `public/manifest.webmanifest` saat ini:

| Kunci | Nilai sekarang | Catatan untuk subdomain |
|---|---|---|
| `name` | Amanah Community | tetap |
| `short_name` | Amanah | tetap |
| `start_url` | `/` | benar untuk root hostname aplikasi; jangan diubah menjadi absolut ke domain utama |
| `display` | `standalone` | tetap |
| `background_color` / `theme_color` | `#155e45` | tetap |
| `icons` | `/icons/icon-192.png`, `/icons/icon-512.png` | path absolut terhadap origin aplikasi; benar |

`start_url` dan `icons` sebaiknya **tetap relatif-root**. Nilai absolut yang menyebut `https://app.amanah-community.com/` akan mengunci manifest ke satu hostname dan merusak pengujian lokal di `http://127.0.0.1:8787`. Manifest yang sama dapat dipakai di lokal maupun produksi karena semuanya relatif terhadap origin.

Yang perlu ditambahkan sebelum publikasi resmi (belum ada sekarang): `scope` eksplisit `"/"`, `id` (identitas PWA yang stabil), `lang` dan `dir` mengikuti bahasa aktif, serta ikon `purpose: "maskable"`. `id` penting: kalau PWA dipasang dari alamat uji lalu nanti dari subdomain resmi tanpa `id` yang sama, peramban menganggapnya dua aplikasi berbeda.

## 8. Dampak pergantian origin

Ini bagian yang paling sering menimbulkan kejutan. Semua hal berikut **terikat pada origin**. Pindah dari `http://127.0.0.1:8787`, dari `*.workers.dev`, atau dari alamat uji mana pun ke `https://app.amanah-community.com` berarti mulai dari keadaan kosong pada semua butir di bawah. Tidak ada yang berpindah otomatis, dan **tidak ada migrasi lintas origin yang direncanakan** dalam pekerjaan ini.

| Hal | Terikat origin? | Yang terjadi saat pindah |
|---|---|---|
| `localStorage` (`amanah_token`, `amanah_lang`) | ya | Kosong di origin baru. Pengguna harus login ulang dan memilih bahasa lagi. |
| `sessionStorage` | ya | Kosong. |
| IndexedDB | ya | Kosong. Skema menyebut rencana outbox sinkronisasi; bila nanti dipakai, data lokal lama tidak ikut. |
| Cache Storage (dari `public/sw.js`) | ya | Kosong. Service worker mendaftar ulang dan mengisi cache shell dari awal. |
| Registrasi Service Worker | ya | Perlu pendaftaran baru di origin baru. |
| Izin notifikasi | ya | Harus diminta ulang; pengguna akan melihat dialog izin sekali lagi. Izin di origin lama tidak berlaku. |
| Subscription push (`pushManager.subscribe`) | ya | Subscription lama terikat `endpoint` milik origin lama; ia **tidak** dapat dipakai dari origin baru. Pengguna perlu berlangganan ulang, dan subscription lama di basis data perlu dibersihkan. |
| Sesi di server (`user_sessions`) | tidak | Sesi tersimpan di D1 berdasarkan `token_hash`; yang hilang hanyalah token di sisi klien. Baris lama akan kedaluwarsa sendiri (`SESSION_TTL_DAYS = 30`) atau dicabut. |
| Cookie | ya | Tidak dipakai sekarang (Bearer token), jadi tidak ada yang hilang — tetapi ini berubah bila usulan cookie di `docs/security/sesi-dan-token.md` dijalankan. |
| HTTPS/secure context | — | `127.0.0.1` dianggap secure context oleh peramban, jadi pengembangan lokal tetap dapat memakai service worker dan notifikasi. Origin uji lain tanpa HTTPS tidak. |

**Kesimpulan operasional.** Pindah origin = pengguna login ulang, memilih bahasa lagi, mengunduh ulang cache, dan berlangganan ulang notifikasi. Itu dapat diterima untuk aplikasi yang belum memiliki pengguna produksi — dan saat ini memang belum ada. Karena itu, **jangan menerapkan aplikasi pada alamat uji yang akan dipakai orang sungguhan sebelum hostname resmi siap**, agar tidak ada data yang harus dimigrasikan.

**Yang dilarang tanpa rancangan khusus.** Menyalin isi `localStorage`, IndexedDB, atau Cache Storage dari satu origin ke origin lain. Secara teknis tidak mungkin dilakukan oleh halaman lain (sandbox origin), dan upaya menembusnya lewat iframe atau penyedia pihak ketiga akan merusak jaminan keamanan peramban. Kalau suatu hari migrasi benar-benar dibutuhkan, rancangannya harus eksplisit: ekspor dari server lewat akun yang sudah login, bukan penyalinan penyimpanan peramban.

## 9. Urutan penerapan yang diusulkan

Semua langkah di bawah **belum dijalankan** dan memerlukan persetujuan pemilik.

1. Publikasikan repositori (lisensi MIT sudah terpasang sejak 2026-12-18; yang tersisa adalah mengubah visibilitas repo).
2. Siapkan situs pengenalan statis terpisah; hubungkan ke `amanah-community.com` dan `www`.
3. Setel `VAPID_SUBJECT` dan rahasia lain untuk lingkungan produksi.
4. Jalankan migrasi D1 ke basis data remote.
5. Tambahkan `routes` di `wrangler.jsonc`, setel `workers_dev: false`, deploy.
6. Verifikasi: `/` menyajikan `index.html`, `/api/auth/me` menjawab JSON tanpa token, `sw.js` terdaftar dengan scope `/`, manifest terbaca, header CSP terpasang.
7. Setelah itu — dan hanya setelah itu — perbarui README, deskripsi repositori, dan materi pendaftaran untuk menyebut aplikasi "tersedia di".

Sampai langkah 6 selesai, semua dokumen harus tetap menyebut subdomain aplikasi sebagai rencana.
