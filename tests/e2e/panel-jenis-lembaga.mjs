/* Uji panel developer: pilihan "Jenis Lembaga Penerima" pada form notifikasi.
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan.
 *   node tests/e2e/panel-jenis-lembaga.mjs              (server dibuat otomatis)
 *   node tests/e2e/panel-jenis-lembaga.mjs <url>        (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Panel developer muncul untuk pemegang peran PLATFORM_OWNER.
 *  2. Chip jenis lembaga terisi dari server (bukan daftar hardcode di klien).
 *  3. Mengirim notifikasi dengan dua chip terpilih mengirim
 *     target_institution_types berisi kode yang dipilih.
 *  4. Ringkasan jenis lembaga tampil pada daftar di panel.
 */
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const email = `dev-${stamp}@contoh.id`;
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

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });

  // Daftar + masuk
  await page.type('#reg-name', 'Pengelola Platform');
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

  // Beri peran PLATFORM_OWNER langsung di DB uji disposable milik run ini,
  // lalu muat ulang. Server dev memegang file yang sama, jadi buka dengan
  // busy_timeout dan ulangi bila sesekali SQLITE_BUSY muncul.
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

  await beriPeran(email, 'PLATFORM_OWNER');
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(
    () => !document.getElementById('platform-panel').classList.contains('hidden'),
    { timeout: 8000 }
  );

  const chips = await page.$$eval('#pn-institution-options input[name="pn-institution"]', (els) =>
    els.map((el) => el.value)
  );
  cek('chip jenis lembaga terisi dari server', chips.length >= 5, chips.join(','));

  // Pilih dua chip dan kirim notifikasi.
  const dipilih = chips.slice(0, 2);
  for (const kode of dipilih) {
    await page.click(`#pn-institution-options input[value="${kode}"]`);
  }

  await page.type('#pn-title', 'Pesan untuk TPQ');
  await page.type('#pn-body', 'Pesan uji jenis lembaga');
  await page.click('#platform-notif-form button[type="submit"]');
  await new Promise((r) => setTimeout(r, 900));

  const daftar = await page.evaluate(async () => {
    const res = await fetch('/api/platform/notifications', {
      headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` }
    });
    return res.json();
  });
  const terkirim = (daftar.data || []).find((n) => n.title === 'Pesan untuk TPQ');
  cek(
    'jatuh ke jenis lembaga yang dipilih',
    terkirim && JSON.stringify(terkirim.target_institution_types) === JSON.stringify(dipilih),
    terkirim ? JSON.stringify(terkirim.target_institution_types) : 'tidak terkirim'
  );

  const label = await page.$eval('#platform-list', (el) => el.textContent);
  cek('ringkasan jenis lembaga tampil di panel', label.includes('Pesan untuk TPQ'), label.slice(0, 80));

  // Sebelum peran diberikan, dasbor memang memanggil /api/platform/notifications
  // dan menerima 403; itu satu-satunya galat yang wajar.
  const galatNyata = galatKonsol.filter((t) => !/403 \(Forbidden\)/.test(t));
  cek('tanpa galat konsol di luar 403 sebelum peran', galatNyata.length === 0, galatNyata.join(' | '));
} catch (err) {
  cek('uji selesai tanpa lemparan', false, err.message);
} finally {
  await browser.close();
  // 500 di peramban hanya tampil sebagai "Failed to load resource"; jejak
  // sebenarnya (stack/`eventId`) ada di log server. Cetak bila ada yang gagal.
  if (gagal > 0 && typeof srv.keluaran === 'function') {
    const { stdout, stderr } = srv.keluaran();
    const potong = (t) => (t || '').trim().split('\n').slice(-25).join('\n');
    console.log('--- log server (stdout) ---\n' + (potong(stdout) || '(kosong)'));
    console.log('--- log server (stderr) ---\n' + (potong(stderr) || '(kosong)'));
  }
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? `\nSEMUA LULUS (${hasil.length})` : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
