/* Uji pemilih konteks aktif (organisasi + unit) di browser sungguhan.
 *
 * Mandiri: uji ini menyalakan server dev sendiri di port bebas lalu mematikannya.
 *   node tests/e2e/pemilih-konteks.mjs                 (server dibuat otomatis)
 *   node tests/e2e/pemilih-konteks.mjs <url>           (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Pengguna baru tanpa unit: bar konteks tersembunyi.
 *  2. Setelah unit pertama: bar tampil, dua select ada, keduanya nonaktif
 *     (satu organisasi + satu unit) dan isinya nama unit itu.
 *  3. Unit kedua di organisasi yang sama: select unit aktif dan berisi 2
 *     pilihan; select organisasi tetap nonaktif satu pilihan.
 *  4. Mengganti unit mengirim PUT /api/user/current-context, menyimpan
 *     preferensi, dan menampilkan status sukses.
 *  5. Bila server menolak (403), pilihan dikembalikan dan status galat tampil.
 *  6. Tidak ada galat konsol.
 *
 * Catatan: bar konteks dulu tidak pernah bisa dipakai karena `wireContextBar()`
 * tidak dipanggil di `init()`; poin 4 dan 5 menjaga agar itu tidak terulang.
 *
 * Dua jebakan yang sudah ditangani di sini:
 *  - Registrasi memunculkan `alert()`. Tanpa `page.on('dialog')` yang
 *    menekan OK, klik berikutnya menunggu dialog tertutup dan Chrome
 *    berakhir dengan `Runtime.callFunctionOn timed out`.
 *  - `puppeteer-core` diselesaikan dari akar proyek, jadi uji ini harus
 *    dijalankan dari sana (`npm run test:e2e:konteks <url>`), bukan dari /tmp.
 *  - Galat 403 pada poin 5 memang disengaja (permintaan dicegat), jadi
 *    pemeriksaan konsol memisahkan 403 yang diharapkan dari galat lain.
 */
import puppeteer from 'puppeteer-core';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const email = `konteks-${stamp}@contoh.id`;
const password = 'rahasia123';
const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  const baris = `${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`;
  hasil.push(baris);
  console.log(baris); // dicetak saat terjadi supaya kegagalan di tengah tetap terbaca
  if (!syarat) gagal++;
}

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  protocolTimeout: 120000
});

