/* Uji ujung-ke-ujung di browser sungguhan (puppeteer-core + Chromium Hefesto).
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan.
 *   node tests/e2e/flujo-navegador.mjs                  (server dibuat otomatis)
 *   node tests/e2e/flujo-navegador.mjs <url>            (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Daftar akun baru -> masuk -> dasbor tampil.
 *  2. Buat unit pertama -> kartu unit muncul tanpa perlu muat ulang.
 *  3. Muat ulang -> sesi bertahan (token di localStorage).
 *  4. Buat unit kedua -> organisasi induk TIDAK terduplikasi (pakai GET /api/orgs).
 *  5. Mode offline -> shell tetap terbuka dari cache Service Worker.
 *  6. Tidak ada galat konsol selain yang memang diharapkan offline.
 */
import puppeteer from 'puppeteer-core';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const email = `uji-${stamp}@contoh.id`;
const password = 'rahasia123';
const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  hasil.push(`${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`);
  if (!syarat) gagal++;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page); // UI mengikuti bahasa peramban; kunci ke Indonesia
  await page.setViewport({ width: 390, height: 844 });

  const galatKonsol = [];
  page.on('console', (m) => {
    if (m.type() === 'error') galatKonsol.push(m.text());
  });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));
  page.on('dialog', async (d) => {
    await d.accept();
  });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });

  // 1. Daftar akun baru
  await page.type('#reg-name', 'Uji Otomatis');
  await page.type('#reg-email', email);
  await page.type('#reg-pwd', password);
  await page.click('#register-form button[type="submit"]');
  await new Promise((r) => setTimeout(r, 700));

  // 2. Masuk
  await page.type('#login-id', email);
  await page.type('#login-pwd', password);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 8000 }
  );
  const salam = await page.$eval('#welcome-msg', (el) => el.textContent);
  cek('masuk dan dasbor tampil', salam.includes('Uji Otomatis'), salam);

  const kosong = await page.$eval('#units-list', (el) => el.textContent);
  cek('pengguna baru melihat daftar unit kosong', /Belum terdaftar/.test(kosong));

  // 3. Buat unit pertama
  await page.type('#unit-code', 'MSJ-01');
  await page.type('#unit-name', 'Masjid Al Barokah');
  await page.select('#unit-type', 'MASJID');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 8000 }
  );
  cek('unit pertama muncul di dasbor', true);

  const orgsSetelahSatu = await page.evaluate(async () => {
    const r = await fetch('/api/orgs', {
      headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` }
    });
    return (await r.json()).data;
  });
  cek('satu organisasi induk dibuat', orgsSetelahSatu.length === 1, JSON.stringify(orgsSetelahSatu));

  // 4. Muat ulang: sesi bertahan
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 8000 }
  );
  cek('sesi bertahan setelah muat ulang', true);

  // 5. Unit kedua memakai organisasi yang sama (tidak menduplikasi)
  await page.type('#unit-code', 'TPQ-02');
  await page.type('#unit-name', 'TPQ Al Barokah');
  await page.select('#unit-type', 'TPQ');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 2,
    { timeout: 8000 }
  );
  const orgsSetelahDua = await page.evaluate(async () => {
    const r = await fetch('/api/orgs', {
      headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` }
    });
    return (await r.json()).data;
  });
  cek('organisasi induk tidak terduplikasi', orgsSetelahDua.length === 1, `jumlah=${orgsSetelahDua.length}`);

  // 6. Peran tampil di kartu
  const kartu = await page.$$eval('#units-list .unit-card', (els) =>
    els.map((e) => e.textContent.replace(/\s+/g, ' ').trim())
  );
  cek('kartu unit memuat peran OWNER', kartu.every((t) => /Penanggung Jawab/.test(t)), kartu.join(' | '));

  // Offline memang memunculkan ERR_INTERNET_DISCONNECTED di konsol (API tidak bisa di-cache),
  // jadi konsol diperiksa sampai titik ini saja.
  cek('tidak ada galat konsol sebelum offline', galatKonsol.length === 0, galatKonsol.join(' ; '));

  // 7. Offline: shell tetap terbuka
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 800));
  const offlineOk = await page.evaluate(() => !!document.querySelector('.app-header') && !document.body.textContent.includes('Aplikasi sedang offline'));
  cek('shell terbuka saat offline', offlineOk);
  await page.setOfflineMode(false);

  // Setelah jaringan kembali, aplikasi harus bisa memuat ulang data.
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 2,
    { timeout: 8000 }
  );
  cek('data kembali normal setelah online', true);
} finally {
  await browser.close();
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? '\nSEMUA LULUS' : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
