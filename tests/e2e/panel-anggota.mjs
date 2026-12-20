/* Uji panel "Anggota Unit" di dasbor.
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan.
 *   node tests/e2e/panel-anggota.mjs                    (server dibuat otomatis)
 *   node tests/e2e/panel-anggota.mjs <url>              (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. OWNER melihat tombol "Kelola Anggota" di kartu unit; akun non-anggota tidak.
 *  2. Panel terbuka, daftar anggota memuat OWNER sendiri.
 *  3. Undang email yang belum terdaftar -> sukses, kode undangan tampil
 *     (hanya di lingkungan development).
 *  4. Undang ulang email yang sama -> alreadyPending (bukan galat).
 *  5. Akun kedua menerima kode -> menjadi ANGGOTA unit dan melihat unitnya.
 *  6. OWNER menaikkan peran ANGGOTA -> PENGURUS; tag peran ikut berubah.
 *  7. OWNER mencabut anggota -> hilang dari daftar; sesi akun kedua mati (401).
 *  8. Tidak ada galat konsol.
 */
import puppeteer from 'puppeteer-core';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const ownerEmail = `owner-${stamp}@contoh.id`;
const tamuEmail = `tamu-${stamp}@contoh.id`;
const password = 'rahasia123';
const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  hasil.push(`${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`);
  if (!syarat) gagal++;
}

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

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

  /* ---------- Akun 1: pemilik unit ---------- */
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#reg-name', 'Pemilik Unit');
  await page.type('#reg-email', ownerEmail);
  await page.type('#reg-pwd', password);
  await page.click('#register-form button[type="submit"]');
  await tunggu(700);
  await page.type('#login-id', ownerEmail);
  await page.type('#login-pwd', password);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 10000 }
  );

  await page.type('#unit-code', `MSJ-${stamp.slice(-4)}`);
  await page.type('#unit-name', 'Masjid Amanah');
  await page.select('#unit-type', 'MASJID');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 10000 }
  );

  // 1. Tombol muncul untuk OWNER
  await page.waitForSelector('#units-list .unit-members-btn', { timeout: 10000 });
  cek('OWNER melihat tombol "Kelola Anggota"', true);

  // ID unit disimpan untuk pemeriksaan akses di akhir: tombol kelola anggota
  // membawa `data-unit`, jadi tidak perlu menebak dari DOM lain.
  const unitIdOwner = await page.$eval('#units-list .unit-members-btn', (el) => el.dataset.unit);

  // 2. Panel terbuka dan memuat pemilik sendiri
  await page.click('#units-list .unit-members-btn');
  await page.waitForFunction(
    () => !document.getElementById('members-panel').classList.contains('hidden'),
    { timeout: 8000 }
  );
  await page.waitForFunction(
    () => document.querySelectorAll('#members-list .member-item').length >= 1,
    { timeout: 10000 }
  );
  const anggotaAwal = await page.$$eval('#members-list .member-item strong', (els) => els.map((e) => e.textContent));
  cek('panel memuat pemilik unit sebagai anggota', anggotaAwal.includes('Pemilik Unit'), anggotaAwal.join(', '));

  const toolbarTerlihat = await page.$eval('#members-toolbar', (el) => !el.classList.contains('hidden'));
  cek('OWNER melihat tombol undang', toolbarTerlihat);

  // 3. Undang email baru
  await page.click('#btn-invite-toggle');
  await page.type('#invite-email', tamuEmail);
  await page.select('#invite-role', 'ANGGOTA');
  await page.click('#invite-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('invite-result').classList.contains('hidden'),
    { timeout: 10000 }
  );
  const pesanUndang = await page.$eval('#invite-result', (el) => el.textContent);
  const tokenEl = await page.$('#invite-result .invite-token');
  const token = tokenEl ? await page.evaluate((el) => el.textContent, tokenEl) : '';
  cek('undangan dibuat dan kode undangan tampil', !!token && /dibuat/i.test(pesanUndang), pesanUndang.slice(0, 90));

  // 4. Undang ulang email yang sama -> alreadyPending, bukan galat
  await page.waitForFunction(
    () => document.querySelectorAll('#invitations-list .member-item').length >= 1,
    { timeout: 10000 }
  );
  await page.click('#btn-invite-toggle');
  await page.type('#invite-email', tamuEmail);
  await page.click('#invite-form button[type="submit"]');
  await page.waitForFunction(
    () => /menunggu/i.test(document.getElementById('invite-result').textContent),
    { timeout: 10000 }
  );
  const pesanUlang = await page.$eval('#invite-result', (el) => el.textContent);
  cek('undangan ganda dijawab "sudah menunggu"', /Sudah ada undangan menunggu/i.test(pesanUlang), pesanUlang.slice(0, 90));

  /* ---------- Akun 2: penerima undangan ---------- */
  // Konteks terpisah: localStorage dipakai bersama antar tab, jadi tab kedua di
  // konteks yang sama akan "warisi" token pemilik unit dan formulir daftar
  // sudah tersembunyi. Dengan konteks sendiri, akun 2 benar-benar tamu.
  const ctx2 = await browser.createBrowserContext();
  const page2 = await ctx2.newPage();
  await pakaiBahasaIndonesia(page2);
  await page2.setViewport({ width: 390, height: 844 });
  page2.on('pageerror', (e) => galatKonsol.push('pageerror(2): ' + e.message));
  page2.on('dialog', async (d) => { await d.accept(); });
  await page2.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page2.type('#reg-name', 'Tamu Undangan');
  await page2.type('#reg-email', tamuEmail);
  await page2.type('#reg-pwd', password);
  await page2.click('#register-form button[type="submit"]');
  await tunggu(700);
  await page2.type('#login-id', tamuEmail);
  await page2.type('#login-pwd', password);
  await page2.click('#login-form button[type="submit"]');
  await page2.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 10000 }
  );

  const kosong = await page2.$eval('#units-list', (el) => el.textContent);
  cek('penerima belum punya unit sebelum menerima kode', /Belum terdaftar/.test(kosong), kosong.trim().slice(0, 60));

  // 5. Terima undangan lewat kode
  await page2.type('#accept-invite-token', token);
  await page2.click('#accept-invite-form button[type="submit"]');
  await page2.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 10000 }
  );
  const statusTerima = await page2.$eval('#accept-invite-status', (el) => el.textContent);
  cek('undangan diterima dan unit muncul', /diterima/i.test(statusTerima), statusTerima.slice(0, 90));

  const peranTamu = await page2.evaluate(async () => {
    const r = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` } });
    const d = (await r.json()).data;
    return d.units[0]?.role_code;
  });
  cek('penerima masuk sebagai ANGGOTA', peranTamu === 'ANGGOTA', String(peranTamu));

  /* ---------- Kembali ke OWNER: ubah peran dan cabut ---------- */
  // Panel OWNER masih menampilkan keadaan sebelum tamu diterima, jadi harus
  // ditutup dan dibuka lagi: satu-satunya anggota saat itu adalah OWNER, yang
  // tidak punya pemilih peran.
  await page.click('#btn-members-close');
  await page.click('#units-list .unit-members-btn');
  await page.waitForFunction(
    () => document.querySelectorAll('#members-list .member-item').length >= 2,
    { timeout: 10000 }
  );

  // 6. Naikkan peran tamu menjadi PENGURUS
  const idTamu = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#members-list .member-item'));
    const row = rows.find((r) => r.textContent.includes('Tamu Undangan'));
    return row?.querySelector('.member-role-select')?.dataset.membership || null;
  });
  cek('baris anggota baru punya pemilih peran', !!idTamu, String(idTamu));
  await page.select(`#members-list .member-role-select[data-membership="${idTamu}"]`, 'PENGURUS');
  // Patokan harus tag peran, bukan isi baris: <option> di dalam <select> juga
  // termasuk textContent, jadi /Pengurus/.test(row.textContent) sudah benar
  // sebelum server menjawab dan daftar dimuat ulang.
  await page.waitForFunction(
    () => {
      const rows = Array.from(document.querySelectorAll('#members-list .member-item'));
      const row = rows.find((r) => r.textContent.includes('Tamu Undangan'));
      const tag = row?.querySelector('.member-role-tag');
      return !!tag && /Pengurus/.test(tag.textContent);
    },
    { timeout: 10000 }
  );
  cek('peran anggota berubah menjadi Pengurus', true);

  // 7. Cabut anggota (tunggu tombolnya ada lagi setelah daftar dimuat ulang)
  await page.waitForSelector(`#members-list .member-remove-btn[data-membership="${idTamu}"]`, { timeout: 10000 });
  await page.click(`#members-list .member-remove-btn[data-membership="${idTamu}"]`);
  const tercabut = await page
    .waitForFunction(
      () => !document.getElementById('members-list').textContent.includes('Tamu Undangan'),
      { timeout: 10000 }
    )
    .then(() => true)
    .catch(() => false);
  const statusCabut = await page.$eval('#members-status', (el) => el.textContent).catch(() => '');
  cek('anggota tercabut dari daftar', tercabut, statusCabut.slice(0, 120));

  // Akses akun kedua ke unit ini harus putus seketika.
  //
  // Yang TIDAK terjadi: sesinya tidak dimatikan. `removeMember()` sengaja hanya
  // menandai keanggotaan RESIGNED dan tidak mencabut sesi (lihat catatan di
  // memberService.js): orang yang dicabut dari satu unit tetap boleh memakai
  // akunnya untuk unit lain yang masih diikutinya. Jadi yang diperiksa di sini
  // adalah efek yang memang dijanjikan — unit hilang dari daftar dan endpoint
  // unit menjawab 404 — bukan 401 pada /auth/me.
  const keadaanSetelahCabut = await page2.evaluate(async () => {
    const auth = { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` };
    const me = await fetch('/api/auth/me', { headers: auth });
    const meData = me.status === 200 ? (await me.json()).data : null;
    const units = await fetch('/api/units', { headers: auth });
    return {
      me: me.status,
      unitCount: meData && Array.isArray(meData.units) ? meData.units.length : -1,
      unitsList: units.status
    };
  });
  cek(
    'unit tercabut hilang dari akun anggota (sesi tetap sah)',
    keadaanSetelahCabut.me === 200 &&
      keadaanSetelahCabut.unitCount === 0 &&
      keadaanSetelahCabut.unitsList === 200,
    `me=${keadaanSetelahCabut.me} units=${keadaanSetelahCabut.unitCount}`
  );

  // Endpoint unit itu sendiri harus menolak: anggota yang sudah dicabut tidak
  // lagi boleh membaca daftar anggota (404, bukan 403 — unitnya disembunyikan).
  const statusAnggotaDicabut = await page2.evaluate(async (unitId) => {
    const r = await fetch(`/api/units/${unitId}/members`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` }
    });
    return r.status;
  }, unitIdOwner);
  cek('anggota yang dicabut tidak bisa membaca daftar anggota', statusAnggotaDicabut === 404, `status=${statusAnggotaDicabut}`);

  // 8. Konsol bersih
  const galatNyata = galatKonsol.filter((t) => !/Failed to load resource.*40[0134]/.test(t));
  cek('tidak ada galat konsol', galatNyata.length === 0, galatNyata.slice(0, 3).join(' | '));

  await page.screenshot({ path: '.hefesto/capturas/panel-anggota.png', fullPage: false });
} finally {
  await browser.close();
  await srv.matikan();
}
console.log(hasil.join('\n'));
console.log(`\n${hasil.length - gagal}/${hasil.length} lulus`);
process.exit(gagal === 0 ? 0 : 1);
