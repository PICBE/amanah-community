# Rencana deploy landing page ke amanah-community.com

**Status: RENCANA. Belum ada deploy, belum ada perubahan DNS, belum ada secret.**
Berkas ini menjelaskan cara menerbitkan `site/` sebagai halaman statis untuk domain resmi.
Semua langkah di bawah adalah tindakan **pemilik**; tidak satu pun dijalankan dari repositori ini.

Halaman sudah berada di branch `main` (commit `fa33bb8`, hasil cherry-pick dari `2e8c15b`) dan sudah
di-push ke `origin/main`. Jadi yang tersisa hanyalah keputusan dan tindakan pemilik di bagian 3.

Berkas halaman: [`site/index.html`](../../site/index.html) + [`site/styles.css`](../../site/styles.css) + [`site/logo.svg`](../../site/logo.svg).

---

## 1. Apa yang ada di `site/`

| Berkas | Isi |
|---|---|
| `site/index.html` | Satu halaman, empat bahasa sebagai bagian berurutan dengan jangkar `#id`, `#en`, `#ar`, `#zh-hans` (Arab memakai `dir="rtl"`). Tautan ke repositori, penanda "aplikasi segera hadir", kontak resmi lewat GitHub. |
| `site/styles.css` | Satu berkas CSS. Variabel warna, mode gelap lewat `prefers-color-scheme`, tata letak responsif. |
| `site/logo.svg` | Logo "AC" sebagai SVG: huruf digambar dengan garis (`stroke`), bukan teks, jadi bentuknya sama di semua mesin tanpa mengunduh font. Satu-satunya berkas gambar di halaman. |

Batasan yang dipegang (dan harus tetap dipegang kalau halaman diubah):

- **Tanpa JavaScript.** Tidak ada `<script>`, tidak ada panggilan API, tidak ada Service Worker. Halaman tidak bisa menyentuh sesi pengguna karena tidak ada kode yang berjalan.
- **Tanpa pihak ketiga.** Tidak ada font eksternal, CDN, analitik, piksel, atau iframe. CSS dan logo ada di berkas yang sama sekali lokal, jadi semua permintaan saat halaman dibuka tetap berada di domain sendiri (lihat CSP `img-src 'self'` di bagian 4).
- **Tanpa klaim yang belum benar.** Halaman menyebut aplikasi **belum tersedia** dan tidak menjanjikan tanggal rilis. Fitur yang disebut hanya yang sudah ada di repo (pendaftaran akun, peran per lembaga, Bantuan & Masukan, panel staf platform).
- **Tanpa data pribadi.** Tidak ada alamat surel, nomor telepon, atau nama orang. Kontak resmi = tautan GitHub (issues dan private vulnerability reporting).

Kalau nanti ada yang ingin menambah analitik atau formulir pendaftaran minat, itu perubahan kebijakan (menyentuh privasi pengunjung) dan harus lewat dokumen keputusan tersendiri, bukan tambahan kecil.

---

## 2. Pilihan host: Cloudflare Pages vs Workers Static Assets

Keduanya ada di akun Cloudflare yang sama dengan Worker aplikasi. Rekomendasi: **Workers Static Assets**, dengan alasan teknis di tabel.

| Hal | Workers Static Assets | Cloudflare Pages |
|---|---|---|
| Cara pasang | Satu `wrangler.jsonc` tambahan (`name`, `assets.directory: "./site"`, `routes`) lalu `wrangler deploy` | Proyek Pages baru, build command kosong, output `site/` |
| Domain apex (`amanah-community.com`) | Didukung lewat `routes` dengan custom domain | Didukung lewat custom domain |
| Konfigurasi | Sama-sama berbasis `wrangler`; satu alat, satu tempat | Alat kedua di samping Worker yang sudah ada |
| Kecocokan dengan repo ini | Repo sudah memakai `wrangler` dan `wrangler.jsonc` untuk Worker | Perlu impor repo terpisah di dasbor |
| Risiko | Sedikit: nama Worker baru harus tidak bentrok dengan Worker API | Sedikit: proyek Pages bisa salah terhubung ke Worker yang sama |

**Rekomendasi: Workers Static Assets.** Alasannya bukan karena lebih canggih, tetapi karena repo ini
sudah 100% `wrangler`-berbasis: menambah satu blok konfigurasi lebih mudah ditinjau daripada
menambah satu sistem deploy kedua. Pages tetap sah sebagai alternatif bila pemilik lebih suka
dasbor (riwayat deploy, rollback sekali klik, preview per PR).

**Yang harus diputuskan pemilik:** pakai Workers Static Assets (rekomendasi) atau Pages.

---

## 3. Langkah deploy (belum dijalankan)

Angka-angka di bawah berlaku untuk pilihan Workers Static Assets. Tidak ada yang perlu dijalankan sekarang.

