# Mekanisme sesi dan token (koreksi catatan)

Dokumen ini memperbaiki klaim pada laporan sebelumnya yang menyebut penyimpanan token di `localStorage` sebagai risiko yang diterima untuk "PWA tanpa backend sesi". Klaim itu **salah dalam premisnya**: proyek ini memiliki Worker, autentikasi, dan tabel `user_sessions`. Tidak ada alasan arsitektural yang memaksa token disimpan di `localStorage`.

## Yang benar-benar ada di kode

**Penerbitan.** `src/modules/auth/authService.js` membuat token acak lewat `generateToken()` (`src/core/crypto.js`), menyimpan **hanya hash SHA-256**-nya di `user_sessions.token_hash`, dan mengembalikan token mentah ke klien sekali saja. Kolom lain: `user_id`, `device_name`, `user_agent`, `ip_address`, `expires_at`, `revoked_at`.

**Masa berlaku.** `expires_at` dihitung dari `SESSION_TTL_DAYS` di env, bukan dari angka yang ditulis di dalam kode. `resolveSessionTtlDays(env)` menerima angka (`wrangler.jsonc`) maupun string (`scripts/dev-server.mjs`, `dev.vars`), membulatkan ke bawah, dan membatasi hasilnya: nilai kosong, nol, negatif, `NaN`, `Infinity`, atau bukan angka jatuh ke 30 hari, dan masa berlaku tidak pernah melebihi 365 hari. Batas 365 hari adalah keputusan proyek, bukan nilai bawaan Cloudflare. Sesi yang sudah terbit **tidak** berubah bila env diubah kemudian — TTL hanya berlaku untuk sesi baru.

**Validasi.** `validateSession(token)` menghitung hash token, lalu mencari baris dengan `token_hash = ? AND revoked_at IS NULL AND expires_at > ?` yang digabung ke `users` dengan `is_active = 1`. Tidak ada cache izin di server: setiap permintaan terlindungi memvalidasi ulang ke basis data.

**Pengiriman.** `workers/index.js` membaca header `Authorization: Bearer <token>`. Tidak ada cookie sesi.

**Pencabutan.** `revokeAllSessions(user_id)` dipanggil saat anggota dicabut. Efeknya segera: permintaan berikutnya dengan token lama gagal karena `revoked_at` terisi. Ini diverifikasi oleh `tests/integration/invitation-response-session.test.js`.

**Penyimpanan klien.** `public/src/app.js` menyimpan token mentah di `localStorage` dengan kunci `amanah_token`, dan menghapusnya saat logout (`localStorage.removeItem('amanah_token')`).

## Risiko yang tetap ada, dinyatakan dengan tepat

1. **XSS membaca token.** Skrip apa pun yang berjalan pada origin aplikasi dapat membaca `localStorage.getItem('amanah_token')` dan mengirimnya ke luar. Mitigasi yang ada sekarang adalah CSP ketat (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`) dari `workers/index.js`, tanpa `unsafe-inline` dan tanpa skrip pihak ketiga di dalam aplikasi. CSP mengurangi permukaan, bukan menghapus risikonya.
2. **Token bertahan di perangkat.** Sampai logout atau kedaluwarsa (`SESSION_TTL_DAYS`, bawaan 30 hari), token tetap ada meski tab ditutup.
3. **Hash di server sudah benar.** Bocornya isi tabel `user_sessions` tidak langsung memberi token yang bisa dipakai, karena hanya hash yang tersimpan. Ini sudah tepat.

## Usulan terpisah (belum dikerjakan, sengaja)

Memindahkan token ke cookie `HttpOnly; Secure; SameSite=Lax` akan menghilangkan risiko butir 1. Konsekuensinya harus dihitung dulu, bukan dikerjakan sambil lalu:

- **CSRF menjadi relevan.** Dengan `Bearer` di header, permintaan lintas situs tidak membawa kredensial sehingga CSRF praktis tidak mungkin. Dengan cookie, permintaan lintas situs ikut membawa cookie; perlu `SameSite` yang tepat ditambah pemeriksaan `Origin`/`Referer` pada endpoint yang mengubah data, atau token CSRF eksplisit. Endpoint Worker saat ini tidak punya keduanya.
- **Perubahan di dua sisi.** Klien berhenti membaca `amanah_token`; `workers/index.js` berhenti membaca `Authorization` dan mulai membaca cookie. Semua tes integrasi yang mengirim header `Authorization` harus diubah.
- **Dampak ke tes E2E.** Alur peramban tidak lagi bisa menyetel sesi lewat `localStorage`, sehingga penyiapan tes berubah.
- **Push notification.** Langganan push tidak terpengaruh; ia terikat origin, bukan mekanisme sesi.

Kesimpulan: migrasi cookie layak secara keamanan, tetapi memerlukan pekerjaan tersendiri dengan perubahan skema permintaan, tes, dan penanganan CSRF. **Arsitektur autentikasi tidak diubah dalam pekerjaan dokumentasi ini.** Yang berubah hanya catatan: token di `localStorage` adalah pilihan implementasi yang bisa diperbaiki, bukan keharusan PWA.
