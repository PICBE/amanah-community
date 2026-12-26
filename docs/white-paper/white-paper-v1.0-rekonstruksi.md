# White Paper Amanah Community — Edisi 1.0 (Rekonstruksi)

> **Catatan rekonstruksi.** Direkonstruksi dari `adjuntos/White_Paper_Amanah_Community.pdf`
> (Edisi 1.0, 19 Desember 2026). Bagian hukum, etika, dan pendanaan disalin apa adanya tanpa perubahan.
>
> Berkas PDF asli tetap tersimpan di `adjuntos/`. Revisi hanya menyentuh bagian **fitur (4, 5, 6),
> arsitektur (7), tahapan (11), dan pengujian (12)**, agar selaras dengan kode yang benar-benar ada di
> repositori. Setiap paragraf yang diragukan termasuk wilayah hukum, etika, atau pendanaan **tidak
> diubah** dan diberi penanda `<!-- perlu konfirmasi pemilik -->` bila statusnya ambigu.
>
> Status dokumen: dalam proses pengembangan. Rincian fitur merupakan rancangan dan target bertahap,
> bukan klaim bahwa seluruh fitur telah tersedia.

---

## Daftar Isi

- Ringkasan Eksekutif
1. Latar Belakang dan Tantangan
2. Visi, Misi, dan Prinsip
3. Jenis Lembaga dan Struktur Organisasi
4. Modul dan Fitur Utama
5. Template Berdasarkan Jenis Lembaga
6. Waktu Ibadah dan Notifikasi
7. Arsitektur Teknologi
8. Keamanan, Privasi, dan Perlindungan Anak
9. Tata Kelola Keuangan dan Pendanaan
10. Prinsip Etika dan Nilai Keislaman
11. Tahapan Pengembangan
12. Pengujian dan Kriteria Kesiapan
13. Risiko dan Mitigasi
14. Status dan Komitmen Pengembangan
- Penutup

---

## Ringkasan Eksekutif

Amanah Community adalah konsep platform digital berbasis Progressive Web App (PWA) untuk membantu
pengelolaan masjid, mushola, TPQ/TPA/LPQ, madrasah, pondok pesantren, dan komunitas masyarakat.
Platform dirancang untuk menyatukan administrasi, pencatatan keuangan, kegiatan, komunikasi, dan
layanan pendukung dalam sistem modular yang dapat disesuaikan dengan kebutuhan lembaga.

Masalah yang ingin dijawab meliputi data yang tersebar, pencatatan manual yang sulit ditelusuri,
laporan yang terlambat, serta proses komunikasi yang tidak seragam. Setiap lembaga dapat mengaktifkan
modul yang diperlukan, sementara hak akses membatasi siapa yang dapat melihat atau mengubah data.

Dokumen ini merupakan white paper konsep dan arah pengembangan. Fitur yang dijelaskan sebagai rencana
belum tentu tersedia pada versi berjalan. Implementasi dilakukan bertahap setelah audit aplikasi dan
data, persetujuan pemilik proyek, pengujian, serta evaluasi keamanan dan kepatuhan.

> **Status implementasi (per Desember 2026).** Yang sudah berjalan di repositori: fondasi
> organisasi–unit–keanggotaan, RBAC berlapis, notifikasi bertarget dengan Web Push, backup
> terenkripsi per organisasi, undangan anggota, ubah kata sandi, login dengan pembatasan percobaan,
> audit log ber-`organization_id`, dan antarmuka empat bahasa (Indonesia, Inggris, Arab, Mandarin
> sederhana). Yang **belum** ada: mesin kas, mesin jadwal waktu ibadah, sinkronisasi offline, modul
> dinamis per jenis lembaga, dan pemulihan kata sandi. Rincian per butir ada di §4–§7 dan §11.

## 1. Latar Belakang dan Tantangan

Banyak lembaga mengelola anggota, peserta didik, kas, inventaris, jadwal, dan kegiatan menggunakan
buku, lembar kerja, pesan instan, atau aplikasi terpisah. Hal ini dapat menimbulkan duplikasi data,
kesulitan mencari riwayat, perbedaan format laporan, dan ketergantungan pada satu pengelola.

