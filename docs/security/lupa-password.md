# Lupa Kata Sandi — rancangan, BELUM SIAP PRODUKSI

> **Status: rancangan saja. Tidak ada satu pun endpoint pemulihan kata sandi
> yang dibuat.** Dokumen ini menjelaskan mengapa fitur ini belum dikerjakan dan
> bentuk apa yang aman untuk dikerjakan nanti. Jangan menandai fitur ini
> "tersedia" di UI, README, atau materi promosi sebelum seluruh prasyarat di
> bagian 4 terpenuhi.

## 1. Keadaan sekarang

| Yang ada | Berkas | Sifat |
| --- | --- | --- |
| Ganti kata sandi (butuh kata sandi lama) | `POST /api/auth/change-password`, `AuthService.changePassword()` | **Ada dan teruji** (`tests/integration/ubah-kata-sandi.test.js`) |
| Pemulihan mandiri lewat email | — | **Tidak ada, sengaja ditunda** |
| Jalur bantuan manual (admin/organisasi) | — | **Tidak ada** |

Selama pemulihan mandiri belum ada, pengguna yang benar-benar lupa kata sandi
hanya punya satu jalan: akun baru. Ini konsekuensi yang diterima, bukan
kelalaian — lihat bagian 2.

## 2. Mengapa belum dibuat

Aplikasi ini hanya menerima email sebagai identitas dan **belum punya kanal
pengiriman email** (tidak ada SMTP, tidak ada penyedia email transaksional
terpasang). Fitur "lupa kata sandi" tanpa kanal yang tepercaya akan berubah
menjadi salah satu dari dua hal yang sama-sama buruk:

1. **Token ditampilkan di layar atau dikembalikan di respons API** — berarti
   siapa pun yang tahu email orang lain bisa mengambil alih akun itu. Ini bukan
   fitur pemulihan, ini pintu belakang.
2. **Token dikirim lewat kanal yang tidak ada** — fitur yang tampak ada di UI
   tetapi tidak pernah berhasil. Lebih buruk daripada tidak ada, karena
   pengguna berhenti mencari bantuan.

Selain itu, `organizations` dan unit dikelola perorangan; tidak ada staf
dukungan yang bisa memverifikasi identitas pemohon. Menyerahkan reset kepada
"pengurus organisasi" akan membuat setiap pemegang peran unit bisa mengambil
alih akun anggota — pelanggaran batas wewenang yang sama yang dijaga di
`organizationNotificationService.js`.

## 3. Bentuk yang disarankan (belum dikerjakan)

### 3.1 Alur

1. `POST /api/auth/forgot-password` dengan body `{ identifier }`.
   **Selalu** menjawab `202` dengan pesan yang sama, tidak peduli email terdaftar
   atau tidak (aturan anti-enumerasi yang sama dengan `login()`).
2. Bila akun ada dan aktif: buat satu baris di `password_reset_tokens`
   (token disimpan **hanya sebagai hash SHA-256**, seperti `user_sessions.token_hash`),
   masa berlaku 30–60 menit, sekali pakai. Semua token lama pengguna itu dicabut.
3. Kirim tautan `https://<domain>/reset?token=<token mentah>` lewat email.
4. `POST /api/auth/reset-password` dengan `{ token, newPassword }`:
   - tolak token kedaluwarsa/terpakai dengan satu pesan umum;
   - berlaku kebijakan kata sandi yang sama dengan `changePassword()`;
   - tandai token terpakai dan **cabut semua sesi** pengguna;
   - catat `audit_logs` dengan action `PASSWORD_RESET`, `diff_json` **tanpa**
     kata sandi dan **tanpa** token.

### 3.2 Tabel yang dibutuhkan (migrasi baru, bukan mengubah 0001–0008)

```sql
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  requested_ip TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_prt_user ON password_reset_tokens(user_id);
```

### 3.3 Batas laju

- Maksimal 3 permintaan per akun per jam dan 10 per IP per jam.
- Tanpa batas ini, endpoint menjadi alat pengiriman email massal gratis.

## 4. Prasyarat sebelum dianggap siap produksi

- [ ] Kanal email transaksional terpasang dan terverifikasi (domain pengirim
      dengan SPF/DKIM), disimpan sebagai secret Worker — **bukan** di repo.
- [ ] Migrasi `password_reset_tokens` ditulis dan diuji.
- [ ] Uji integrasi: token tidak bisa dipakai dua kali, token kedaluwarsa
      ditolak, respons identik untuk email terdaftar dan tidak, semua sesi mati
      setelah reset, audit tercatat tanpa rahasia.
- [ ] Keputusan pemilik proyek tentang siapa yang boleh membantu reset manual,
      bila jalur manual memang diinginkan.
- [ ] Teks UI di empat bahasa (`id`, `en`, `ar`, `zh-Hans`) dan statusnya
      ditandai jelas selama belum aktif.

## 5. Yang **tidak** boleh dilakukan saat mengerjakan fitur ini nanti

- Jangan menampilkan atau mengembalikan token di respons HTTP, log, atau UI.
- Jangan membedakan jawaban endpoint berdasarkan ada/tidaknya akun.
- Jangan mengizinkan pengurus unit atau pengelola organisasi mereset kata sandi
  anggota. Wewenang unit tidak pernah mencakup kredensial akun.
- Jangan menyimpan token mentah di database, `localStorage`, atau berkas backup.
- Jangan memasukkan kata sandi atau token ke `audit_logs`.
