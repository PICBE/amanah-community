# ADR 0002: Peran Tingkat Organisasi & `organization_memberships`

- **Status**: Diusulkan (belum diterima — menunggu keputusan pemilik proyek pada §3 dan §4)
- **Tanggal**: 2026-12-19
- **Konteks**:
  Hasil audit kode pada `src/modules/rbac/rbacService.js`, `src/modules/orgs/orgService.js`,
  `src/modules/backup/backupService.js`, `src/modules/notifications/organizationNotificationService.js`,
  `workers/index.js`, dan `migrations/`. Dokumen ini **hanya rancangan**: tidak ada migrasi, kode,
  atau uji yang diubah pada langkah ini.
  Keputusan pemilik yang sudah diambil: izin siaran organisasi (`organization:notify`)
  **dipindahkan** dari peran unit ke peran organisasi, tidak dipertahankan di dua tempat.

## 1. Masalah

1. **Tidak ada peran tingkat organisasi di skema.**
   `memberships` mewajibkan `unit_id` (`NOT NULL`, FK ke `organization_units`), sehingga setiap
   peran selalu terikat pada satu unit lembaga. Model hierarki saat ini hanya
   `Organization → OrganizationUnit → Membership (User + Unit + Role)`; tidak ada tempat sah
   untuk menyatakan "orang ini mengurus yayasan, bukan satu masjid".

2. **Kewenangan organisasi dipalsukan dengan penggabungan izin unit.**
   `RbacService.getOrganizationPermissions()` menjumlahkan izin **semua** unit tempat pengguna
   menjadi anggota `ACTIVE` di organisasi itu, lalu `hasOrganizationPermission()` memeriksa
   gabungan tersebut. Fungsi ini tidak punya konsep "pengurus organisasi": ia hanya menjawab
   "apakah orang ini punya izin `X` di salah satu unit".

3. **Akibat nyata (bukan teoretis).**
   Karena `getOrganizationPermissions()` menggabung seluruh unit:

   - `POST /api/units` (`workers/index.js`, izin `unit:edit`) — **OWNER/KETUA satu unit dapat
     membuat unit baru di seluruh organisasi**, bukan hanya mengurus unitnya sendiri.
   - `POST /api/organization/notifications` (`organization:notify`, migrasi 0009) —
     **pengurus satu unit dapat menyiarkan pengumuman ke seluruh anggota organisasi**,
     termasuk unit yang tidak ia ikuti.
   - `POST /api/user/backup/export` dan `/api/user/backup/import`
     (`organization:backup:export/import/merge`, migrasi 0007) — **OWNER satu unit dapat
     mengekspor dan menggabungkan data seluruh yayasan**, termasuk data unit lain.

   Prinsip least privilege yang dinyatakan pada ADR 0001 §4 dengan demikian tidak berlaku pada
   tingkat organisasi, hanya pada tingkat unit.

4. **`roles.scope` tidak dibaca kode mana pun.**
   Kolom ada (`PLATFORM` / `UNIT`) dan disebut di `backupService.js` sebagai nilai yang
   divalidasi, tetapi tidak ada pemeriksaan otorisasi yang memakainya. Artinya menambah nilai
   `scope` baru **tidak dengan sendirinya** membatasi apa pun — pembatasan harus datang dari
   query dan endpoint, bukan dari label kolom.

5. **`PRAGMA foreign_keys` tidak pernah dinyalakan.**
   `src/core/db.js` tidak mengeksekusi `PRAGMA foreign_keys = ON` pada koneksi mana pun. FK di
   skema bersifat deklaratif saja: `ON DELETE CASCADE` tidak berjalan, dan baris yatim bisa
   masuk tanpa galat. Pola rebuild tabel pada migrasi 0007 karenanya aman secara mekanis, tetapi
   integritas relasi harus dijaga manual oleh kode.

## 2. Keputusan yang diusulkan

### 2.1 Tabel baru `organization_memberships`

Tabel terpisah, bukan menambah kolom nullable pada `memberships`, agar:

- `memberships` tetap bermakna "keanggotaan unit" dan `UNIQUE (user_id, unit_id, role_id)`
  tidak perlu dibuat longgar (`unit_id` boleh `NULL` akan merusak invarian itu);
- dua model otorisasi (unit dan organisasi) tidak bercampur dalam satu tabel — alasan yang sama
  dengan pemisahan `organization_notifications` dari `platform_notifications` (migrasi 0009).