try {
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page);
  await page.setViewport({ width: 390, height: 844 });

  // Registrasi memunculkan alert(): tanpa penangan ini klik berikutnya menggantung.
  page.on('dialog', async (d) => {
    await d.accept();
  });

  const galatKonsol = [];
  page.on('console', (m) => {
    if (m.type() === 'error') galatKonsol.push(m.text());
  });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });

  // Daftar + masuk
  await page.type('#reg-name', 'Uji Konteks');
  await page.type('#reg-email', email);
  await page.type('#reg-pwd', password);
  await page.click('#register-form button[type="submit"]');
  await tunggu(700);
  await page.type('#login-id', email);
  await page.type('#login-pwd', password);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 8000 }
  );

  console.log('langkah: terdaftar dan masuk');
  // 1. Tanpa unit, bar tidak tampil
  const tersembunyi = await page.$eval('#context-bar', (el) => el.classList.contains('hidden'));
  cek('bar konteks tersembunyi saat belum punya unit', tersembunyi);

  // 2. Unit pertama
  await page.type('#unit-code', 'MSJ-K1');
  await page.type('#unit-name', 'Masjid Konteks Satu');
  await page.select('#unit-type', 'MASJID');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 8000 }
  );
  await page.waitForFunction(
    () => !document.getElementById('context-bar').classList.contains('hidden'),
    { timeout: 8000 }
  );

  const satuUnit = await page.evaluate(() => ({
    orgDisabled: document.getElementById('ctx-org').disabled,
    unitDisabled: document.getElementById('ctx-unit').disabled,
    orgOptions: document.getElementById('ctx-org').options.length,
    unitOptions: document.getElementById('ctx-unit').options.length,
    orgText: document.getElementById('ctx-org').selectedOptions[0].textContent.trim(),
    unitText: document.getElementById('ctx-unit').selectedOptions[0].textContent.trim()
  }));
  cek('bar konteks tampil setelah ada unit', true);
  cek(
    'satu organisasi + satu unit: pemilih nonaktif tapi terbaca',
    satuUnit.orgDisabled && satuUnit.unitDisabled && satuUnit.orgOptions === 1 && satuUnit.unitOptions === 1,
    JSON.stringify(satuUnit)
  );
  cek('nama unit aktif terbaca di pemilih', /Masjid Konteks Satu/.test(satuUnit.unitText), satuUnit.unitText || '(kosong)');

  // 3. Unit kedua di organisasi yang sama
  await page.type('#unit-code', 'TPQ-K2');
  await page.type('#unit-name', 'TPQ Konteks Dua');
  await page.select('#unit-type', 'TPQ');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 2,
    { timeout: 8000 }
  );
  await page.waitForFunction(
    () => document.getElementById('ctx-unit').options.length === 2,
    { timeout: 8000 }
  );
  const duaUnit = await page.evaluate(() => ({
    orgDisabled: document.getElementById('ctx-org').disabled,
    orgOptions: document.getElementById('ctx-org').options.length,
    unitDisabled: document.getElementById('ctx-unit').disabled,
    unitOptions: document.getElementById('ctx-unit').options.length
  }));
  cek(
    'dua unit: pemilih unit aktif, organisasi tetap satu',
    !duaUnit.unitDisabled && duaUnit.unitOptions === 2 && duaUnit.orgDisabled && duaUnit.orgOptions === 1,
    JSON.stringify(duaUnit)
  );

  console.log('langkah: dua unit terdaftar');
  // 4. Ganti unit -> PUT + preferensi tersimpan + status sukses
  const unitIds = await page.$$eval('#ctx-unit option', (els) => els.map((e) => e.value));
  const target = unitIds[unitIds.length - 1];
  const awal = await page.$eval('#ctx-unit', (el) => el.value);
  const bukanTarget = unitIds.find((id) => id !== target);
  // Pastikan yang dipilih berbeda dari yang sekarang
  if (awal === target) await page.select('#ctx-unit', bukanTarget);

  await page.select('#ctx-unit', target);
  await page.waitForFunction(
    (id) => {
      const el = document.getElementById('context-status');
      try {
        return JSON.parse(localStorage.getItem('amanah_context') || '{}').unitId === id && !el.classList.contains('hidden');
      } catch (e) {
        return false;
      }
    },
    { timeout: 8000 },
    target
  );

  const setelahGanti = await page.evaluate(() => ({
    tersimpan: JSON.parse(localStorage.getItem('amanah_context') || '{}'),
    terpilih: document.getElementById('ctx-unit').value,
    status: document.getElementById('context-status').textContent.trim(),
    statusKelas: document.getElementById('context-status').className
  }));
  cek('unit terpilih sama dengan pilihan', setelahGanti.terpilih === target, `${setelahGanti.terpilih} vs ${target}`);
  cek('preferensi konteks tersimpan di localStorage', setelahGanti.tersimpan.unitId === target, JSON.stringify(setelahGanti.tersimpan));
  cek('status sukses tampil setelah ganti', /success/.test(setelahGanti.statusKelas) && setelahGanti.status.length > 0, setelahGanti.status);

  // Galat konsol diperiksa sampai titik ini: langkah penolakan di bawah memang
  // memunculkan 403 di konsol (permintaan sengaja digagalkan).
  cek('tidak ada galat konsol sebelum penolakan', galatKonsol.length === 0, galatKonsol.join(' ; '));

  // 5. Server menolak -> pilihan kembali
  await page.setRequestInterception(true);
  const tolak = (req) => {
    if (req.method() === 'PUT' && req.url().includes('/api/user/current-context')) {
      req.respond({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: 'ditolak uji' })
      });
    } else {
      req.continue();
    }
  };
  page.on('request', tolak);

  const sebelumTolak = await page.$eval('#ctx-unit', (el) => el.value);
  const lawan = unitIds.find((id) => id !== sebelumTolak);
  await page.select('#ctx-unit', lawan);
  await page.waitForFunction(
    () => /error/.test(document.getElementById('context-status').className),
    { timeout: 8000 }
  );
  const setelahTolak = await page.evaluate(() => ({
    terpilih: document.getElementById('ctx-unit').value,
    status: document.getElementById('context-status').textContent.trim(),
    tersimpan: JSON.parse(localStorage.getItem('amanah_context') || '{}')
  }));
  cek('penolakan mengembalikan pilihan di layar', setelahTolak.terpilih === sebelumTolak, `${setelahTolak.terpilih} vs ${sebelumTolak}`);
  cek('penolakan tidak mengubah preferensi tersimpan', setelahTolak.tersimpan.unitId === sebelumTolak, JSON.stringify(setelahTolak.tersimpan));
  cek('status galat tampil saat ditolak', setelahTolak.status.length > 0, setelahTolak.status);

  page.off('request', tolak);
  await page.setRequestInterception(false);

  const takTerduga = galatKonsol.filter((m) => !/Failed to load resource.*403/.test(m));
  cek('tidak ada galat konsol tak terduga', takTerduga.length === 0, takTerduga.join(' ; '));
} finally {
  await browser.close();
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? '\nSEMUA LULUS' : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
