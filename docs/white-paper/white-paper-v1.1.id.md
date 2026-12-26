# White Paper Amanah Community — v1.1

| | |
| --- | --- |
| **Versi** | v1.1 |
| **Status** | Draf Pra-rilis |
| **Tanggal** | 20 Desember 2026 |
| **Bahasa** | Indonesia (rujukan utama) |
| **Pendahulu** | [White Paper Edisi 1.0 (rekonstruksi)](./white-paper-v1.0-rekonstruksi.md) · PDF asli di `adjuntos/White_Paper_Amanah_Community.pdf` |
| **Lisensi dokumen** | MIT — sama dengan lisensi kode proyek |

**Komitmen terhadap transparansi.** Dokumen ini tidak menjual rencana sebagai kenyataan. Setiap
fitur diberi status yang bisa diperiksa sendiri oleh pembaca di dalam repositori: **Berjalan**
(bisa dipakai dan ada ujinya), **Sebagian** (pondasinya ada, tetapi belum utuh atau belum teruji di
lingkungan produksi), **Rancangan** (sudah dipikirkan dan ditulis, belum ada kodenya), atau
**Belum** (belum ada apa pun). Bukti yang dirujuk berupa berkas nyata — migrasi SQL, modul, berkas
uji — yang bisa dijalankan ulang oleh siapa pun.

Dokumen ini adalah **draf pra-rilis**. Isinya boleh berubah sebelum peluncuran publik, dan bagian
yang berada di wilayah hukum, fikih, atau pendanaan masih menunggu konfirmasi pemilik proyek.

---

## Daftar Isi