Kebutuhan tiap lembaga berbeda. Masjid membutuhkan pengelolaan jamaah, pengurus, kegiatan, dan dana
amanah. TPQ memerlukan data santri, wali, kelas, absensi, dan perkembangan pembelajaran. Madrasah
membutuhkan pengelolaan siswa, guru, jadwal, dan penilaian. Pesantren dapat membutuhkan pengelolaan
asrama, kamar, izin keluar, kajian, dan konsumsi.

Amanah Community mengusulkan teknologi yang menyesuaikan tata kelola lembaga, bukan memaksa semua
lembaga menggunakan menu dan proses yang sama.

## 2. Visi, Misi, dan Prinsip

Visi: menjadi sarana digital yang mudah digunakan untuk membantu komunitas mengelola amanah,
kegiatan, dan informasi secara tertib serta bertanggung jawab.

Misi: menyediakan platform yang dapat dikonfigurasi; memudahkan pencatatan dan pelaporan; memperkuat
kontrol akses dan privasi; mendukung akses melalui perangkat seluler; serta menyediakan fondasi yang
dapat dikembangkan secara terbuka dan berkelanjutan.

Prinsip utama: amanah dan transparansi; sederhana dan inklusif; privasi sejak perancangan; hak akses
sesuai tanggung jawab; data dapat diekspor; pencatatan perubahan penting; serta pengembangan bertahap
berdasarkan kebutuhan nyata.

## 3. Jenis Lembaga dan Struktur Organisasi

Platform dirancang untuk masjid/mushola; TPQ/TPA/LPQ; madrasah formal (MI, MTs, MA); Madrasah Diniyah
Takmiliyah (MDT Ula, Wustha, Ulya); pondok pesantren; serta komunitas warga atau sosial.

Istilah madrasah perlu dibedakan antara pendidikan formal dan diniyah agar template menu dan data
tidak disamakan secara otomatis.

Struktur yang diusulkan adalah organisasi induk, unit/lembaga, dan subunit. Satu yayasan dapat
menaungi beberapa unit. Setiap unit memiliki data, pengurus, kegiatan, dan pembukuan sendiri. Data
agregat di tingkat induk hanya dapat dilihat oleh pengguna yang diberi wewenang.

Satu orang dapat terhubung dengan lebih dari satu unit tanpa harus dibuat sebagai identitas orang
yang berbeda. Hubungan sebagai wali, peserta didik, pengurus, guru, atau relawan disimpan sebagai
relasi dengan batas akses yang sesuai.

## 4. Modul dan Fitur Utama

> **Status implementasi per §4.** Kolom "Status" di bawah bukan bagian dari Edisi 1.0 dan
> ditambahkan saat rekonstruksi agar dokumen tidak menjanjikan hal yang tidak ada di kode.

Bagian ini perlu dibaca bersama status berikut.

| Modul | Status nyata di repositori |
| --- | --- |
| Beranda dan ringkasan | Sebagian: kerangka PWA, menu per peran, dan ringkasan belum berupa widget agenda/kas. |
| Manajemen anggota/peserta | Berjalan: `memberships`, undangan anggota (`unit_invitations`), profil anggota, peran unit. |
| Kas dan keuangan | **Belum ada.** Izin `finance:view`, `finance:record`, `finance:approve` sudah disemai di migrasi, tetapi tidak ada tabel transaksi, tidak ada endpoint, dan tidak ada kode yang memakai izin itu. |
| Kegiatan dan agenda | **Belum ada** tabel maupun endpoint kegiatan. |
| Pengumuman dan informasi | Berjalan sebagian: notifikasi bertarget per unit/kelompok/usia dengan Web Push dan log pengiriman. |
| Laporan dan inventaris | **Belum ada** inventaris. Laporan yang ada baru backup/restore organisasi. |
| Bantuan & Masukan (laporan pengguna) | Berjalan: laporan dikirim pengguna, nomor laporan `AC-<tahun>-<nnnn>`, balasan publik + catatan internal, status berjenjang, dan panel «Laporan Pengguna» untuk staf platform. Sengaja **tidak** terikat organisasi (tidak punya `organization_id`, tidak ikut backup organisasi); kontraknya di `docs/BANTUAN-DAN-LAPORAN.md`. |
| Pengaturan lembaga | Berjalan: profil lembaga, ubah kata sandi, empat bahasa, preferensi notifikasi. |

Beranda dan ringkasan: agenda, pengumuman, ringkasan kas, dan tugas sesuai peran pengguna. *(Rancangan;
belum tersedia.)*

