# Amanah Community

**Bahasa:** [Indonesia](docs/identitas-proyek.md#id) · [English](docs/identitas-proyek.md#en) · [العربية](docs/identitas-proyek.md#ar) · [简体中文](docs/identitas-proyek.md#zh-hans)

> Teks identitas resmi proyek tersedia dalam empat bahasa di [`docs/identitas-proyek.md`](docs/identitas-proyek.md). Antarmuka aplikasi juga tersedia dalam keempat bahasa tersebut — lihat [`docs/dukungan-bahasa.md`](docs/dukungan-bahasa.md).

Platform PWA multi-komunitas dan multi-lembaga untuk pengelolaan masjid, mushola, TPQ, madrasah, dan pesantren: satu akun bisa menjadi pengurus di beberapa unit lembaga sekaligus, dengan peran dan izin terpisah per unit.

## Identitas resmi

| Item | Nilai |
|---|---|
| Nama proyek | Amanah Community |
| Domain resmi | https://amanah-community.com/ |
| Subdomain aplikasi | https://app.amanah-community.com/ — **direncanakan, belum diterapkan** |
| Repositori | https://github.com/PICBE/amanah-community |
| Status | Tahap awal (Sprint 1–5, fondasi). Belum ada deployment produksi. |
| Lisensi | MIT — lihat [`LICENSE`](LICENSE) |

> Catatan kejujuran status: per 2026-12-18 domain `amanah-community.com` belum menunjuk ke aplikasi ini dan subdomain aplikasi belum menyajikan apa pun. Jangan menganggap proyek ini sudah meng-host pengguna. Rincian pembuktian ada di `docs/deployment/domain-plan.md`.

## Apa yang sudah tersedia

Fitur berikut ada di kode dan tercakup oleh tes otomatis:

- **Multi-unit lembaga.** Satu akun dapat terdaftar di beberapa unit; keanggotaan bersifat per unit, bukan global.
- **RBAC per unit.** Peran `OWNER`, `KETUA`, `BENDAHARA`, `ANGGOTA` dengan cakupan unit, plus peran platform (`PLATFORM_AUDITOR`) untuk pengawasan lintas unit.
- **Undangan anggota.** Undangan berbasis token, ditolak bila bukan untuk akun penerima, dan token mentah tidak pernah ditulis ke log.
- **Pencabutan sesi menyeluruh.** Mencabut anggota menutup semua sesi aktif (`revokeAllSessions`), tanpa cache izin di server.
- **Backup dan pemulihan per organisasi.** Isi backup tidak memuat hash password, token, atau kunci VAPID.
- **Notifikasi platform dan Web Push.** Notifikasi lintas unit dengan pengaturan rentang usia penerima.
- **Panel pemeliharaan platform.** Pengumuman pemeliharaan dengan auto-hide.
- **Bantuan & Masukan.** Laporan pengguna bernomor (`AC-<tahun>-<nnnn>`), balasan publik dan catatan internal staf, plus panel «Laporan Pengguna». Kontraknya di [`docs/BANTUAN-DAN-LAPORAN.md`](docs/BANTUAN-DAN-LAPORAN.md).
- **Antarmuka empat bahasa.** Bahasa Indonesia, Inggris, Arab (tata letak RTL), dan Mandarin Sederhana (`zh-Hans`).
- **PWA.** Service worker shell offline, manifest, dan ikon. API tidak pernah di-cache.

## Apa yang tidak ada (jangan diklaim)

Fitur keuangan/kas, inventaris, dan wakaf **belum ada di produksi**. Keuangan dan inventaris **ada di kode** (`src/modules/finance/`, `src/modules/inventory/`, rute `/api/finance/*` dan `/api/inventory/*`), tetapi belum pernah dideploy dan belum dipakai lembaga mana pun; wakaf hanya tercatat sebagai bagian inventaris, bukan modul tersendiri. Tingkatan sasaran **organisasi sosial, kemanusiaan, dan kebencanaan** juga baru rencana — belum ada modul logistik, relawan, atau data penerima bantuan; lihat [`docs/roadmap.md`](docs/roadmap.md). Belum ada deployment produksi dan belum ada pengguna aktif yang terverifikasi. Aplikasi **belum** dapat diakses di `https://app.amanah-community.com/` — subdomain itu masih rencana.

## Arsitektur

- **Runtime**: Cloudflare Workers (`workers/index.js`), static assets dari `public/` lewat binding `ASSETS`.
- **Basis data**: Cloudflare D1 (SQLite) dengan migrasi bernomor di `migrations/`.
- **API**: same-origin, dipanggil dari `public/src/app.js` pada path `/api/*`.
- **Autentikasi**: Bearer token sesi, disimpan sebagai hash SHA-256 di tabel `user_sessions`. Lihat `docs/security/sesi-dan-token.md`.
- **Antarmuka**: HTML, CSS, dan JavaScript tanpa framework, dengan modul i18n sendiri di `public/src/i18n.js`.

Struktur penting:

```
public/            aplikasi PWA (index.html, src/, sw.js, manifest)
workers/index.js   router API + pemasangan header keamanan
src/modules/       auth, orgs, members, rbac, backup, notifications, institutions
src/core/          crypto, adaptor D1
migrations/        skema D1 berurutan
tests/unit/        tes unit (node --test)
tests/integration/ tes integrasi worker dan layanan
tests/e2e/         tes alur peramban (Puppeteer)
docs/              arsitektur, ERD, dukungan bahasa, keamanan, deployment, OSS
```

## Menjalankan secara lokal

Butuh Node.js 22.6 atau lebih baru.

```bash
npm install
npm run dev        # http://127.0.0.1:8787 — static + API + SQLite lokal (.local/dev.sqlite)
```

Basis data lokal dibuat dan dimigrasikan otomatis oleh dev server.

## Tes

```bash
npm test           # tes unit + integrasi: 383 tes, semuanya lulus di commit 76a8a85 (di main a560069 = 290)
```

Tes E2E berjalan di atas dev server yang sedang hidup:

```bash
npm run dev &
node tests/e2e/flujo-navegador.mjs http://127.0.0.1:8787
node tests/e2e/panel-anggota.mjs http://127.0.0.1:8787
node tests/e2e/panel-jenis-lembaga.mjs http://127.0.0.1:8787
node tests/e2e/panel-pemeliharaan.mjs http://127.0.0.1:8787
node tests/e2e/backup-restore.mjs http://127.0.0.1:8787
```

Tes E2E memerlukan Chromium; setel `CHROME` ke jalur binernya bila tidak ditemukan otomatis.

## Deploy

Konfigurasi ada di `wrangler.jsonc` (Worker `amanah-community`, D1 `amanah-community-d1`, assets dari `./public`).

```bash
npx wrangler d1 migrations apply amanah-community-d1 --remote
npm run deploy
```

Deploy belum pernah dilakukan untuk proyek ini. Rencana domain, subdomain, HTTPS, CSP, dan scope service worker ada di [`docs/deployment/domain-plan.md`](docs/deployment/domain-plan.md).

## Dokumentasi

- [`docs/roadmap.md`](docs/roadmap.md) — urutan kerja, status berbukti per tahap, matriks selesai/parsial/terhambat/belum, posisi sponsor dan Exa, dan aturan koordinasi antar-agen. **Rencana, bukan janji waktu.**
- [`docs/sponsor-rencana.md`](docs/sponsor-rencana.md) — rancangan sponsor opsional: slot penempatan, label, periode tayang, validasi URL/HTML, batas privasi, dan delapan keputusan pemilik yang belum diambil. **Rancangan; nol kode.**
- [`docs/handoff-roadmap-dan-sponsor.md`](docs/handoff-roadmap-dan-sponsor.md) — serah terima putaran roadmap/kategori organisasi/sponsor, beserta keadaan pohon kerja yang terukur
- [`docs/identitas-proyek.md`](docs/identitas-proyek.md) — teks identitas resmi dalam empat bahasa
- [`docs/dukungan-bahasa.md`](docs/dukungan-bahasa.md) — cara kerja i18n dan cara memverifikasinya
- [`docs/BANTUAN-DAN-LAPORAN.md`](docs/BANTUAN-DAN-LAPORAN.md) — modul Bantuan & Masukan: alur laporan, status, nomor laporan `AC-<tahun>-<nnnn>`, dan kode error
- [`docs/white-paper/README.md`](docs/white-paper/README.md) — Indeks White Paper v1.1 dalam empat bahasa (rujukan utama ke semua versi bahasa)
- [`docs/white-paper/white-paper-v1.1.id.md`](docs/white-paper/white-paper-v1.1.id.md) — White Paper v1.1, Bahasa Indonesia (rujukan utama)
- [`docs/white-paper/white-paper-v1.1.en.md`](docs/white-paper/white-paper-v1.1.en.md) — White Paper v1.1, English
- [`docs/white-paper/white-paper-v1.1.ar.md`](docs/white-paper/white-paper-v1.1.ar.md) — White Paper v1.1, العربية
- [`docs/white-paper/white-paper-v1.1.zh-Hans.md`](docs/white-paper/white-paper-v1.1.zh-Hans.md) — White Paper v1.1, 简体中文
- [`docs/white-paper/white-paper-v1.0-rekonstruksi.md`](docs/white-paper/white-paper-v1.0-rekonstruksi.md) — White Paper Edisi 1.0, direkonstruksi dari PDF dengan status implementasi per bagian
- [`docs/deployment/domain-plan.md`](docs/deployment/domain-plan.md) — rencana domain tanpa deployment
- [`docs/deployment/landing-page.md`](docs/deployment/landing-page.md) — rencana menerbitkan halaman statis [`site/`](site/) di `amanah-community.com` (Cloudflare), **belum dideploy**
- [`docs/security/sesi-dan-token.md`](docs/security/sesi-dan-token.md) — mekanisme sesi yang benar-benar ada
- [`docs/security/exa-integration.md`](docs/security/exa-integration.md) — rencana integrasi Exa Search (rute `/api/exa/search`): cache, rate limit, batas biaya. **Rencana, belum ada kode.**
- [`docs/security/lupa-password.md`](docs/security/lupa-password.md) — rancangan pemulihan kata sandi yang **belum** dibuat, beserta prasyaratnya
- [`docs/security/pembatas-percobaan-login.md`](docs/security/pembatas-percobaan-login.md) — pembatas percobaan login: batas, jeda bertingkat, dua kunci (identifier + IP), dan apa yang sengaja tidak dilakukan
- [`docs/oss/claude-for-oss.md`](docs/oss/claude-for-oss.md) — bahan pendaftaran program, terverifikasi
- [`docs/pendaftaran/claude-for-oss.md`](docs/pendaftaran/claude-for-oss.md) — draf jawaban formulir dan daftar periksa sebelum mengirim
- [`docs/decisions/0001-arsitektur-dan-stack.md`](docs/decisions/0001-arsitektur-dan-stack.md) — ADR arsitektur
- [`docs/decisions/0002-peran-organisasi.md`](docs/decisions/0002-peran-organisasi.md) — ADR peran tingkat organisasi (`organization_memberships`), **masih usulan**; aturan backfill dan `PRAGMA foreign_keys` belum diputuskan

## Berkontribusi dan melaporkan masalah

- Ingin ikut mengembangkan? Baca [`CONTRIBUTING.md`](CONTRIBUTING.md) — alur `npm test`, gaya penulisan, dan larangan menyertakan rahasia atau data pribadi.
- Menemukan masalah keamanan? **Jangan** membuka issue publik. Gunakan [GitHub Private Vulnerability Reporting](https://github.com/PICBE/amanah-community/security/advisories/new) sesuai [`SECURITY.md`](SECURITY.md).

## Lisensi

MIT. Lihat [`LICENSE`](LICENSE). Hak cipta 2026 PICBE.

Lisensi ini permisif: siapa pun boleh memakai, mengubah, dan menjual versi turunan, selama berkas lisensi dan pemberitahuan hak cipta disertakan.
