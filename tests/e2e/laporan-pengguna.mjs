/* Uji alur "Bantuan & Masukan" dari sisi pelapor sampai sisi pengelola platform.
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan.
 *   node tests/e2e/laporan-pengguna.mjs               (server dibuat otomatis)
 *   node tests/e2e/laporan-pengguna.mjs <url>         (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Akun biasa melihat panel Bantuan & Masukan, tetapi TIDAK melihat panel
 *     Laporan Pengguna (izin `platform:reports` tidak ditebak dari nama peran).
 *  2. Kiriman di bawah batas 10 karakter ditolak di klien dengan pesan, tanpa
 *     membuat tiket.
 *  3. Laporan yang sah mendapat nomor tiket AC-<tahun>-NNNN dan status Diterima,
 *     lalu muncul di daftar "Laporan saya".
 *  4. Pelapor bisa membuka detail tiketnya sendiri.
 *  5. Setelah akun diberi peran PLATFORM_SUPPORT, panel Laporan Pengguna muncul,
 *     memuat ringkasan dan tiket yang baru dikirim beserta statusnya.
 *  6. Tanggapan dari pelapor SELALU 404 untuk staf lain dan untuk akun biasa:
 *     catatan internal dijaga di sisi server, bukan hanya disembunyikan di UI.
 *  7. Balasan publik tersimpan, dan pelapor melihatnya di detail tiketnya
 *     sementara catatan internal tidak pernah ikut.
 *  8. Perubahan status DITERIMA -> DIPERIKSA tersimpan dan tampil di kedua sisi.
 *  9. Balasan kosong ditolak server dengan kode 400 dan pesannya tampil.
 * 10. Perpindahan status yang tidak ada di STATUS_TRANSITIONS ditolak (400).
 * 11. Staf yang izinnya dicabut langsung kehilangan panel tanpa kehilangan sesi.
 * 12. Tidak ada galat konsol tak terduga (selain 401/403/400 yang memang diuji).
 *
 * Catatan teknis:
 *  - Registrasi memunculkan `alert()`; tanpa `page.on('dialog')` klik berikutnya
 *    menggantung sampai `Runtime.callFunctionOn timed out`.
 *  - Akun kedua memakai `browser.createBrowserContext()`: localStorage dipakai
 *    bersama antar tab di konteks yang sama.
 *  - Peran diberikan lewat file DB lokal seperti panel-pemeliharaan.mjs:
 *    server dev memegang file yang sama. Ada `PRAGMA busy_timeout` dan bucle
 *    percobaan karena dua proses bisa menulis bersamaan.
 */
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const emailPelapor = `pelapor-${stamp}@contoh.id`;
const emailStaf = `tanggap-${stamp}@contoh.id`;
const password = 'rahasia123';
const isiLaporan = 'Tombol simpan di panel anggota tidak menjawab apa-apa sejak pagi ini.';

const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  const baris = `${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`;
  hasil.push(baris);
  console.log(baris);
  if (!syarat) gagal++;
}

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const tersembunyi = (page, sel) => page.$eval(sel, (el) => el.classList.contains('hidden'));

/** Daftar + masuk di sebuah halaman. Dialog alert ditekan otomatis. */
async function daftarDanMasuk(page, email, nama) {
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#reg-name', nama);
  await page.type('#reg-email', email);
  await page.type('#reg-pwd', password);
  await page.click('#register-form button[type="submit"]');
  await tunggu(700);
  await page.type('#login-id', email);
  await page.type('#login-pwd', password);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 10000 }
  );
}

/** Beri/ganti peran platform lewat DB lokal (server dev memegang file yang sama). */
async function beriPeran(email, peran) {
  for (let i = 0; i < 10; i++) {
    let db;
    try {
      db = new DatabaseSync('.local/dev.sqlite');
      db.exec('PRAGMA busy_timeout = 3000;');
      const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (!user) throw new Error('pengguna belum tersimpan');
      db.prepare('INSERT OR REPLACE INTO platform_staff (user_id, role_code) VALUES (?, ?)')
        .run(user.id, peran);
      db.close();
      return;
    } catch (err) {
      if (db) { try { db.close(); } catch { /* abaikan */ } }
      if (i === 9) throw err;
      await tunggu(400);
    }
  }
}

