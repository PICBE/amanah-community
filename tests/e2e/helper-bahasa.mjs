/* Pengunci bahasa untuk uji E2E.
 *
 * Sejak ada pemilih bahasa, antarmuka mengikuti bahasa peramban kalau
 * localStorage kosong. Uji E2E memeriksa teks berbahasa Indonesia, jadi
 * bahasa harus dikunci lebih dulu — kalau tidak, hasilnya bergantung pada
 * lokal mesin yang menjalankan uji.
 *
 * Pakai SEBELUM page.goto():
 *   import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
 *   await pakaiBahasaIndonesia(page);
 */

export async function pakaiBahasa(page, kode = 'id') {
  await page.evaluateOnNewDocument((lang) => {
    try {
      localStorage.setItem('amanah_lang', lang);
    } catch (err) {
      /* origin tanpa localStorage (mis. file://) — abaikan */
    }
  }, kode);
}

export async function pakaiBahasaIndonesia(page) {
  await pakaiBahasa(page, 'id');
}
