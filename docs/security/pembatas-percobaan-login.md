# Pembatas percobaan login

Berkas terkait: `migrations/0015_login_attempts.sql`, `src/modules/auth/loginAttemptService.js`,
`src/modules/auth/authService.js`, `workers/index.js`, `public/src/app.js`.

## Masalah yang diselesaikan

Sebelum ini, `POST /api/auth/login` menerima percobaan sebanyak apa pun. Kata sandi
diverifikasi dengan PBKDF2 600.000 iterasi, jadi setiap percobaan memang mahal bagi
penyerang — tetapi tanpa batas, tebakan berulang tetap mungkin, dan satu IP bisa
menyemprot banyak akun sekaligus. Pembatas ini **memperlambat**, bukan mengunci.

## Aturan

| Hal | Nilai |
| --- | --- |
| Batas percobaan gagal per jendela | `LOGIN_MAX_ATTEMPTS` (bawaan **5**) |
| Panjang jendela | `LOGIN_WINDOW_MINUTES` (bawaan **15**, batas atas 1440) |
| Jeda pertama | sepanjang satu jendela (15 menit) |
| Jeda berikutnya | berlipat dua: 15 → 30 → 60 menit, **dibatasi 1 jam** |
| Reset | login berhasil menghapus penghitung dan menurunkan tingkat jeda |
| Jawaban saat ditahan | HTTP **429**, header `Retry-After`, body berisi `retryAfterSeconds` |
| Retensi baris | `LOGIN_ATTEMPT_RETENTION_HOURS` (bawaan **24**, batas atas 168 jam) |

Nilai env yang tidak masuk akal (kosong, `abc`, `0`, negatif, `NaN`, `Infinity`)
jatuh ke nilai bawaan; lihat `resolveLoginMaxAttempts()`, `resolveLoginWindowMinutes()`,
dan `resolveLoginRetentionHours()`.

Retensi dipakai **saat baris dibuat**, dengan rumus yang diambil dari ujung paling
akhir antara jeda dan jendela:

```
expires_at = max(blocked_until, window_started_at + jendela) + retensi
```

Karena retensi tidak pernah nol (nilai 0, negatif, atau pecahan di bawah 1 jam jatuh
ke bawaan), **`expires_at` tidak mungkin lebih kecil daripada `blocked_until`**. Jeda
yang masih berlaku selalu hidup lebih lama daripada barisnya, jadi `cleanup()` tidak
dapat mengosongkan jeda lebih awal. Batas bawah retensi yang jelas adalah **1 jam**
(`resolvePositiveInt()`, `Math.floor`, minimum 1), batas atasnya 168 jam.

Retensi juga dipakai saat baris ditulis ulang, jadi memperkecil env hanya berpengaruh
pada baris **baru**; penghitung yang sedang menahan seseorang tetap berlaku sampai
waktunya habis.

Invariant di atas diuji dengan angka, bukan dengan argumen:
`tests/unit/login-attempts-invariant.test.js` menjalankan tiga nilai retensi
(minimum 1 jam, bawaan 24 jam, maksimum 168 jam) pada jeda yang lebih panjang daripada
jendela, lalu memastikan `expires_at >= blocked_until` dan `cleanup()` tidak membuang
baris selama jedanya masih berlaku.

## Dua kunci, dihitung sendiri-sendiri

Setiap percobaan **gagal** menaikkan dua penghitung:

1. `IDENTIFIER` — email atau nomor telepon yang sudah dinormalisasi
   (`trim` + huruf kecil). Berganti-ganti bentuk penulisan tidak mengosongkan hitungan.
2. `IP` — `cf-connecting-ip` (atau `x-forwarded-for` pertama di server pengembangan),
   disamarkan per jaringan agar satu IP tidak bisa «menghabiskan» jatah IP lain.

Percobaan ditahan bila **salah satu** kunci melewati batas. Artinya:

- menebak satu akun dari banyak IP tetap terbatas (kunci `IDENTIFIER`);
- menyemprot banyak akun dari satu IP juga terbatas (kunci `IP`);
- mengganti-ganti email dari satu IP tidak menolong penyerang.