Manajemen anggota/peserta: data anggota, pengurus, jamaah, santri, siswa, wali, guru, ustaz/ustazah,
dan relawan sesuai tipe lembaga. Data yang dikumpulkan dibatasi pada kebutuhan yang jelas. *(Tersedia
untuk keanggotaan, peran, dan undangan; profil per jenis lembaga masih berupa data dasar.)*

Kas dan keuangan: pencatatan pemasukan dan pengeluaran, kategori, saldo, bukti transaksi, periode,
laporan, serta dana dengan peruntukan khusus. Sistem membantu pencatatan; sistem bukan pemilik atau
pemegang dana komunitas. *(Belum tersedia. Lihat §11 Tahap 2.)*

Kegiatan dan agenda: perencanaan kegiatan, penanggung jawab, jadwal, kebutuhan, kehadiran, dan
dokumentasi sesuai izin. *(Belum tersedia.)*

Pengumuman dan informasi: distribusi berdasarkan unit, kelompok, atau peran. Informasi pribadi tidak
boleh ditampilkan pada kanal publik. *(Tersedia sebagai notifikasi bertarget dengan Web Push dan log
pengiriman; kanal pengumuman di dalam aplikasi belum ada.)*

Laporan dan inventaris: rekap kas, kegiatan, kehadiran, aset, lokasi, kondisi, penanggung jawab, dan
riwayat pemeliharaan sesuai kebutuhan. *(Belum tersedia selain laporan backup.)*

## 5. Template Berdasarkan Jenis Lembaga

> **Status implementasi per §5.** Tabel `organization_units` sudah menyimpan `institution_type`
> dengan 16 nilai (MASJID, MUSHOLA, TPQ, TPA, LPQ_OTHER, MADRASAH_FORMAL_*, MADRASAH_DINIYAH_*,
> PESANTREN, RT_RW, COMMUNITY, SOCIAL_ORGANIZATION). Namun **template menu dan modul per jenis
> lembaga belum ada**: tidak ada direktori `src/modules/institutions/` — tugasnya kini dipegang
> `src/modules/education/`, `finance/`, `inventory/`, dan `platform/` — dan jenis lembaga saat ini
> hanya dipakai untuk penargetan notifikasi serta label tampilan. Isi §5 tetap berlaku sebagai
> rancangan.

Masjid/mushola: jamaah, pengurus, imam/khatib, muadzin, jadwal kegiatan, inventaris, kas operasional,
dan dana dengan peruntukan khusus.

TPQ/TPA/LPQ: santri, wali santri, pengajar, kelas, jadwal, absensi, materi, serta catatan
perkembangan tahsin atau tahfiz bila diperlukan.

Madrasah formal: siswa, wali murid, guru, kelas, mata pelajaran, jadwal, absensi, penilaian, dan rapor
dengan perlindungan data peserta didik.

Madrasah Diniyah Takmiliyah: santri, pengajar, tingkatan Ula/Wustha/Ulya, jadwal, absensi, materi, dan
evaluasi pembelajaran.

Pondok pesantren: santri, wali, pengasuh, ustaz, asrama, kamar, kajian kitab, tahfiz, absensi, izin
keluar, konsumsi, dan inventaris.

Komunitas warga/sosial: anggota, pengurus, kas, agenda, pengumuman, inventaris, layanan sosial, dan
laporan kegiatan.

## 6. Waktu Ibadah dan Notifikasi

> **Status implementasi per §6.** **Belum ada modul waktu ibadah.** Di repositori hanya terdapat
> kolom preferensi `prayer_reminders` pada `notification_preferences`; tidak ada mesin perhitungan
> jadwal, tidak ada penyimpanan sumber data/metode/zona waktu, dan Worker tidak mengekspor handler
> `scheduled()`. Yang sudah berjalan adalah kanal notifikasinya: langganan Web Push, log pengiriman,
> dan preferensi notifikasi per pengguna. Isi §6 tetap berlaku sebagai rancangan, termasuk seluruh
> batasan push yang disebutkan.

Modul Waktu Ibadah dirancang menampilkan jadwal Subuh, Dzuhur, Ashar, Maghrib, dan Isya berdasarkan
lokasi dan metode perhitungan. Pengguna dapat mengikuti lokasi lembaga, lokasi perangkat dengan izin,
atau memilih lokasi secara manual.

