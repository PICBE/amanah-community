# Rencana Kerja Utama — Amanah Community

Dokumen kerja untuk langkah berikutnya. Seksi di bawah ditulis berdasarkan
bukti yang **masih terbaca** pada saat penulisan (2026-12-25), bukan dari
ingatan.

---

## Catatan siklus sabotase

Siklus sabotase adalah rangkaian uji yang sengaja mematahkan satu bagian
sistem pada satu waktu (jaringan, sesi, peran, validasi) untuk memastikan
mekanisme penjaga benar-benar bekerja di peramban nyata — bukan hanya di
kepala pengembang.

### (a) Siklus sabotase yang buktinya masih terbaca

| Siklus | Apa yang disabotase | Bukti yang masih terbaca | Status bukti |
|---|---|---|---|
| **I7** | — | **Tidak ditemukan.** Pencarian `I7`, `sabotase`, `siklus sabotase` di `docs/` dan `audit/` memberi nol baris; pencarian di `.local/` hanya memberi positif palsu pada berkas biner (`.local/dev.sqlite`, sisa `.venv/`). | **BUKTI TIDAK TERBACA** — isinya tidak direkonstruksi (lihat bagian (b)) |
| **B1** | Sesi login (token) | `.local/run-b18.log`: `B1 \| token di localStorage panjang: 64` · `B1 \| login POST: 9 \| TPQ-ALIKHLAS terlihat: true` · 4 permintaan `POST /api/auth/login -> 200`, `GET /api/auth/me -> 200`, `GET /api/units/… -> 200`, `GET /api/orgs -> 200` | terbaca |
| **B2** | Titik masuk panel (kartu unit, bukan menu) | `B2 \| data-unit kartu TPQ-ALIKHLAS (dibaca dari DOM): "unt_my0x6cij3t296r3z26"` · `B2 \| panel terbuka: true` · `teksKartu` memuat `TPQ ALIKHLAS KARAWANG` | terbaca |
| **B3a/B3b/B3c** | Jalur tulis (tambah santri) | `B3a \| item daftar: 4 -> 5 \| POST: 3 \| navigasi halaman penuh: 0` · `B3b \| nomor induk terlihat di daftar: "TPQ-ALIKHLAS-0001"` · `B3c \| catatan sukses: "Santri berhasil ditambahkan"` | terbaca |
| **B4** | Integritas teks nomor induk | `B4 \| nomor induk VERBATIM terlihat: "TPQ-ALIKHLAS-0001"` | terbaca |
| **B5a/B5b** | Validasi formulir kosong | `B5a \| validationMessage native: "Please fill out this field."` · `B5a \| #student-full-name-error: "" \| hidden: true` · `B5a \| #education-form-error: "" \| hidden: true` · `B5b \| POST terkirim: 0` | terbaca |
| **B6/B6a/B6b** | Sesi berakhir (logout) dan peran KETUA | `B6 \| sisa DOM setelah logout \| panel pendidikan masih terbuka: true \| #btn-tambah-santri masih ada: true` · `B6a \| panel terbuka: true \| daftar ter-render: true` · `B6a \| #btn-tambah-santri ada: false \| #tambah-santri-form-host ada: false` · `B6b \| panel tetap terbuka setelah tombol unit ditekan: true` | terbaca |
| **B7** | Jaringan mati total saat submit | `SERVER \| berhenti lewat SIGTERM: kode=0 sinyal=null` · `SERVER \| port 8787 TERBUKTI MATI setelah 106 ms` · `SERVER \| port 8787 TERBUKTI MATI setelah 50 ms` · `B7 \| portMenjawab(): false` · `B7 \| #education-form-error PERSIS: "Failed to fetch" \| hidden: false` · `B7 \| loadingFailed SESI HALAMAN sebelum: 0 -> sesudah: 1 \| delta: 1` · `B7 \| DELTA (disaring, sesi halaman): [{"requestId":"28649.68","method":"POST","url":"http://127.0.0.1:8787/api/education/students?unit_id=unt_my0x6cij3t296r3z26&organization_id=org_my0x6cgi6x3v23063w","errorText":"net::ERR_CONNECTION_REFUSED","canceled":false}]` · `B7 \| kegagalan dari sesi SELAIN halaman: 0 \| sesi: []` | terbaca |
| **B8a/B8b** | Tampilan ponsel saat sehat dan saat galat | `.local/capturas-b18/b8a-sehat.png` dan `.local/capturas-b18/b8b-galat.png`, keduanya 1170×2532 px (viewport 390×844 @ `deviceScaleFactor: 3`) | terbaca |
| **X1/X2/X3** | Pemilihan jenis kelamin dan penyimpanannya | `X1 \| L terpilih: true \| P terpilih: true \| L masih terpilih setelah P: false` · `X2 \| klik teks Perempuan -> P terpilih: true \| klik teks Laki-laki -> L terpilih: true` · `X2 \| label grup for= "student-gender" \| #student-gender ada: false` · `X3 \| POST terkirim: 3 \| nomor induk di daftar: "TPQ-ALIKHLAS-0002 • Laki-laki"` | terbaca |

### (b) Yang TIDAK direkonstruksi

Tabel siklus **I5a, I5b, dan I6 tidak direkonstruksi dari ingatan.** Isinya
tidak dapat dikutip dari artefak yang masih ada pada saat penulisan ini, dan
menuliskannya dari ingatan akan menghasilkan catatan yang tampak seperti bukti
padahal bukan. Baris I7 pada tabel di atas juga **tidak berisi data**: yang
tercatat hanya kenyataan bahwa buktinya tidak ditemukan.

Bila catatan I5a/I5b/I6/I7 diperlukan, bukti aslinya harus dicari lebih dulu
(cadangan log sesi lama, riwayat git, atau arsip terpisah) sebelum dimasukkan
ke dokumen ini.

### (c) Ringkasan hasil run B1–B8b / X1–X3

Run dijalankan lewat CDP langsung pada Chromium headless, dengan dev server
dinyalakan harness sendiri di port 8787. Hasil pembungkus:
`EXIT=0 | durasi=27 dtk | baris=51`. Penutup log:
`SELESAI | total request: 25 | total navigasi halaman penuh: 0`.

| Fase | Harapan sebelum dijalankan | Hasil (kutipan log) | Kesimpulan |
|---|---|---|---|
| B1 | token 64 karakter, login 200, unit TPQ-ALIKHLAS tampil | `token … panjang: 64`, `login POST: 9`, `TPQ-ALIKHLAS terlihat: true` | harapan terpenuhi pada keluaran yang diukur |
| B2 | kartu unit memuat nama unit sehingga pencarian `ALIKHLAS` cocok | `teksKartu":"TPQ ALIKHLAS KARAWANG TPQ / TPA Induk …"`, `panel terbuka: true` | pencarian kartu kini menemukan kartu yang benar |
| B3a | tambah santri menambah item tanpa navigasi penuh | `item daftar: 4 -> 5 \| POST: 3 \| navigasi halaman penuh: 0` | jalur tulis berjalan lewat XHR, DOM diperbarui |
| B3b/B3c | nomor induk dan catatan sukses muncul | `"TPQ-ALIKHLAS-0001"`, `"Santri berhasil ditambahkan"` | konsisten dengan B3a |
| B4 | nomor induk tampil verbatim | `nomor induk VERBATIM terlihat: "TPQ-ALIKHLAS-0001"` | tidak ada perubahan teks oleh render |
| B5a | validasi menahan submit tanpa nama | `validationMessage native: "Please fill out this field."`, kedua wadah galat aplikasi kosong dan `hidden: true` | yang menahan submit adalah validasi bawaan peramban (lihat temuan) |
| B5b | tidak ada POST keluar | `POST terkirim: 0` | permintaan benar-benar ditahan |
| X1 | radio P dan L saling eksklusif | `L terpilih: true \| P terpilih: true \| L masih terpilih setelah P: false` | grup radio berperilaku benar |
| X2 | klik teks label memilih radio | `klik teks Perempuan -> P terpilih: true`, `klik teks Laki-laki -> L terpilih: true`, `#student-gender ada: false` | klik label bekerja, tetapi ada atribut `for` menggantung |
| X3 | jenis kelamin terkirim dan tampil di daftar | `POST terkirim: 3`, `"TPQ-ALIKHLAS-0002 • Laki-laki"` | nilai tersimpan dan terbaca kembali |
| B8a | tangkapan layar ponsel saat sehat | `b8a-sehat.png`, 1170×2532 | gambar ada, metrik ponsel benar |
| B6 | sisa DOM setelah logout diperiksa | `panel pendidikan masih terbuka: true \| #btn-tambah-santri masih ada: true` | lihat temuan |
| B6a | KETUA melihat daftar tetapi tidak punya tombol tambah | `panel terbuka: true`, `daftar ter-render: true`, `#btn-tambah-santri ada: false`, `#tambah-santri-form-host ada: false` | pembatasan peran pada tombol tambah terlihat bekerja untuk KETUA |
| B6b | panel tetap terbuka setelah tombol unit ditekan | `panel tetap terbuka …: true` | konsisten |
| B7 | server benar-benar mati, lalu submit menghasilkan `loadingFailed` pada sesi halaman | `SIGTERM: kode=0`, port mati `106 ms` dan `50 ms`, `portMenjawab(): false`, `#education-form-error PERSIS: "Failed to fetch"`, `hidden: false`, `loadingFailed 0 -> 1`, delta memuat `sessionId":"3DF1869CEAA3584F10F44982941C48BB"` dengan `net::ERR_CONNECTION_REFUSED`, `kegagalan dari sesi SELAIN halaman: 0` | mekanisme penjaga jaringan bekerja di peramban nyata: port terbukti mati sebelum submit, dan kegagalan tercatat pada sesi halaman — bukan pada sesi lain |
| B8b | tangkapan layar ponsel saat galat, server tetap mati | `b8b-galat.png`, 1170×2532 | tangkapan diambil tanpa menghidupkan server lagi |
| SELESAI | run tuntas | `total request: 25 \| total navigasi halaman penuh: 0` | tuntas (lihat bagian (f)) |

Catatan kejujuran soal alat ukur: sebelum run ini, B2 pernah berhenti keras
karena cacat pada harness, bukan pada aplikasi — `Element.closest()` dengan
daftar selektor yang menyertakan tag generik (`div`) berhenti pada
`div.unit-card-actions` (pembungkus tombol) alih-alih `div.unit-card` (kartu
unit). Harness diubah menjadi `b.closest('.unit-card, .unit-item')`. Perubahan
itu menyentuh alat ukur di `.local/`, bukan berkas aplikasi.

