# Bantuan & Masukan — kontrak laporan pengguna

Dokumen ini mengunci janji antara layar «Bantuan & Masukan» di aplikasi,
server (`workers/index.js`), dan panel «Laporan Pengguna» milik staf platform.
Kalau perilaku di bawah berubah, ubah dokumen ini di commit yang sama.

Kode sumber: `src/modules/support/supportReportService.js`,
migrasi: `migrations/0014_support_reports.sql`.

## Jalur pengguna (cukup sesi, tanpa izin tambahan)

| Metode | Jalur | Isi |
| --- | --- | --- |
| `POST` | `/api/reports` | Kirim laporan baru |
| `GET` | `/api/reports` | Daftar laporan **milik akun itu sendiri** |
| `GET` | `/api/reports/:id` | Rincian satu laporan milik sendiri + balasan publik |

Pelapor **belum** punya jalur untuk membalas tiket; percakapan berjalan satu
arah (staf membalas, pelapor membaca di detail laporannya). Menambah
`POST /api/reports/:id/replies` adalah pekerjaan tersendiri, bukan perilaku
yang sudah ada.

Aturan yang tidak boleh dilanggar:

1. **Milik sendiri.** `user_id` selalu diambil dari sesi, tidak pernah dari
   body atau query. Laporan milik orang lain dijawab **404**, bukan 403: 403
   akan membocorkan bahwa laporan itu ada.
2. **Catatan internal tidak pernah keluar.** Balasan `visibility = 'INTERNAL'`
   disaring di SQL setiap query jalur pengguna, bukan disembunyikan di frontend.
3. **Teks biasa.** Isi laporan disimpan apa adanya dan di-escape saat tampil;
   tidak ada HTML yang disimpan ulang atau dieksekusi.
4. **Idempoten.** `client_key` unik per akun: menekan «Coba lagi» mengembalikan
   laporan yang sama dengan `duplicate: true` dan HTTP 200, bukan tiket kedua.
5. **Tanpa lampiran.** Unggahan gambar ditunda sampai aturan privasi dan
   penyimpanan disetujui.
6. **Bukan data organisasi.** `support_reports` tidak membawa `organization_id`
   dan tidak ikut export backup organisasi (`EXPORT_TABLES`).

## Jalur staf (butuh `platform:reports`)

| Metode | Jalur | Isi |
| --- | --- | --- |
| `GET` | `/api/platform/reports` | Daftar semua laporan + filter status/jenis |
| `GET` | `/api/platform/reports/summary` | Jumlah laporan baru (`DITERIMA`) |
| `GET` | `/api/platform/reports/:id` | Rincian + seluruh balasan termasuk internal |
| `POST` | `/api/platform/reports/:id/replies` | Balasan publik atau catatan internal |
| `POST` | `/api/platform/reports/:id/status` | Ubah status |

Peran platform sah **dan** izin `platform:reports` sama-sama wajib. Memegang
`platform:notify` atau `platform:maintenance` saja tidak cukup.

Perpindahan status yang sah (`STATUS_TRANSITIONS`):

```
DITERIMA   -> DIPERIKSA, PERLU_INFO, SELESAI, DITUTUP
DIPERIKSA  -> PERLU_INFO, SELESAI, DITUTUP
PERLU_INFO -> DIPERIKSA, SELESAI, DITUTUP
SELESAI    -> (akhir)
DITUTUP    -> (akhir)
```

Tidak ada perpindahan kembali ke `DITERIMA`: itu mencegah laporan yang sudah
ditangani «disembunyikan» dengan mengembalikannya ke antrean baru.

## Nomor laporan

Format `AC-<tahun>-<nnnn>`, contoh `AC-2026-0001`.

- Urutan dihitung **per tahun dan global untuk seluruh tabel**, bukan per akun.
  Kolom `report_no` `UNIQUE`; menghitung dari jumlah laporan satu akun membuat
  akun kedua selalu meminta nomor yang sudah dipakai (pernah jadi 500).
- Tahun baru selalu mulai dari `0001`, walau tahun lalu ada laporan.
- Kiriman bersamaan bisa bertabrakan. Layanan mengulang **`REPORT_NO_ATTEMPTS`
  (5) kali**; kalau semuanya gagal, jawabannya **409** dengan pesan «sedang
  ramai, coba lagi», bukan 500 «kesalahan tak terduga».

## Kode jawaban yang dipakai

| Kode | Arti di layar |
| --- | --- |
| 200 / 201 | Tersimpan (200 = kiriman ulang idempoten) |
| 400 | Isian tidak sah, body bukan JSON, atau perpindahan status terlarang |
| 401 | Belum masuk |
| 403 | Tidak berwenang (staf tanpa `platform:reports`) |
| 404 | Laporan tidak ada **atau** milik akun lain |
| 409 | Nomor bentrok terus-menerus: coba lagi sebentar |
| 429 | Batas kiriman per jam per akun tercapai |
| 500 | Galat tak terduga; sertakan `eventId` saat melapor |

Batas kiriman: `REPORT_RATE_LIMIT_PER_HOUR` (10) laporan per jam **per akun**,
bukan per IP, karena satu kantor memakai satu IP bersama.

## Kontak pelapor (opsional)

Migrasi `0018_support_contact.sql` menambah dua kolom: `contact_phone` dan
`contact_email`. Keduanya **boleh kosong** dan hanya diisi kalau pelapor ingin
dihubungi. Staf membalas lewat tanggapan di aplikasi; kontak adalah jalur
tambahan, bukan pengganti.

| Isian | Diterima | Ditolak (400) |
| --- | --- | --- |
| `contactPhone` | `+6281234567890`, `+62 812-3456-7890`, `006281234567890`, `(+62) 812.3456.7890` | `081234567890` (tanpa kode negara), `telepon saya`, `+0123456` |
| `contactEmail` | `nama@contoh.com` (huruf besar/kecil dipertahankan) | `bukan-email`, `a@b`, lebih dari 254 karakter |

- **E.164 di server, bukan di layar.** `normalizePhoneE164()` membuang spasi,
  titik, tanda hubung, dan tanda kurung; awalan `00` menjadi `+`. Nomor yang
  tidak berawalan kode negara **ditolak dengan 400**, tidak ditebak: menebak
  kode negara bisa menyimpan nomor orang lain.
- **Privat.** `toPublic()` — jalur pelapor — tidak pernah memilih kedua kolom,
  jadi pelapor tidak melihat kontaknya sendiri lewat API, apalagi kontak orang
  lain. Hanya `getForStaff()` (izin `platform:reports`) yang mengembalikannya
  sebagai `report.contact = { email, phone, whatsappUrl }`.
- **`whatsappUrl` lahir dari validasi, bukan dari teks mentah.** Nilainya
  `null` bila nomor tidak sah, sehingga layar menampilkan nomor sebagai teks
  biasa tanpa tautan. Nomor yang sudah E.164 dirakit menjadi
  `https://wa.me/<digit tanpa +>`; tidak ada URL yang diambil dari isian.
  Tautan email memakai `mailto:` dengan subjek nomor tiket
  (`AC-2026-0007`) supaya staf yang membalas tidak kehilangan konteks.
- **Tidak ikut ke mana-mana.** Kontak tidak masuk notifikasi push, tidak masuk
  `techContext`, dan tidak ikut export backup (`support_reports` memang tidak
  ada di `EXPORT_TABLES`). Tidak ada indeks pada kedua kolom: tidak ada
  pencarian berdasarkan nomor, dan indeks hanya akan menambah salinan data
  pribadi tanpa manfaat.
