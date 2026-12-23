/* Uji panel "Staf Platform" (memberi dan mencabut peran PLATFORM_*).
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan.
 *   node tests/e2e/panel-staf-platform.mjs               (server dibuat otomatis)
 *   node tests/e2e/panel-staf-platform.mjs <url>         (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Akun biasa tidak melihat panel Staf Platform sama sekali.
 *  2. Setelah diberi peran PLATFORM_OWNER (pemegang platform:staff:grant dan
 *     platform:staff:revoke) panel muncul, dengan jumlah pemilik dan daftar staf.
 *  3. Formulir memberi peran benar-benar bekerja: email + peran + konfirmasi
 *     email + alasan -> akun target muncul di daftar dengan lencana perannya.
 *  4. Konfirmasi email yang TIDAK cocok ditolak di antarmuka, tanpa memanggil
 *     server dan tanpa mengubah daftar.
 *  5. Tombol cabut meminta alasan (prompt), lalu menghapus baris itu dari daftar.
 *  6. Tanpa galat konsol di luar yang diharapkan.
 *
 * Catatan: uji ini menulis ke DB uji disposable milik run ini (server dev
 * memegang berkas yang sama) dan membersihkan kembali baris platform_staff
 * yang dibuatnya, supaya tidak meninggalkan akun uji yang berkuasa.
 */
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const emailPemilik = `pstaff-owner-${stamp}@contoh.id`;
const emailCalon = `pstaff-calon-${stamp}@contoh.id`;
const password = 'rahasia123';
const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  hasil.push(`${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`);
  if (!syarat) gagal++;
}

