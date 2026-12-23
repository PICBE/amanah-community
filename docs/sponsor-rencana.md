# Sponsor opsional — rancangan dan batas

**Status: RANCANGAN. Tidak ada kode sponsor di repositori, dan tidak ada yang boleh ditulis
sebelum keputusan pemilik di §9 diambil.** Dokumen ini mencatat *apa* yang harus diputuskan dan
*apa* yang sudah menjadi batas keras, bukan janji fitur dan bukan jadwal.

Dasar kebijakan: White Paper v1.1 §6 ("Model pendanaan platform … sponsor atau kemitraan promosi yang
nyata, transparan, dan memiliki keluaran layanan yang jelas. Materi sponsor harus diberi label,
memiliki durasi dan ketentuan, serta tidak mengakses data pribadi.")
[`white-paper/white-paper-v1.1.id.md`](white-paper/white-paper-v1.1.id.md).

Ringkasan urutan pekerjaan ada di [`roadmap.md`](roadmap.md); checklist serah terima di
[`handoff-roadmap-dan-sponsor.md`](handoff-roadmap-dan-sponsor.md).

---

## 1. Slot penempatan yang dapat dikonfigurasi

Sponsor **bukan** blok yang ditanam di tengah halaman. Yang dirancang adalah **slot bernama**, dan
setiap slot kosong bila tidak ada materi aktif.

| Slot | Isi | Pintu masuk | Catatan |
| --- | --- | --- | --- |
| `footer.text` | satu baris teks kecil: «Disponsori oleh: [nama]» | footer aplikasi, di bawah tautan sekunder | paling murah, paling sedikit risiko; teks bukan HTML |
| `banner.image` | gambar atau GIF di kotak khusus | satu tempat tetap di bawah header, tidak menempel pada konten | ukuran dan gerak dibatasi (§3) |
| `prayer.slot` | emblem/teks di panel jadwal salat | **hanya setelah modul jadwal salat ada** | informasi ibadah tidak boleh tertutup, terdorong, atau diwarnai oleh materi sponsor (§11) |
| `unit.sidebar` | sponsor per lembaga | panel lembaga | **keputusan pemilik** (§9); risiko: lembaga kecil bisa dipaksa menerima materi yang tidak disukai warganya |

Aturan slot:

1. Slot didefinisikan di satu tempat (daftar nama slot + batas dimensinya), bukan di banyak
   komponen. Menambah slot = menambah satu entri, bukan menyunting komponen.
2. Slot `prayer.*` **tidak** dibuat sebelum Tahap 6 (waktu ibadah) ada di kode. Merancangnya
   sekarang hanya boleh sebagai catatan, dan itu yang dilakukan baris tabel di atas.
3. Tidak ada sponsor di: formulir login/daftar, halaman galat, layar yang meminta izin notifikasi,
   dialog konfirmasi tindakan destruktif, dan halaman cetak/laporan keuangan.

## 2. Tidak ada ruang kosong ketika sponsor mati atau tidak tersedia

Ini syarat penerimaan, bukan saran tampilan:

- Bila tidak ada materi aktif, slot **tidak dirender sama sekali** — bukan dirender kosong, bukan
  diberi bingkai, bukan diberi jarak (`margin`/`padding`/`gap`) yang menyisakan lubang.
- Jarak antarblok memakai pola `gap` pada wadah, atau selektor `:empty`/kelas `tersembunyi`, supaya
  hilangnya slot tidak menyisakan pita kosong.
- Bila materi gagal dimuat (404, jaringan mati, format ditolak), slot diperlakukan seperti
  "tidak ada": elemen dihapus, bukan diganti kotak rusak atau placeholder "sponsor tidak tersedia".
- Uji tampilan (bukan hanya uji data) membandingkan tinggi halaman tanpa sponsor dan dengan sponsor
  yang gagal: selisih tinggi harus **0 px** untuk slot yang gagal.

## 3. Batas dimensi, format, ukuran berkas, animasi, teks alternatif, dan mobile

Angka di bawah adalah **usulan awal**, bukan keputusan. Pemilik boleh mengubah angkanya (§9), tetapi
batasnya harus ada sebelum kode ditulis — tanpa batas, satu berkas 4 MB akan merusak PWA di jaringan
lambat.

| Hal | Usulan awal | Alasan |
| --- | --- | --- |
| Format gambar | PNG, JPEG, WebP, SVG (SVG yang disanitasi) | SVG bisa membawa skrip; lihat §4 |
| GIF | **keputusan pemilik**; bila aktif: satu berkas, ≤ 300 KB, ≤ 5 dtk, tanpa suara | GIF animasi besar adalah penyebab utama PWA terasa berat di Android kelas bawah |
| Ukuran berkas gambar | ≤ 200 KB per slot, total materi aktif ≤ 400 KB | di bawah ambang yang membuat muatan awal membengkak |
| Dimensi | banner ≤ 1200×300 px sumber, ditampilkan ≤ 320 px tinggi di mobile | menjaga rasio dan mencegah gambar memenuhi layar |
| Animasi | bila GIF diizinkan: **tidak** berkedip > 3 kali/detik; patuhi `prefers-reduced-motion` (tampilkan bingkai pertama) | aksesibilitas (WCAG 2.3.1) dan kenyamanan |
| Teks alternatif | wajib, diisi pengelola; bila kosong, materi ditolak | gambar sponsor tanpa `alt` adalah gambar yang tidak punya makna tertulis |
| Mobile | slot tidak boleh menutupi tombol utama, tidak `position: fixed`, tidak memaksa scroll horizontal | uji pada 360×640 dan 390×844 |
| Label | setiap slot mencantumkan kata "Disponsori"/"Sponsored" dalam bahasa aktif | tidak boleh menyamar sebagai konten |

## 4. URL dan aset tervalidasi, tanpa HTML sponsor bebas

- Materi sponsor **tidak pernah** dirender sebagai HTML. Teks nama sponsor di-escape lewat
  `escapeHtml()` yang sudah ada di `public/src/app.js`; gambar dirender sebagai
  `<img src alt width height>`, bukan `innerHTML`.
- URL tautan divalidasi: hanya `https:`, host harus ada di daftar izin yang diisi pengelola platform,
  dan `rel="noopener noreferrer sponsored"` wajib. `javascript:`, `data:`, dan `blob:` ditolak.
- SVG: **jangan** dirender dari URL pihak ketiga. Bila SVG diizinkan, SVG disimpan setelah disanitasi
  (tanpa `<script>`, tanpa `<foreignObject>`, tanpa `on*=`), atau ditolak seluruhnya — keputusan
  pemilik (§9).
- Gambar disajikan dari origin aplikasi (diunggah ke penyimpanan proyek lalu disajikan same-origin),
  bukan di-`<img>` langsung ke CDN sponsor. Alasannya dua: `img-src` di CSP tetap sempit, dan sponsor
  tidak menerima IP/peramban setiap anggota yang membuka aplikasi.

## 5. Label, periode tayang, moderasi, dan mekanisme penolakan

- Setiap materi memiliki: `id`, `slot`, `nama sponsor`, `teks alternatif`, `url tujuan`, `berkas`,
  `mulai`, `selesai`, `status` (`DRAF`, `DITINJAU`, `AKTIF`, `DITOLAK`, `BERAKHIR`), dan `catatan
  penolakan`.
- Tayang hanya bila `AKTIF` **dan** tanggal hari ini di antara `mulai` dan `selesai`. Berakhirnya
  periode mengembalikan slot ke keadaan "tidak ada" (§2), tanpa perlu tindakan manual.
- Perubahan materi tidak langsung tayang: `DRAF` → `DITINJAU` → `AKTIF` oleh peran berbeda
  (pengusul ≠ penyetuju). Jejak audit mencatat siapa menyetujui apa dan kapan.
- Penolakan wajib punya alasan tertulis yang bisa dibaca pengusul; tidak ada penolakan senyap.

## 6. Privasi: tidak ada data anggota, anak, keuangan, atau statistik privat ke sponsor

Batas keras:

- Sistem sponsor **tidak** menerima: nama/email/telepon anggota, data anak/santri, data keuangan
  lembaga, nomor laporan bantuan, isi notifikasi, atau statistik privat per lembaga.
- Tidak ada piksel pelacak, `iframe`, skrip pihak ketiga, atau parameter URL per pengguna. Klik
  dihitung, bila perlu, **di sisi server aplikasi** sebagai angka agregat, bukan dengan pengenal
  per orang.
- Tidak ada profil perilaku dan tidak ada `utm_*` yang membawa identitas. Bila kelak ada pengukuran,
  dasar hukumnya dan cara memperoleh persetujuan harus ditulis lebih dulu (dan itu keputusan pemilik,
  §9).
- Materi sponsor harus tetap bisa ditolak pengguna akhir: paling sedikit, cara menyembunyikan slot
  sponsor disimpan di perangkat (`localStorage`), tanpa mengirim apa pun ke server.

## 7. PWA dan offline-first

- Materi sponsor **tidak** masuk daftar `SHELL` di `public/sw.js`. Shell hanya berisi aset aplikasi.
  Kalau materi sponsor masuk shell, setiap penggantian sponsor memaksa naiknya `VERSION` dan
  mengunduh ulang shell — persis yang harus dihindari.
- Materi sponsor berada di cache terpisah dengan masa berlaku (usulan: 12 jam) dan strategi
  *stale-while-revalidate*: tampilkan yang tersimpan, perbarui di latar.
- Bila offline dan tidak ada materi tersimpan: slot hilang (§2), bukan kotak rusak.
- Batas ukuran total materi aktif (§3) berlaku juga pada cache: tanpa batas, cache perangkat bisa
  membengkak karena aset sponsor.
- Data privat (daftar pengusul, catatan penolakan, riwayat tayang) **tidak** pernah di-cache untuk
  perangkat biasa; hanya respons `/api/*` publik yang boleh, dan saat ini API memang tidak di-cache
  sama sekali (lihat `public/sw.js`: rute `/api/` langsung `return`).
- Tidak ada permintaan jaringan ke host sponsor saat aplikasi dibuka; semua aset same-origin.

## 8. Terpisah dari kas komunitas, tanpa donasi publik

- Sponsor adalah **pemasukan platform**, bukan transaksi lembaga. Ia tidak boleh muncul sebagai baris
  di buku kas, kategori keuangan (lihat `migrations/0019_finance_foundation.sql`), laporan keuangan
  lembaga, atau rekap backup organisasi.
- Fitur donasi publik, penggalangan dana, dan penghimpunan sumbangan publik tetap **tidak aktif**,
  sesuai White Paper §6. Kode sponsor tidak boleh menjadi pintu masuknya (mis. tombol "dukung kami"
  yang membuka pembayaran).
- Materi sponsor tidak boleh memakai bahasa imbalan spiritual ("pahala", "berkah") sebagai dorongan
  membeli — White Paper §6 menutup itu.

## 9. Keputusan pemilik yang belum diambil (jangan diputuskan oleh agen)

| # | Pertanyaan | Mengapa harus pemilik |
| --- | --- | --- |
| 1 | Apakah sponsor masuk ruang lingkup rilis, atau sesudahnya? | mengubah urutan dan gerbang rilis |
| 2 | GIF diizinkan? | biaya performa dan risiko aksesibilitas |
| 3 | URL eksternal langsung diizinkan, atau semua aset same-origin? | privasi (IP anggota) vs kesederhanaan operasional |
| 4 | Ada pengukuran klik? Bila ya, atas dasar apa dan dengan persetujuan bagaimana? | hukum/privasi, bukan teknis |
| 5 | Sponsor per lembaga (`unit.sidebar`) aktif pada MVP? | tata kelola: siapa berhak menyetujui di tiap lembaga |
| 6 | Sponsor di panel jadwal salat: boleh, dan di posisi mana? | menghormati informasi ibadah; juga menunggu Tahap 6 |
| 7 | Siapa yang menyetujui materi: staf platform saja, atau pemilik tiap lembaga juga? | pembagian peran dan audit |
| 8 | Kategori sponsor yang dilarang (lihat §10) — daftar akhirnya | kebijakan, bukan kode |

Selama tabel ini belum terisi, **tidak ada** pekerjaan kode sponsor yang dimulai.

## 10. Pembatasan kategori sponsor (usulan, menunggu §9 butir 8)

Usulan awal, mengacu pada White Paper §6 ("menghindari penipuan, klaim palsu, manipulasi agama, serta
kategori usaha yang bertentangan dengan kebijakan platform dan prinsip kehati-hatian"):

- **Ditolak tanpa pengecualian:** pinjaman berbunga/rentenir, judi dan taruhan, minuman keras dan
  narkotika, rokok/vape, konten dewasa, obat/herbal dengan klaim penyembuhan, skema investasi dengan
  janji keuntungan tetap, dan penipuan/klaim palsu dalam bentuk apa pun.
- **Perlu telaah khusus:** pinjaman syariah, asuransi, politik dan kampanye, yayasan yang
  mengumpulkan donasi, serta produk keuangan lain yang mirip kas komunitas.
- **Ditolak karena konflik peran:** materi yang menyamar sebagai pengumuman lembaga, yang memakai
  logo/nama Amanah Community, atau yang menawarkan jasa yang bersaing dengan modul aplikasi.

Daftar ini usulan; daftar final harus disetujui pemilik dan, bila menyangkut muamalah, ditinjau ahli
fikih sebelum tayang pertama (White Paper §7.3 butir 6).

## 11. Slot jadwal salat: syarat tambahan

Modul jadwal salat **belum ada** (Tahap 6: kanal notifikasi ada, perhitungan dan `scheduled()`
belum). Karena itu slot ini hanya boleh dirancang, tidak dibangun:

1. Sponsor tidak boleh menjadi bagian dari kartu waktu salat itu sendiri — tidak mengubah warna
   latar, tidak menempel di bawah "Maghrib", tidak mendorong daftar waktu ke bawah lipatan.
2. Posisi paling jauh yang boleh dipertimbangkan: **di luar** panel jadwal, dengan pemisah visual.
3. Jam dan nama salat selalu lebih menonjol daripada materi sponsor (ukuran huruf dan kontras).
4. Bila pengguna menyembunyikan sponsor (§6), panel jadwal tetap utuh tanpa celah.
5. Keputusan pemilik §9 butir 6 harus diambil **sebelum** Tahap 6 dirancang, bukan sesudahnya.

## 12. Pengujian penerimaan (harus lulus sebelum fitur dianggap selesai)

| # | Kasus | Bukti yang diharapkan |
| --- | --- | --- |
| 1 | Tidak ada sponsor aktif | slot tidak ada di DOM; tinggi halaman sama dengan versi tanpa fitur |
| 2 | `footer.text` aktif | satu baris teks, di-escape, label "Disponsori", tanpa HTML mentah |
| 3 | `banner.image` aktif (gambar) | `alt` terbaca, dimensi benar, tanpa scroll horizontal di 360×640 |
| 4 | GIF aktif (bila diizinkan) | bingkai pertama tampil saat `prefers-reduced-motion`; ukuran ≤ batas |
| 5 | URL 404 atau host di luar daftar izin | slot hilang; tidak ada kotak rusak; tepat satu galat konsol |
| 6 | Offline, materi belum pernah di-cache | slot hilang, aplikasi tetap terbuka dari shell |
| 7 | Offline, materi sudah di-cache | materi tampil dari cache; tidak ada permintaan jaringan yang menggantung |
| 8 | Periode tayang berakhir | materi hilang tanpa deploy; slot kembali ke keadaan "tidak ada" |
| 9 | Aksesibilitas | dapat dijangkau papan ketik, urutan fokus wajar, label terbaca pembaca layar, kontras memenuhi ambang |
| 10 | Privasi | tangkapan jaringan membuktikan tidak ada permintaan ke host sponsor dan tidak ada data anggota di permintaan |
| 11 | Pemetaan data | laporan keuangan lembaga dan isi backup **tidak** memuat baris sponsor |
| 12 | Moderasi | materi `DITOLAK` tidak pernah tampil; alasan penolakan terbaca pengusul |

Setiap baris tabel di atas harus menjadi satu uji otomatis (unit untuk validasi/logika, e2e untuk
tampilan dan offline) **sebelum** dinyatakan selesai — bukan sesudah.

## 13. Hubungan dengan Exa

Exa Search (rencana di [`security/exa-integration.md`](security/exa-integration.md)) adalah
**integrasi opsional yang bisa dilepas**, bukan dependensi inti, bukan bagian sponsor, dan bukan
prasyarat apa pun. Sampai audit teknis dan pemilihan salah satu dari dua rama Exa selesai
(lihat [`audit-rilis-pra-merge.md`](audit-rilis-pra-merge.md) §3), tidak ada kode Exa yang masuk
`main`. Bila kelak dipakai, ia harus bisa dimatikan dengan konfigurasi, tanpa mengubah data
organisasi, dan kegagalannya tidak boleh membuat aplikasi berhenti bekerja.
