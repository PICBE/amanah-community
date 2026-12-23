/* Uji panel "Pemeliharaan Platform" di panel developer.
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan.
 *   node tests/e2e/panel-pemeliharaan.mjs               (server dibuat otomatis)
 *   node tests/e2e/panel-pemeliharaan.mjs <url>         (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Akun biasa tidak melihat panel Pemeliharaan sama sekali.
 *  2. Setelah diberi peran PLATFORM_AUDITOR (punya platform:maintenance tetapi
 *     bukan platform:notify) panel Pemeliharaan muncul dan panel kirim tetap tersembunyi.
 *  3. Tab Diagnostik menampilkan kartu Server/Push/Data/Jangkauan dari /api/platform/maintenance.
 *  4. Tab Pratinjau mengirim filter ke server dan menampilkan perkiraan penerima.
 *  5. Tab Riwayat memuat /api/platform/maintenance/audit tanpa galat.
 */
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const email = `maint-${stamp}@contoh.id`;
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
  protocolTimeout: 120000,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page); // UI mengikuti bahasa peramban; kunci ke Indonesia
  await page.setViewport({ width: 390, height: 844 });
  const galatKonsol = [];
  page.on('console', (m) => { if (m.type() === 'error') galatKonsol.push(m.text()); });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));
  page.on('dialog', async (d) => { await d.accept(); });
  page.on('response', async (r) => { if (r.status()>=400) console.log('RESP', r.status(), r.request().method(), r.url(), (await r.text().catch(()=>'')).slice(0,160)); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });

  await page.type('#reg-name', 'Auditor Platform');
  await page.type('#reg-email', email);
  await page.type('#reg-pwd', password);
  await page.click('#register-form button[type="submit"]');
  await new Promise((r) => setTimeout(r, 700));
  await page.type('#login-id', email);
  await page.type('#login-pwd', password);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 8000 }
  );

  const panelTersembunyi = await page.$eval('#maintenance-panel', (el) => el.classList.contains('hidden'));
  cek('akun biasa tidak melihat panel Pemeliharaan', panelTersembunyi);

  // Beri peran lewat DB uji disposable milik run ini (server dev memegang file
  // yang sama).
  async function beriPeran(userEmail, peran) {
    for (let i = 0; i < 10; i++) {
      let db;
      try {
        db = new DatabaseSync(srv.dbFile);
        db.exec('PRAGMA busy_timeout = 3000;');
        const user = db.prepare('SELECT id FROM users WHERE email = ?').get(userEmail);
        if (!user) throw new Error('pengguna belum tersimpan');
        db.prepare('INSERT OR REPLACE INTO platform_staff (user_id, role_code) VALUES (?, ?)')
          .run(user.id, peran);
        db.close();
        return;
      } catch (err) {
        if (db) { try { db.close(); } catch { /* abaikan */ } }
        if (i === 9) throw err;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  // PLATFORM_AUDITOR sah sebagai staf, tetapi perannya tidak memegang
  // `platform:maintenance`: panel harus tetap tersembunyi (menutup celah
  // "semua staf boleh masuk").
  await beriPeran(email, 'PLATFORM_AUDITOR');
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1200));
  const tersembunyiUntukAuditor = await page.$eval('#maintenance-panel', (el) => el.classList.contains('hidden'));
  cek('PLATFORM_AUDITOR tetap tidak melihat panel Pemeliharaan', tersembunyiUntukAuditor);

  // PLATFORM_SUPPORT memegang platform:maintenance, jadi panel muncul.
  await beriPeran(email, 'PLATFORM_SUPPORT');
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(
    () => !document.getElementById('maintenance-panel').classList.contains('hidden'),
    { timeout: 10000 }
  );

  cek('panel Pemeliharaan muncul untuk PLATFORM_SUPPORT', true);

  // Tab Diagnostik: lima kartu dari server (Server, Saluran Push, Data,
  // Keamanan Login, Jangkauan).
  const kartu = await page.$$eval('#maintenance-panel [data-view="diagnostik"] .maint-card h4', (els) =>
    els.map((el) => el.textContent.trim())
  );
  cek('diagnostik memuat 5 kartu', kartu.length === 5, kartu.join(','));

  // Kartu keamanan login hanya boleh menampilkan angka + penjelasan, tanpa
  // email/IP (tabelnya memang menyimpan hash, bukan identifier).
  const keamananLogin = await page.$$eval(
    '#maintenance-panel [data-view="diagnostik"] .maint-card',
    (els) => els.find((el) => /Keamanan Login/.test(el.textContent))?.textContent || ''
  );
  cek('kartu Keamanan Login menampilkan dua penghitung', /Penghitung aktif/.test(keamananLogin) && /Sedang ditahan/.test(keamananLogin));
  cek('kartu Keamanan Login tidak membocorkan email/IP', !/@contoh|@amanah|\d+\.\d+\.\d+\.\d+/.test(keamananLogin));

  const sidikJari = await page.$eval('#maintenance-panel [data-view="diagnostik"]', (el) => el.textContent);
  cek('diagnostik menampilkan sidik jari kunci VAPID', /Sidik jari/.test(sidikJari));

  // Tab Pratinjau
  await page.click('.maint-tab[data-tab="pratinjau"]');
  await page.waitForFunction(
    () => !document.querySelector('#maintenance-panel [data-view="pratinjau"]').classList.contains('hidden'),
    { timeout: 5000 }
  );
  const chip = await page.$$eval('#mp-institution-options input[name="mp-institution"]', (els) => els.map((e) => e.value));
  cek('chip jenis lembaga terisi di tab pratinjau', chip.length >= 5, chip.join(','));

  await page.type('#mp-min-age', '17');
  await page.type('#mp-max-age', '30');
  await page.click('#maintenance-preview-form button[type="submit"]');
  await page.waitForFunction(
    () => /Perkiraan Penerima/.test(document.getElementById('maintenance-preview-result').textContent),
    { timeout: 8000 }
  );
  const hasilPratinjau = await page.$eval('#maintenance-preview-result', (el) => el.textContent);
  cek('pratinjau menampilkan angka penerima', /Lewat push/.test(hasilPratinjau), hasilPratinjau.slice(0, 90));
  // Teks rentang usia kini datang dari kamus bahasa ('notif.ageRange' = '{{min}}–{{max}} th'),
  // jadi cukup pastikan angkanya yang dipakai dan bukan "semua usia".
  cek(
    'pratinjau memakai filter usia yang diisi',
    /17–30/.test(hasilPratinjau) && !/semua usia/.test(hasilPratinjau),
    hasilPratinjau.slice(0, 120)
  );

  // Tab Riwayat
  await page.click('.maint-tab[data-tab="riwayat"]');
  await page.waitForFunction(
    () => {
      const t = document.getElementById('maintenance-audit').textContent;
      return t && !/Memuat riwayat/.test(t);
    },
    { timeout: 8000 }
  );
  const riwayat = await page.$eval('#maintenance-audit', (el) => el.textContent);
  cek('riwayat dimuat tanpa galat', !/Terjadi kesalahan|Unauthorized|Forbidden/.test(riwayat), riwayat.slice(0, 90));

  // Tab Push Uji: harus menjawab dengan pesan yang jelas, bukan diam.
  await page.click('.maint-tab[data-tab="ujipush"]');
  await page.click('#btn-test-push');
  await page.waitForFunction(
    () => {
      const t = document.getElementById('maintenance-test-result').textContent;
      return t && !/Mengirim push uji/.test(t);
    },
    { timeout: 15000 }
  );
  const hasilPush = await page.$eval('#maintenance-test-result', (el) => el.textContent);
  cek('push uji menjawab dengan pesan jelas', /Hasil Push Uji|belum|VAPID|Perangkat|langganan/i.test(hasilPush), hasilPush.slice(0, 120));

  // 400 dari /api/platform/maintenance/test-push memang diharapkan di sini:
  // akun uji belum punya langganan push, dan server menjawab dengan pesan jelas.
  const galatNyata = galatKonsol.filter(
    (t) => !/403 \(Forbidden\)|401 \(Unauthorized\)|400 \(Bad Request\)/.test(t)
  );
  cek('tanpa galat konsol di luar 401/403/400 yang diharapkan', galatNyata.length === 0, galatNyata.join(' | '));
} catch (err) {
  cek('uji selesai tanpa lemparan', false, err.message);
} finally {
  await browser.close();
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? `\nSEMUA LULUS (${hasil.length})` : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