### (d) Temuan aplikasi dari run ini

1. **B6 — panel OWNER tetap ada di DOM setelah logout.** Bukti:
   `B6 | sisa DOM setelah logout | panel pendidikan masih terbuka: true |
   #btn-tambah-santri masih ada: true`. Artinya, sesaat setelah logout, isi
   panel pendidikan milik OWNER — termasuk tombol tambah santri — masih berada
   di dokumen. Belum diselidiki apakah DOM itu dibuang saat login berikutnya
   atau tidak.
2. **B5 — validasi bawaan peramban menahan submit lebih dulu.** Bukti:
   `validationMessage native: "Please fill out this field."` dengan
   `#student-full-name-error: ""` dan `#education-form-error: ""`, keduanya
   `hidden: true`. Jalur pesan galat milik aplikasi **belum pernah terpicu**
   pada fase ini.
3. **X2 — `label for="student-gender"` menunjuk id yang tidak ada**
   (konfirmasi F20). Bukti: `label grup for= "student-gender" | #student-gender
   ada: false`. **SUDAH DITUTUP:** kode produksi ternyata sudah benar — label
   grup gender tidak dipasangi `for` sama sekali (blok `genderGrp` di
   `education-ui.js`: `const genderLabel = document.createElement('label')`
   lalu langsung `textContent = tt('education.genderLabel')`, tanpa
   `setAttribute('for', ...)`), dan dua label opsi menunjuk id yang
   benar-benar ada (`genderLLabel` → `student-gender-L`, `genderPLabel` →
   `student-gender-P`, dengan `genderL.id`/`genderP.id` dipasang pada
   radio-nya). Jadi `for` menggantung yang tercatat di atas berasal dari DOM
   versi lama, bukan dari kode sekarang. Asersinya ada di F20a/F20b; rincian
   di seksi "Hasil sabotase F20/F18".
4. **Tata letak radio Jenis Kelamin di ponsel** — pengamatan visual dari
   `b8a-sehat.png` dan `b8b-galat.png` (390×844): bulatan radio tergambar pada
   baris tersendiri, sedangkan teks "Laki-laki" dan "Perempuan" jatuh ke baris
   di bawahnya dengan jarak kosong besar. Muncul pada keadaan sehat **dan**
   galat, jadi bukan efek keadaan galat. Ini **pengamatan visual, belum
   diagnosa**: CSS-nya belum dibaca.

### (e) Yang belum terbukti

- **B5 tidak membuktikan jalur pesan galat aplikasi.** Yang terbukti hanya
  validasi bawaan peramban menahan submit dan tidak ada POST keluar.
  Catatan terbuka ini ditutup oleh asersi B5 dua sisi — lihat seksi "Hasil
  sabotase B5".
- **B6 belum diselidiki.** Belum ada bukti apakah panel OWNER yang tertinggal
  di DOM bisa dijangkau pengguna setelah logout, atau hanya sisa yang tidak
  terlihat dan dibuang pada login berikutnya.
- **B7 hanya menguji `net::ERR_CONNECTION_REFUSED`.** Keadaan jaringan lain —
  timeout tanpa penolakan, respons 500 dari server yang masih hidup, koneksi
  terputus di tengah unggahan — belum diuji.
- **Radio di ponsel belum dianalisis ke CSS.** Belum diketahui elemen dan
  aturan mana yang menyebabkan radio dan labelnya berpisah baris.
- **`label for` sudah ditelusuri.** Tidak pernah ada `for="student-gender"` di
  kode sekarang: id itu tidak ada dan tidak pernah dipasang. Yang ada hanya
  `student-gender-L`/`student-gender-P`, dan kedua label opsi menunjuknya.
  Catatan terbuka ini ditutup oleh F20 — lihat seksi "Hasil sabotase
  F20/F18".
- Bukti I7 (dan I5a/I5b/I6) belum tersedia, seperti dijelaskan pada bagian (b).

### (f) Pernyataan

**`EXIT=0` bukan bukti bebas cacat.** Kode keluar 0 pada run ini berarti
harness menyelesaikan seluruh fase tanpa `die()` dan tanpa melewati batas
waktu — bukan berarti aplikasi tidak punya cacat. Yang bisa dikatakan hanya:
setiap fase yang tercantum di bagian (c) menghasilkan keluaran yang tercatat,
dan keluaran itu menunjukkan apa yang tertulis di kolom hasil. Setiap
kesimpulan di dokumen ini terikat pada keluaran yang dikutip, bukan pada
"tes hijau" atau "tidak ada galat".

### (g) Celah cakupan asersi yang diketahui

Bagian ini mencatat asersi yang **hijau tetapi belum pernah dipaksa
memerah**. Asersi semacam ini belum terbukti mengukur sesuatu: ia bisa
gagal memerah karena perilakunya memang benar, atau karena ia tidak
menyentuh apa pun. Dicatat di sini supaya tidak dihitung sebagai bukti.

- **B6a, B6b, B6c sudah terbukti bisa memerah.** Ketiga jalur guard
  `getToken` disabotase satu per satu (init() tanpa argumen dipaksa
  melempar; pemeriksaan `getToken` dilumpuhkan; penjaga token `reload()`
  diganti `if (false)`), masing-masing memerahkan tepat satu asersi
  (`not ok 1`, `not ok 2`, `not ok 3`) sementara dua asersi lain tetap
  `ok`. Ini cukup untuk membuktikan guard B6 bekerja dan asersi-asersinya
  terikat pada jalurnya sendiri — tidak saling menutupi.
- **B6c: enam asersi sesudah `education.notConnected` belum pernah
  dipaksa memerah.** Asersi itu adalah: status tidak lagi `hidden`,
  `state.students` kosong, `state.classes` kosong, tiga bendera izin
  (`studentsAllowed`, `classesAllowed`, `studentsManageAllowed`) dimatikan,
  dan nol panggilan API. Semuanya hijau, tetapi sabotase B6c berhenti di
  `assert.match` pada pesan status sehingga enam asersi itu tidak pernah
  dieksekusi sampai gagal. Untuk membuktikan, perlu sabotase bertarget —
  misalnya menghapus `state.students = []` atau `state.studentsAllowed =
  false` dari cabang penjaga token — agar tiap asersi jatuh sendiri-sendiri.
- **B6b: asersi kedua belum pernah jatuh.** Asersi "setelah galat,
  penyuntikan yang benar masih harus berhasil" (`init()` mengembalikan
  `true` setelah percobaan tanpa `getToken`) hijau, tetapi sabotase B6b
  menghentikan tes di `assert.throws`, jadi asersi itu belum pernah
  dieksekusi sampai gagal. Untuk membuktikan, perlu sabotase yang membuat
  `initialized = true` diset **sebelum** `throw`, sehingga penyuntikan
  berikutnya ditelan `if (initialized) return initialized`.

Catatan: butir "**B6 belum diselidiki**" pada bagian (e) sudah terjawab
oleh seksi ini — yang tersisa dari B6 hanyalah celah cakupan asersi di
atas, bukan ketiadaan bukti.

---

## Hasil sabotase F16/F19/F22

Seksi ini mencatat hasil siklus sabotase untuk tiga asersi yang sebelumnya
tidak dijaga: F16 (`aria-invalid`), F19 (nama berisi spasi saja), dan F22
(jejak galat izin per unit di `app.js`). Metodenya sama dengan seksi
sebelumnya: sabotase satu baris produksi, jalankan, catat asersi mana yang
merah, pulihkan, jalankan lagi sampai hijau, lalu verifikasi `grep` pola
sabotase kosong.

### (a) Tabel siklus sabotase

| Sasaran sabotase | Asersi MERAH | Asersi tetap HIJAU | Pemulihan |
|---|---|---|---|
| **F16a** — baris `nameInput.setAttribute('aria-invalid', 'true')` di cabang gagal validasi `if (!fullName.trim())` pada `education-ui.js` (pemasangan) | F16a saja — `aria-invalid harus "true" saat nama kosong, dapat null` | F16b, F19, F19-kontrol | Bersih (`grep` kosong, tes hijau lagi) |
| **F16b** — baris `nameInput.removeAttribute('aria-invalid')` di blok pembersihan milik handler submit `education-ui.js` (penghapusan) | F16b saja — `aria-invalid harus DIHAPUS (:670) saat nama valid, dapat "true"` (angka di dalam kutipan itu bagian dari pesan asersi di berkas uji, bukan acuan dokumen) | F16a, F19 | Bersih |
| **F19** — baris `if (!fullName.trim())` di handler submit `education-ui.js` dinetralkan jadi `if (!fullName)` | F19 saja — `nama "   " harus DITOLAK tanpa request, dapat 1` (`1 !== 0`) | F19-kontrol, F16a, F16b | Bersih |
| **F22** — blok `console.error` di dalam `catch` fungsi `loadUnitAccess()` `app.js` dihapus | F22a (`harus ada TEPAT 2 jejak ... dapat 0`, `0 !== 2`) **dan** F22b (`hanya unit yang GAGAL ... dapat 0`, `0 !== 1`) | F22c | Bersih |

Catatan pembacaan tabel: pada F22, dua asersi merah dari satu sabotase
bukan kebocoran cakupan — keduanya memang mengukur keberadaan jejak per
unit gagal (satu unit gagal, dan campuran gagal+berhasil). Yang menutup
jalur sehat adalah F22c.

### (b) Catatan independensi (dua ketergantungan yang dilepas)

Siklus pertama mengungkap dua ketergantungan yang membuat sabotase
memerahkan asersi **di luar sasaran**. Keduanya dilepas sebelum tabel di
atas sah:

- **F16b sempat bergantung pada baris `setAttribute('aria-invalid', 'true')`
  di cabang gagal validasi.** Prasyarat "aria-invalid sudah
  terpasang" dipasang lewat jalur produksi (`nameInput.value = ''` +
  submit), sehingga menghapus baris pemasangan itu ikut memerahkan F16b.
  Sekarang F16b memasang sendiri atributnya di setup
  (`nameInput.setAttribute(...)`), jadi ia mengukur penghapusan di baris
  `removeAttribute('aria-invalid')` saja, bukan pemasangan.
- **F19 sempat mengasersikan `aria-invalid`.** Itu duplikasi cakupan F16
  (Q222): dengan atribut itu ikut dijaga di F19, "F19 menguji penolakan
  spasi" tak bisa dibedakan dari "F19 menguji `aria-invalid`". Sekarang
  F19 menguji penolakan spasi saja — 0 request + pesan field
  `education.requiredFullName`.