async function cabutPeran(email) {
  for (let i = 0; i < 10; i++) {
    let db;
    try {
      db = new DatabaseSync('.local/dev.sqlite');
      db.exec('PRAGMA busy_timeout = 3000;');
      const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (!user) throw new Error('pengguna belum tersimpan');
      db.prepare('DELETE FROM platform_staff WHERE user_id = ?').run(user.id);
      db.close();
      return;
    } catch (err) {
      if (db) { try { db.close(); } catch { /* abaikan */ } }
      if (i === 9) throw err;
      await tunggu(400);
    }
  }
}

/** Panggil API dari dalam halaman staf memakai token sesi yang sedang aktif. */
async function apiDariHalaman(page, jalur, metode = 'GET', isi = null) {
  return page.evaluate(async (jalur, metode, isi) => {
    const token = localStorage.getItem('amanah_token');
    const res = await fetch(`/api${jalur}`, {
      method: metode,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: isi ? JSON.stringify(isi) : undefined
    });
    let json = null;
    try { json = await res.json(); } catch { /* balasan tanpa isi */ }
    return { status: res.status, json };
  }, jalur, metode, isi);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  protocolTimeout: 120000,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

const galatKonsol = [];
const pasangPemantau = (page) => {
  page.on('console', (m) => { if (m.type() === 'error') galatKonsol.push(m.text()); });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));
  page.on('dialog', async (d) => { await d.accept(); });
};

let nomorTiket = '';