Setiap jadwal perlu menyimpan sumber data, metode, zona waktu, lokasi, dan penyesuaian menit. Untuk
Indonesia, sumber resmi Kementerian Agama diprioritaskan sesuai ketentuan akses. Integrasi API resmi
hanya dilakukan setelah persyaratan, token, batas penggunaan, dan atribusi dipenuhi.

Notifikasi yang direncanakan mencakup pengingat sebelum waktu sholat (contohnya T-5 menit) dan
notifikasi saat waktu masuk. Pengguna dapat mengatur setiap waktu secara terpisah.

Push notification memerlukan izin pengguna, langganan perangkat aktif, koneksi memadai, dan dukungan
sistem operasi. Pengiriman dapat tertunda akibat jaringan, penghemat baterai, atau kebijakan
perangkat. Platform tidak menjanjikan notifikasi selalu tiba tepat pada detik yang sama.

Audio adzan atau pengingat bersifat opsional. Browser dapat membatasi pemutaran audio otomatis,
terutama ketika aplikasi tidak sedang dibuka.

## 7. Arsitektur Teknologi

> **Status implementasi per §7.** Yang sudah ada di repositori: modular monolith JavaScript di atas
> Cloudflare Workers dengan D1 sebagai basis data relasional, sembilan migrasi SQL, PWA dengan Service
> Worker yang meng-cache shell aplikasi, serta antarmuka empat bahasa. Yang **belum** ada: penyimpanan
> lokal IndexedDB, antrean outbox, logika penyelesaian konflik, penyimpanan berkas di R2, dan Cron
> Triggers. Karena itu §7 perlu dibaca sebagai **usulan**, bukan deskripsi keadaan.

Pendekatan yang diusulkan adalah modular monolith: satu aplikasi inti dengan modul yang terpisah
secara logis. Ini lebih sederhana untuk dirawat daripada memecah sistem menjadi banyak layanan mikro
pada tahap awal.

Antarmuka menggunakan PWA agar dapat dipasang ke layar utama melalui browser modern. Service Worker
menangani cache aset dan pengalaman offline. Data lokal dapat disimpan menggunakan IndexedDB,
sementara sinkronisasi ke server berjalan saat koneksi tersedia. *(Saat ini Service Worker baru
meng-cache shell; IndexedDB dan outbox belum diimplementasikan. Selama koneksi terputus, aplikasi
tetap memuat tampilan tetapi tidak dapat menyimpan perubahan.)*

Cloudflare dapat digunakan sebagai salah satu pilihan infrastruktur: Workers untuk logika aplikasi/API,
D1 untuk data relasional, R2 untuk berkas, dan Cron Triggers untuk pekerjaan terjadwal. Kuota dan
harga harus diverifikasi kembali sebelum peluncuran karena dapat berubah. *(Workers dan D1 sudah
dipakai. R2 dan Cron Triggers belum dipakai.)*

Sinkronisasi perlu menangani konflik perubahan, operasi berulang, antrean offline, status sinkronisasi,
dan pencatatan kesalahan. Transaksi keuangan memerlukan aturan konsistensi lebih ketat daripada
catatan tampilan biasa. *(Belum dirancang dalam kode.)*

Distribusi direncanakan secara hibrida: layanan terpusat untuk komunitas yang ingin langsung
menggunakan platform, serta opsi self-host/fork bagi organisasi yang memiliki kemampuan teknis dan
akun infrastrukturnya sendiri.

## 8. Keamanan, Privasi, dan Perlindungan Anak

<!-- perlu konfirmasi pemilik: paragraf perlindungan anak dan pembatasan iklan di bawah ini tidak
     diubah saat rekonstruksi; status implementasinya dilaporkan di luar teks, di bawah bagian ini. -->

Setiap organisasi dan unit harus memiliki batas data yang tegas (tenant isolation). Pengguna hanya
dapat mengakses data sesuai organisasi, unit, peran, dan izin. Pemeriksaan akses wajib dilakukan di
sisi server, bukan hanya dengan menyembunyikan menu.

Kontrol minimum meliputi autentikasi aman, pengelolaan sesi, validasi input, perlindungan akses lintas
organisasi, pembatasan percobaan login, pencadangan, pemulihan, audit log, dan pengelolaan rahasia
konfigurasi.