1. [Ringkasan Eksekutif & Visi](#1-ringkasan-eksekutif--visi)
2. [Struktur Organisasi & Lembaga](#2-struktur-organisasi--lembaga)
3. [Matriks Status Fitur Aktual](#3-matriks-status-fitur-aktual)
4. [Keamanan, Privasi & Tata Kelola](#4-keamanan-privasi--tata-kelola)
5. [Keterbatasan & Prasyarat Produksi](#5-keterbatasan--prasyarat-produksi)
6. [Prinsip Muamalah, Hukum & Pendanaan](#6-prinsip-muamalah-hukum--pendanaan)
7. [Roadmap & Catatan Perubahan dari v1.0](#7-roadmap--catatan-perubahan-dari-v10)

---

## 1. Ringkasan Eksekutif & Visi

Amanah Community adalah platform **Progressive Web App (PWA) multi-komunitas dan multi-lembaga**
untuk membantu pengelolaan masjid, mushola, TPQ/TPA/LPQ, madrasah, pondok pesantren, serta komunitas
warga dan sosial. Satu akun dapat menjadi pengurus di beberapa lembaga sekaligus, dengan peran yang
berbeda di tiap lembaga dan batas data yang tegas antar lembaga.

Masalah yang ingin dijawab tetap sama sejak Edisi 1.0: data yang tersebar di buku, lembar kerja, dan
pesan instan; pencatatan manual yang sulit ditelusuri; laporan yang terlambat; serta proses
komunikasi yang tidak seragam antar pengurus. Amanah Community tidak memaksa semua lembaga memakai
menu yang sama — yang diseragamkan adalah fondasi keamanan dan strukturnya, bukan isi menunya.

**Visi.** Menjadi sarana digital yang mudah digunakan untuk membantu komunitas mengelola amanah,
kegiatan, dan informasi secara tertib serta bertanggung jawab.

**Misi.**

1. Menyediakan platform yang dapat dikonfigurasi sesuai tata kelola masing-masing lembaga.
2. Memudahkan pencatatan dan pelaporan tanpa mengorbankan ketertelusuran.
3. Memperkuat kontrol akses dan privasi sejak perancangan.
4. Menjamin akses yang layak dari perangkat seluler sebagai jalur utama, bukan tambahan.
5. Menyediakan fondasi yang dapat dikembangkan secara terbuka (MIT) dan berkelanjutan.

**Prinsip kerja.** Amanah dan transparansi; sederhana dan inklusif; privasi sejak perancangan; hak
akses sesuai tanggung jawab; data dapat diekspor; pencatatan perubahan penting; serta pengembangan
bertahap berdasarkan kebutuhan nyata — bukan berdasarkan daftar fitur pesaing.

**Posisi jujur per rilis ini.** Yang sudah bisa dipakai hari ini adalah **fondasi**: identitas akun,
berlembaga-lembaga, peran dan izin berlapis, undangan anggota, pengaturan lembaga, empat bahasa
termasuk tata letak kanan-ke-kiri untuk Arab, bantuan & laporan pengguna, serta cadangan
(backup) terenkripsi. Mesin kas, jadwal waktu ibadah, modul pendidikan, dan sinkronisasi offline
**belum ada**. Rincian per butir ada di [§3](#3-matriks-status-fitur-aktual).

---

## 2. Struktur Organisasi & Lembaga

Fondasi data proyek memakai tiga lapis yang harus dipahami sebelum membaca fitur apa pun:

| Lapis | Tabel di basis data | Istilah di antarmuka | Penjelasan |
| --- | --- | --- | --- |
| Organisasi induk | `organizations` | «Organisasi» | Badan hukum/yayasan pemilik beberapa unit. |
| Unit | `organization_units` | **«Lembaga»** | Masjid, mushola, TPQ, madrasah, pesantren, RT/RW, komunitas. |
| Keanggotaan | `memberships`, `organization_memberships`, `unit_invitations` | «Anggota», «Undangan», «Pengelola» | Siapa berperan apa, di lembaga mana. |

> **Catatan istilah.** Di kode, unit disebut `organization_unit` (dan kolom `unit_id`). Di
> antarmuka pengguna, kata yang dipakai adalah **«Lembaga»** — karena itu yang dipahami pengurus
> masjid atau TPQ. Dokumen ini memakai «lembaga» untuk menyebut unit, dan tetap menyebut
> `organization_unit` ketika membicarakan berkas atau skema.

**Satu lembaga, banyak orang; satu orang, banyak lembaga.** Setiap lembaga punya data, pengurus,
kegiatan, dan pembukuannya sendiri. Satu orang dapat terhubung ke beberapa lembaga tanpa harus punya
identitas ganda; hubungan sebagai wali, peserta didik, pengurus, guru, atau relawan disimpan sebagai
relasi dengan batas aksesnya masing-masing. Data agregat di tingkat organisasi induk hanya terbaca
oleh pemegang izin organisasi (`ORG_*`), bukan otomatis oleh semua pengurus unit.

**Jenis lembaga.** Kolom `institution_type` menyimpan 16 nilai: `MASJID`, `MUSHOLA`, `TPQ`, `TPA`,
`LPQ_OTHER`, `MADRASAH_FORMAL_*`, `MADRASAH_DINIYAH_ULA/WUSTHA/ULYA`, `PESANTREN`, `RT_RW`,
`COMMUNITY`, `SOCIAL_ORGANIZATION`. Perlu ditegaskan: jenis lembaga saat ini dipakai untuk **label
tampilan dan penargetan notifikasi** saja. **Template menu dan modul per jenis lembaga belum ada** —
direktori `src/modules/institutions/` tidak ada — tugasnya kini dipegang `education/`, `finance/`, `inventory/`, dan `platform/`. Itu masuk roadmap ([§7](#7-roadmap--catatan-perubahan-dari-v10)).

**Pemisahan madrasah formal dan diniyah.** MADRASAH_FORMAL (MI, MTs, MA) dan MADRASAH_DINIYAH (Ula,
Wustha, Ulya) sengaja dibedakan agar template menu dan data kelak tidak otomatis disamakan.

**Pengelola platform.** Di atas semua organisasi ada tingkat **platform** dengan peran staf
(`platform_staff`: `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `PLATFORM_SUPPORT`, dan seterusnya) yang
izinya berawalan `platform:`. Izin ini **tidak pernah ditebak** dari nama peran di sisi klien; ia
dibaca dari basis data di server. Staf platform dapat menangani laporan pengguna dan pemeliharaan,
tetapi tidak otomatis boleh membaca data lembaga.

---

## 3. Matriks Status Fitur Aktual

Legenda status: **Berjalan** = dipakai dan ada uji otomatisnya · **Sebagian** = pondasi ada, belum
utuh atau belum terverifikasi di produksi · **Rancangan** = sudah ditulis, belum ada kode ·
**Belum** = belum ada apa pun.

### 3.1 Berjalan

| Fitur | Pengguna Berizin | Status | Bukti |
| --- | --- | --- | --- |
| Registrasi & login akun | Publik (belum masuk) | Berjalan | `workers/index.js` (`/api/auth/register`, `/api/auth/login`), `src/modules/auth/authService.js`, `tests/integration/worker.test.js` |
| Pembatas percobaan login (dua kunci: identifier + IP, jeda bertingkat 15→30→60 menit, HTTP 429 + `Retry-After`) | Semua jalur login | Berjalan | `migrations/0015_login_attempts.sql`, `src/modules/auth/loginAttemptService.js`, `tests/unit/login-attempts.test.js`, `tests/unit/login-attempts-invariant.test.js`, `tests/integration/login-pembatas-percobaan.test.js`, `docs/security/pembatas-percobaan-login.md` |
| Anti-enumerasi akun (jawaban seragam untuk e-mail tidak dikenal) | Publik | Berjalan | `tests/integration/login-antipenebakan.test.js` |
| Ubah kata sandi dari dalam sesi | Setiap pengguna yang sudah masuk | Berjalan | `tests/integration/ubah-kata-sandi.test.js` |
| Pemilih lembaga (konteks aktif) | Anggota ≥1 lembaga | Berjalan | `public/src/app.js` (preferensi konteks), `tests/e2e/pemilih-konteks.mjs` |
| Pengelola organisasi (organisasi, unit/lembaga, izin, notifikasi berskop) | `ORG_OWNER`, `ORG_ADMIN` | Berjalan | `migrations/0010`–`0013`, `src/modules/organization/`, `src/modules/orgs/`, `tests/integration/pengelola-organisasi.test.js`, `tests/e2e/panel-pengelola-organisasi.mjs` |
| Undangan & anggota (kirim, terima, tolak; peran per unit) | Pengurus lembaga ber-`members:*` / `invitations:*` | Berjalan | `migrations/0008_unit_invitations.sql`, `src/modules/members/`, `tests/integration/unit-membership.test.js`, `tests/integration/invitation-response-session.test.js`, `tests/e2e/panel-anggota.mjs` |
| Bantuan & Masukan / Laporan Pengguna (nomor laporan `AC-<tahun>-<nnnn>`, balasan publik + catatan internal, status berjenjang) | Pelapor: semua akun. Panel staf: `platform:reports` | Berjalan | `migrations/0014_support_reports.sql`, `src/modules/support/supportReportService.js`, `docs/BANTUAN-DAN-LAPORAN.md`, `tests/integration/bantuan-dan-laporan.test.js`, `tests/e2e/laporan-pengguna.mjs` |
| Backup/restore terenkripsi berskop organisasi (temuan audit B1–B11 ditutup) | `ORG_OWNER` / `backup:*` | Berjalan | `src/modules/backup/backupService.js`, `tests/unit/backup.test.js`, `tests/audit/backup-adversarial.mjs` (11 probe, 11 AMAN), `docs/audit-temuan.md` |
| Kerangka PWA (dapat dipasang, service worker meng-cache *shell*) | Semua | Berjalan | `public/manifest.webmanifest`, `public/sw.js`, `tests/e2e/flujo-navegador.mjs` |
| Empat bahasa (Indonesia, English, العربية, 简体中文) + tata letak RTL untuk Arab | Semua | Berjalan | `public/src/locales/{id,en,ar,zh-Hans}.js`, `public/src/i18n.js`, `tests/unit/i18n.test.js`, `docs/dukungan-bahasa.md` |
| Notifikasi bertarget per lembaga / kelompok usia + log pengiriman (kanal dalam aplikasi) | Pengurus lembaga, staf platform | Berjalan | `migrations/0002`, `0003`, `0005`, `0009`, `0012`, `src/modules/notifications/`, `tests/integration/notifikasi-organisasi.test.js`, `tests/e2e/panel-pemeliharaan.mjs` |

### 3.2 Sebagian

| Fitur | Pengguna Berizin | Status | Bukti |
| --- | --- | --- | --- |
| Notifikasi Platform & Siaran Organisasi | Staf platform (`platform:*`), pengurus lembaga | Sebagian — pengiriman Web Push (VAPID) **belum teruji di Cloudflare produksi**; yang terbukti baru langganan, log pengiriman, dan penyaringan penerima | `src/modules/notifications/webpush.js`, `src/modules/notifications/platformMaintenanceService.js`, `tests/integration/notifikasi-platform.test.js` |
| Beranda/ringkasan per peran | Semua | Sebagian — kerangka PWA dan menu per peran ada; widget agenda/kas belum | `public/index.html`, `public/src/app.js`, `tests/e2e/captura-dasbor.mjs` |
| Mesin Kas/Keuangan | `finance:*` per unit | Sebagian — **kode, rute, migrasi, dan panel ada**; belum pernah dipakai lembaga mana pun dan belum ada laporan agregat | `src/modules/finance/`, `workers/index.js` (`/api/finance/*`: akun, kategori, periode, pengaturan, transaksi), `migrations/0019`, `0020`, `0031`, `0032`, `0034`, `0035`, `0037`, panel `finance.*` di `public/index.html` |
| Inventaris dan fasilitas | `inventory:*` per unit | Sebagian — **kode, rute, migrasi, dan panel ada** (barang, opname, detail, validasi selisih); belum dipakai di produksi | `src/modules/inventory/`, `workers/index.js` (`/api/inventory/*`: items, stocktakes), `migrations/0021`, `0032`, `0036`, `public/src/inventory-ui.js` |
| Pendidikan: santri, wali, kelas, absensi, penilaian | `student:*`, `class:*` | Sebagian — **santri dan kelas sudah berkode dan berpanel**; wali santri, absensi, penilaian, dan rapor belum ada | `src/modules/education/educationService.js`, `workers/index.js` (`/api/education/students`, `/api/education/classes`), `migrations/0030`, `0038`, `0039`, `0040`, `public/src/education-ui.js` |

### 3.3 Rancangan / Belum

Semua baris di bawah ini **tidak punya kode yang dapat dipakai**. Sebagian izinnya sudah disemai di
migrasi agar skema tidak perlu diubah lagi nanti — itu bukan berarti fiturnya ada.

| Fitur | Pengguna Berizin (rencana) | Status | Bukti / Catatan |
| --- | --- | --- | --- |
| Dana Terikat (dana dengan peruntukan khusus) | `finance:*` | Belum | Mesin kas sudah ada; dana terikat belum punya tabel maupun alur |
| Wakaf Barang & Distribusi | Rancangan | Rancangan | Belum ada skema maupun alur |
| Waktu Ibadah (jadwal sholat, metode, zona waktu, `scheduled()`) | Semua | Belum — hanya kolom preferensi `prayer_reminders`; tidak ada mesin perhitungan, tidak ada handler `scheduled()` | `migrations/` (`notification_preferences`), `workers/index.js` |
| Absensi, penilaian, dan rapor pendidikan | `attendance:*`, `assessment:*`, `report:*` | Belum — izinnya disemai, tabelnya belum ada | Santri dan kelas sudah ada; lihat §3.2 |
| Lupa Sandi via Email | Publik | Belum — rancangan tertulis, belum ada endpoint, belum ada penyedia surel | `docs/security/lupa-password.md` |
| QR Pendaftaran (pendaftaran anggota lewat kode QR) | Rancangan | Rancangan | Belum ada |
| Sinkronisasi Data Offline (IndexedDB / Outbox) | Semua | Belum — service worker hanya meng-cache *shell*; saat koneksi putus aplikasi tampil tetapi tidak dapat menyimpan perubahan | `public/sw.js` (tidak ada IndexedDB di `public/src/`) |
| Backup otomatis Google Drive | Rancangan | Rancangan | Belum ada integrasi apa pun |

> **Cara memverifikasi tabel di atas sendiri.** Status diambil dari isi repositori, bukan dari niat:
> `ls migrations/` (30 migrasi), `ls src/modules/` (auth, backup, education, finance, inventory,
> members, notifications, organization, orgs, platform, rbac, support), dan
> `grep -rl "finance:" src workers` (hasilnya `workers/index.js` — rute keuangan, bukan seed izin saja).
> Direktori `src/modules/institutions/` yang disebut versi v1.1 awal **tidak ada**; padanannya
> `education/`, `finance/`, `inventory/`, dan `platform/`.

---

## 4. Keamanan, Privasi & Tata Kelola

Bagian ini menyebut **apa yang benar-benar ada**, termasuk yang belum ideal. Klaim keamanan tanpa
bukti lebih berbahaya daripada tidak ada klaim sama sekali.

### 4.1 Yang sudah berjalan

- **Pemeriksaan izin di sisi server.** Setiap endpoint memeriksa izin dan cakupan (`unit_id`,
  `organization_id`) di Worker, bukan dengan menyembunyikan menu di peramban. Uji negatifnya ada di
  `tests/integration/otorisasi-unit.test.js`, `otorisasi-organisasi.test.js`, `member-otorisasi.test.js`.
- **Isolasi tenant.** Data satu lembaga tidak terbaca dari lembaga lain, termasuk lewat API langsung.
  Kebocoran pada cadangan organisasi pernah ditemukan (audit B1, B2, B5–B11) lalu ditutup; buktinya
  diuji ulang dengan berkas cadangan yang sengaja dirusak: `tests/audit/backup-adversarial.mjs`
  — **11 probe, 11 AMAN, 0 BOCOR**, per 22 Desember 2026.
- **Header keamanan.** CSP, `X-Frame-Options`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, dan `Permissions-Policy` dipasang dari Worker.
- **PBKDF2 600.000 iterasi** untuk kata sandi, dengan verifikasi waktu-tetap.
- **Pembatas percobaan login** dua kunci (identifier + IP) dengan jeda bertingkat; nilai
  `LOGIN_MAX_ATTEMPTS`, `LOGIN_WINDOW_MINUTES`, `LOGIN_ATTEMPT_RETENTION_HOURS` dapat diatur, dan
  nilai tidak masuk akal jatuh ke bawaan.
- **Anti-enumerasi** pada login: e-mail tidak dikenal dan kata sandi salah menjawab sama.
- **Audit log** ber-`organization_id` untuk perubahan penting (peran, keanggotaan, pengelolaan).
- **Backup terenkripsi** berskop organisasi — kata sandi enkripsi tidak dikirim ke server, jadi
  pemulihan bergantung pada pengurus yang menyimpannya.
- **Catatan internal tetap di server.** Pada modul laporan, balasan `INTERNAL` disaring di SQL,
  bukan disembunyikan di frontend; laporan milik orang lain dijawab **404**, bukan 403.

### 4.2 Batasan yang harus disebut terang-terangan

- **Sesi masih disimpan di `localStorage`.** Token sesi ada di `localStorage` (kunci
  `amanah_token`), sehingga rentan terhadap XSS. Mitigasinya adalah CSP ketat, escape saat
  menampilkan data, dan larangan menyimpan HTML mentah — bukan cookie `HttpOnly`. Rancangan
  pemindahan ke cookie `HttpOnly` + `SameSite` perlu dikerjakan sebelum produksi.
  Rinciannya: `docs/security/sesi-dan-token.md`.
- **Pembatas login memperlambat, tidak mengunci.** Penyerang dengan banyak IP tetap bisa mencoba
  lebih lambat. Tidak ada kunci akun permanen, dan penghitung disimpan di D1 sehingga tertunda
  sebesar latensi basis data.
- **Belum ada MFA/2FA**, belum ada verifikasi e-mail wajib, dan belum ada pemulihan kata sandi
  mandiri — pengguna yang lupa sandi harus diurus manual sampai `lupa-password.md` dikerjakan.
- **Perlindungan data anak belum ada di kode.** Alur persetujuan orang tua/wali, pendaftaran wali
  hukum, dan permintaan penghapusan data anak **belum** dibuat. Karena itu modul pendidikan tidak
  boleh diaktifkan untuk publik sebelum ketiganya ada.
- **Tidak ada pemantauan/observabilitas produksi** (metrik, peringatan kuota, penelusuran galat
  terpusat).
- **Isolasi tingkat organisasi** (peran `organization_memberships`, migrasi 0010) masih berjalan
  menuju lengkap: satu-satunya cara memberi kewenangan tingkat organisasi adalah menggabungkan izin
  seluruh unit. Lihat ADR `docs/decisions/0002-peran-organisasi.md` yang masih berstatus usulan.

### 4.3 Tata kelola

Keputusan teknis dicatat sebagai ADR di `docs/decisions/`; kondisi nyata dicatat di `MEMORIA.md`
dan `docs/audit-temuan.md`. Perubahan skema harus lewat migrasi bernomor dan tidak boleh mengubah
migrasi yang sudah berjalan. Temuan keamanan dilaporkan secara privat
(`SECURITY.md`), tidak lewat issue publik. Data komunitas tidak dijual; sponsor tidak memperoleh
akses ke data anggota, santri, siswa, wali, atau transaksi pribadi.

<!-- perlu konfirmasi pemilik: paragraf perlindungan anak dan pembatasan iklan di bawah ini disalin
     dari Edisi 1.0 dan TIDAK diubah; status implementasinya dilaporkan di §4.2 di atas. -->

Data anak dan peserta didik perlu perlindungan khusus. Akses wali dan petugas dibatasi sesuai
hubungan dan kewenangan. Nilai, absensi, dokumen, serta informasi keluarga tidak boleh menjadi
informasi publik. Hindari pengumpulan data sensitif yang tidak diperlukan dan jangan menargetkan iklan
kepada anak berdasarkan profil atau data pembelajaran.

---

## 5. Keterbatasan & Prasyarat Produksi

Daftar ini sengaja dibuat sebagai **gerbang**, bukan sebagai catatan sampingan. Selama butir berstatus
belum terpenuhi, platform ini adalah **draf pra-rilis** dan bukan layanan yang siap menampung data
nyata lembaga.

### 5.1 Belum siap produksi karena keterbatasan teknis

| Prasyarat | Keadaan sekarang |
| --- | --- |
| Sesi di cookie `HttpOnly` + `SameSite` | Belum — masih `localStorage` |
| Pemulihan kata sandi mandiri (e-mail) | Belum — rancangan saja (`docs/security/lupa-password.md`) |
| Verifikasi e-mail | Belum |
| MFA untuk akun pengelola | Belum |
| Web Push teruji di Cloudflare produksi (VAPID, langganan kedaluwarsa, kuota) | Belum teruji; hanya teruji lokal |
| Uji perangkat Android/iOS nyata | Belum dilakukan |
| Pemantauan, peringatan kuota, penelusuran galat | Belum ada |
| Sinkronisasi offline / penyelesaian konflik | Belum ada — aplikasi tidak dapat menyimpan saat offline |
| Perlindungan data anak (persetujuan wali, penghapusan) | Belum ada — menghalangi modul pendidikan |
| Rencana migrasi & rollback produksi | Belum ditulis |

### 5.2 Prasyarat non-teknis

- Persetujuan pemilik proyek sebelum deployment produksi.
- Peninjauan hukum dan fikih muamalah atas §6 sebelum layanan publik, sponsor, atau penghimpunan
  dana dijalankan.
- Penetapan penanggung jawab data (siapa yang menjawab permintaan koreksi/penghapusan).
- Anggaran yang jelas untuk kuota Cloudflare (Workers, D1) beserta batas pemakaian.

### 5.3 Keterbatasan yang tidak akan hilang

- Notifikasi tidak pernah dijamin tiba tepat pada detiknya: browser, penghemat baterai, dan kebijakan
  sistem operasi dapat menundanya. Audio adzan dapat diblokir bila aplikasi tidak sedang dibuka.
- Data hilang bila pengguna menghapus data peramban — termasuk preferensi konteks lembaga.
- Pemulihan cadangan terenkripsi bergantung pada kata sandi yang dipegang pengurus; kata sandi itu
  tidak dapat dipulihkan oleh platform.

---

## 6. Prinsip Muamalah, Hukum & Pendanaan

> **Batas bagian ini.** Seluruh teks di §6 disalin dari White Paper Edisi 1.0 **tanpa perubahan
> makna**, sesuai keputusan rekonstruksi sebelumnya. Wilayah hukum, etika, dan pendanaan bukan
> kewenangan teknis, sehingga penanda `<!-- perlu konfirmasi pemilik -->` dipakai untuk setiap
> paragraf yang belum difinalkan pemilik proyek.

<!-- perlu konfirmasi pemilik: seluruh §6 di bawah ini disalin dari Edisi 1.0 dan belum difinalkan. -->

Keuangan lembaga dan keuangan pengelola platform harus dipisahkan. Amanah Community berfungsi sebagai
alat pencatatan dan pelaporan, bukan pemilik, kustodian, atau pihak yang otomatis berwenang
memindahkan dana komunitas.

Kategori keuangan disesuaikan dengan lembaga. Dana yang ditetapkan untuk tujuan khusus harus ditandai
dan tidak dialihkan tanpa otorisasi yang sah. Perubahan transaksi penting perlu memiliki jejak audit.

Model pendanaan platform yang dipertimbangkan pada tahap awal adalah sponsor atau kemitraan promosi
yang nyata, transparan, dan memiliki keluaran layanan yang jelas. Materi sponsor harus diberi label,
memiliki durasi dan ketentuan, serta tidak mengakses data pribadi.

Fitur donasi publik, penggalangan dana, dan penghimpunan sumbangan publik tidak diaktifkan dalam
rancangan awal. Aktivasi di masa depan hanya dapat dipertimbangkan setelah status penyelenggara, izin,
kewajiban hukum, dan tata kelola dana ditelaah secara khusus.

Materi promosi harus menghindari penipuan, klaim palsu, manipulasi agama, serta kategori usaha yang
bertentangan dengan kebijakan platform dan prinsip kehati-hatian.

Platform mengedepankan amanah, kejujuran, kejelasan akad, tanggung jawab, perlindungan privasi, dan
pencegahan penyalahgunaan. Catatan keuangan dapat diperiksa oleh pihak berwenang tanpa membuka data
pribadi kepada publik.

Fitur tidak boleh menjanjikan pahala, legitimasi agama, atau keutamaan spiritual sebagai imbalan atas
pembelian layanan. Konten keagamaan harus disajikan secara bertanggung jawab dan tidak menggantikan
otoritas guru, ulama, atau lembaga yang berwenang.

Dokumen ini merupakan rancangan produk, bukan fatwa, nasihat hukum, atau pengesahan kepatuhan.
Operasional nyata perlu ditinjau oleh pihak hukum dan ahli fikih muamalah yang kompeten.

<!-- akhir bagian yang disalin dari Edisi 1.0 -->

---

## 7. Roadmap & Catatan Perubahan dari v1.0

### 7.1 Yang berubah dari v1.0 ke v1.1

1. **Status dipisahkan dari narasi.** Edisi 1.0 menaruh catatan status di dalam paragraf; v1.1
   memakai **matriks** dengan kolom *Pengguna Berizin* dan *Bukti*, sehingga klaim bisa diperiksa
   berkas per berkas.
2. **Bantuan & Masukan naik ke «Berjalan».** Edisi 1.0 belum mencantumkannya (fitur ini baru
   bergabung setelahnya): laporan pengguna dengan nomor `AC-<tahun>-<nnnn>`, balasan publik dan
   catatan internal, serta panel staf `platform:reports`.
3. **Pembatas percobaan login naik ke «Berjalan»** dengan migrasi `0015`, jeda bertingkat, dan uji
   invarian.
4. **Audit cadangan B1–B11 ditutup** dan disebut sebagai bukti keamanan, bukan sebagai janji: berkas
   adversarial membuktikan 11 penolakan.
5. **Istilah diseragamkan.** Di antarmuka, unit disebut **«Lembaga»**, dan modul laporan memakai
   kata **«laporan»** — bukan «tiket». Empat bahasa ikut diseragamkan, termasuk istilah RTL Arab.
6. **Bagian yang belum dikerjakan dinyatakan lebih tegas** (lupa sandi, offline/outbox, waktu
   ibadah, mesin kas, pendidikan, QR pendaftaran, Drive) beserta alasannya.
7. **§5 baru: prasyarat produksi sebagai gerbang**, termasuk sesi `localStorage` yang masih
   menjadi keterbatasan.
8. **Dokumen diterjemahkan** ke Inggris, Arab, dan Mandarin sederhana; versi Indonesia tetap menjadi
   rujukan utama.

### 7.2 Roadmap bertahap

| Tahap | Isi | Keadaan per v1.1 |
| --- | --- | --- |
| 0 | Audit dan inventarisasi kondisi nyata | **Selesai** — `docs/audit-temuan.md`, `MEMORIA.md`, ADR |
| 1 | Fondasi organisasi: organisasi, lembaga, keanggotaan lintas lembaga, peran, izin, pemisahan data | **Hampir selesai** — tersisa peran tingkat organisasi (`0010`, ADR 0002) |
| 2 | Keamanan sesi & pemulihan akun: cookie `HttpOnly`, lupa sandi, verifikasi e-mail | **Berikutnya** — prasyarat produksi |
| 3 | Mesin kas & keuangan: kategori per lembaga, bukti transaksi, dana terikat, laporan, jejak audit | Belum dimulai |
| 4 | Kegiatan, agenda, inventaris | Belum dimulai |
| 5 | Pendidikan: TPQ, madrasah formal/MDT, pesantren — setelah perlindungan data anak | Rancangan |
| 6 | Waktu ibadah & `scheduled()` handler | Separuh: kanal notifikasi sudah ada |
| 7 | Sinkronisasi offline (IndexedDB + outbox), penyelesaian konflik | Belum dirancang dalam kode |
| 8 | Penguatan & perluasan: audit keamanan lanjutan, self-host, pemantauan kuota, uji perangkat nyata | Sebagian |

Urutan ini bukan janji waktu. Yang mengikat hanyalah **syarat**: tahap 3 dan seterusnya tidak naik
ke produksi sebelum prasyarat di §5 terpenuhi.

### 7.3 Kriteria rilis v1.0 (produksi)

Rilis produksi hanya diumumkan jika seluruh butir berikut terbukti, bukan diasumsikan:

1. `npm test` hijau seluruhnya, E2E `tests/e2e/jalankan-semua.mjs` hijau seluruhnya, dan audit
   adversarial cadangan tanpa kebocoran.
2. Sesi tidak lagi di `localStorage`; ada pemulihan kata sandi mandiri.
3. Web Push terbukti bekerja di lingkungan produksi pada sedikitnya dua jenis perangkat.
4. Uji perangkat Android dan iOS nyata terdokumentasi.
5. Rencana migrasi, rollback, dan pemantauan kuota tertulis dan disetujui pemilik proyek.
6. §6 sudah ditinjau pihak hukum dan ahli fikih muamalah.

---

*AMANAH COMMUNITY | White Paper v1.1 — Draf Pra-rilis · 20 Desember 2026 · Bahasa Indonesia (rujukan utama) · Lisensi MIT.*
