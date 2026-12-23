# Dukungan bahasa dan verifikasi

## Cara kerja

Modul i18n ada di `public/src/i18n.js`, kamus di `public/src/locales/`. Empat bahasa didukung:

| Kode | Bahasa | Arah |
|---|---|---|
| `id` | Bahasa Indonesia | `ltr` |
| `en` | English | `ltr` |
| `ar` | العربية | `rtl` |
| `zh-Hans` | 简体中文 | `ltr` |

**Kebijakan pemilihan bahasa.** Tanpa pilihan tersimpan, antarmuka selalu tampil dalam Bahasa Indonesia, apa pun bahasa peramban. Pilihan pengguna di `localStorage` (`amanah_lang`) selalu menang. Deteksi bahasa peramban tidak berjalan otomatis; ia hanya dipakai bila pemanggil meminta eksplisit lewat `init({ detectBrowser: true })`. Keputusan ini dibuat agar hasil tes dan tangkapan layar tidak bergantung pada bahasa mesin yang menjalankannya.

**Menambah kunci teks.** Tambahkan kunci di keempat kamus dengan bentuk yang sama, termasuk placeholder `{{var}}`. Kunci yang hilang di satu bahasa akan gagal pada tes, bukan gagal diam-diam di layar.

**Arah dokumen.** `dir="rtl"` hanya dipasang untuk bahasa Arab, dan atribut `lang` pada `<html>` mengikuti bahasa aktif.

## Verifikasi

Per 2026-12-24, `npm test` menjalankan 383 tes di commit `76a8a85` (`feat/finance-module`) dan semuanya lulus; di `main` (`a560069`) angkanya 290. Tes i18n di `tests/unit/i18n.test.js` memeriksa:

1. Keempat kamus terdaftar dan dapat dipakai.
2. Setiap bahasa punya semua kunci yang dipakai `public/index.html` dan `public/src/app.js`.
3. Placeholder `{{var}}` identik di semua bahasa.
4. Tidak ada terjemahan kosong dan tidak ada nilai yang tampil sebagai kunci mentah.
5. Parameter terisi dan tidak pernah menghasilkan string `"undefined"`.
6. `dir` dokumen benar: `rtl` hanya untuk Arab.
7. Normalisasi kode bahasa: `zh-CN` menjadi `zh-Hans`, `zh-TW` ditolak.
8. Bahasa awal Indonesia, pilihan tersimpan dihormati, dan `setLanguage` tidak menyentuh kunci sesi lain.

Selain tes unit, alur nyata diperiksa dengan tes E2E peramban. Tes E2E mengunci bahasa lewat `tests/e2e/helper-bahasa.mjs` (`pakaiBahasaIndonesia(page)` dipanggil sebelum setiap `page.goto()`), karena teks yang diperiksa adalah teks Indonesia:

```bash
npm run dev
node tests/e2e/flujo-navegador.mjs http://127.0.0.1:8787
node tests/e2e/panel-anggota.mjs http://127.0.0.1:8787
node tests/e2e/panel-jenis-lembaga.mjs http://127.0.0.1:8787
node tests/e2e/panel-pemeliharaan.mjs http://127.0.0.1:8787
node tests/e2e/backup-restore.mjs http://127.0.0.1:8787
```

## Batas yang jujur

Yang teruji adalah keutuhan kunci, kebenaran arah teks, dan pemilihan bahasa. Yang **belum** teruji: kualitas terjemahan Arab dan Mandarin oleh penutur asli. Kamus `ar` dan `zh-Hans` disusun tanpa peninjauan ahli. Sebelum dipakai komunitas luas, keduanya perlu ditinjau. Jangan mengklaim empat bahasa "siap produksi" sebelum ada peninjauan itu.