Data anak dan peserta didik perlu perlindungan khusus. Akses wali dan petugas dibatasi sesuai
hubungan dan kewenangan. Nilai, absensi, dokumen, serta informasi keluarga tidak boleh menjadi
informasi publik. Hindari pengumpulan data sensitif yang tidak diperlukan dan jangan menargetkan iklan
kepada anak berdasarkan profil atau data pembelajaran.

Pengguna perlu diberi informasi mengenai data yang dikumpulkan, tujuan penggunaan, retensi,
pembagian, hak akses, serta mekanisme koreksi dan penghapusan sesuai ketentuan.

Data komunitas tidak boleh dijual. Sponsor tidak memperoleh akses ke data anggota, santri, siswa,
wali, atau transaksi pribadi.

**Catatan status (bukan bagian teks Edisi 1.0).** Yang sudah berjalan: pemeriksaan izin di sisi
server, isolasi per unit, header keamanan (CSP, `X-Frame-Options`, `nosniff`, `no-referrer`,
`Permissions-Policy`), audit log, dan backup terenkripsi. Yang **belum** berjalan: alur persetujuan
orang tua/wali, pendaftaran wali hukum, dan mekanisme permintaan penghapusan data anak — ketiganya
belum ada di kode dan menjadi syarat sebelum modul pendidikan diaktifkan untuk publik.

## 9. Tata Kelola Keuangan dan Pendanaan

<!-- perlu konfirmasi pemilik: bagian pendanaan tidak diubah. -->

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

## 10. Prinsip Etika dan Nilai Keislaman

Platform mengedepankan amanah, kejujuran, kejelasan akad, tanggung jawab, perlindungan privasi, dan
pencegahan penyalahgunaan. Catatan keuangan dapat diperiksa oleh pihak berwenang tanpa membuka data
pribadi kepada publik.

Fitur tidak boleh menjanjikan pahala, legitimasi agama, atau keutamaan spiritual sebagai imbalan atas
pembelian layanan. Konten keagamaan harus disajikan secara bertanggung jawab dan tidak menggantikan
otoritas guru, ulama, atau lembaga yang berwenang.

Dokumen ini merupakan rancangan produk, bukan fatwa, nasihat hukum, atau pengesahan kepatuhan.
Operasional nyata perlu ditinjau oleh pihak hukum dan ahli fikih muamalah yang kompeten.

## 11. Tahapan Pengembangan

Tahap 0 — Audit dan inventarisasi: memeriksa aplikasi berjalan, struktur data, fitur, keamanan, PWA,
dan perubahan repositori. Tidak menghapus atau mengubah data produksi. *(Selesai: audit kode,
inventarisasi 9 migrasi/23 tabel/40 endpoint, dan pencatatan kondisi nyata di `MEMORIA.md` serta
`docs/decisions/`.)*

Tahap 1 — Fondasi organisasi: organisasi induk, unit, keanggotaan lintas unit, peran, izin, dan
pemisahan data. *(Hampir selesai. Sudah ada: organisasi, unit, keanggotaan unit, peran dan izin
berlapis, undangan anggota, audit log. Sedang dikerjakan: peran tingkat organisasi
(`organization_memberships`, migrasi 0010) karena satu-satunya cara memberi kewenangan organisasi saat
ini adalah menggabungkan izin seluruh unit — lihat ADR 0002.)*

Tahap 2 — Keuangan dan kegiatan: mesin kas, kategori per lembaga, bukti transaksi, laporan, agenda, dan
inventaris. *(Belum dimulai. Izin `finance:*` sudah disemai dan belum dipakai kode mana pun.)*

Tahap 3 — Pendidikan dan pesantren: modul TPQ, madrasah formal/MDT, serta pesantren sesuai prioritas
dan hasil validasi kebutuhan. *(Belum dimulai. Bergantung pada perlindungan data anak di §8.)*

Tahap 4 — Waktu ibadah dan notifikasi: sumber jadwal, zona waktu, preferensi pengguna, Web Push, log
pengiriman, dan uji perangkat. *(Separuh: Web Push, log pengiriman, dan preferensi sudah berjalan;
sumber jadwal, zona waktu, dan `scheduled()` handler belum ada.)*

Tahap 5 — Penguatan dan perluasan: audit keamanan, pemulihan cadangan, dokumentasi, opsi self-host,
pemantauan kuota, dan evaluasi operasional. *(Sebagian: backup terenkripsi per organisasi dan
dokumentasi sudah ada.)*

## 12. Pengujian dan Kriteria Kesiapan