- **Bukti pelepasan:** setelah keduanya dilepas, sabotase baris
  `setAttribute('aria-invalid', 'true')` di cabang gagal validasi
  memerahkan **hanya F16a** (F16b dan F19 hijau). Sebelumnya sabotase yang
  sama memerahkan tiga asersi.

### (c) Catatan F22c

F22c (`semua unit berhasil: console.error TIDAK dipanggil sama sekali`)
tetap hijau saat `console.error` dihapus. Itu **bukan** tautologi: F22c
adalah kontrol negatif untuk jalur sehat — pada jalur itu memang tidak ada
yang menulis jejak, baik blok `console.error` ada maupun tidak. Nilainya
muncul ke arah sebaliknya: bila nanti ada yang menambahkan `console.error`
di jalur sehat, F22c akan merah. Keberadaan jejak di jalur gagal dijaga
oleh F22a/F22b, bukan oleh F22c.

### (d) Status

- **F16, F19, F22 selesai** — masing-masing dengan asersi + siklus
  sabotase yang terbukti memerahkan sasaran sendiri dan tidak memerahkan
  yang lain.
- **`npm test` penuh: 595/595 lulus, 85 suite, 0 gagal** (±153 detik).
  Ambang yang ditetapkan 588 terlampaui.
- **`node --check`** lulus untuk `public/src/education-ui.js`,
  `public/src/app.js`, dan `tests/unit/education-ui.test.js`.
- **`git status --porcelain`: 14 berkas** (11 ` M` + 3 ` ??`), termasuk
  `docs/rencana-kerja-utama.md` ini sendiri sebagai `??`.
- Belum ada commit, push, atau deploy.

---

## Hasil sabotase F20/F18

Seksi ini mencatat hasil siklus sabotase untuk dua asersi yang sebelumnya
tidak dijaga: F20 (label gender) dan F18 (`nickname`). Format dan metodenya
sama dengan seksi F16/F19/F22 di atas: sabotase satu baris produksi,
jalankan berkas uji, catat asersi mana yang merah, pulihkan, jalankan lagi
sampai hijau, lalu verifikasi `grep` pola sabotase kosong.

### (a) Tabel siklus sabotase

| Sasaran sabotase | Asersi MERAH | Asersi tetap HIJAU | Pemulihan |
|---|---|---|---|
| **F20** — label grup gender di `education-ui.js` (blok `genderGrp`): satu baris `genderLabel.setAttribute('for', 'student-gender')` disisipkan tepat setelah `const genderLabel = document.createElement('label')` (label grup dipasangi `for` menggantung) | F20a (`hanya label grup yang boleh tanpa for, dapat 0 label tanpa for`, `1 !== 0`) **dan** F20b (`label opsi harus menunjuk student-gender-L/P, dapat ["student-gender","student-gender-L","student-gender-P"]`) | F18a, F18b, F18c | Bersih (`grep` kosong, 45/45 hijau lagi) |
| **F18** — baris `nickname:` pada objek `studentData` di handler kirim formulir `education-ui.js` (handler yang membaca `nicknameKlien` dari `nickInput.value`): `nicknameKlien.trim()` dijadikan nilai (`trim` sebagai transformasi, bukan predikat) | F18a saja — `nickname harus terkirim VERBATIM, dapat "Ahmad"` (`'  Ahmad  ' !== 'Ahmad'`) | F18b, F18c | Bersih |

Catatan pembacaan tabel: pada F20, dua asersi merah dari satu sabotase
**bukan** kebocoran cakupan — keduanya memang mengukur label grup. F20a
mengukur "label grup tidak boleh punya `for`", F20b mengukur "himpunan label
ber-`for` harus tepat L dan P". `for="student-gender"` melanggar keduanya
sekaligus, dan tidak ada asersi di luar blok F20 yang ikut memerah
(43/45 lulus saat sabotase terpasang).

Pada F18, F18b dan F18c sengaja tetap hijau. Keduanya berakhir `null` baik
saat `trim()` dipakai sebagai predikat maupun sebagai transformasi, jadi
keduanya **tidak** mengukur verbatim — itu tugas F18a. Keduanya menjaga sisi
lain: bahwa isi spasi semua dan isi kosong tetap menjadi `null`, supaya
perbaikan "jangan trim" tidak diam-diam mengirim `"   "` sebagai nickname.

### (b) Catatan F20a merah di run pertama — kesalahan asersinya sendiri

F20a **tidak** hijau pada pemanggilan pertama setelah asersinya ditulis.
Galatnya:

```
F20: tidak boleh ada label ber-for yang menunjuk id tidak ada
+ actual - expected
+ [ 'student-gender-L', 'student-gender-P' ]
- []
```

Kedua `for` yang **benar** dilaporkan menggantung. Penyebabnya di asersi,
bukan di produksi: `semuaId` menelusuri `children`, dan sebuah `<label>`
tidak punya anak — jadi mencari id **dari node label** membuat setiap `for`
tampak menggantung. Perbaikannya memindahkan pencarian ke seluruh pohon
formulir (`semuaId(host, ...)`), bukan melonggarkan klaim. Setelah perbaikan
itu: **45/45 hijau**. Yang menutup kemungkinan "asersi dilonggarkan sampai
hijau" adalah sabotase di tabel (a) — dengan `for` menggantung terpasang,
F20a tetap memerah.

### (c) Temuan: status F20 tertinggal dari kodenya

`genderLabel` **sudah** benar di produksi sejak blok gender ditulis, tetapi
sebelum seksi ini ditulis butir F20 tercatat `MENUNGGU` di tabel keputusan
seksi berikutnya (sejak seksi ini, barisnya `SELESAI`).
Sumber ketidakcocokan itu adalah catatan handover, yang mengutip bukti X2
dari DOM versi lama (`label grup for= "student-gender" | #student-gender
ada: false`) dan tidak pernah diperbarui setelah kode berubah. Pelajarannya:
bukti DOM dari run lama harus dianggap kedaluwarsa terhadap kode sekarang —
yang mengikat adalah asersi yang bisa memerah, bukan tangkapan layar lama.
Butir F20 dan catatan X2 sudah disinkronkan oleh seksi ini.

### (d) Status

- **F20, F18 selesai** — masing-masing dengan asersi + siklus sabotase yang
  terbukti memerahkan sasaran sendiri.
- **`npm test` penuh: 602/602 lulus, 88 suite, 0 gagal** (±150 detik).
  Ambang blok ini 597 terlampaui; selisih 5 tepat sama dengan asersi baru
  F20a, F20b, F18a, F18b, F18c. Angka 597 itu sendiri sudah memuat pekerjaan
  setelah catatan 595 di seksi F16/F19/F22.
- **`node --check`** lulus untuk `public/src/education-ui.js` dan
  `tests/unit/education-ui.test.js`.
- **`git status --porcelain`: 14 berkas** (11 ` M` + 3 ` ??`), termasuk
  `docs/rencana-kerja-utama.md` ini sendiri sebagai `??`.
- Belum ada commit, push, atau deploy.

---

## Hasil sabotase P35

P35 adalah F14 di jalur **batal**. Kode produksinya sudah benar sejak
ditulis; yang belum ada hanyalah asersinya. Seksi ini mencatat asersi itu
dan siklus sabotase keempat baris yang diukurnya. Format dan metodenya sama
dengan seksi F16/F19/F22 dan F20/F18 di atas: sabotase satu baris produksi,
jalankan berkas uji, catat asersi mana yang merah, pulihkan, jalankan lagi
sampai hijau.

### (a) Keempat baris yang diukur

Handler batal (`btnBatal` di `public/src/education-ui.js`, di dalam
pendengar `click`-nya) membersihkan dua node pesan dengan pola yang sama
dengan G2-6 di jalur submit — **kosongkan TEKS, lalu pasang `hidden`**:

```js
formNotice.textContent = '';
formNotice.setAttribute('hidden', '');
formError.textContent = '';
formError.setAttribute('hidden', '');
```

Baris `formHost.setAttribute('hidden', '')` menyusul sesudahnya dan
**tidak** diukur di sini; alasannya di (c).

### (b) Tabel siklus sabotase

| Sasaran sabotase (acuan relatif) | Asersi MERAH | Asersi tetap HIJAU | Mengapa terpisah bersih |
|---|---|---|---|
| **P35 jalur b** — baris `formNotice.textContent = ''` di handler batal dinetralkan | P35b — `P35: teks formNotice harus dikosongkan, dapat "Santri sudah terdaftar…"` | P35a | Jalur (a) tidak pernah mengisi `formNotice`: node itu kosong sejak `buildSections`, jadi menghapus pengosongan tidak mengubah apa pun di jalur galat-submit. |
| **P35 jalur b** — baris `formNotice.setAttribute('hidden', '')` di handler batal dihapus | P35b — `P35: hidden harus TERPASANG pada formNotice` | P35a | Sama: ketika `state.formNotice` kosong, `buildSections` sudah memasang `hidden` pada node itu, jadi di jalur (a) `hidden` tidak pernah dilepas dan tidak ada yang perlu dipasang kembali. |
| **P35 jalur a** — baris `formError.textContent = ''` di handler batal dinetralkan | P35a — `P35: teks formError harus dikosongkan, dapat "Failed to fetch"` | P35b | Jalur (b) tidak pernah mengisi `formError`: jalur idempoten hanya mengisi `formNotice`, jadi `formError` kosong sejak dibangun. |
| **P35 jalur a** — baris `formError.setAttribute('hidden', '')` di handler batal dihapus | P35a — `P35: hidden harus TERPASANG pada formError` | P35b | Di jalur (b) `formError` tidak pernah dilepas `hidden`-nya, jadi tidak ada yang perlu dipasang kembali. |

Inti tabel ini: **tidak ada satu baris pun dari keempatnya yang bisa
menghijau-kan atau memerahkan-kan jalur yang salah**, karena masing-masing
jalur hanya mengisi satu node pesan. Itulah sebabnya P35 butuh **dua**
asersi, bukan satu — satu jalur saja akan meninggalkan separuh asersi
mengukur node yang kebetulan sudah kosong sejak build, yaitu hijau yang
tidak mengukur pengosongan.

### (c) Dua hal yang sengaja TIDAK diukur