1. **Pastikan `site/` bersih** — tidak ada berkas draf, tidak ada `.DS_Store`, tidak ada nilai rahasia:
   ```bash
   ls -la site/
   grep -rniE "api[_-]?key|secret|token|password|@[a-z0-9.-]+\.[a-z]{2,}" site/
   ```
   Hasil yang diharapkan: perintah `grep` tidak menemukan apa pun.
2. **Pratinjau lokal** (opsional, tanpa deploy): buka `site/index.html` langsung di peramban, atau
   `npx wrangler dev` dengan konfigurasi aset sementara. Tidak perlu server untuk memeriksa tata letak.
3. **Siapkan konfigurasi** di berkas terpisah `wrangler.site.jsonc` (jangan dicampur ke `wrangler.jsonc`
   milik Worker API supaya dua jalur deploy tidak saling menimpa):
   ```jsonc
   {
     "name": "amanah-community-site",
     "compatibility_date": "<tanggal yang sama dengan Worker API>",
     "assets": { "directory": "./site" },
     "routes": [{ "pattern": "amanah-community.com", "custom_domain": true }]
   }
   ```
   **Catatan penting:** `routes` dengan `custom_domain: true` akan **mengubah DNS/atribusi domain**.
   Karena itu langkah ini dan langkah 5 termasuk tindakan pemilik, bukan tindakan agen.
4. **Uji dulu di subdomain sementara** (`site.amanah-community.com` atau `*.workers.dev`) untuk memastikan
   halaman tampil benar sebelum menyentuh apex.
5. **Deploy**: `npx wrangler deploy --config wrangler.site.jsonc` — setelah pemilik setuju.
6. **Periksa setelah deploy**: `curl -I https://amanah-community.com/` (harus 200, `content-type: text/html`),
   lalu buka di peramban ponsel dan desktop.
7. **Perbarui dokumen**: `docs/deployment/domain-plan.md`, `docs/identitas-proyek.md` (status domain berubah
   dari "belum menyajikan apa pun" menjadi "menyajikan landing page"), dan `README.md`.

---

## 4. Header dan cache yang disarankan

Halaman ini statis dan jarang berubah, jadi cache panjang aman — dengan satu pengecualian: `index.html`
sebaiknya tetap divalidasi ulang supaya perubahan teks tidak tertahan di peramban.

| Path | `Cache-Control` |
|---|---|
| `/` dan `/index.html` | `public, max-age=0, must-revalidate` |
| `/styles.css` | `public, max-age=3600` (atau hash di nama berkas → `max-age=31536000, immutable`) |
| `/logo.svg` | `public, max-age=86400` (ikon jarang berubah; aman dipanjang bila namanya diberi hash) |
| selain itu | `public, max-age=86400` |

Header tambahan yang disarankan (tidak wajib, tidak sensitif):

```
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

CSP di atas **tanpa** `script-src` karena halaman memang tidak memuat skrip. Ini juga berlaku sebagai
pengaman: kalau suatu saat ada yang menempelkan skrip pihak ketiga ke halaman, CSP akan memblokirnya.

---

## 5. Hubungan dengan aplikasi (subdomain)

- `amanah-community.com` → landing page statis (dokumen ini).
- `app.amanah-community.com` → aplikasi (Worker + aset `public/`). **Masih rencana**; lihat
  [`domain-plan.md`](domain-plan.md). Landing page **tidak** menautkan ke alamat ini sebagai tautan aktif,
  hanya menyebutnya sebagai rencana — sesuai aturan di `docs/identitas-proyek.md`.
- Keduanya domain yang sama di akun Cloudflare yang sama, tetapi Worker dan aset statis **berbeda**
  (`amanah-community-site` vs Worker API). Jangan arahkan apex ke Worker API: rute API tidak dimaksudkan
  untuk pengunjung biasa.

---

## 6. Rollback

Karena hanya dua berkas statis: kalau hasil deploy salah, deploy ulang commit sebelumnya
(`git checkout <hash-lama> -- site/` lalu deploy lagi), atau hapus rute `amanah-community.com` dari
`wrangler.site.jsonc` dan deploy — domain kembali ke keadaan sebelumnya. Tidak ada basis data yang
tersentuh, tidak ada migrasi, tidak ada data pengguna.

---

## 7. Yang belum diputuskan pemilik

1. **Host:** Workers Static Assets (rekomendasi) atau Cloudflare Pages?
2. **Kapan** apex `amanah-community.com` diarahkan ke landing page — sekarang, atau menunggu aplikasi siap?
3. **Halaman tambahan** yang nanti diperlukan (kebijakan privasi, syarat layanan, dokumentasi publik)?
   Halaman-halaman itu harus dibuat sebelum aplikasi dipakai publik; tidak dibuat sekarang karena
   isinya bergantung pada keputusan hukum pemilik.
4. **Bahasa utama `lang` di `<html>`** saat ini `id`. Kalau pengunjung terbanyak bukan berbahasa Indonesia,
   itu bisa diubah — tetapi tidak mengubah apa pun secara teknis.

Tidak ada deploy, DNS, atau secret yang dijalankan untuk menyiapkan dokumen ini.