```sql
CREATE TABLE IF NOT EXISTS organization_memberships (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  role_id         TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'ACTIVE'
                  CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id),
  UNIQUE (user_id, organization_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_org_memberships_user ON organization_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_org_memberships_org ON organization_memberships(organization_id);
CREATE INDEX IF NOT EXISTS idx_org_memberships_status ON organization_memberships(status);
```

Catatan: FK di atas tetap deklaratif selama §4 belum diputuskan.

### 2.2 Peran dengan `scope = 'ORGANIZATION'`

| Kode peran       | Nama                   | Izin yang diusulkan                                                                 |
| ---------------- | ---------------------- | ----------------------------------------------------------------------------------- |
| `ORG_OWNER`      | Pengelola Organisasi   | `organization:notify`, `organization:backup:export`, `organization:backup:import`, `organization:backup:merge`, `organization:unit:create`, `organization:member:view`, `organization:role:assign` |
| `ORG_TREASURER`  | Bendahara Organisasi   | *(ditunda — lihat §5)*                                                              |
| `ORG_AUDITOR`    | Auditor Organisasi     | *(ditunda — lihat §5)*                                                              |

Nilai `scope = 'ORGANIZATION'` **harus** ditambahkan ke CHECK constraint `roles.scope`.
SQLite tidak mendukung `ALTER TABLE ... DROP CONSTRAINT`, jadi perubahan CHECK menuntut rebuild
tabel `roles` dengan pola `__new` → `INSERT OR IGNORE` → `DROP` → `RENAME` seperti migrasi 0007.
Rebuild itu menyentuh tabel yang dirujuk `role_permissions` dan `memberships`, sehingga urutan
pernyataan di migrasi harus diuji di database kosong **dan** di database yang sudah berisi data
sebelum dipakai. Alternatif yang lebih aman: **jangan** mengubah CHECK pada Fase 1 dan simpan
penanda `ORGANIZATION` di kolom `description`/`name` peran, lalu ubah CHECK pada migrasi
tersendiri setelah rebuild terbukti aman. Pilihan ini belum final (lihat §8).

### 2.3 Izin yang dipindah dari peran unit ke `ORG_OWNER`

| Izin                            | Sekarang dipegang                          | Setelah perubahan      |
| ------------------------------- | ------------------------------------------ | ---------------------- |
| `organization:notify`           | `role_unit_owner`, `role_unit_leader` (0009) | `ORG_OWNER` saja     |
| `organization:backup:export`    | OWNER unit (0007)                          | `ORG_OWNER` saja       |
| `organization:backup:import`    | OWNER unit (0007)                          | `ORG_OWNER` saja       |
| `organization:backup:merge`     | OWNER unit (0007)                          | `ORG_OWNER` saja       |
| `unit:edit` (untuk membuat unit)| OWNER unit per unit                        | tetap; **plus** `organization:unit:create` hanya untuk `ORG_OWNER` |

Yang **tidak** berubah: `organization:notify` tetap satu-satunya kode yang diperiksa
`OrganizationNotificationService` (tidak ada daftar nama peran di kode); yang berubah adalah dari
peran mana izin itu datang. Pencabutan izin pada §2.3 untuk `organization:notify` adalah
**keputusan pemilik yang sudah diambil** dan baru dijalankan pada Fase 3.

## 3. Aturan backfill — BELUM DIPUTUSKAN (keputusan pemilik)

Migrasi 0010 harus mengisi `organization_memberships` untuk data yang sudah ada. Tanpa backfill,
organisasi yang sudah berjalan kehilangan wewenang tingkat organisasi begitu Fase 2 mendarat.
Tiga opsi berikut **belum dipilih**; dokumen ini tidak mengisinya secara diam-diam.

**Opsi A — hanya `organizations.created_by_user_id` menjadi `ORG_OWNER`.**
Satu akun per organisasi. Paling ketat dan paling dapat diprediksi: kewenangan mengikuti siapa
yang mendirikan organisasi, bukan siapa yang kebetulan berperan OWNER di sebuah unit.
Risiko: banyak organisasi nyata didirikan satu orang (sering panitia teknis) sementara
pengelolanya orang lain; organisasi seperti itu **kehilangan** wewenang siaran dan backup sampai
diberikan manual — dan saat ini belum ada endpoint untuk memberikannya (baru ada di Fase 5).
Pada organisasi multi-unit, opsi ini memastikan tidak ada pengurus unit yang tiba-tiba naik
menjadi pengelola yayasan.

