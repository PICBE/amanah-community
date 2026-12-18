import puppeteer from 'puppeteer-core';
const BASE = process.argv[2];
const stamp = Date.now().toString(36);
const email = `dbg-${stamp}@contoh.id`;
const tamu = `tamu-${stamp}@contoh.id`;
const pw = 'rahasia123';
const t = (ms) => new Promise(r => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: 'shell', protocolTimeout: 60000, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844 });
p.on('pageerror', e => console.log('PAGEERROR', e.message));
p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE-ERR', m.text().slice(0,160)); });
p.on('dialog', async d => { await d.accept(); });
await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
await p.type('#reg-name', 'Dbg Owner');
await p.type('#reg-email', email);
await p.type('#reg-pwd', pw);
await p.click('#register-form button[type="submit"]');
await t(700);
await p.type('#login-id', email);
await p.type('#login-pwd', pw);
await p.click('#login-form button[type="submit"]');
await p.waitForFunction(() => !document.getElementById('dashboard-view').classList.contains('hidden'), {timeout:10000});
await p.type('#unit-code', 'DBG-' + stamp.toUpperCase().slice(0,4));
await p.type('#unit-name', 'Masjid Dbg');
await p.select('#unit-type', 'MASJID');
await p.click('#create-unit-form button[type="submit"]');
await p.waitForSelector('#units-list .unit-members-btn', {timeout:10000});
await p.evaluate(() => document.querySelector('#units-list .unit-members-btn').click());
await p.waitForFunction(() => document.querySelectorAll('#members-list .member-item').length >= 1, {timeout:10000});
const st = () => p.evaluate(() => ({
  panel: !document.getElementById('members-panel').classList.contains('hidden'),
  toolbar: !document.getElementById('members-toolbar').classList.contains('hidden'),
  form: !document.getElementById('invite-form').classList.contains('hidden'),
  result: document.getElementById('invite-result').textContent.slice(0,80),
  resultHidden: document.getElementById('invite-result').classList.contains('hidden'),
  toggles: document.querySelectorAll('#btn-invite-toggle').length
}));
console.log('awal', await st());
await p.click('#btn-invite-toggle');
console.log('setelah toggle', await st());
await p.type('#invite-email', tamu);
await p.select('#invite-role', 'ANGGOTA');
await p.click('#invite-form button[type="submit"]');
await p.waitForFunction(() => !document.getElementById('invite-result').classList.contains('hidden'), {timeout:10000});
console.log('setelah undang', await st());
await p.waitForFunction(() => document.querySelectorAll('#invitations-list .member-item').length >= 1, {timeout:10000});
await p.click('#btn-invite-toggle');
console.log('setelah toggle ke-2', await st());
await b.close();
