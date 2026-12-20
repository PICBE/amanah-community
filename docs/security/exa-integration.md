# Integrasi Exa — rencana dan batas biaya

**Status: RENCANA. Belum ada kode, belum ada rute, belum ada migrasi.**
Berkas ini harus disetujui pemilik sebelum satu baris kode ditulis (aturan tugas: jangan menulis kode
sebelum rencana dan batas biaya disetujui).

Rujukan pendaftaran program kredit: [`../pendaftaran/exa-startups.md`](../pendaftaran/exa-startups.md).

---

## 1. Keadaan hari ini (yang benar-benar ada di repo)

| Hal | Kenyataan |
|---|---|
| Pemakaian Exa | **Nol.** Tidak ada `EXA_API_KEY`, tidak ada panggilan `api.exa.ai` di `workers/`, `src/`, atau `public/`. |
| Server | Cloudflare Worker `workers/index.js` (router manual, 1.584 baris), API di `/api/*`. |
| Basis data | Cloudflare D1 (SQLite), migrasi bernomor, terakhir `0016_platform_staff_management.sql`. |
| Sesuauth | `AuthService.validateSession(token)` → `session` dengan `session.user.id`; pola rute terlindungi sudah mapan. |
| Pola pembatas yang sudah dipakai | Hitung-di-DB per jam, bukan di memori: `login_attempts` (0015), `SupportReportService.rateLimitPerHour`, `OrganizationNotificationService.rateLimitPerHour`. |
| CSP | `connect-src 'self'` di `workers/index.js` — browser **sudah** tidak bisa memanggil `api.exa.ai` langsung. Ini penegak aturan "panggilan hanya di server". |
| Rahasia | Dibaca dari `env.*` (`VAPID_*` jadi contohnya). `wrangler.jsonc` → `vars` hanya untuk nilai non-rahasia. |

Konsekuensi: integrasi ini adalah **modul baru**, bukan perubahan modul lama. Tidak ada kode Exa yang perlu dicabut.

---

## 2. Aturan keamanan → cara ditegakkan

| Aturan | Penegakan teknis |
|---|---|
| Kunci API tidak pernah di chat/kode/dokumen/commit | Hanya `env.EXA_API_KEY` di Worker; lokal lewat `.dev.vars` (sudah di-gitignore). Tidak ada nilai jatuh tempo di `wrangler.jsonc`. Bila kunci tidak ada → rute menjawab `503 exa_not_configured`, bukan galat 500. |
| Jangan kirim data pribadi ke Exa | Rute **tolak** (400) kueri yang mengandung email, deret ≥8 digit (telepon/NIK), atau `@`; dan payload ke Exa hanya berisi teks kueri + parameter tetap. Tidak ada `userId`, email, nama unit, nama lembaga, atau isi laporan yang ikut terkirim. |
| Panggilan hanya di Worker | Sudah dijamin CSP `connect-src 'self'`. Rute tidak pernah mengembalikan URL Exa, hanya hasil yang sudah disaring. |
| Cache + rate limit + batas panjang kueri | Bagian 4, 5, 6 di bawah. |
| Log tanpa rahasia dan tanpa kueri mentah | Bagian 8: satu fungsi `logExa()` dengan daftar putih kunci + tes regresi. |
| Kunci bocor bisa dimatikan cepat | Bagian 10: saklar `EXA_ENABLED=false` (biaya berhenti tanpa deploy kode baru) lalu rotasi kunci di dasbor Exa. |
| Tanpa deploy/DNS/secret produksi | Rencana ini tidak menyentuh `wrangler secret put`, `npm run deploy`, atau DNS. Itu tindakan pemilik. |
| Tanpa commit/push sebelum ditinjau | Dokumen rencana ini sudah masuk `main`. **Kode** Exa tetap belum ditulis: ditulis di branch `feat/exa-search` (bagian 9), `npm test` harus hijau, lalu berhenti untuk ditinjau sebelum digabung ke `main`. |

---

## 3. Bentuk integrasi (satu endpoint)

```
POST /api/exa/search        (Bearer session wajib)
body: { "query": "string", "limit": 5 }        // limit 1..10, default 5
200:  { success: true, data: { results: [ { title, url, published, highlights: [..] } ],
                               cached: false, remainingToday: 41 } }
400  invalid_query | personal_data_in_query | query_too_long
401  Unauthorized
429  rate_limited | daily_budget_reached   (+ header Retry-After)
503  exa_not_configured | upstream_unavailable
```

