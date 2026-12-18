# ADR 0001: Arsitektur Monolith Modular & Pilihan Engine SPRINT 1

- **Status**: Diterima
- **Tanggal**: 2026-12-18
- **Konteks**:
  Aplikasi dibangun dari nol sebagai PWA multi-komunitas dan multi-lembaga berdasarkan `Amanah_Community_Master_Blueprint_v2.1.txt`.
  Pemilik proyek menetapkan bahwa aplikasi lama (`mushola`) tidak boleh disentuh, tidak ada migrasi data, dan model multi-organisasi menggunakan **Opsi B** (banyak organisasi independen, masing-masing menaungi banyak unit lembaga).

## Keputusan Arsitektur

1. **Gaya Arsitektur**: Modular Monolith.
   - Semua modul (`auth`, `orgs`, `rbac`, `finance`, dll.) berada dalam satu basis kode dan satu instans database D1.
   - Batas modul dijaga via layer service dan skema izin, bukan microservices terpisah.

2. **Database Server**: Cloudflare D1 (SQLite Engine).
   - Pengujian lokal dan pipeline pengujian menggunakan Node.js `node:sqlite` (atau CLI `sqlite3`) tanpa perlu menjalankan server eksternal, menjamin kecepatan uji dan determinisme 100% kompatibel.
   - Seluruh identifier primer menggunakan ULID / UUID format string stabil.

3. **Autentikasi & Sesi**:
   - Kata sandi di-hash menggunakan PBKDF2-HMAC-SHA256 (600.000 iterasi via Web Crypto standard), tanpa dependensi biner pihak ketiga agar berjalan identik di Workers dan Node.js.
   - Sesi berbasis token bearer opaque dengan token hash (SHA-256) disimpan di tabel `user_sessions`. Mendukung pencabutan sesi tunggal, pencabutan semua sesi, dan pembatasan kadaluwarsa (default 30 hari).

4. **Multi-Tenancy & RBAC**:
   - Model hierarki: `Organization` → `OrganizationUnit` → `Membership (User + Unit + Role)`.
   - Satu pengguna dapat bergabung ke beberapa unit lembaga dengan peran berbeda di tiap unit.
   - Otorisasi dievaluasi secara eksplisit pada setiap endpoint API dengan parameter `unit_id`.
   - Prinsip Least Privilege: peran `BENDAHARA` memiliki izin pencatatan keuangan dan audit kas, tetapi secara tegas **tidak** memiliki izin perubahan profil/pengaturan unit.