> **Status pengujian saat ini** (diverifikasi ulang 2026-12-22). `npm test` **256/256 lulus**
> (`node --test "tests/**/*.test.js"`, 29 suite), termasuk uji hak akses, validasi input, pembatas
> percobaan login, backup/restore, dan Bantuan & Masukan. `node tests/e2e/jalankan-semua.mjs`
> menjalankan **delapan** berkas E2E (±168 pemeriksaan) dan semuanya lulus. Di luar `npm test` ada berkas adversarial
> `tests/audit/backup-adversarial.mjs`: **11 probe, 11 AMAN, 0 BOCOR**. Yang **belum** diuji karena
> fiturnya belum ada: skenario offline/sinkronisasi, konflik, keuangan, dan jadwal waktu ibadah.
> Pengujian perangkat Android/iOS nyata juga belum dilakukan.

Setiap modul perlu melewati pengujian unit, integrasi, hak akses, validasi data, skenario offline,
sinkronisasi, konflik, pemulihan cadangan, dan pengujian perangkat Android/iOS yang didukung.

Uji multi-organisasi harus membuktikan bahwa pengguna satu lembaga tidak dapat membaca atau mengubah
data lembaga lain, termasuk melalui API langsung. *(Sudah diuji untuk tingkat unit; pemisahan pada
tingkat organisasi menyusul bersama peran organisasi.)*

Uji keuangan mencakup saldo, transaksi ganda, pembatalan/koreksi, dana terikat, periode laporan, dan
jejak audit. *(Ditunda sampai mesin kas ada.)*

Uji notifikasi mencakup izin ditolak, langganan kedaluwarsa, perangkat offline, zona waktu, perubahan
jadwal, pengiriman duplikat, dan keterlambatan push. *(Sebagian: izin ditolak, langganan kedaluwarsa,
dan pengiriman duplikat sudah diuji; zona waktu dan perubahan jadwal menyusul bersama modul waktu
ibadah.)*

Peluncuran produksi memerlukan persetujuan pemilik proyek setelah hasil audit, rencana migrasi, rencana
rollback, dan hasil pengujian disampaikan.

## 13. Risiko dan Mitigasi

Kompleksitas fitur: gunakan modul bertahap dan jangan aktifkan seluruh menu sekaligus.

Kebocoran data antar lembaga: terapkan isolasi tenant di server, pengujian negatif, dan audit log.

Kehilangan data saat offline/sinkronisasi: gunakan antrean transaksi, idempotency key, pencadangan, dan
prosedur pemulihan.

Ketergantungan kuota cloud: pantau pemakaian, tetapkan batas, siapkan peringatan, dan dokumentasikan
opsi pemindahan atau self-host.

Ketidakpastian hukum: lakukan peninjauan sebelum layanan publik, pemrosesan data anak, sponsor, atau
penghimpunan dana dijalankan.

Ekspektasi notifikasi: jelaskan batasan browser dan sistem operasi, sediakan pengaturan, serta hindari
klaim pengiriman real-time absolut.

## 14. Status dan Komitmen Pengembangan

Amanah Community diposisikan sebagai proyek yang sedang dalam proses pengembangan. Aplikasi dasar
Amanah Kas/Mushola menjadi fondasi awal, namun perlu audit menyeluruh sebelum fitur perluasan dianggap
siap.

Daftar fitur dalam white paper ini adalah arah dan rancangan pengembangan, bukan pernyataan bahwa
seluruh fitur sudah tersedia, sudah diuji, atau sudah dapat digunakan oleh publik.

Prinsip pelaksanaan: audit terlebih dahulu; dokumentasikan kondisi nyata; jaga data dan fitur yang
sudah berjalan; implementasikan bertahap; uji sebelum rilis; dan lakukan deployment produksi hanya
setelah persetujuan pemilik proyek.

## Penutup

Amanah Community ingin menghadirkan teknologi yang membantu komunitas bekerja lebih tertib tanpa
menghilangkan nilai gotong royong, kepercayaan, dan tanggung jawab. Keberhasilan platform tidak hanya
diukur dari banyaknya fitur, tetapi dari kemudahan penggunaan, keamanan data, kejelasan laporan, dan
manfaat nyata bagi lembaga.

Teknologi untuk umat, dengan penuh amanah.

---

*AMANAH COMMUNITY | White Paper Konsep — Edisi 1.0, rekonstruksi dari PDF 19 Desember 2026.*