**Opsi B — OWNER unit menjadi `ORG_OWNER` hanya jika organisasi punya satu unit.**
Membedakan organisasi kecil (praktis satu unit = satu yayasan) dari organisasi multi-unit.
Risiko: paling sulit dijelaskan dan paling mudah salah — dua organisasi dengan data yang sama
persis mendapat hasil berbeda hanya karena jumlah unit. Ada juga masa transisi yang aneh:
organisasi yang sekarang satu unit lalu menambah unit kedua, pemilik lamanya sudah punya
`ORG_OWNER` sementara pemilik unit baru belum. Tidak ada aturan otomatis untuk memperbaikinya.

**Opsi C — semua OWNER unit menjadi `ORG_OWNER`.**
Paling murah dan paling kecil kemungkinan mengunci orang di luar. Risiko: pada organisasi
multi-unit, **setiap** pengurus unit langsung menjadi pengelola seluruh yayasan — persis
kebocoran wewenang yang dokumen ini ingin tutup, hanya sekarang tercatat resmi di tabel. Izin
siaran ke seluruh organisasi dan ekspor/gabung backup seluruh yayasan akan dipegang semua OWNER
unit sejak migrasi pertama.

**Rekomendasi: Opsi A**, dengan alasan:

- hasilnya satu-satunya yang dapat dijelaskan dalam satu kalimat ("pendiri organisasi adalah
  pengelolanya sampai ada yang menggantikannya");
- tidak bergantung pada jumlah unit, jadi tidak ada perilaku yang berubah sendiri ketika unit
  ditambah;
- bersifat menutup, bukan membuka: tidak ada akun yang mendapat wewenang yang belum pernah
  ia miliki. Sebaliknya, Opsi C memberi wewenang baru secara diam-diam kepada setiap OWNER
  unit pada organisasi multi-unit.
- kelemahannya (organisasi yang pendirinya bukan pengelola) memang harus diselesaikan lewat
  endpoint `organization:role:assign` di Fase 5 — dan itu pekerjaan yang tetap dibutuhkan
  apa pun opsinya. Kalau endpoint itu dirasa terlalu jauh, opsi A tetap bisa dikerjakan dengan
  satu catatan: organisasi tersebut dapat ditambal manual (`INSERT` satu baris
  `organization_memberships`) oleh pemilik proyek saat migrasi.

**Konsekuensi pilihan ini terhadap Fase 3:** pencabutan `organization:notify` dari OWNER/KETUA
unit hanya aman dilakukan **setelah** backfill terbukti menghasilkan paling sedikit satu
`ORG_OWNER` `ACTIVE` untuk setiap organisasi yang masih ingin bisa menyiarkan. Kalau tidak,
siaran organisasi menjadi mustahil dijalankan siapa pun sampai ada `ORG_OWNER` baru.

## 4. `PRAGMA foreign_keys` — BELUM DIPUTUSKAN (keputusan terpisah)

Dua pilihan, keduanya belum diambil, dan **tidak ada** perubahan pada fase ini:

**Dibiarkan mati (integritas manual).**
Hari ini keadaannya: FK deklaratif, `ON DELETE CASCADE` tidak berjalan, baris yatim bisa masuk.
Kelebihan: tidak ada risiko migrasi lama tiba-tiba gagal, dan pola rebuild tabel (0007) yang
sudah teruji tetap berjalan apa adanya. Kekurangan: `organization_memberships` akan bertambah ke
daftar relasi yang harus dijaga kode, dan masalah nyata (mis. `audit_logs` menunjuk unit yang
sudah dihapus) tidak akan pernah ketahuan mesin.

**Dinyalakan setelah audit data.**
Perlu lebih dulu: (a) skrip yang menghitung baris yatim per relasi pada database produksi,
(b) daftar relasi yang memang boleh yatim, (c) keputusan urutan pernyataan untuk rebuild tabel
(`PRAGMA foreign_keys` harus `OFF` selama rebuild, lalu migrasi menutup dengan pemeriksaan
`PRAGMA foreign_key_check`). Kalau dinyalakan sebelum audit, `INSERT`/`DELETE` lama yang selama
ini lolos akan mulai gagal di produksi tanpa peringatan.

Status: **belum diputuskan**, dan sengaja tidak diubah pada fase ini. Fase 1 cukup mencatatnya
agar tidak terlupakan ketika `organization_memberships` menambah relasi baru.

## 5. Cakupan seed pada Fase 1

Rekomendasi: Fase 1 **hanya** men-seed `ORG_OWNER` beserta izinnya.

Alasan: peran tanpa endpoint dan tanpa uji hanya menjadi kode mati yang menyesatkan pembaca
skema. `ORG_TREASURER` dan `ORG_AUDITOR` ditunda sampai ada endpoint yang benar-benar
memeriksa izinnya (mis. laporan keuangan lintas unit, ekspor audit lintas unit) beserta uji
otorisasinya. Konsekuensi yang harus diterima: sampai saat itu, tidak ada jalan resmi untuk
memberi seseorang wewenang keuangan/audit tingkat organisasi — dan itu memang lebih baik
daripada izin yang tidak pernah diperiksa.

`organization:unit:create`, `organization:member:view`, dan `organization:role:assign` ikut
di-seed bersama `ORG_OWNER`, karena ketiganya langsung dipakai Fase 2 dan Fase 5.

## 6. Urutan fase 1–5

Setiap fase harus hijau ujinya sendiri; garis dasar saat ini `npm test` 150/150 dan E2E 14/14.

1. **Fase 1 — skema + backfill.** Migrasi 0010: tabel `organization_memberships`, seed
   `ORG_OWNER` + izinnya, backfill sesuai §3. Belum ada perubahan perilaku: tidak ada endpoint
   yang membaca tabel baru. Uji: migrasi idempotent (dijalankan dua kali), jumlah `ORG_OWNER`
   sesuai opsi yang dipilih.
2. **Fase 2 — sumber otorisasi.** `hasOrganizationPermission()` membaca `organization_memberships`
   saja, bukan gabungan izin unit. Ini yang menutup lubang "OWNER satu unit mengatur seluruh
   organisasi" pada `POST /api/units`. Uji otorisasi baru: ORG_OWNER non-anggota unit boleh,
   OWNER unit tanpa `ORG_OWNER` ditolak 403.
3. **Fase 3 — wewenang siaran.** Cabut `organization:notify` dari `role_unit_owner` dan
   `role_unit_leader`; `OrganizationNotificationService` tidak berubah kodenya, hanya sumber
   izinnya. **Bergantung pada §3**: jangan dijalankan sebelum backfill terbukti menyisakan
   paling sedikit satu `ORG_OWNER` `ACTIVE` per organisasi. `tests/integration/notifikasi-organisasi.test.js`
   harus diubah: KETUA kini ditolak 403, ditambah satu uji positif bahwa `ORG_OWNER` yang bukan
   anggota unit mana pun tetap bisa mengirim.
4. **Fase 4 — backup pindah ke `ORG_OWNER`.** Termasuk hal yang mudah terlewat:
   `organization_memberships` harus masuk `TABLE_COLUMNS` dan `SCOPED_TABLES` di
   `backupService.js`, kalau tidak peran organisasi hilang saat restore. Juga perlu diputuskan
   apakah peran organisasi ikut diekspor sebagai data (siapa mengurus apa) atau dibiarkan
   di-restore manual — lihat §8.
5. **Fase 5 — endpoint + UI.** `GET /api/organization/me`, `GET /api/organization/members`,
   `POST`/`DELETE /api/organization/roles` dengan audit `ORG_ROLE_ASSIGN`, lalu panel "Pengelola
   Organisasi" di `public/index.html` dan gating di `public/src/app.js`.

## 7. Dampak ke bagian lain

- **`RbacService.listUserOrganizations()`** — sumber data pemilih konteks
  (`/api/user/organizations`, `resolveContext()`). Fungsi ini menurunkan organisasi dari
  `memberships` unit. Begitu `ORG_OWNER` sah ada, seorang pengelola organisasi tanpa unit akan
  **hilang dari pemilih konteks**. Fungsi ini harus ikut membaca `organization_memberships`
  (organisasi dengan `unitCount: 0` sah). `resolveContext()` sendiri sudah tahan `unit: null`.
- **`backupService.js`** — `organization_memberships` wajib masuk `TABLE_COLUMNS` (daftar kolom
  yang diizinkan) dan `SCOPED_TABLES` (tabel yang disaring `organization_id` saat ekspor).
  Tanpa itu, backup organisasi tidak membawa peran organisasinya.
- **`public/sw.js`** — `VERSION` harus naik setiap `public/src/app.js` berubah (Fase 5), agar
  service worker tidak menyajikan JS lama.
- **`docs/erd-sprint1.md`** dan **`docs/identitas-proyek.md`** — menyebut model
  `Organization → Unit → Membership`; keduanya perlu kalimat tambahan setelah Fase 1 diterima,
  supaya dokumen tidak lagi menggambarkan skema yang sudah usang.
- **`/api/auth/me`** — mengembalikan `units` dan izin platform. Untuk UI Fase 5 perlu tambahan
  daftar organisasi yang dikelola (`organizationsManaged`), bukan hanya unit.
- **`worker` `UNIT_MANAGE_PERMISSIONS = ['unit:edit']`** — setelah `organization:unit:create`
  ada, `POST /api/units` memeriksa dua sumber: izin organisasi (jalur baru) dan `unit:edit`
  (jalur lama per unit). Jalur bootstrap "unit pertama" untuk pembuat organisasi tetap
  dipertahankan agar organisasi baru tidak terkunci.

## 8. Risiko dan hal yang belum diputuskan

**Belum diputuskan (pemilik proyek):**

1. **Aturan backfill §3** — A, B, atau C. Ini menahan Fase 1 dan menjadi prasyarat Fase 3.
2. **`PRAGMA foreign_keys` §4** — dibiarkan mati, atau dinyalakan setelah audit data.
3. **Cara menambah `scope = 'ORGANIZATION'` pada CHECK `roles.scope`** — rebuild tabel `roles`
   pada migrasi 0010 (berisiko, tetapi bersih), atau menunda CHECK dan memakai penanda sementara
   (lebih aman, tetapi skema berbohong untuk sementara).
4. **Apakah peran organisasi ikut diekspor pada backup** (Fase 4) — data keanggotaan organisasi
   adalah data personalia; mengekspornya membantu restore penuh, tetapi juga berarti file backup
   membawa "siapa mengurus apa" lintas unit.
5. **Batas jumlah `ORG_OWNER` per organisasi** — belum ada batas. Kalau kelak ada endpoint
   pemberian peran (Fase 5), perlu aturan minimal satu dan boleh berapa banyak.
6. **Perilaku saat `ORG_OWNER` terakhir dicabut** — organisasi bisa berakhir tanpa pengelola.
   Belum ada aturan penolakan.

**Risiko yang sudah terlihat:**

- **Kekosongan wewenang pada masa transisi.** Antara Fase 1 dan Fase 3, izin siaran/backup masih
  dipegang peran unit. Kalau Fase 3 dijalankan sebelum Fase 5 (endpoint pemberian peran),
  organisasi yang backfill-nya tidak menghasilkan `ORG_OWNER` kehilangan kemampuan menyiarkan
  dan mencadangkan data tanpa cara memperbaikinya lewat aplikasi.
- **Dua sumber kebenaran sementara.** Selama `getOrganizationPermissions()` masih dipakai di
  tempat lain, hasilnya bisa berbeda dari `organization_memberships`. Fase 2 harus mengganti
  seluruh pemakaian, bukan sebagian; saat ini hanya ada satu pemanggil
  (`POST /api/units`), jadi risikonya kecil tetapi harus diperiksa ulang saat itu tiba.
- **Uji yang menyandera perilaku lama.** `tests/integration/notifikasi-organisasi.test.js`
  menegaskan OWNER/KETUA unit boleh menyiarkan. Uji itu benar untuk aturan hari ini dan akan
  gagal setelah Fase 3 — kegagalan itu **diharapkan**, bukan regresi; harus diubah bersamaan
  dengan migrasi pencabutan, bukan dihapus.
- **Rebuild tabel `roles`.** Pola `__new` pada 0007 aman karena `PRAGMA foreign_keys` mati (§1.5).
  Kalau §4 diputuskan "dinyalakan", migrasi rebuild harus mematikan PRAGMA lebih dulu dan
  diuji ulang di database berisi data.
- **Tidak ada jalur pemberian peran pada Fase 1–4.** Sampai Fase 5, satu-satunya cara memberi
  `ORG_OWNER` adalah `INSERT` manual ke database. Ini harus disadari sebelum Fase 3 dijalankan.
