/* Tangkap layar dasbor setelah membuat dua unit, untuk diperiksa secara visual. */
import puppeteer from 'puppeteer-core';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();
const stamp = Date.now().toString(36);
const email = `lihat-${stamp}@contoh.id`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  protocolTimeout: 120000,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});
const page = await browser.newPage();
page.on('dialog', async (d) => { await d.accept(); });
await page.setViewport({ width: 390, height: 844 });
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#reg-name');

await page.type('#reg-name', 'H. Abdurrahman');
await page.type('#reg-email', email);
await page.type('#reg-pwd', 'rahasia123');
await page.click('#register-form button[type="submit"]');
await page.waitForFunction(() => !document.getElementById('auth-view').classList.contains('hidden'), { timeout: 8000 });
await new Promise((r) => setTimeout(r, 800));
await page.type('#login-id', email);
await page.type('#login-pwd', 'rahasia123');
await page.click('#login-form button[type="submit"]');
await page.waitForFunction(() => !document.getElementById('dashboard-view').classList.contains('hidden'), { timeout: 8000 });

await page.type('#unit-code', 'MSJ-ALIKHLAS');
await page.type('#unit-name', 'Masjid Al-Ikhlas');
await page.click('#create-unit-form button[type="submit"]');
await page.waitForFunction(() => document.querySelectorAll('#units-list .unit-card').length >= 1, { timeout: 8000 });

await page.type('#unit-code', 'TPQ-NURUL');
await page.type('#unit-name', 'TPQ Nurul Huda');
await page.select('#unit-type', 'TPQ');
await page.click('#create-unit-form button[type="submit"]');
await page.waitForFunction(() => document.querySelectorAll('#units-list .unit-card').length >= 2, { timeout: 8000 });

await page.screenshot({ path: '.hefesto/capturas/dasbor.png', fullPage: true });
await browser.close();
await srv.matikan();
console.log('OK .hefesto/capturas/dasbor.png');