Parameter ke Exa (dipatok, tidak diteruskan dari klien): `POST https://api.exa.ai/search`,
`{ query, type: "auto", numResults: limit, contents: { highlights: { highlightsPerUrl: 1 } } }`.
Klien **tidak** boleh memilih `type`, `numResults`, `includeDomains`, atau `contents` — semua ditetapkan server,
supaya tidak ada jalan menaikkan biaya per permintaan.

Belum ada UI di `public/` pada tahap ini. Rute ini bisa diuji dengan `curl` dan tes integrasi.

---

## 4. Cache

Tabel D1 baru `exa_search_cache`:

| Kolom | Isi |
|---|---|
| `query_hash` TEXT PK | SHA-256 dari `normalize(query) + '|' + limit`, memakai `src/core/crypto.js` (fungsi hash yang sudah ada). |
| `results_json` TEXT | Hasil yang sudah dipangkas (judul ≤200 char, URL, tanggal, ≤1 highlight ≤400 char per hasil). |
| `created_at`, `expires_at` TEXT | TTL **24 jam**. |

- **Kueri mentah tidak disimpan** di kolom mana pun. Hanya hash-nya. Jadi kueri pengguna tidak menjadi arsip teks bebas di D1.
- Cache hit: **0 biaya**, tidak menyentuh Exa, tetap dihitung di rate limit per pengguna (supaya tidak jadi jalan pintas penyalahgunaan).
- Hitungan biaya hanya naik saat benar-benar ada panggilan keluar.
- Pembersihan: `DELETE FROM exa_search_cache WHERE expires_at < ?` di cron harian yang sudah ada (`17 3 * * *`), satu perintah, tanpa menyentuh data lain.

---

## 5. Rate limit dan batas biaya

Tiga lapis, semuanya dihitung di D1 (bukan memori Worker, yang tidak konsisten antar-instans):

| Lapis | Batas bawaan | Sumber nilai |
|---|---|---|
| Per pengguna | **10 pencarian / jam** dan **30 / hari** | konstanta modul, bisa ditimpa `env` |
| Per instalasi (global) | **50 pencarian keluar / hari** | `EXA_DAILY_SEARCH_LIMIT` |
| Darurat | 1 saklar: `EXA_ENABLED=false` → rute menjawab 503 tanpa panggilan keluar | `env` |

Tabel `exa_usage` (`day`, `user_id`, `count`) untuk kuota per pengguna; kuota global dihitung dari
`SUM(count)` pada hari berjalan. Penulisan hitungan dan penyimpanan cache berada di satu `db.batch()`
mengikuti pola yang sudah dipakai `platformStaffService`.

**Batas panjang kueri:** 3–200 karakter setelah normalisasi (spasi dirapatkan, maksimal 20 kata).
Lebih dari itu → 400. Ini sekaligus penjaga biaya: Exa menagih per permintaan, bukan per token, tetapi
kueri raksasa memicu `type: auto` yang lebih mahal.

---

## 6. Batas biaya (angka nyata dari halaman harga Exa)

