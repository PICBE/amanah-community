# Pendaftaran Exa for Startups — berkas kerja

Halaman: <https://exa.ai/startups> → tombol **Apply for credits** (formulir ada di `#apply`, di halaman yang sama).
Syarat halaman: *Startups from pre-seed through Series A that are building with AI and are new to Exa's paid plans.*

> **Status berkas ini:** draf isian, **belum dikirim**. Hefesto tidak bisa mengirim formulirnya: pendaftaran butuh
> akun Exa yang login, persetujuan Startup Program Terms atas nama perusahaan, dan tanda tangan Anda sendiri.
> Formulirnya punya kolom **"Exa account"** yang dicek otomatis ("Checking your Exa account…"), jadi akun Exa harus dibuat dulu.

---

## ⚠️ Periksa jujur sebelum mengirim

Formulir ini menyaring lewat pemeriksaan otomatis. Beberapa jawaban **tidak boleh** diisi asal:

| Hal | Kenyataan proyek per hari ini | Konsekuensi |
|---|---|---|
| "What are you building with Exa?" | Kode proyek **belum memakai Exa sama sekali** (tidak ada `EXA_API_KEY`, tidak ada panggilan ke API Exa di `workers/`, `src/`, atau `public/`). | Jangan tulis "we already use Exa in production". Tulis rencana pemakaian yang spesifik, atau pakai Exa dulu beberapa jam lalu daftar. |
| Company website | `https://amanah-community.com/` terdaftar sebagai domain resmi, tetapi **belum menunjuk ke aplikasi ini** (lihat `docs/deployment/domain-plan.md`). Halaman statis sudah siap di `site/` (satu halaman, empat bahasa) dan **belum dideploy** — rencana deploy ada di `docs/deployment/landing-page.md`. `app.amanah-community.com` masih rencana. | Kalau situsnya kosong, pemeriksaan otomatis bisa gagal. Pilihan jujur: deploy `site/` dulu (satu langkah `wrangler deploy`, keputusan pemilik), atau pakai URL repositori. |
| Tahap pendanaan | Proyek tahap awal, belum ada pendanaan. | Pilih **Bootstrapped — Or not raised yet**. Jangan mengaku punya investor. |
| Status produk | Fondasi Sprint 1–5, **belum ada deployment produksi dan belum ada pengguna aktif terverifikasi**. | Jangan menulis "dipakai N masjid". |

Kalau salah satu baris di atas berubah, perbarui dulu `docs/identitas-proyek.md` dan `README.md`, baru perbarui draf ini.

---

## 1. How are you backed? (pilih satu)

**Bootstrapped / not raised yet** — sesuai keadaan sebenarnya.

Kosongkan *partner code* (tidak ada akselerator/inkubator/investor yang menaungi proyek). Kolom itu hanya untuk kode dari mitra Exa.

## 2. About you

| Kolom | Isi |
|---|---|
| Name | *(nama lengkap Anda — pemohon bertindak atas nama perusahaan)* |
| Exa account | *(email akun Exa Anda; harus sudah terdaftar sebelum mengirim)* |
| Company name | `Amanah Community` |
| Company website | `https://amanah-community.com/` — **hanya bila domain sudah menyajikan sesuatu**; kalau belum, pakai `https://github.com/PICBE/amanah-community` |
| Partner code | *(kosongkan)* |

## 3. What are you building with Exa? (draf jawaban — bahasa Inggris, ±120 kata)

> Amanah Community is a multi-institution PWA for Indonesian mosques, prayer rooms, Qur'an schools and
> Islamic boarding schools. One account can be a board member of several units with separate roles per
> unit; the stack is Cloudflare Workers + D1, plain HTML/CSS/JS, open source under MIT.
>
> We want to use Exa to make the platform's public information layer accurate and current instead of
> hand-maintained. Two concrete uses: (1) **Search + Contents** to let an institution cite rulings,
> programmes and schedules from trusted Indonesian Islamic sources with real URLs and clean extracted
> text, instead of pasted links that rot; (2) **Websets/Monitors** to collect and keep our directory of
> registered institutions, training providers and partner organisations fresh, so verification of a new
> unit stops depending on a human googling it.
>
> The project is pre-seed and pre-launch: no production deployment yet, no paying users. Exa credits
> would cover evaluation and the first pilot with a small number of institutions.

Kalau Anda lebih suka versi pendek, ambil paragraf pertama + satu kalimat terakhir; jangan hapus bagian
"pre-seed and pre-launch", karena itu yang menjaga jawaban tetap benar.

---

## 4. Langkah mengirim (manual, ±5 menit)

1. Buka <https://exa.ai/startups>, klik **Apply for credits**.
2. Kalau belum punya akun Exa: daftar di dashboard Exa dulu, lalu kembali ke halaman ini (kolom *Exa account* akan terverifikasi otomatis).
3. Pilih opsi pendanaan, isi kolom sesuai tabel di atas dan tempel draf bagian 3.
4. Centang **Startup Program Terms** + **Exa Terms of Service** — hanya jika Anda memang berwenang mewakili perusahaan.
5. Klik **Apply for credits**. Sebagian besar lamaran diperiksa otomatis dalam beberapa menit; sisanya ditinjau manusia.

## 5. Menyimpan bukti

Setelah terkirim, catat tanggal, email akun Exa, dan status persetujuan di baris baru berkas ini
(atau di `MEMORIA.md`), supaya tidak mengulang pendaftaran: aturan Exa adalah **satu rencana per perusahaan**.

---

## Catatan teknis untuk nanti (kalau kredit disetujui)

Kredensial Exa **tidak** boleh masuk repositori. Di Cloudflare, simpan sebagai secret:

```bash
npx wrangler secret put EXA_API_KEY
```

dan baca lewat `env.EXA_API_KEY` di `workers/index.js`. Tambahkan nilainya ke `.dev.vars` (yang sudah
di-gitignore) untuk pengembangan lokal, dan pastikan tidak pernah masuk ke `public/`.