try {
  /* ---------------------------------------------- akun pelapor */
  const ctxPelapor = await browser.createBrowserContext();
  const page = await ctxPelapor.newPage();
  await pakaiBahasaIndonesia(page);
  pasangPemantau(page);
  await page.setViewport({ width: 390, height: 844 });

  await daftarDanMasuk(page, emailPelapor, 'Pelapor Biasa');

  // El panel se pinta al final de la carga del panel de inicio (después de
  // varias llamadas a la API), así que se espera a que aparezca en lugar de
  // leer el DOM en el instante en que el dashboard ya es visible.
  let panelBantuan = true;
  try {
    await page.waitForFunction(
      () => !document.getElementById('support-panel').classList.contains('hidden'),
      { timeout: 5000 }
    );
  } catch {
    panelBantuan = false;
  }
  cek('akun biasa melihat panel Bantuan & Masukan', panelBantuan && !(await tersembunyi(page, '#support-panel')));
  cek('akun biasa tidak melihat panel Laporan Pengguna', await tersembunyi(page, '#reports-panel'));

  // Kiriman terlalu pendek: ditolak di klien, belum menyentuh server.
  await page.type('#sp-body', 'pendek');
  await page.click('#btn-support-send');
  await tunggu(300);
  const pesanPendek = await page.$eval('#support-status', (el) => el.textContent.trim());
  cek('kiriman di bawah 10 karakter ditolak dengan pesan', /minimal 10 karakter/i.test(pesanPendek), pesanPendek);

  // Kiriman sah.
  await page.$eval('#sp-body', (el) => { el.value = ''; });
  await page.type('#sp-body', isiLaporan);
  await page.type('#sp-expected', 'Seharusnya muncul notifikasi "tersimpan".');

  // Nomor lokal ditolak di klien: negara tidak ditebak, pelapor diminta
  // memakai kode negara. Belum ada tiket yang tercipta.
  await page.type('#sp-contact-phone', '081234567890');
  await page.click('#btn-support-send');
  await tunggu(300);
  const pesanNomor = await page.$eval('#support-status', (el) => el.textContent.trim());
  cek('nomor tanpa kode negara ditolak di klien', /kode negara/i.test(pesanNomor), pesanNomor);
  const tiketSebelumKontak = await page.$$eval('#support-list .support-item', (els) => els.length);
  cek('kiriman yang ditolak tidak membuat tiket', tiketSebelumKontak === 0, `${tiketSebelumKontak} tiket`);

  // Kontak yang sah, ditulis dengan pemisah seperti orang biasa menulisnya.
  await page.$eval('#sp-contact-phone', (el) => { el.value = ''; });
  await page.type('#sp-contact-phone', '+62 812-3456-7890');
  await page.type('#sp-contact-email', emailPelapor);
  await page.click('#btn-support-send');
  await page.waitForFunction(
    () => /AC-\d{4}-\d{4}/.test(document.getElementById('support-status').textContent),
    { timeout: 10000 }
  );
  const pesanKirim = await page.$eval('#support-status', (el) => el.textContent.trim());
  nomorTiket = (pesanKirim.match(/AC-\d{4}-\d{4}/) || [''])[0];
  cek('laporan sah mendapat nomor tiket', /^AC-\d{4}-\d{4}$/.test(nomorTiket), nomorTiket);

  await page.waitForFunction(
    () => document.querySelectorAll('#support-list .support-item').length > 0,
    { timeout: 10000 }
  );
  const barisSendiri = await page.$eval('#support-list .support-item', (el) => el.textContent);
  cek('tiket muncul di "Laporan saya" dengan status Diterima', barisSendiri.includes(nomorTiket) && /Diterima/.test(barisSendiri), barisSendiri.replace(/\s+/g, ' ').slice(0, 90));

  // Detail tiket milik sendiri.
  await page.click('#support-list .support-open-btn');
  await page.waitForFunction(
    () => {
      const d = document.getElementById('support-detail');
      return d && !d.classList.contains('hidden') && /Belum ada balasan/.test(d.textContent);
    },
    { timeout: 10000 }
  );
  const detailSendiri = await page.$eval('#support-detail', (el) => el.textContent);
  cek('detail tiket sendiri terbuka tanpa balasan', detailSendiri.includes(nomorTiket), 'ada detail');
  cek(
    'detail pelapor tidak membocorkan kontaknya sendiri',
    !/6281234567890/.test(detailSendiri),
    'nomor tidak muncul'
  );

  /* ---------------------------------------------- akun staf */
  const ctxStaf = await browser.createBrowserContext();
  const pageStaf = await ctxStaf.newPage();
  await pakaiBahasaIndonesia(pageStaf);
  pasangPemantau(pageStaf);
  await pageStaf.setViewport({ width: 390, height: 844 });

  await daftarDanMasuk(pageStaf, emailStaf, 'Pengelola Tanggapan');
  cek('staf tanpa peran belum melihat panel Laporan Pengguna', await tersembunyi(pageStaf, '#reports-panel'));

  // PLATFORM_SUPPORT memegang `platform:reports` (migrasi 0014).
  await beriPeran(emailStaf, 'PLATFORM_SUPPORT');
  await pageStaf.reload({ waitUntil: 'networkidle2' });
  await pageStaf.waitForFunction(
    () => !document.getElementById('reports-panel').classList.contains('hidden'),
    { timeout: 15000 }
  );
  cek('panel Laporan Pengguna muncul untuk PLATFORM_SUPPORT', true);

  await pageStaf.waitForFunction(
    () => document.querySelectorAll('#reports-list .platform-item').length > 0,
    { timeout: 10000 }
  );
  const daftarStaf = await pageStaf.$$eval('#reports-list .platform-item', (els) => els.map((el) => el.textContent));
  const tiketStaf = daftarStaf.find((t) => t.includes(nomorTiket));
  cek('tiket pelapor terlihat oleh staf', Boolean(tiketStaf), tiketStaf ? 'ketemu' : 'tidak ada');
  const ringkasan = await pageStaf.$eval('#reports-summary', (el) => el.textContent);
  cek('ringkasan jumlah laporan baru terisi', /laporan baru belum ditangani/.test(ringkasan), ringkasan.replace(/\s+/g, ' ').slice(0, 80));

  // Buka tiket: detail memuat isi laporan dan pelapor.
  await pageStaf.evaluate((no) => {
    const item = Array.from(document.querySelectorAll('#reports-list .platform-item'))
      .find((el) => el.textContent.includes(no));
    item.querySelector('.staff-report-open').click();
  }, nomorTiket);
  await pageStaf.waitForFunction(
    () => {
      const d = document.getElementById('reports-detail');
      return d && !d.classList.contains('hidden') && document.getElementById('sd-reply');
    },
    { timeout: 10000 }
  );
  const detailStaf = await pageStaf.$eval('#reports-detail', (el) => el.textContent);
  cek('detail staf memuat isi laporan pelapor', detailStaf.includes('Tombol simpan'), detailStaf.replace(/\s+/g, ' ').slice(0, 70));

  // Kontak pelapor: hanya staf yang melihatnya, dan hanya nomor yang sah
  // mendapat tautan WhatsApp.
  const kontakStaf = await pageStaf.$eval('#reports-detail', (el) => {
    const wa = el.querySelector('.report-contact a[href^="https://wa.me/"]');
    const mail = el.querySelector('.report-contact a[href^="mailto:"]');
    return {
      wa: wa ? wa.getAttribute('href') : null,
      mail: mail ? mail.getAttribute('href') : null,
      teks: el.querySelector('.report-contact')?.textContent || ''
    };
  });
  cek('staf melihat nomor E.164 dirapikan', kontakStaf.teks.includes('+6281234567890'), kontakStaf.teks.replace(/\s+/g, ' ').slice(0, 60));
  cek('nomor sah mendapat tautan wa.me tanpa tanda +', kontakStaf.wa === 'https://wa.me/6281234567890', kontakStaf.wa || 'null');
  cek(
    'email pelapor tampil dengan subjek nomor tiket',
    Boolean(kontakStaf.mail) && kontakStaf.mail.includes(encodeURIComponent(nomorTiket)),
    kontakStaf.mail || 'null'
  );

  // Catatan internal tidak boleh pernah sampai ke jalur pelapor.
  const reportId = await pageStaf.evaluate(async (no) => {
    const token = localStorage.getItem('amanah_token');
    const res = await fetch('/api/platform/reports?perPage=20', {
      headers: { Authorization: `Bearer ${token}` }
    });
    const json = await res.json();
    return (json.data.items || []).find((r) => r.reportNo === no)?.id || null;
  }, nomorTiket);
  cek('staf mendapat id internal tiket', Boolean(reportId), reportId || 'null');

  if (reportId) {
    // El id interno del tiket no sirve por la puerta del usuario si la cuenta
    // no es la autora: el servidor filtra por `user_id` y responde 404 (no 403,
    // para no revelar que el tiket existe). Se prueba con el token del staf,
    // que es justo quien conoce ese id.
    const bocor = await pageStaf.evaluate(async (id) => {
      const token = localStorage.getItem('amanah_token');
      const res = await fetch(`/api/reports/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      return { status: res.status };
    }, reportId);
    cek('el id interno no sirve por el endpoint del usuario (404)', bocor.status === 404, `HTTP ${bocor.status}`);
  }

  // Balasan publik.
  await pageStaf.type('#sd-reply', 'Sudah kami periksa, perbaikan dijadwalkan besok pagi.');
  await pageStaf.click('#btn-sd-reply-public');
  await pageStaf.waitForFunction(
    () => {
      const d = document.getElementById('reports-detail');
      return d && /perbaikan dijadwalkan besok pagi/.test(d.textContent);
    },
    { timeout: 10000 }
  );
  const balasanStaf = await pageStaf.$eval('#reports-detail', (el) => el.textContent);
  cek('balasan publik tersimpan dan tampil di panel staf', /Balasan publik/.test(balasanStaf), 'ada balasan');

  // Catatan internal: tersimpan untuk staf, tidak untuk pelapor.
  await pageStaf.type('#sd-reply', 'Catatan internal: cek log worker unit ini.');
  await pageStaf.click('#btn-sd-reply-internal');
  await pageStaf.waitForFunction(
    () => /Catatan internal: cek log worker/.test(document.getElementById('reports-detail').textContent),
    { timeout: 10000 }
  );
  cek('catatan internal tersimpan di panel staf', true);

  // Ubah status ke DIPERIKSA.
  await pageStaf.select('#sd-status', 'DIPERIKSA');
  await pageStaf.click('#btn-sd-status');
  await pageStaf.waitForFunction(
    () => {
      const d = document.getElementById('reports-detail');
      const tag = d && d.querySelector('.support-detail-head .report-tag');
      return tag && /Diperiksa/.test(tag.textContent);
    },
    { timeout: 10000 }
  );
  cek('status tiket berubah menjadi Diperiksa di panel staf', true);

  // Balasan kosong ditolak server.
  const kosong = await apiDariHalaman(pageStaf, `/platform/reports/${reportId}/replies`, 'POST', { body: ' ', visibility: 'PUBLIK' });
  cek('balasan kosong ditolak dengan 400', kosong.status === 400, `HTTP ${kosong.status} ${kosong.json?.error || ''}`);

  /* ---------------------------------------------- kembali ke pelapor */
  await page.click('#btn-support-refresh');
  await page.waitForFunction(
    () => {
      const item = document.querySelector('#support-list .support-item');
      return item && /Diperiksa/.test(item.textContent);
    },
    { timeout: 10000 }
  );
  cek('pelapor melihat status tiket menjadi Diperiksa', true);

  // EL DETALLE YA ESTABA ABIERTO de la comprobación anterior, y `loadMyReports`
  // lo refresca solo (`state.reportsOpenId`). Volver a pulsar el botón lo
  // CERRARÍA (toggle), así que solo se abre si de verdad está cerrado.
  const detalleAbierto = await page.evaluate(() => {
    const d = document.getElementById('support-detail');
    return Boolean(d && !d.classList.contains('hidden'));
  });
  if (!detalleAbierto) await page.click('#support-list .support-open-btn');
  await page.waitForFunction(
    () => {
      const d = document.getElementById('support-detail');
      return d && !d.classList.contains('hidden') && /perbaikan dijadwalkan besok pagi/.test(d.textContent);
    },
    { timeout: 10000 }
  );
  const detailPelapor = await page.$eval('#support-detail', (el) => el.textContent);
  cek(
    'pelapor melihat balasan publik, bukan catatan internal',
    /perbaikan dijadwalkan besok pagi/.test(detailPelapor) &&
      !/Catatan internal: cek log worker/.test(detailPelapor),
    'visibilitas benar'
  );

  /* ------------------------------- status akhir: SELESAI tidak bisa dibalik */
  // Sengaja dijalankan SETELAH pelapor memeriksa status DIPERIKSA: menutup
  // tiket lebih dulu akan mengubah yang dilihat pelapor dan membuat cek
  // berikutnya menguji hal lain.
  if (reportId) {
    await apiDariHalaman(pageStaf, `/platform/reports/${reportId}/status`, 'POST', { status: 'SELESAI' });
    const balik = await apiDariHalaman(pageStaf, `/platform/reports/${reportId}/status`, 'POST', { status: 'DITERIMA' });
    cek('perpindahan status tidak sah ditolak dengan 400', balik.status === 400, `HTTP ${balik.status} ${balik.json?.error || ''}`);
  }

  /* ---------------------------------------------- izin dicabut */
  await cabutPeran(emailStaf);
  await pageStaf.reload({ waitUntil: 'networkidle2' });
  await pageStaf.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 15000 }
  );
  await tunggu(600);
  cek('panel Laporan Pengguna tertutup lagi setelah peran dicabut', await tersembunyi(pageStaf, '#reports-panel'));

  const ditolak = await apiDariHalaman(pageStaf, '/platform/reports?perPage=5');
  cek('API laporan staf menjawab 403 setelah peran dicabut', ditolak.status === 403, `HTTP ${ditolak.status}`);

  const galatNyata = galatKonsol.filter(
    (t) => !/401 \(Unauthorized\)|403 \(Forbidden\)|400 \(Bad Request\)|404 \(Not Found\)/.test(t)
  );
  cek('tanpa galat konsol di luar 400/401/403/404 yang memang diuji', galatNyata.length === 0, galatNyata.join(' | '));
} catch (err) {
  cek('uji selesai tanpa lemparan', false, err.message);
} finally {
  await browser.close();
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? `\nSEMUA LULUS (${hasil.length})` : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