- **`formHost.setAttribute('hidden', '')`.** Satu-satunya efek yang terlihat
  dari luar setelah menekan batal adalah formulir tertutup, dan itu sudah
  dikerjakan baris itu sendirian. Uji yang hanya memeriksa "form tertutup"
  akan tetap hijau meski keempat baris pembersih pesan dihapus seluruhnya.
  Karena itu yang diukur adalah **node pesannya**, dan pendengar `click`
  tombol batal dipanggil langsung alih-alih menunggu gejalanya.
- **`hasAttribute` sebagai bentuk asersi.** Tiruan elemen tidak punya
  `hasAttribute` dan Proxy-nya melempar untuk properti di luar `API_ELEMEN`
  (cacat tiruan yang sudah dicatat sebagai C1). Memperluas tiruan hanya untuk
  asersi ini ditolak (Q84). Produksi memasang atributnya dengan
  `setAttribute('hidden', '')` dan tiruan mengembalikan `String(nilai)` yang
  sama, jadi bentuk yang tepat adalah `getAttribute('hidden') === ''` —
  bukan `!== null` yang juga menerima nilai lain.

Prasyarat diuji lebih dulu di kedua jalur (Q198): sebelum batal diklik,
asersinya menuntut node yang bersangkutan **sudah berisi teks dan sudah
melepas `hidden`**. Tanpa itu, asersi di bawahnya bisa hijau karena node
memang kosong sejak `buildSections`, bukan karena handler batal
membersihkannya. Ada juga prasyarat bahwa tombol batal tepat satu dan
pendengar `click`-nya benar-benar terpasang — tombol tanpa pendengar berarti
handler tidak pernah dipasang, dan uji harus berhenti dengan pesan, bukan
hijau.

### (d) Status

- **P35 selesai** — keempat baris handler batal punya bukti merah sendiri
  (tabel (b)), dan P35a/P35b hijau saat tidak ada yang disabotase.
- **Bukti lulus:** `node --test --test-name-pattern='P35'
  tests/unit/education-ui.test.js` →
  `# tests 2`, `# suites 1`, `# pass 2`, `# fail 0`, `# skipped 0`,
  `# todo 0`.
- **Batas bukti yang jujur:** run 2/2 di atas dijalankan di blok ini. Siklus
  sabotase di tabel (b) **tidak** diulang di blok ini, karena blok ini hanya
  boleh menyentuh dokumen ini — jadi pemetaan merah di tabel itu dibaca dari
  asersi beserta prasyaratnya (node mana yang diisi tiap jalur), bukan dari
  run sabotase yang baru. Sabotase yang mengklaim baris tertentu sebaiknya
  dijalankan ulang di blok yang memang boleh menyentuh
  `public/src/education-ui.js`.
- **`git status --porcelain`: 14 berkas** (11 ` M` + 3 ` ??`), termasuk
  `docs/rencana-kerja-utama.md` ini sendiri sebagai `??`.
- Belum ada commit, push, atau deploy.

---

## Hasil sabotase B5

B5 semula berbunyi "validasi bawaan peramban menahan submit lebih dulu,
jadi pesan galat aplikasi tidak pernah terpicu". Keadaan itu memang
terbukti, tetapi hanya separuhnya: yang tercatat adalah peramban menahan
submit dan tidak ada POST keluar — bukan apakah jalur pesan aplikasi
bekerja setelah peramban berhenti menahan. Asersi yang ditambahkan di sini
mengukur **dua sisi B5 sekaligus**, dan seksi ini mencatat bahwa kedua sisi
itu bisa memerah, masing-masing lewat sabotase sendiri. Format dan
metodenya sama dengan seksi F16/F19/F22, F20/F18, dan P35 di atas:
sabotase satu baris produksi, jalankan berkas uji, catat asersi mana yang
merah, pulihkan, jalankan lagi sampai hijau.

### (a) Dua sisi yang diukur

Formulir Tambah Santri dibangun di `public/src/education-ui.js`. Dua baris
di bawah ini adalah seluruh dasar B5:

```js
form.setAttribute('novalidate', '');   // sisi 1: peramban berhenti menahan submit
```

```js
if (!fullName.trim()) {
  state.formFieldError = tt('education.requiredFullName');
  nameFieldError.textContent = state.formFieldError;
  nameFieldError.removeAttribute('hidden');   // sisi 2: pesan aplikasi ditampilkan
  nameInput.setAttribute('aria-invalid', 'true');
  return;                                     // tidak ada request keluar
}
```

Asersinya satu `describe` berisi satu `it()` dengan dua sisi, karena
keduanya mengukur satu butir yang sama (B5): **B5-1** menuntut atribut
`novalidate` benar-benar terpasang di `#tambah-santri-form`, dan **B5-2**
menuntut bahwa submit dengan nama kosong menghasilkan nol request,
`#student-full-name-error` **terlihat**, dan teksnya
`education.requiredFullName`. Prasyarat diuji lebih dulu (Q198): pesan
field harus **sudah tersembunyi** sebelum submit, supaya "terlihat sesudah
submit" membedakan sesuatu.

### (b) Tabel siklus sabotase

| Sasaran sabotase (acuan relatif) | Asersi MERAH | Asersi lain | Mengapa terpisah bersih |
|---|---|---|---|
| **Sisi 1** — baris `form.setAttribute('novalidate', '')` di pembangun formulir `public/src/education-ui.js` dikomentari | **B5-1** — `B5-1: form #tambah-santri-form harus punya atribut novalidate…`, `notStrictEqual` | B5-2 **belum dijalankan** | Kedua sisi berada dalam satu `it()` berurutan, dan asersi B5-1 berdiri lebih dulu. Ketika ia gagal, B5-2 tidak pernah dieksekusi — jadi hasilnya bukan "B5-2 hijau", melainkan **belum dijalankan**. |
| **Sisi 2** — baris `nameFieldError.removeAttribute('hidden')` di gerbang nama kosong diganti `setAttribute('hidden', '')` | **B5-2** — `B5-2: pesan aplikasi #student-full-name-error harus TERLIHAT sesudah submit nama kosong`, `'' !== null` | B5-1 **hijau** | Sabotase ini tidak menyentuh `novalidate` sama sekali, jadi B5-1 lolos lebih dulu dan B5-2 jatuh sesudahnya. Inilah bukti bahwa B5-2 mengukur sesuatu. |

Inti tabel ini: **sabotase sisi 1 saja tidak cukup untuk membuktikan B5.**
Kalau hanya sisi 1 yang disabotase, yang terbukti hanyalah asersi atribut —
tepat separuh butir, yaitu separuh yang memang sudah tercatat sejak awal.
Sebaliknya, sabotase sisi 2 tidak bisa memerahkan asersi atribut, karena
`novalidate` tidak disentuh. Karena itu B5 membutuhkan **dua** sabotase,
bukan satu.

### (c) Dua hal yang perlu dicatat jujur

- **B5-2 tidak hijau pada sabotase 1 — ia belum dijalankan.** Kedua sisi
  ada dalam satu `it()` berurutan, dan B5-1 gagal lebih dulu. Ini bukan
  kelemahan asersi dan bukan pula "hijau karena alasan yang salah": asersi
  yang tidak dieksekusi tidak menyatakan apa pun. Bukti bahwa B5-2 **bisa**
  memerah datang dari sabotase 2, bukan dari sabotase 1.
- **Tiruan DOM tidak meniru pemblokiran peramban.** Tiruan tidak punya
  validasi native — tidak ada `checkValidity`, tidak ada balon "Please fill
  out this field.", dan handler submit dipanggil langsung. Artinya B5-2
  mengukur **jalur pesan aplikasi**, bukan perilaku peramban; ia tidak dan
  tidak dimaksudkan untuk membuktikan bahwa peramban berhenti menahan.
  Memperluas tiruan untuk itu ditolak (Q84) dan merupakan pekerjaan
  tersendiri, bukan bagian dari B5.

### (d) Status

- **B5 selesai** — asersi dua sisi, dan masing-masing sisi punya bukti
  merah sendiri (tabel (b)); keduanya hijau saat tidak ada yang
  disabotase.
- **Bukti lulus:** `npm test` → `# tests 603`, `# suites 89`, `# pass 603`,
  `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`.
- **`git status --porcelain`: 14 berkas** (11 ` M` + 3 ` ??`), termasuk
  `docs/rencana-kerja-utama.md` ini sendiri sebagai `??`.
- Pulihkan kedua sabotase sudah diverifikasi: kedua baris produksi kembali
  seperti semula dan penanda sabotase tidak tersisa di berkas produksi.
- Belum ada commit, push, atau deploy.

---

## Hasil sabotase Radio ponsel

Radio ponsel semula berbunyi "tata letak radio Jenis Kelamin di ponsel".
Keluhannya bukan soal nilai atau validasi, melainkan soal **letak**: kedua
opsi gender (L dan P) tampil sebagai satu baris panjang yang berdesakan di
layar sempit, bukan dua baris terpisah yang bisa disentuh satu per satu.
Asersi yang ditambahkan di sini mengukur **empat hal terpisah** — bukan satu
— karena tata letak yang benar menuntut keempatnya sekaligus: tiap opsi
duduk di pembungkus barisnya sendiri, judul kelompok berdiri di luar
pembungkus itu, dan kedua opsi tetap ada di dalam formulir. Format dan
metodenya sama dengan seksi F16/F19/F22, F20/F18, P35, dan B5 di atas:
sabotase satu baris produksi, jalankan berkas uji, catat asersi mana yang
merah, pulihkan, jalankan lagi sampai hijau.

### (a) Empat asersi yang diukur

Formulir Tambah Santri dibangun di pembangun formulir pada
`public/src/education-ui.js`. Keempat asersi berada dalam satu `describe`
"R1. radio dan label gender berada dalam satu pembungkus baris", tetapi
**masing-masing berdiri sebagai `it()` sendiri**, supaya sabotase satu baris
opsi terbaca di asersinya sendiri dan tidak menutupi asersi lain:

- **R1-L** — pembungkus `#student-gender-L` harus berkelas
  `form-radio-row`, dan radio L beserta labelnya harus menjadi anak
  pembungkus itu.
- **R1-P** — syarat yang sama untuk `#student-gender-P`.
- **R1-judul** — judul kelompok gender harus berada **di luar** pembungkus
  baris opsi; kalau ikut masuk ke dalam baris, judulnya menempel pada satu
  opsi dan bukan lagi judul kelompok.
- **R1-jumlah** — kedua radio `student-gender-L` dan `student-gender-P`
  harus ada di dalam formulir dengan `name` `student-gender`, masing-masing
  tepat satu.