## Yang sengaja TIDAK dilakukan

- **Tidak ada penguncian permanen.** `blocked_until` selalu berisi waktu berhingga, dan
  barisnya bisa dihapus operator kapan saja lewat panel Pemeliharaan. Akun yang pemiliknya
  lupa kata sandi tidak pernah mati terkunci.
- **Percobaan dengan kata sandi BENAR saat jeda berjalan tetap ditahan.** Kalau tidak,
  jeda tidak melindungi apa pun: penyerang tinggal menunggu tebakan tepatnya dan langsung
  masuk. Setelah jeda habis, kata sandi yang benar diterima seperti biasa.
- **Pesan 429 sama persis** untuk akun terdaftar maupun tidak, dan sama untuk semua
  kunci. Ini melengkapi pengujian anti-penebakan di
  `tests/integration/login-antipenebakan.test.js`: pembatas tidak boleh menjadi cara
  baru menebak email mana yang ada.
- **Jalur yang ditahan tidak menyentuh PBKDF2.** Permintaan yang sudah ditahan keluar
  sebelum verifikasi kata sandi, jadi menyerang saat jeda tidak membebani CPU worker.
- **Body yang tidak lengkap (400) bukan percobaan gagal.** Tidak ada kata sandi yang
  ditebak, jadi tidak dihitung.

## Data yang disimpan

Tabel `login_attempts` hanya menyimpan:

- `key_hash` — SHA-256 dari nilai kunci (**bukan** email atau IP-nya; tidak bisa dibalik);
- `key_hint` — bentuk tersamar (`b***@contoh.id`, `203.0.x.x`) khusus untuk operator;
- hitungan, tingkat jeda, dan cap waktu.

Tidak ada kolom email, IP mentah, kata sandi, token, atau user agent. Kata sandi yang
salah tidak pernah tercatat dalam bentuk apa pun — ini diuji di
`tests/unit/login-attempts.test.js`.

Pembersihan: baris dengan `expires_at` lewat dibuang oleh `LoginAttemptService.cleanup()`,
sehingga tabel tidak tumbuh selamanya. Pembersihan itu dijalankan **cron harian** worker
(`workers/index.js` → `scheduled()`, jadwal `crons` di `wrangler.jsonc`), jadi tabel juga
tidak tumbuh di produksi yang tidak pernah memanggilnya dari kode lain. Cron memakai
`event.scheduledTime`, bukan jam saat pekerjaan berjalan.

## Perilaku di antarmuka

`public/src/app.js` meneruskan `code` dan `retryAfterSeconds` dari jawaban server, lalu
`pesanTerlaluBanyakPercobaan()` menyusun kalimat dalam bahasa aktif:

- `err.tooManyAttempts` — sebabnya;
- `err.tooManyAttemptsWait` — sisa waktu, dibulatkan **ke atas** dan minimal 1 menit
  (menampilkan «0 menit» membuat pengguna mencoba terlalu cepat lalu kena 429 lagi).

Kunci terjemahan ada di keempat kamus (`id`, `en`, `ar`, `zh-Hans`). `app.js` dan
`sw.js` ikut dinaikkan versinya setiap kali berubah supaya shell cache tidak menyajikan
versi lama.

## Menguji

```bash
node --test tests/unit/login-attempts.test.js              # 17 tes, perilaku inti
node --test tests/integration/login-pembatas-percobaan.test.js  # 6 tes, tingkat HTTP
npm test                                                    # seluruh suite
```

Waktu di kedua berkas tes diganti lewat opsi `now`, jadi tidak ada tes yang benar-benar
menunggu 15 menit dan hasilnya tidak bergantung pada kecepatan mesin.

## Mengubah batas

Ubah `LOGIN_MAX_ATTEMPTS` / `LOGIN_WINDOW_MINUTES` di `wrangler.jsonc` (produksi) atau
`.local/dev.vars` (pengembangan). Batas baru berlaku untuk permintaan berikutnya; baris
lama tetap dipakai sampai kedaluwarsa atau terhapus.