/** Buka koneksi DB uji sebentar, ulangi bila berkas sedang terkunci. */
async function denganDb(fn) {
  for (let i = 0; i < 12; i++) {
    let db;
    try {
      db = new DatabaseSync(srv.dbFile);
      db.exec('PRAGMA busy_timeout = 3000;');
      const out = await fn(db);
      db.close();
      return out;
    } catch (err) {
      if (db) { try { db.close(); } catch { /* abaikan */ } }
      if (i === 11) throw err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

async function beriPeran(userEmail, peran) {
  return denganDb((db) => {
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(userEmail);
    if (!user) throw new Error('pengguna belum tersimpan: ' + userEmail);
    db.prepare('INSERT OR REPLACE INTO platform_staff (user_id, role_code) VALUES (?, ?)')
      .run(user.id, peran);
  });
}

async function hapusPeran(userEmail) {
  return denganDb((db) => {
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(userEmail);
    if (!user) return;
    db.prepare('DELETE FROM platform_staff WHERE user_id = ?').run(user.id);
  });
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  protocolTimeout: 120000,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  // --- Daftarkan dua akun lewat API (tanpa mengganggu sesi di halaman) ------
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page); // UI mengikuti bahasa peramban; kunci ke Indonesia
  await page.setViewport({ width: 390, height: 844 });
  const galatKonsol = [];
  page.on('console', (m) => { if (m.type() === 'error') galatKonsol.push(m.text()); });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));
  page.on('response', async (r) => {
    if (r.status() >= 500) console.log('RESP', r.status(), r.request().method(), r.url());
  });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });

  async function daftar(target, email, nama) {
    const jawab = await target.evaluate(async (url, body) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    }, BASE + '/api/auth/register', { email, password, fullName: nama });
    if (jawab.status !== 201) {
      throw new Error(`registrasi ${email} gagal (${jawab.status}): ${JSON.stringify(jawab.json)}`);
    }
  }

  await daftar(page, emailPemilik, 'Pemilik Uji');
  await daftar(page, emailCalon, 'Calon Staf Uji');

  async function masuk(target, email) {
    await target.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await target.waitForSelector('#login-form', { visible: true, timeout: 8000 });
    await target.type('#login-id', email);
    await target.type('#login-pwd', password);
    await target.click('#login-form button[type="submit"]');
    await target.waitForFunction(
      () => !document.getElementById('dashboard-view').classList.contains('hidden'),
      { timeout: 10000 }
    );
  }

  const panelTersembunyi = () =>
    page.$eval('#platform-staff-panel', (el) => el.classList.contains('hidden'));

  // --- 1. Akun biasa: panel tidak boleh tampak ----------------------------
  await masuk(page, emailPemilik);
  await new Promise((r) => setTimeout(r, 800));
  cek('akun biasa tidak melihat panel Staf Platform', await panelTersembunyi());

  // --- 2. Pemegang peran membuka panel ------------------------------------
  await beriPeran(emailPemilik, 'PLATFORM_OWNER');
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(
    () => !document.getElementById('platform-staff-panel').classList.contains('hidden'),
    { timeout: 12000 }
  );
  cek('panel Staf Platform muncul untuk PLATFORM_OWNER', true);

  const ringkasan = await page.$eval('#pstaff-summary', (el) => el.textContent.trim());
  cek('ringkasan jumlah pemilik tampil', /Pemilik platform: \d+/.test(ringkasan), ringkasan);

  const daftarAwal = await page.$$eval('#pstaff-list .platform-item', (els) =>
    els.map((el) => el.textContent)
  );
  cek('daftar staf memuat akun sendiri', daftarAwal.some((t) => t.includes(emailPemilik)));
  cek(
    'lencana peran memakai label bahasa aktif',
    daftarAwal.some((t) => /Pemilik Platform/.test(t)),
    daftarAwal.join(' | ').slice(0, 160)
  );
  const tombolCabutSendiri = await page.$$eval('#pstaff-list .pstaff-revoke', (els) =>
    els.map((el) => el.dataset.email)
  );
  cek(
    'tidak ada tombol cabut untuk akun sendiri',
    !tombolCabutSendiri.includes(emailPemilik),
    `tombol untuk ${tombolCabutSendiri.length} akun lain`
  );

  // --- 3. Formulir memberi peran -----------------------------------------
  const opsiPeran = await page.$$eval('#pstaff-role option', (els) => els.map((e) => e.value));
  cek(
    'pilihan peran berasal dari daftar server',
    opsiPeran.includes('PLATFORM_SUPPORT') && opsiPeran.includes('PLATFORM_FINANCE'),
    opsiPeran.join(',')
  );

  // 3a. Konfirmasi email salah: ditolak di antarmuka, daftar tidak berubah.
  await page.type('#pstaff-email', emailCalon);
  await page.select('#pstaff-role', 'PLATFORM_SUPPORT');
  await page.type('#pstaff-confirm', 'salah-' + emailCalon);
  await page.type('#pstaff-reason', 'Menjadi pendukung platform untuk uji');
  await page.click('#pstaff-grant-form button[type="submit"]');
  await page.waitForFunction(
    () => {
      const s = document.getElementById('pstaff-status');
      return s && s.textContent.trim().length > 0;
    },
    { timeout: 5000 }
  );
  const statusSalah = await page.$eval('#pstaff-status', (el) => el.textContent.trim());
  cek('konfirmasi email salah ditolak dengan pesan', /Gagal/.test(statusSalah), statusSalah.slice(0, 90));
  const masihBelumAda = await page.$$eval(
    '#pstaff-list .platform-item',
    (els, mail) => els.some((el) => el.textContent.includes(mail)),
    emailCalon
  );
  cek('daftar tidak berubah setelah konfirmasi salah', !masihBelumAda);

  // 3b. Konfirmasi benar: akun target masuk daftar.
  await page.$eval('#pstaff-confirm', (el) => { el.value = ''; });
  await page.type('#pstaff-confirm', emailCalon);
  await page.click('#pstaff-grant-form button[type="submit"]');
  await page.waitForFunction(
  (mail) =>
   Array.from(document.querySelectorAll('#pstaff-list .platform-item')).some((el) =>
   el.textContent.includes(mail)
   ),
  { timeout: 12000 },
  emailCalon
  );
  const statusBeri = await page.$eval('#pstaff-status', (el) => el.textContent.trim());
  cek('pesan sukses memberi peran tampil', /Peran .* diberikan kepada/.test(statusBeri), statusBeri.slice(0, 90));

  const kartuCalon = await page.$$eval('#pstaff-list .platform-item', (els) => {
    const el = els.find((e) => /calon/.test(e.textContent) && /Dukungan Platform/.test(e.textContent));
    return el ? el.textContent : '';
  });
  cek('akun target muncul dengan peran barunya', kartuCalon.length > 0, kartuCalon.slice(0, 120));
  cek('kartu menyebut pemberi peran', /diberikan oleh/.test(kartuCalon), kartuCalon.slice(0, 120));

  const formKosong = await page.$eval('#pstaff-email', (el) => el.value);
  cek('formulir dikosongkan setelah berhasil', formKosong === '');

  // --- 4. Mencabut peran ---------------------------------------------------
  const tombol = await page.$$('#pstaff-list .pstaff-revoke');
  let tombolCalon = null;
  for (const b of tombol) {
    const mail = await b.evaluate((el) => el.dataset.email);
    if (mail === emailCalon) tombolCalon = b;
  }
  cek('tombol cabut tersedia untuk akun target', Boolean(tombolCalon));

  if (tombolCalon) {
    // Alasan terlalu pendek dulu: antarmuka harus menolak tanpa memanggil server.
    page.once('dialog', (d) => d.accept('pendek'));
    await tombolCalon.click();
    await page.waitForFunction(
      () => /Gagal/.test(document.getElementById('pstaff-status').textContent),
      { timeout: 5000 }
    );
    const statusPendek = await page.$eval('#pstaff-status', (el) => el.textContent.trim());
    cek('alasan terlalu pendek ditolak di antarmuka', /Gagal/.test(statusPendek), statusPendek.slice(0, 90));

    const masihAda = await page.$$eval(
      '#pstaff-list .platform-item',
      (els, mail) => els.some((el) => el.textContent.includes(mail)),
      emailCalon
    );
    cek('peran belum tercabut setelah alasan terlalu pendek', masihAda);

    // Alasan cukup panjang: peran benar-benar dicabut.
    page.once('dialog', (d) => d.accept('Berhenti dari tim platform'));
    const tombolLagi = await page.$(`#pstaff-list .pstaff-revoke[data-email="${emailCalon}"]`);
    await tombolLagi.click();
    await page.waitForFunction(
      (mail) =>
        !Array.from(document.querySelectorAll('#pstaff-list .platform-item')).some((el) =>
          el.textContent.includes(mail)
        ),
      { timeout: 12000 },
      emailCalon
    );
    const statusCabut = await page.$eval('#pstaff-status', (el) => el.textContent.trim());
    cek('pesan sukses mencabut peran tampil', /dicabut dari/.test(statusCabut), statusCabut.slice(0, 90));
  }

  // --- 5. Jejak audit benar-benar bertambah -------------------------------
  // node:sqlite mengembalikan array langsung dari .all() (bukan {results} seperti
  // pembungkus D1 di src/core/db.js): jangan pakai `.results` di uji E2E.
  const audit = await denganDb(
    (db) =>
      db
        .prepare(
          "SELECT action FROM platform_audit_log WHERE action IN ('GRANT_PLATFORM_ROLE','REVOKE_PLATFORM_ROLE')"
        )
        .all() || []
  );
  const aksi = audit.map((r) => r.action);
  cek('grant dan revoke tercatat di jejak audit', aksi.includes('GRANT_PLATFORM_ROLE') && aksi.includes('REVOKE_PLATFORM_ROLE'));

  // --- 6. Tanpa galat konsol di luar yang diharapkan ---------------------
  const galatNyata = galatKonsol.filter(
    (t) => !/403 \(Forbidden\)|401 \(Unauthorized\)|404 \(Not Found\)/.test(t)
  );
  cek('tanpa galat konsol di luar 401/403/404 yang diharapkan', galatNyata.length === 0, galatNyata.join(' | '));
} catch (err) {
  cek('uji selesai tanpa lemparan', false, err.message);
} finally {
  // Bersihkan akun uji supaya tidak ada pemegang peran tertinggal.
  try {
    await hapusPeran(emailPemilik);
    await hapusPeran(emailCalon);
  } catch (err) {
    console.log('PEMBERSIHAN GAGAL:', err.message);
  }
  await browser.close();
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? `\nSEMUA LULUS (${hasil.length})` : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