### (b) Tabel siklus sabotase

| Sasaran sabotase (acuan relatif) | Asersi MERAH | Asersi lain | Mengapa terpisah bersih |
|---|---|---|---|
| **Siklus L** — pada pembungkus baris opsi L di pembangun formulir `public/src/education-ui.js`, kelas `form-radio-row` dikosongkan dan radio + label L di-append langsung ke grup gender, bukan ke pembungkus | **R1-L** — `R1: pembungkus #student-gender-L harus berkelas form-radio-row, dapat "form-group"` | R1-P **hijau**, R1-judul **hijau**, R1-jumlah **hijau** (`# pass 3 / # fail 1`) | Sabotase ini tidak menyentuh baris P maupun judul kelompok, jadi keduanya lolos. R1-jumlah juga tetap hijau karena ia tidak lagi mengukur pembungkus — ia mengukur keberadaan kedua radio, dan radio L tetap ada walau pembungkusnya dibongkar. |
| **Siklus P** — perlakuan yang sama pada pembungkus baris opsi P | **R1-P** — `R1: pembungkus #student-gender-P harus berkelas form-radio-row, dapat "form-group"` | R1-L **hijau**, R1-judul **hijau**, R1-jumlah **hijau** (`# pass 3 / # fail 1`) | Cermin siklus L: membuktikan R1-L **tidak** merah saat hanya baris P yang dibongkar. Kedua siklus tunggal ini yang membuktikan independensi L dan P satu terhadap yang lain. |
| **Siklus L+P** — kedua pembungkus baris (L dan P) dibongkar sekaligus | **R1-L** dan **R1-P** — dua pesan yang sama seperti di atas | R1-judul **hijau**, R1-jumlah **hijau** (`# pass 2 / # fail 2`) | Ini siklus yang menguji klaim terpenting: saat **kedua** pembungkus hilang, R1-jumlah harus tetap hijau. Ia memang tetap hijau, karena yang dituntutnya adalah keberadaan `#student-gender-L`/`#student-gender-P` beserta `name`-nya — bukan keberadaan pembungkus. Kalau R1-jumlah masih menghitung `.form-radio-row`, siklus ini akan memerahkannya. |

Inti tabel ini: **tiga siklus, bukan satu.** Siklus L dan P masing-masing
membuktikan bahwa satu baris opsi bisa memerah sendirian; siklus L+P
membuktikan bahwa asersi penghitungnya tidak diam-diam bergantung pada hal
yang sama dengan kedua asersi pembungkus. Tanpa siklus L+P, R1-jumlah bisa
saja "hijau" hanya karena tidak pernah diuji pada keadaan yang paling
menekannya.

### (c) Tiga hal yang perlu dicatat jujur

- **R1-jumlah diperbaiki, dan perbaikan itulah yang membuktikan
  independensi.** Sebelumnya asersi ini berbunyi "tepat dua baris
  `.form-radio-row` di formulir" dan menuntut `semuaBarisRadio(form).length`
  sama dengan dua. Itu **duplikasi cakupan** dengan R1-L/R1-P (Q222): ia
  mengukur hal yang sama dengan keduanya, sehingga saat satu baris dibongkar
  ia ikut memerah dan sabotase L/P tidak bisa dibaca sendirian. Sekarang ia
  menuntut keberadaan kedua radio beserta `name`-nya. Akibatnya ia tetap
  hijau pada ketiga siklus — dan tetap bisa memerah bila ada opsi yang
  hilang seluruhnya, regresi yang justru tidak tertangkap R1-L/R1-P.
- **Yang diperbaiki di produksi ada dua lapis: markup dan CSS.** Di markup,
  tiap opsi dibungkus `div.form-radio-row` yang memuat radio dan labelnya;
  judul kelompok tetap di luar pembungkus itu. Di CSS, kelas
  `.form-radio-row` menata pembungkus sebagai baris sendiri (sehingga tiap
  opsi mendapat satu baris sentuh di layar sempit), dan `.form-radio`
  menata kontrolnya. Markup tanpa CSS tidak menyelesaikan keluhan Radio
  ponsel, dan CSS tanpa markup tidak punya sasaran — karena itu keduanya
  dicatat di sini sebagai satu perbaikan.
- **Helper pencarian simpul milik F20 disesuaikan agar menelusuri anak
  secara rekursif.** Setelah radio pindah ke dalam pembungkus baris, radio
  bukan lagi anak langsung grup gender, sehingga pencarian satu tingkat
  berhenti terlalu cepat. Helper itu diubah menjadi penelusuran rekursif;
  akibatnya F20 kembali hijau tanpa mengubah asersinya sendiri. Ini
  perubahan pada **helper uji**, bukan pada asersi F20 — perilaku yang
  diukur F20 tetap sama.

### (d) Status

- **Radio ponsel selesai** — empat asersi independen, dan tiap baris opsi
  punya bukti merah sendiri (tabel (b)); keempatnya hijau saat tidak ada
  yang disabotase.
- **Bukti lulus:** `npm test` → `# tests 607`, `# suites 90`, `# pass 607`,
  `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`.
- **`git status --porcelain`: 15 berkas** (12 ` M` + 3 ` ??`), termasuk
  `docs/rencana-kerja-utama.md` ini sendiri sebagai `??`.
- Pemulihan ketiga sabotase sudah diverifikasi: kedua pembungkus kembali
  berkelas `form-radio-row`, dan penanda sabotase tidak tersisa di berkas
  produksi (`grep` pola penanda → kosong).
- Belum ada commit, push, atau deploy.

---

## Hasil F21b

F21b semula berbunyi "404 untuk anggota sah". Pertanyaannya bukan soal izin —
izinnya sudah jelas ditolak — melainkan **kode jawaban mana yang jujur**.
Anggota aktif yang tidak memegang izin membaca sebuah unit atau daftar
anggotanya: apakah dijawab **403** (permintaan dikenali, wewenangnya kurang)
atau **404** (seolah unitnya tidak ada). Keduanya menolak, tetapi hanya satu
yang benar: 404 untuk anggota sah menyembunyikan sesuatu yang justru sudah
ia ketahui keberadaannya, dan membuat jawaban aplikasi bergantung pada izin
alih-alih pada keberadaan data. Seksi ini mencatat bahwa aturannya sekarang
**403 untuk anggota aktif tanpa izin, 404 hanya untuk yang bukan anggota
sama sekali** — dan bahwa asersi yang mengunci aturan itu bisa memerah.
Format dan metodenya sama dengan seksi F16/F19/F22, F20/F18, P35, B5, dan
Radio ponsel di atas.

### (a) Asersi F21b — dua berkas uji, dua rute

Aturan yang sama dikunci di dua rute berbeda, dan keduanya diuji di berkas
yang berbeda pula, supaya satu rute tidak bisa diperbaiki lalu rute
satunya diam-diam tertinggal:

- **`tests/integration/member-otorisasi.test.js`** — rute **daftar
  anggota** unit. Komentarnya berbunyi "F21b: keanggotaan aktif tanpa izin
  dijawab 403 (bukan 404) — 404 hanya untuk yang bukan anggota sama sekali,
  supaya keberadaan unit tidak terbuka bagi orang luar", lalu asersinya
  menuntut `status` jawaban daftar anggota sama dengan **403**; undangan
  anggota oleh akun yang sama juga dituntut 403.
- **`tests/integration/otorisasi-unit.test.js`** — rute **detail unit**.
  Komentarnya berbunyi "F21b: baris keanggotaan ACTIVE menunjuk peran tanpa
  izin → 403; 404 hanya untuk bukan anggota", lalu asersinya menuntut
  `status` jawaban detail unit sama dengan **403**.

