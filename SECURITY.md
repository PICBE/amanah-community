# Kebijakan Keamanan

## Versi yang didukung

Amanah Community masih pada tahap awal pengembangan. Hanya branch `main` yang dipelihara; tidak ada branch rilis atau versi bernomor yang menerima perbaikan terpisah.

| Versi | Didukung |
|---|---|
| `main` (HEAD) | ya |
| commit/tag lain | tidak |

## Melaporkan kerentanan

**Jangan membuka issue publik untuk masalah keamanan.**

Gunakan **GitHub Private Vulnerability Reporting** pada repositori ini:

1. Buka https://github.com/PICBE/amanah-community/security/advisories/new
2. Uraikan kerentanan: bagian kode yang terdampak, langkah mereproduksi, dan dampak yang mungkin.
3. Kalau memungkinkan, sertakan bukti (permintaan HTTP, tangkapan layar, atau potongan uji) — **tanpa** data pribadi orang lain dan tanpa kredensial yang sebenarnya.

Laporan akan dibalas melalui advisory tersebut. Setelah laporan diterima, perbaikan disiapkan di ruang privat sampai tersedia pembaruan, lalu advisory dipublikasikan bila relevan.

Bila tautan di atas belum aktif, hubungi pemelihara lewat jalur kontak pada halaman profil GitHub [@PICBE](https://github.com/PICBE) dan sebutkan bahwa Anda ingin melaporkan kerentanan secara privat.

## Yang termasuk lingkup

- Kebocoran data antar unit lembaga (isolasi tenant)
- Eskalasi peran: pengguna dengan peran unit bisa melakukan tindakan peran platform
- Bypass autentikasi atau sesi (`user_sessions`), termasuk sesi yang tidak tercabut setelah anggota dihapus
- Kebocoran token undangan, hash kata sandi, atau kunci VAPID
- Kebocoran penyimpanan cadangan (backup) lintas organisasi
- XSS atau bypass Content-Security-Policy pada antarmuka PWA
- Service worker yang menyajikan atau menyimpan respons API secara keliru

## Yang di luar lingkup

- Kerentanan pada layanan pihak ketiga (Cloudflare, penyedia layanan push)
- Hasil pemindai otomatis tanpa dampak yang dapat ditunjukkan
- Serangan yang memerlukan akses fisik ke perangkat pengguna
- Laporan yang memerlukan konfigurasi deployment yang tidak ada di repositori ini — proyek ini **belum** di-deploy ke produksi
- Ketiadaan fitur (mis. belum ada 2FA, belum ada fitur keuangan) — itu backlog, bukan kerentanan

## Konteks keamanan yang perlu diketahui pelapor

Beberapa keputusan sudah diketahui dan didokumentasikan, bukan temuan baru:

- **Token sesi disimpan di `localStorage`.** Ini pilihan implementasi yang diketahui; hash SHA-256 disimpan di server, bukan token mentah. Mitigasi dan usulan migrasi ke cookie `HttpOnly` dijelaskan di [`docs/security/sesi-dan-token.md`](docs/security/sesi-dan-token.md). Laporan yang sekadar menyebut "token di localStorage" tanpa jalur eksploitasi nyata (mis. XSS yang benar-benar dapat dieksekusi) tidak dihitung temuan baru.
- **CSP ketat tanpa `unsafe-inline`** dipasang di `workers/index.js` untuk setiap respons aset.
- **Tidak ada cache izin di server.** Setiap permintaan memvalidasi ulang ke basis data, sehingga pencabutan berlaku seketika.

## Praktik untuk kontributor

Jangan pernah menyertakan hal berikut di commit, issue, atau pull request:

- Kunci VAPID privat, token API, atau kredensial apa pun
- Berkas basis data lokal (`.local/`) atau cadangan pengguna
- Data pribadi anggota lembaga mana pun, termasuk nama, email, atau nomor telepon

Bila kredensial tidak sengaja ter-commit, anggap sudah bocor: cabut dan ganti kunci tersebut, lalu beri tahu pemelihara. Menghapus berkas pada commit berikutnya tidak memadai karena riwayat Git masih menyimpannya.