Harga resmi Exa per 2026-12-22 (<https://exa.ai/pricing>):

| Komponen | Harga | Catatan |
|---|---|---|
| Search (Lite) | **$4 / 1.000 permintaan** (≤10 hasil) | hasil ke-11 dan seterusnya +$1/1.000 |
| Search (Auto) | $7 / 1.000 permintaan | lebih mahal, karena itu `type` dipatok server |
| Deep Search | $12 / 1.000 permintaan | tidak dipakai |
| Contents | $1 / 1.000 halaman | hanya lewat `highlights`, tidak `text` penuh |
| Monitors | $2 / 1.000 permintaan | di luar lingkup tahap ini |

Proyeksi dengan batas di atas, kasus terburuk (tanpa cache sama sekali):

- 50 pencarian/hari × $4/1.000 = **$0,20/hari ≈ $6/bulan**.
- Dengan target cache hit ≥50% (kueri umum berulang: jadwal, rujukan, program): **≈ $2–3/bulan**.
- Paket Starter Exa memberi kredit gratis ~$10/bulan (≈2.500 pencarian Lite), jadi tahap pilot
  **masih di dalam kredit gratis** dan tidak menagih kartu.
- Pagu keras: `EXA_DAILY_SEARCH_LIMIT` = 50 → mustahil melewati ~$6/bulan tanpa mengubah env dan mendeploy.

Bila program kredit disetujui ($15.000), batas **tidak** dinaikkan otomatis. Menaikkan batas adalah
keputusan pemilik dengan angka baru di berkas ini.

---

## 7. Berkas yang akan dibuat/diubah (setelah disetujui)

| Berkas | Tindakan |
|---|---|
| `migrations/0017_exa_search.sql` | baru — `exa_search_cache`, `exa_usage` |
| `src/modules/exa/exaSearchService.js` | baru — validasi, cache, rate limit, panggilan `fetch` + `AbortController` (8 dtk), pemangkasan hasil |
| `workers/index.js` | +1 rute `POST /api/exa/search` (setelah blok auth, pola sama dengan rute lain) + pembersihan cache di cron |
| `wrangler.jsonc` | +`EXA_ENABLED`, `EXA_DAILY_SEARCH_LIMIT` di `vars` (bukan rahasia) |
| `tests/unit/exa-search-service.test.js` | baru — validasi, tolak data pribadi, cache hit tanpa panggilan keluar, 429, saklar mati |
| `tests/integration/exa-search-route.test.js` | baru — 401 tanpa sesi, 400 kueri buruk, 200 dengan `fetch` tiruan |
| `README.md`, `MEMORIA.md` | catatan satu baris |

Tes memakai `fetch` tiruan; **tidak ada** panggilan sungguhan ke Exa saat `npm test` (tidak ada biaya dan tidak butuh kunci).

---

## 8. Logging tanpa data sensitif

Worker ini tidak punya sistem log terpusat; yang ada `console.log`/`console.error` dan `wrangler tail`
saat men-debug. Karena itu aturannya sederhana dan bisa diperiksa dengan mata:

| Boleh dicatat | Dilarang dicatat |
|---|---|
| Kode hasil (`cache_hit`, `upstream_500`, `rate_limited`) | Isi kueri mentah |
| `query_hash` (SHA-256, 64 hex) | Email, nama, nomor telepon/NIK |
| `userId` numerik internal | `Authorization` header atau token sesi |
| `limit`, `remainingToday`, durasi `ms` | `EXA_API_KEY`, header `x-api-key` |
| Status HTTP dan `trace_id` permintaan | Badan respons Exa (bisa memuat teks situs pihak ketiga) |

Penegakan:

1. Modul mencatat lewat satu fungsi `logExa(event, fields)` yang **hanya** menerima kunci di daftar putih.
   Kunci lain dibuang (`logExa` tidak meneruskan objek sembarang ke `console`).
2. Kesalahan `fetch` dicatat sebagai `{ event: 'upstream_error', status, ms }` — objek `Error` **tidak**
   dicetak utuh, karena pesan galat `fetch` bisa memuat URL lengkap beserta kueri.
3. Header permintaan ke Exa dibuat eksplisit per panggilan (`x-api-key`, `content-type`), tidak pernah
   menyalin seluruh `request.headers` masuk maupun keluar.
4. Uji regresi: satu tes memanggil `logExa` dengan kunci terlarang (`query`, `email`, `apiKey`, `token`)
   dan memastikan keluarannya bersih. Tes ini murah dan menahan kesalahan paling mudah terjadi.
5. `wrangler tail` hanya untuk men-debug; hasilnya **tidak** ditempel ke issue, commit, atau chat.
   Kalau perlu berbagi potongan log, ganti nilai `userId` dan `query_hash` lebih dulu.

---

## 9. Branch terpisah untuk pekerjaan Exa

Pekerjaan ini tidak dikerjakan langsung di `main`. Alasannya bukan ritual: `main` adalah yang di-deploy,
dan integrasi ini menambah jalur biaya uang nyata. Branch membuat percobaan tidak bisa menagih apa pun.

- Nama branch: `feat/exa-search` (satu branch untuk satu tujuan; jangan campur dengan perbaikan lain).
- `main` tidak disentuh sampai: `npm test` hijau, tes baru lulus dengan `fetch` tiruan, dan pemilik
  menjawab empat poin di bagian 12.
- Commit di branch memakai awalan `exa:` supaya mudah dicari (`git log --oneline --grep="^exa:"`).
- Tidak ada `wrangler deploy` dari branch. Deploy, bila nanti terjadi, hanya dari `main` setelah tinjauan.
- `wrangler.jsonc` di branch hanya menambah `vars` non-rahasia (`EXA_ENABLED`, `EXA_DAILY_SEARCH_LIMIT`).
  `EXA_API_KEY` **tidak pernah** masuk berkas mana pun yang di-track.
- Sebelum menggabungkan: `git diff main --stat` harus hanya menyentuh berkas di bagian 7, ditambah
  `README.md`/`MEMORIA.md`. Berkas di luar daftar itu berarti ada perubahan nyasar dan harus dipisah.
- Setelah digabung, branch dihapus; riwayat commit lama tidak ditulis ulang (`rebase`/`force-push` tidak dipakai).

---

## 10. Rotasi kunci bila bocor

Kunci Exa yang bocor bisa dipakai orang lain atas biaya pemilik. Prosedur ini dipakai **begitu** ada tanda
kebocoran: kunci muncul di commit, tangkapan layar, log yang dibagikan, atau ada tagihan aneh.

1. **Matikan dulu, jangan menunggu.** Set `EXA_ENABLED=false` lewat `wrangler secret put`/`vars` dan deploy
   perubahan itu. Rute langsung menjawab 503 tanpa panggilan keluar — biaya berhenti seketika, tanpa
   menyentuh basis data.
2. **Cabut kunci lama** di dasbor Exa (kelola API key → revoke). Mencabut di sisi Exa lebih penting
   daripada mengganti di sisi Cloudflare: kalau hanya diganti di sini, kunci lama tetap hidup bagi siapa pun
   yang memegangnya.
3. **Buat kunci baru** di dasbor Exa, lalu simpan hanya lewat `npx wrangler secret put EXA_API_KEY`.
   Jangan menempel nilainya di chat, commit, `wrangler.jsonc`, `.dev.vars` yang di-track, atau catatan.
4. **Nyalakan kembali** dengan `EXA_ENABLED=true` setelah kunci baru terpasang, lalu cek satu pencarian
   sungguhan.
5. **Hitung kerugian**: buka pemakaian/biaya di dasbor Exa untuk rentang sejak kunci diduga bocor, catat
   angkanya di `MEMORIA.md` (angka biaya saja, bukan kunci).
6. **Kalau kunci sempat masuk commit:** mengubah nilai rahasia di commit baru **tidak** menghapusnya dari
   riwayat — GitHub masih menyimpannya. Rotasi (langkah 2–3) tetap wajib. Pembersihan riwayat
   (`git filter-repo` + `push --force`) adalah keputusan pemilik dan **tidak** dilakukan sebagai langkah
   biasa, karena menulis ulang riwayat bertabrakan dengan aturan repo ini.
7. **Catat di `MEMORIA.md`**: tanggal, penyebab, dan apakah ada biaya tak terduga. Satu baris. Nilai kunci
   tidak pernah ditulis.

Waktu tanggap yang diharapkan: langkah 1–2 dalam hitungan menit setelah kebocoran diketahui, bukan jam —
karena biaya berjalan per permintaan.

---

## 11. Yang sengaja TIDAK dilakukan

- Tidak ada kunci API di `public/`, `.dev.vars` yang di-commit, dokumen, atau commit message.
- Tidak ada `Wrangler deploy`, `wrangler secret put`, atau perubahan DNS.
- Tidak ada WordPress/Contents penuh (`text: true`) — hanya `highlights`, jauh lebih murah.
- Tidak ada Agent, Deep Search, Websets, atau Monitors pada tahap ini.
- Tidak ada data pengguna yang dikirim ke Exa, termasuk nama unit/lembaga.
- Tidak ada UI baru di `public/`.

---

## 12. Yang perlu diputuskan pemilik sebelum kode ditulis

1. **Setujui pagu biaya**: 50 pencarian/hari (≈$6/bulan terburuk) — atau angka lain.
2. **Siapa yang boleh memakai**: semua pengguna yang login, atau hanya pemegang izin platform
   (`platform:notify` / peran `PLATFORM_*`)? Rencana ini default: semua pengguna login, dibatasi 10/jam.
3. **Penyimpanan kueri**: rencana ini menyimpan **hanya hash**. Setuju, atau ingin teks kueri disimpan
   untuk debugging (menambah risiko data pribadi tersimpan)?
4. **Domain yang diizinkan**: rencana ini tidak membatasi domain (Exa memilih). Kalau ingin hanya
   domain tepercaya (mis. `.go.id`, `.or.id`, `.ac.id`, situs lembaga resmi), itu batasan tambahan yang
   harus masuk `includeDomains` — sebutkan daftarnya.

Setelah empat poin itu dijawab, kode ditulis dalam satu commit lokal, `npm test` dijalankan sampai hijau,
lalu berhenti untuk ditinjau sebelum commit/push.