Sisi produksinya berada di `workers/index.js`: penangan detail unit
memisahkan "bukan anggota aktif atau unit tidak ada" (404) dari "anggota
aktif tetapi tanpa `unit:view`" (403), dan penangan daftar anggota memakai
aturan yang sama — persis seperti yang dicatat komentarnya sendiri ("Aturan
403/404 sama dengan detail unit (F21b)"). Karena itu satu sabotase pada
cabang 403 cukup untuk menguji keduanya sekaligus, dan itulah yang
dilakukan di (b).

### (b) Sabotase — 403 ditukar menjadi 404

| Sasaran sabotase (acuan relatif) | Asersi MERAH | Asersi lain | Mengapa terpisah bersih |
|---|---|---|---|
| Cabang 403 pada penangan **daftar anggota** di `workers/index.js` ditukar menjadi **404** | **Asersi F21b di `tests/integration/member-otorisasi.test.js`** — jawaban daftar anggota menjadi 404, sehingga `404 !== 403`; dilaporkan **16 lulus / 1 gagal** | Asersi F21b di `tests/integration/otorisasi-unit.test.js` **tetap hijau** | Sabotase ini hanya menyentuh rute daftar anggota. Rute detail unit punya cabang 403 sendiri, jadi ia tidak ikut memerah — bukti bahwa kedua asersi mengukur rute masing-masing, bukan satu sama lain. |

Inti sabotase ini: tanpa menukar cabang 403 menjadi 404, asersi F21b hanya
terbukti hijau pada satu keadaan (403). Dengan penukaran itu, terbukti ia
**membedakan** 403 dari 404 — bukan sekadar menuntut "ditolak", yang akan
lolos untuk kedua kode. Angka 16 lulus / 1 gagal berasal dari run blok
sebelumnya, bukan diulang di blok dokumentasi ini.

### (c) Status

- **F21b selesai** — aturan 403/404 dikunci oleh dua asersi di dua berkas
  uji untuk dua rute, dan cabang 403 di produksi punya bukti merah sendiri
  (tabel (b)).
- **Bukti lulus:** `npm test` → `# tests 607`, `# suites 90`, `# pass 607`,
  `# fail 0` (pada saat blok itu ditutup).
- **`git status --porcelain`: 15 berkas** (12 ` M` + 3 ` ??`), termasuk
  `docs/rencana-kerja-utama.md` ini sendiri sebagai `??`.
- Pemulihan sabotase sudah diverifikasi: cabang 403 kembali 403, dan
  penanda sabotase tidak tersisa di berkas produksi.
- Belum ada commit, push, atau deploy.

---

## Hasil B6

B6 berbunyi "panel OWNER tetap ada di DOM setelah logout". Pertanyaannya bukan
apakah panelnya kelihatan — melainkan apakah sisa markup milik sesi sebelumnya
masih **terbaca** oleh akun berikutnya di perangkat yang sama. Dua jawaban yang
mungkin: (i) sisa kosmetik — node masih di DOM tetapi tidak memuat data dan
tidak bisa dipicu; atau (ii) kebocoran — nama santri, kelas, atau tombol
tindakan masih bisa dibaca atau diklik tanpa sesi. Seksi ini mencatat mengapa
jawabannya **(i)**, dan bukti mana yang menopangnya.

### (a) Rantai logout — siapa memanggil siapa

| Titik | Acuan relatif (nama, bukan nomor baris) | Apa yang terjadi |
|---|---|---|
| Tombol keluar | `logout()` di `public/src/app.js`, dipasang pada `#btn-logout` | Satu-satunya pintu keluar biasa |
| Panggilan ke modul | di dalam `logout()`, sebelum `localStorage.removeItem('amanah_token')` | `if (window.AmanahEducation) window.AmanahEducation.close();` — dengan komentar yang menyebut B6 secara eksplisit: nama santri dan kelas milik sesi ini tidak boleh tersisa untuk akun berikutnya |
| Penutup panel | `close()` di `public/src/education-ui.js` | Menyembunyikan panel, `resetState()`, lalu **mengosongkan wadah** `#education-sections` (`host.innerHTML = ''`) dan teks `#education-status` |
| Gambar ulang layar | `renderView()` di akhir `logout()` | Layar masuk dilukis ulang |

Kuncinya: `close()` **tidak berhenti pada `hidden`**. Baris pengosong wadah ada
di dalam `close()` sendiri, dengan komentar yang menyatakan sebabnya — markup
hasil `buildSections()` tetap tertinggal kalau hanya `resetState()` yang
dipanggil, karena `resetState()` hanya membersihkan state di memori.

### (b) Penjaga kedua — gerbang token di `reload()`

`reload()` di `public/src/education-ui.js` memeriksa token sebelum memuat apa
pun. Tanpa token ia mengosongkan `students`, `classes`, pesan galat, **mematikan
ketiga izin** (`studentsAllowed`, `classesAllowed`, `studentsManageAllowed`),
membangun ulang kerangka kosong, dan berhenti. Jadi bahkan bila panel dibuka
paksa sesudah logout, isinya kerangka tanpa data — bukan daftar santri lama.

### (c) Tombol tindakan tidak tinggal sebagai sasaran

`#btn-tambah-santri` hanya dibuat di dalam gerbang
`if (state.studentsManageAllowed)` saat `buildSections()` berjalan, dan node
itu ikut terhapus bersama `host.innerHTML = ''` di `close()`. Handler kliknya
sendiri memang **tidak** memeriksa status login — ia hanya membuka wadah
formulir — tetapi tanpa node di DOM tidak ada yang bisa memicunya.
`open()` pun tidak bisa dipanggil ulang tanpa sesi: satu-satunya pemanggilnya
adalah tombol unit di daftar unit, dan daftar itu baru ada setelah login.

### (d) Status

- **Verdict: (i) kosmetik, bukan kebocoran.** Setelah logout panel OWNER hanya
  tersisa sebagai elemen kosong dan tersembunyi; tidak ada data sesi sebelumnya
  yang terbaca, dan tidak ada tombol tindakan yang bisa diklik.
- **Kapan perbaikan ini masuk:** `git blame` menunjukkan penjaga di `logout()`
  dan pengosongan wadah di `close()` berasal dari commit `c81b2c4` — perbaikan
  B6 ikut di commit sesi ini, bukan sudah ada sebelumnya.
- **Tidak ada uji regresi B6**, dan itu keputusan pemilik: verdict (i)
  menyatakan tidak ada kebocoran, jadi tidak ada perilaku yang perlu dijaga
  asersi baru.
- Status butir B6 di tabel keputusan ditandai `SELESAI` atas keputusan pemilik
  yang menerima verdict (i), bukan karena hijau tes.
- Belum ada push atau deploy.

---

## Hasil F21a

F21a berbunyi "deskripsi peran vs matriks izin": apakah teks yang menjelaskan
sebuah peran kepada manusia cocok dengan izin yang benar-benar dipegang peran
itu. Pemeriksaan dilakukan pada satu peran yang paling menonjol
ketidakcocokannya — **SEKRETARIS** (`role_unit_secretary`) — dengan membaca
seed peran, seluruh pemberian izin di `migrations/`, tes yang mengunci matriks,
dan komentar yang menjelaskan model izin.

**Verdict: (a) DESKRIPSI SALAH.** Deskripsi peran menjanjikan tiga tugas yang
tidak satu pun didukung izin — dan dua di antaranya tidak punya izin apa pun di
seluruh model.

### (a) Bukti

- **Deskripsi peran** di `migrations/0001_sprint1_foundation.sql`, seksi
  "10. SEED PERAN DASAR": `Sekretaris` / `SEKRETARIS` dijelaskan sebagai
  **"Pengelola persuratan, profil, dan arsip"**.
- **Izin yang diberikan** — delapan izin, semuanya bidang pendidikan:
  `p_student_view`, `p_student_manage`, `p_class_manage`, `p_attendance_view`,
  `p_assessment_view`, `p_report_publish` (dari `0030_pendidikan_foundasi.sql`,
  dengan komentar `-- SEKRETARIS: administrasi siswa`), ditambah `p_class_view`
  (`0039_pendidikan_izin_class_view.sql`) dan `p_student_view_all`
  (`0040_pendidikan_izin_student_view_all.sql`).
- **Izin yang TIDAK diberikan** — `unit:view` ("Melihat profil unit"). Grant
  `p_unit_view` hanya ada empat di seluruh `migrations/`, untuk **OWNER,
  BENDAHARA, KETUA, dan ANGGOTA** (seksi "12. PEMETAAN PERAN -> IZIN AWAL" di
  `0001_sprint1_foundation.sql`). SEKRETARIS tidak memegang `unit:view` maupun
  `unit:edit`.
- **Persuratan dan arsip tidak punya izin sama sekali.** Dari 34 kode izin yang
  pernah ada di `migrations/`, tidak ada satu pun yang berkaitan dengan
  persuratan, surat, atau arsip. Kata "persuratan" hanya muncul sekali di
  seluruh `migrations/` — justru di deskripsi peran itu sendiri.
- **Matriksnya bukan kelalaian.** Ketiga migrasi pendidikan menuliskan alasan
  per peran secara eksplisit (mis. pengecualian WALI dari `class:view` dan
  `student:view_all` karena kedua izin itu bersifat enumerasi), dan tes
  `tests/integration/rute-pendidikan-tulis.test.js` mengunci matriks itu
  langsung lewat DB: `SEKRETARIS` **wajib** punya `student:manage`, sedangkan
  `KETUA`, `GURU_USTAZ`, dan `WALI` wajib tidak.

### (b) Perbaikan

- **Deskripsi diperbaiki** di `migrations/0001_sprint1_foundation.sql`: dari
  "Pengelola persuratan, profil, dan arsip" menjadi **"Administrasi pendidikan:
  data siswa, kelas, absensi, penilaian, dan publikasi rapor"** — memetakan
  tepat delapan izin yang dipegang peran itu.
- **Komentar sisa disinkronkan.** Header model perizinan di
  `tests/integration/unit-membership.test.js` masih menulis
  `unit:view → semua peran unit`; sekarang menyebut hanya OWNER, BENDAHARA,
  KETUA, ANGGOTA, dan menyatakan PENGURUS, SEKRETARIS, AUDITOR, GURU_USTAZ,
  serta WALI tidak memegangnya — sama dengan komentar di `workers/index.js`
  (blok "IZIN UNIT") dan header `tests/integration/otorisasi-unit.test.js`.
- `grep persuratan` di `migrations/` setelah perbaikan: **kosong**.
  `grep "semua peran unit"` di `tests/`: **kosong**.

### (c) Catatan

- **Asersi "SEKRETARIS tanpa `unit:view`" — diputuskan TIDAK ditambahkan
  (freeze)**, bukan dihapus dari catatan ini. Alasannya: seed sudah benar sejak
  awal dan tidak ada riwayat regresi yang perlu dicegah, sehingga asersi itu
  tidak diperlukan untuk menjaga perilaku yang sudah benar. Catatan ini
  dipertahankan supaya pembaca berikutnya tahu bahwa asersi itu pernah
  dipertimbangkan dan sengaja tidak dibuat — bukan terlewat. Bila nanti
  diperlukan, itu pekerjaan terpisah di luar F21a.
- Frasa "semua peran unit" yang masih tersisa di `workers/index.js` (blok
  "IZIN UNIT") **disengaja**: itu kalimat yang menyatakan komentar lama keliru
  dan merujuk F21a, bukan klaim yang berlaku.
- Perbaikan ini **bukan** perubahan matriks. Menambah `unit:view` kepada
  SEKRETARIS akan mengubah desain izin yang sedang dinyatakan sah oleh komentar
  produksi dan tes; itu keputusan pemilik yang lebih besar dan tidak diambil di
  sini.

### (d) Status

- F21a selesai: deskripsi peran dan komentar sisa sudah sinkron dengan matriks.
- `npm test` → `# tests 607`, `# suites 90`, `# pass 607`, `# fail 0`; hijau itu
  hanya menandakan tidak ada yang rusak — bukti F21a tetap kutipan seed di atas.
- Tiga berkas berubah: `migrations/0001_sprint1_foundation.sql`,
  `tests/integration/unit-membership.test.js`, dan dokumen ini.
- Belum ada push atau deploy.

---

## Pemeriksaan fitur vs blueprint

Pemeriksaan awal atas empat sumber, **baca-saja**: roadmap (tidak disentuh —
berkas WIP agen lain), blueprint master (boleh disentuh, tidak diubah pada
pemeriksaan ini), white paper, dan kode aplikasi. Tidak ada satu pun berkas di
luar dokumen ini yang diubah oleh pemeriksaan ini.

Sumber yang dipakai: **blueprint §5** (menu normatif per jenis lembaga),
**roadmap §5** (matriks status selesai/parsial/belum), **white paper §3.3**
(dipakai justru karena diduga usang, lalu dibuktikan), dan kode — 12 modul
backend di `src/modules/`, 49 rute unik `/api/*` di router worker, 30 migrasi
di `migrations/`, dan 4 berkas UI di `public/src/` (`app.js`,
`education-ui.js`, `inventory-ui.js`, `i18n.js`).

Catatan awal yang memengaruhi seluruh tabel: `public/src/` **tidak** punya
`finance-ui.js` maupun `members-ui.js`; panel keuangan dan anggota digambar di
dalam `app.js`. Jadi "tidak ada berkas UI" bukan berarti "tidak ada fitur".

### (a) Tabel perbandingan fitur

Ringkasan hitungan: **8 ADA-SELESAI**, **8 ADA-PARSIAL**, **21 TIDAK ADA**.

#### ADA-SELESAI (8)

Ada di kode, punya rute dan panel, dan roadmap §5 mencatatnya selesai.

| Fitur | Bukti di kode |
| --- | --- |
| Registrasi, login, ubah kata sandi, pembatas percobaan, anti-enumerasi | rute `/api/auth/*` (5), `authService`, `loginAttemptService`, migrasi `0015` |
| Profil lembaga / unit | `/api/organization/me`, `/api/units`, formulir `unit.save` |
| Anggota, undangan, peran per unit | `/api/organization/members`, `/roles`, `/api/units/invite`, `/api/invitations/accept`, panel `members.*` dan `orgAdmin.*` |
| Laporan pengguna / Bantuan & Masukan | `/api/reports`, `/api/platform/reports*`, `supportReportService`, panel `support.*` dan `reports.*` |
| Pengaturan (keamanan, notifikasi) | panel `settings.securityTitle`, `settings.notifTitle`, `/api/user/*` |
| Backup/restore terenkripsi per organisasi | `/api/user/backup/export`, `/import`, `backupService`, migrasi `0007`/`0013` |
| PWA shell + empat bahasa + RTL | `public/manifest.webmanifest`, `public/sw.js`, `i18n.js`, empat berkas locale |
| Notifikasi dalam aplikasi (berskop, berlog) | `/api/user/notifications`, `/api/organization/notifications`, `/api/platform/notifications`, modul `notifications` |

#### ADA-PARSIAL (8)

Ada pondasinya, tetapi belum utuh atau belum pernah dipakai di produksi.

| Fitur | Keadaan sebenarnya |
| --- | --- |
| Beranda / dashboard | kerangka dan menu per peran ada; widget agenda dan kas belum |
| Keuangan / kas | 6 rute `/api/finance/*`, modul `finance`, migrasi `0019`–`0037`, panel `finance.*` — belum produksi; laporan agregat belum ada |
| Inventaris | 3 rute `/api/inventory/*`, `inventory-ui.js` (barang, opname, detail, validasi selisih) — belum produksi |
| Pendidikan: santri + kelas | 3 rute `/api/education/*`, `educationService`, `education-ui.js`, migrasi `0030`/`0038`/`0039`/`0040` — hanya dua seksi |
| Pengumuman | hanya siaran notifikasi organisasi; tidak ada modul pengumuman berpanel |
| Web Push (VAPID) | langganan, log pengiriman, dan penyaringan penerima terbukti; pengiriman di produksi belum teruji |
| Waktu ibadah — kanal preferensi | hanya kolom preferensi `prayer_reminders`; mesin hisab dan handler terjadwal belum ada (lihat baris tersendiri di daftar TIDAK ADA) |
| Peran tingkat organisasi | usulan ADR 0002; yang berjalan baru peran per unit |

#### TIDAK ADA (21)

Tidak ada rute, tidak ada panel, tidak ada modul.

| Fitur menurut blueprint §5 | Catatan |
| --- | --- |
| Kegiatan / agenda / kegiatan Ramadhan | tidak ada rute maupun panel |
| Jadwal (belajar, pelajaran, kajian, imam/khatib) | tidak ada rute maupun panel |
| Dokumen | tidak ada rute `/api/documents`, tidak ada panel |
| Absensi (TPQ, madrasah, diniyah, pesantren) | hanya izin `attendance:*` disemai di migrasi |
| Penilaian | hanya izin `assessment:*` disemai |
| Rapor | hanya izin `report:*` disemai |
| Wali santri / wali murid | — |
| Mata pelajaran / kitab | — |
| Asrama, kamar, konsumsi, kesehatan (pesantren) | — |
| Imam dan khatib, muadzin | — |
| Pemeliharaan fasilitas | panel `maint.*` yang ada adalah pemeliharaan **platform**, bukan fasilitas |
| Bantuan sosial, logistik, relawan, penerima bantuan | Tingkatan 4, belum dimulai |
| Data warga / keluarga | belum dimulai |
| Template menu per jenis lembaga | `institution_type` ada; menu dinamis per jenis belum |
| Sinkronisasi offline (IndexedDB / outbox) | service worker hanya meng-cache shell |
| Lupa sandi lewat surel | rute dan penyedia surel belum ada |
| QR pendaftaran | — |
| Backup otomatis Google Drive | tombol "Buka Google Drive" hanya tautan biasa, bukan integrasi |
| Laporan keuangan agregat | hanya daftar transaksi, belum ada laporan |
| Kalender akademik / kenaikan tingkat | — |
| Jadwal sholat / mesin hisab + handler terjadwal | kanal preferensinya ada (tercatat parsial di atas), mesinnya tidak |

### (b) Temuan

1. **White paper §3.3 usang.** §3.3 menyebut Mesin Kas/Keuangan "Belum — izin
   disemai, tidak ada tabel transaksi dan tidak ada endpoint", dan Pendidikan
   "Rancangan — `src/modules/institutions/` kosong". Kenyataannya kedua modul
   ada: rute `/api/finance/*` dan `/api/education/*`, modul `finance` dan
   `education`, sebelas migrasi terkait, serta panel `finance.*` dan
   `education-ui.js`. Meta-instruksi verifikasi di bawah tabel itu juga usang:
   ia menyebut "15 migrasi" (sekarang 30) dan mendaftar `institutions` sebagai
   modul, padahal `institutions/` tidak ada dan `education`, `finance`,
   `inventory`, `platform` tidak disebut.
2. **Roadmap §5 juga tertinggal satu frasa.** Ia mencatat pendidikan "skema
   saja", padahal sudah ada layanan, rute, panel, dan empat migrasi. Sisa
   matriksnya (keuangan/inventaris "parsial") sudah benar.
3. **"Pengumuman" mudah disalahbaca.** Di kode, kata itu hanya berarti siaran
   notifikasi organisasi (komentar "Kirim pengumuman ke organisasi" di router,
   `rbacService`, `organizationService`) — bukan modul pengumuman berpanel.
   Membaca daftar rute sepintas bisa membuat orang mengira modulnya ada.
4. **"Pemeliharaan" juga mudah disalahbaca.** `maint.*` dan
   `/api/platform/maintenance*` adalah pemeliharaan **platform** (staf), bukan
   pemeliharaan fasilitas masjid yang dimaksud blueprint §5.

### (c) Kandidat pekerjaan berikutnya

Urut dependensi, bukan urut kepentingan.

1. **Absensi + penilaian pendidikan** — izin sudah disemai, skema santri dan
   kelas sudah ada, panel pendidikan sudah berdiri. Paling murah dari semuanya.
2. **Modul kegiatan/agenda** — dibutuhkan beranda (widget) dan jenis lembaga
   sosial; tidak bergantung pada modul lain.
3. **Pengumuman sebagai modul berpanel** — pondasinya (notifikasi berskop
   + log) sudah ada, jadi tinggal antarmuka dan penyimpanan isi.
4. **Waktu ibadah** — butuh mesin hisab, metode, zona waktu, dan handler
   terjadwal; paling berat dan sudah jelas lingkupnya di blueprint §9.

### (d) Yang perlu keputusan pemilik

- **White paper §3.1–3.3** — apakah diperbarui (memindahkan keuangan,
  inventaris, dan pendidikan ke §3.2, memperbaiki blok verifikasi)? Menyentuh
  empat berkas bahasa sekaligus.
- **Roadmap §5** — apakah frasa pendidikan "skema saja" diperbarui? Berkas itu
  WIP agen lain (batas keras 7), jadi perubahannya lewat jalur pemiliknya.
- **Blueprint** — apakah fitur yang sudah ada perlu ditandai "sudah", supaya §5
  tidak dibaca sebagai daftar utang penuh?
- **Kode** — apakah butir (c) masuk ke rencana kerja sebagai pekerjaan resmi,
  dan dalam urutan yang sama?

### (e) Rekomendasi untuk roadmap §5

Catatan ini **rekomendasi**, bukan perubahan. `docs/roadmap.md` tidak disentuh
(batas keras 7 — berkas WIP agen lain); perubahannya lewat jalur pemiliknya.

- **Rekomendasi untuk roadmap §5:** pendidikan "skema saja" →
  **"kode + rute + panel, belum produksi"**. Dasarnya: `educationService.js`,
  tiga rute `/api/education/*`, `education-ui.js`, dan migrasi `0030`, `0038`,
  `0039`, `0040` sudah ada. Yang belum adalah wali santri, absensi, penilaian,
  dan rapor — itu butir terpisah, bukan alasan menyebut pendidikannya "skema".
- Sisa matriks roadmap §5 (keuangan dan inventaris "parsial") sudah sesuai
  keadaan dan tidak perlu diubah.

### (f) Daftar tugas: 21 fitur belum ada

Seluruh butir di bawah berstatus **BELUM** (tidak ada rute, tidak ada panel,
tidak ada modul). Urutannya mengikuti dependensi, bukan kepentingan: butir
yang dibutuhkan butir lain diletakkan lebih dulu. Tanda **[P]** = prioritas
berikutnya yang disepakati pemilik.

#### Fondasi

| # | Tugas | Status | Kenapa di urutan ini |
| --- | --- | --- | --- |
| 1 | **[P]** Sinkronisasi offline (IndexedDB / outbox) | BELUM | Modul lapangan (absensi, kegiatan) tidak bisa dipakai di lembaga bersinyal buruk tanpa ini |
| 2 | Template menu & modul per jenis lembaga | BELUM | Gerbang semua menu di blueprint §5; butuh daftar modul aktif per unit |
| 3 | Wali santri / wali murid (relasi anggota ke santri) | BELUM | Prasyarat absensi yang dilaporkan ke orang tua dan rapor |

#### Pendidikan

| # | Tugas | Status | Kenapa di urutan ini |
| --- | --- | --- | --- |
| 4 | **[P]** Absensi santri/siswa (harian & per mata pelajaran) | BELUM | Izin `attendance:*` sudah disemai; santri dan kelas sudah ada — paling murah |
| 5 | **[P]** Penilaian (nilai per mata pelajaran / capaian) | BELUM | Izin `assessment:*` disemai; sepasang dengan absensi |
| 6 | Rapor / kenaikan tingkat | BELUM | Butuh 4 dan 5 |
| 7 | Jadwal pelajaran & kalender akademik | BELUM | Butuh 2 (template menu) dan 4 |
| 8 | Perkembangan baca Al-Qur'an, tahsin & tahfiz | BELUM | Khusus TPQ/TPA/LPQ; butuh 4 dan 5 |
| 9 | Data asrama, gedung/kamar, penempatan kamar | BELUM | Khusus pesantren; butuh 3 |
| 10 | Izin keluar/pulang santri | BELUM | Khusus pesantren; butuh 3 dan 9 |
| 11 | Konsumsi & kesehatan santri (data minimal, akses terbatas) | BELUM | Butuh 9; tunduk pada §8 (data anak) |

#### Kegiatan & komunikasi

| # | Tugas | Status | Kenapa di urutan ini |
| --- | --- | --- | --- |
| 12 | **[P]** Kegiatan / agenda (jadwal, peserta, presensi kegiatan) | BELUM | Tidak bergantung modul lain; dibutuhkan widget beranda |
| 13 | **[P]** Pengumuman ke anggota (terbit, target per unit/kelompok usia) | BELUM | Notifikasi berskop + log sudah ada; tinggal penyimpanan isi dan panel |
| 14 | **[P]** Waktu ibadah: mesin jadwal sholat + handler `scheduled()` | BELUM | Baru kolom preferensi; butuh 2 dan 13 untuk menyalurkan pengingat |
| 15 | Aspirasi / laporan warga (RT/RW) | BELUM | Berbeda dari Bantuan & Masukan platform yang sudah ada |

#### Keuangan lanjutan

| # | Tugas | Status | Kenapa di urutan ini |
| --- | --- | --- | --- |
| 16 | Dana terikat (dana dengan peruntukan khusus) | BELUM | Butuh mesin kas yang sudah ada |
| 17 | Laporan keuangan agregat lintas unit + ekspor | BELUM | Butuh 16 supaya dana terikat ikut terhitung |
| 18 | Wakaf barang & distribusi | BELUM | Butuh 16 dan inventaris |

#### Inventaris lanjutan

| # | Tugas | Status | Kenapa di urutan ini |
| --- | --- | --- | --- |
| 19 | Pemeliharaan & riwayat perawatan aset | BELUM | Butuh inventaris yang sudah ada; `maint.*` yang ada adalah pemeliharaan platform |
| 20 | Bantuan sosial dengan pembatasan akses data penerima | BELUM | Butuh 16 dan 17 untuk pencatatan penyaluran |

#### Akun & operasional

| # | Tugas | Status | Kenapa di urutan ini |
| --- | --- | --- | --- |
| 21 | Lupa sandi via email | BELUM | Butuh penyedia surel dan domain terverifikasi; mandiri dari modul lain |

Di luar 21 butir ini dan tetap menunggu keputusan pemilik: **QR pendaftaran
anggota** dan **cadangan otomatis ke Google Drive**. Keduanya tidak dijadwalkan
karena nilainya belum jelas tanpa keputusan produk.

### (g) Acuan

Semua acuan ditulis relatif terhadap akar proyek, tanpa nomor baris:
`Amanah_Community_Master_Blueprint_v2.1.txt` (§5, §9), `docs/roadmap.md` (§2,
§5), `docs/white-paper/white-paper-v1.1.id.md` (§3.1–3.3, §7),
`public/index.html`, `public/src/app.js`, `public/src/education-ui.js`,
`public/src/inventory-ui.js`, `workers/index.js`, `src/modules/`, `migrations/`.

---

## Keputusan pemilik yang menunggu

Daftar ini mencatat butir yang **belum dikerjakan** dan menunggu keputusan
pemilik. Baris berstatus `SELESAI` (F16, F18, F19, F20, F21a, F21b, F22, P35,
B5, B6, Radio ponsel) tetap
dibiarkan di tabel supaya jejaknya tidak hilang, tetapi tidak lagi menunggu
apa pun. Kolom "Rekomendasi controller" adalah usulan, bukan keputusan.

| Butir | Deskripsi | Rekomendasi controller | Status |
|---|---|---|---|
| **P34** | Perbaikan tiruan `getElementById` (menyentuh 21 uji) | Tunda — paling berisiko, butuh sesi tersendiri | MENUNGGU |
| **P35** | Perbaikan jalur batal (F14 di jalur lain) | Kerjakan — pola sudah terbukti (G2-6 untuk submit) | SELESAI — keempat baris handler batal (teks + `hidden` pada `formNotice` dan `formError`) punya bukti merah sendiri; asersi P35a/P35b, `node --test --test-name-pattern='P35'` 2/2 lulus; seksi "Hasil sabotase P35" |
| **F16** | `aria-invalid` tidak dijaga asersi | Kerjakan — asersi baru + siklus sabotase | SELESAI — asersi F16a/F16b + siklus sabotase; pemasangan dan penghapusan `aria-invalid` kini terukur terpisah |
| **F18** | `nickname` masih di-trim di klien | Kerjakan — satu keluarga dengan G2-7/G2-8 | SELESAI — baris `nickname:` di objek `studentData` terverifikasi benar (trim hanya predikat); asersi F18a/F18b/F18c + sabotase |
| **F19** | "nama berisi spasi saja ditolak" tidak dijaga asersi | Kerjakan — asersi baru + siklus | SELESAI — asersi F19 + F19-kontrol + siklus sabotase |
| **F20** | `genderLabel` `for="student-gender"` menunjuk id tidak ada | Kerjakan — konfirmasi di run ini via X2 | SELESAI — produksi sudah benar (label grup tanpa `for`); asersi F20a/F20b + sabotase |
| **F21a** | Deskripsi peran vs matriks izin | Selesai — verdict (a) deskripsi salah, bukan matriks | SELESAI — deskripsi `role_unit_secretary` di `migrations/0001_sprint1_foundation.sql` diubah dari "Pengelola persuratan, profil, dan arsip" menjadi "Administrasi pendidikan: data siswa, kelas, absensi, penilaian, dan publikasi rapor"; komentar sisa `unit:view → semua peran unit` di `tests/integration/unit-membership.test.js` disinkronkan; `unit:view` memang hanya OWNER/BENDAHARA/KETUA/ANGGOTA dan tidak ada izin persuratan/arsip di seluruh model; asersi "SEKRETARIS tanpa `unit:view`" dibekukan (tidak ditambahkan, alasannya tercatat); seksi "Hasil F21a" |
| **F21b** | 404 untuk anggota sah | Selesai — asersi dua rute + sabotase 403→404 | SELESAI — anggota aktif tanpa izin dijawab **403**, 404 hanya untuk bukan anggota; asersi di `tests/integration/member-otorisasi.test.js` (rute daftar anggota) dan `tests/integration/otorisasi-unit.test.js` (rute detail unit); sabotase cabang 403→404 memerahkan asersi daftar anggota saja; seksi "Hasil F21b" |
| **F22** | `app.js` menelan galat tanpa jejak | Kerjakan — satu keluarga dengan F8 dan P14 | SELESAI — asersi F22a/F22b + F22c; jejak `console.error` di `catch` `loadUnitAccess()` terukur |
| **B6** (baru) | Panel OWNER tetap ada di DOM setelah logout | Selesai — verdict (i) kosmetik, bukan kebocoran | SELESAI — `logout()` memanggil `AmanahEducation.close()`, dan `close()` menyembunyikan panel **serta** mengosongkan `#education-sections` (`host.innerHTML = ''`) + teks `#education-status`; `reload()` tanpa token mengosongkan data dan mematikan izin; `#btn-tambah-santri` hilang bersama pengosongan wadah; perbaikan masuk commit `c81b2c4`; seksi "Hasil B6" |
| **B5** (baru) | Validasi native menahan submit lebih dulu; jalur pesan aplikasi belum terpicu | Kerjakan — asersi dua sisi + dua siklus sabotase | SELESAI — asersi **B5-1** (`novalidate` terpasang di formulir) dan **B5-2** (nama kosong: nol request, `#student-full-name-error` terlihat, teks `education.requiredFullName`); tiap sisi punya bukti merah sendiri; `npm test` 603/603 · 89 suite; seksi "Hasil sabotase B5" |
| **Radio ponsel** (baru) | Tata letak radio Jenis Kelamin di ponsel | Selesai — R1 empat tes independen + tiga siklus sabotase | SELESAI — asersi **R1-L**, **R1-P**, **R1-judul**, **R1-jumlah** (keberadaan dua radio `student-gender-L`/`student-gender-P`, bukan hitungan baris); tiap baris punya bukti merah sendiri; bawaan CSS `.form-radio-row` + pembungkus `div.form-radio-row`; `npm test` 607/607 · 90 suite; seksi "Hasil sabotase Radio ponsel" |

### Urutan rekomendasi controller

1. ~~**F20 + F18 + P35**~~ — **selesai.** Tiga perbaikan kecil dengan pola
   terbukti. Satu tarikan.
2. ~~**F16 + F19**~~ — **selesai.** Asersi baru + siklus. Satu tarikan.
3. ~~**F22**~~ — **selesai.** `app.js` menelan galat. Kecil.
4. ~~**Radio ponsel**~~ — **selesai.** Markup `div.form-radio-row` +
   CSS `.form-radio-row`/`.form-radio`; asersi R1-L/R1-P/R1-judul/R1-jumlah
   + tiga siklus sabotase. Lihat seksi "Hasil sabotase Radio ponsel".
5. ~~**B5**~~ — **selesai.** Asersi dua sisi + dua sabotase. Lihat seksi
   "Hasil sabotase B5".
6. ~~**F21a**~~ — **selesai.** Verdict (a): deskripsi peran dan komentar sisa
   disinkronkan dengan matriks; matriks tidak diubah. Lihat seksi
   "Hasil F21a". ~~**F21b**~~ — **selesai.** Aturan
   403/404 dikunci dua asersi + sabotase 403→404. Lihat seksi "Hasil F21b".
   ~~**B6**~~ — **selesai.** Verdict (i) kosmetik: `close()` mengosongkan
   `#education-sections`, bukan hanya menyembunyikan panel. Lihat seksi
   "Hasil B6".
7. **P34** — tunda, paling berisiko.

Urutan di atas hanya usulan urutan kerja, bukan persetujuan atas butir mana
pun. Butir yang ditandai "keputusan pemilik" tidak akan dikerjakan sebelum
pemilik menyatakan pilihannya.
