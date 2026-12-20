/* Uji panel "Pengelola Organisasi" (ADR 0002 Fase 5) di browser sungguhan.
 *
 * Mandiri: uji ini menyalakan server dev sendiri di port bebas lalu mematikannya.
 *   node tests/e2e/panel-pengelola-organisasi.mjs                 (server otomatis)
 *   node tests/e2e/panel-pengelola-organisasi.mjs <url>           (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Sebelum punya organisasi, panel tersembunyi.
 *  2. Setelah organisasi + unit pertama dibuat, panel tampil untuk pemiliknya
 *     (organisasi baru memberi ORG_OWNER kepada pembuatnya, orgService).
 *  3. Ringkasan terisi: unit, pengelola awal, dan pilihan peran dari server.
 *  4. Pemberian peran lewat email berhasil; huruf besar/kecil tidak menghalangi.
 *  5. Pemberian yang sama dua kali menjawab "sudah menjadi", bukan galat.
 *  6. Peran unit ditolak server lewat panel ini dan alasannya tampil.
 *  7. Akun penerima melihat panel; akun tanpa peran organisasi tidak melihatnya,
 *     dan panelnya tertutup lagi setelah perannya dicabut.
 *  8. Pencabutan yang sah menghapus baris; mencabut ORG_OWNER terakhir ditolak
 *     dengan penjelasan dari server.
 *  9. Tidak ada galat konsol tak terduga.
 *
 * Catatan teknis:
 *  - Registrasi memunculkan `alert()`; tanpa `page.on('dialog')` klik berikutnya
 *    menggantung sampai `Runtime.callFunctionOn timed out`.
 *  - Akun kedua memakai `browser.createBrowserContext()`: localStorage dipakai
 *    bersama antar tab di konteks yang sama.
 *  - Kedua akun didaftarkan LEBIH DULU, karena pemberian peran mensyaratkan
 *    email yang sudah punya akun (tanpa itu jawabannya 404, bukan sukses).
 */
import puppeteer from 'puppeteer-core';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const emailUtama = `pengelola-${stamp}@contoh.id`;
const emailCalon = `calon-${stamp}@contoh.id`;
const password = 'rahasia123';

const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  const baris = `${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`;
  hasil.push(baris);
  console.log(baris);
  if (!syarat) gagal++;
}

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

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

const panelTerbuka = () => !document.getElementById('org-admin-panel').classList.contains('hidden');
const pengelolaTerisi = () =>
  !document.getElementById('org-admin-panel').classList.contains('hidden') &&
  document.querySelectorAll('#oa-managers li').length > 0;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  protocolTimeout: 120000
});

const galatKonsol = [];

try {
  /* ---------------- Akun 2 dulu: hanya mendaftar ---------------- */
  const ctx2 = await browser.createBrowserContext();
  const page2 = await ctx2.newPage();
  await pakaiBahasaIndonesia(page2);
  await page2.setViewport({ width: 390, height: 844 });
  page2.on('dialog', async (d) => { await d.accept(); });
  page2.on('pageerror', (e) => galatKonsol.push('pageerror(2): ' + e.message));

  await daftarDanMasuk(page2, emailCalon, 'Calon Pengelola');

  // 1. Sin peran organisasi, panelnya tidak tampil (bukan panel kosong).
  await tunggu(600);
  const calonAwal = await page2.evaluate(() => ({
    panel: !document.getElementById('org-admin-panel').classList.contains('hidden'),
    adaElemen: Boolean(document.getElementById('org-admin-panel'))
  }));
  cek('elemen panel ada di halaman', calonAwal.adaElemen);
  cek('akun tanpa peran organisasi tidak melihat panel', calonAwal.panel === false);

  /* ---------------- Akun 1: pemilik organisasi ---------------- */
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page);
  await page.setViewport({ width: 390, height: 844 });
  page.on('dialog', async (d) => { await d.accept(); });
  page.on('console', (m) => { if (m.type() === 'error') galatKonsol.push(m.text()); });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));

  await daftarDanMasuk(page, emailUtama, 'Pemilik Organisasi');

  // 1b. Panel tersembunyi sebelum punya organisasi.
  await tunggu(500);
  cek('panel tersembunyi sebelum punya organisasi', (await page.evaluate(panelTerbuka)) === false);

  // Membuat unit pertama juga membuat organisasinya (dan ORG_OWNER pembuatnya).
  await page.type('#unit-code', `MSJ-${stamp.slice(-4).toUpperCase()}`);
  await page.type('#unit-name', 'Masjid Pengelola Satu');
  await page.select('#unit-type', 'MASJID');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 10000 }
  );

  // 2. Panel tampil untuk pemiliknya.
  await page.waitForFunction(pengelolaTerisi, { timeout: 15000 });
  cek('panel pengelola tampil untuk pemilik organisasi', true);

  // 3. Ringkasan terisi dari server.
  const ringkasan = await page.evaluate(() => ({
    unitBaris: Array.from(document.querySelectorAll('#oa-units li')).map((li) => li.textContent.trim()),
    pengelola: Array.from(document.querySelectorAll('#oa-managers li')).map((li) => li.textContent.trim()),
    peran: Array.from(document.querySelectorAll('#oa-role option')).map((o) => o.value),
    orgText: document.getElementById('oa-org').selectedOptions[0]?.textContent.trim() || '',
    assignTerlihat: !document.getElementById('oa-assign-block').classList.contains('hidden')
  }));
  cek(
    'daftar unit menampilkan unit yang baru dibuat',
    ringkasan.unitBaris.some((t) => /Masjid Pengelola Satu/.test(t)),
    ringkasan.unitBaris.join(' | ')
  );
  cek(
    'pengelola awal adalah pembuat organisasi',
    ringkasan.pengelola.some((t) => t.includes('Pemilik Organisasi')),
    ringkasan.pengelola.join(' | ')
  );
  cek(
    'pilihan peran datang dari server (ORG_OWNER ada)',
    ringkasan.peran.includes('ORG_OWNER'),
    ringkasan.peran.join(', ')
  );
  cek('formulir pemberian peran tersedia untuk ORG_OWNER', ringkasan.assignTerlihat);
  cek('nama organisasi terbaca di pemilih panel', ringkasan.orgText.length > 0, ringkasan.orgText);

  // 4. Pemberian peran lewat email, dengan huruf besar/kecil berbeda.
  await page.type('#oa-email', emailCalon.toUpperCase());
  await page.select('#oa-role', 'ORG_OWNER');
  await page.click('#oa-assign-form button[type="submit"]');
  await page.waitForFunction(
    () => {
      const el = document.getElementById('org-admin-status');
      return !el.classList.contains('hidden') && /success/.test(el.className);
    },
    { timeout: 10000 }
  );
  const statusBeri = await page.evaluate(() => ({
    teks: document.getElementById('org-admin-status').textContent.trim()
  }));
  cek('pemberian peran berhasil dan statusnya menjelaskan hasil', /diberikan kepada/i.test(statusBeri.teks), statusBeri.teks);
  // Daftar pengelola dimuat ulang setelah pemberian; status sukses muncul
  // lebih dulu, jadi yang ditunggu di sini adalah daftarnya.
  let pengelolaSetelahBeri = 0;
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('#oa-managers li').length >= 2,
      { timeout: 8000 }
    );
  } catch { /* dihitung di bawah */ }
  pengelolaSetelahBeri = await page.$eval('#oa-managers', (el) => el.querySelectorAll('li').length);
  cek('daftar pengelola bertambah setelah pemberian', pengelolaSetelahBeri >= 2, String(pengelolaSetelahBeri));

  // 5. Pemberian yang sama dua kali: idempoten, bukan galat.
  await page.type('#oa-email', emailCalon);
  await page.select('#oa-role', 'ORG_OWNER');
  await page.click('#oa-assign-form button[type="submit"]');
  await page.waitForFunction(
    () => /sudah menjadi/i.test(document.getElementById('org-admin-status').textContent),
    { timeout: 10000 }
  );
  const statusGanda = await page.$eval('#org-admin-status', (el) => ({
    teks: el.textContent.trim(),
    sukses: /success/.test(el.className)
  }));
  cek('pemberian ganda dijawab "sudah menjadi", bukan galat', statusGanda.sukses, statusGanda.teks);

  // 6. Peran unit ditolak server lewat panel ini.
  // Opsi buatan di bawah bisa tersapu oleh render ulang panel (setiap
  // pemberian peran memuat ulang ringkasan), jadi tunggu daftar pengelola
  // benar-benar sudah dua orang sebelum menyisipkannya.
  await page.waitForFunction(
    () => document.querySelectorAll('#oa-managers li').length >= 2,
    { timeout: 10000 }
  );
  // `renderOrgAdmin()` mengganti seluruh isi <select id="oa-role"> setiap kali
  // ringkasan dimuat ulang, jadi opsi buatan bisa hilang di antara dua langkah:
  // pemberian sebelumnya masih memuat ulang daftar, dan render yang datang
  // belakangan menyapu opsi itu. Karena itu penyisipan + pengiriman diulang:
  // bila server tak menjawab galat, periksa apakah opsinya masih ada dan
  // ulangi, bukan langsung gagal dengan TimeoutError mentah.
  let statusTolak = '';
  for (let coba = 0; coba < 5 && !statusTolak; coba++) {
    await page.evaluate(() => {
      const sel = document.getElementById('oa-role');
      if (!sel) return;
      let opt = sel.querySelector('option[value="OWNER"]');
      if (!opt) {
        opt = document.createElement('option');
        opt.value = 'OWNER';
        opt.textContent = 'OWNER (uji)';
        sel.appendChild(opt);
      }
      sel.value = 'OWNER';
    });
    await page.evaluate((email) => {
      const input = document.getElementById('oa-email');
      if (input) input.value = email;
      const status = document.getElementById('org-admin-status');
      // Kosongkan status lama supaya penantian di bawah tidak puas dengan
      // galat dari percobaan sebelumnya.
      if (status) { status.textContent = ''; status.className = ''; }
    }, emailCalon);
    await page.click('#oa-assign-form button[type="submit"]');
    try {
      await page.waitForFunction(
        () => /error/.test(document.getElementById('org-admin-status').className),
        { timeout: 4000 }
      );
    } catch { /* opsi tersapu atau kiriman tertunda: ulangi */ }
    statusTolak = await page.$eval('#org-admin-status', (el) =>
      /error/.test(el.className) ? el.textContent.trim() : ''
    );
  }
  cek('peran unit ditolak server dan alasannya tampil', statusTolak.length > 0, statusTolak.slice(0, 110));

  // 7b. Akun 2 kini melihat panel yang sama setelah memuat ulang.
  await page2.reload({ waitUntil: 'networkidle2' });
  await page2.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 10000 }
  );
  await page2.waitForFunction(pengelolaTerisi, { timeout: 15000 });
  const panelCalon = await page2.evaluate(() => ({
    pengelola: Array.from(document.querySelectorAll('#oa-managers li')).map((li) => li.textContent.trim()),
    unit: document.querySelectorAll('#oa-units li').length
  }));
  cek('penerima peran melihat panel pengelola', panelCalon.unit >= 1, `unit=${panelCalon.unit}`);
  cek(
    'penerima peran melihat dua pengelola di organisasi yang sama',
    panelCalon.pengelola.length >= 2,
    panelCalon.pengelola.join(' | ')
  );

  // 8. Mencabut ORG_OWNER terakhir ditolak: cabut keduanya, yang kedua gagal.
  async function cabut(pageX, label) {
    // Status dari langkah sebelumnya (mis. penolakan 400) harus dibersihkan
    // dulu: tanpa itu waitForFunction di bawah langsung puas dengan teks lama
    // dan tes membaca pesan yang salah.
    await pageX.evaluate(() => {
      const el = document.getElementById('org-admin-status');
      el.textContent = '';
      el.className = 'panel-status hidden';
    });
    const ada = await pageX.evaluate((nama) => {
      const btn = Array.from(document.querySelectorAll('#oa-members .oa-revoke'))
        .find((b) => (b.dataset.label || '').includes(nama));
      if (btn) { btn.click(); return true; }
      return false;
    }, label);
    if (!ada) return null;
    await pageX.waitForFunction(
      () => {
        const el = document.getElementById('org-admin-status');
        return !el.classList.contains('hidden') && (/dicabut dari/.test(el.textContent) || /error/.test(el.className));
      },
      { timeout: 10000 }
    );
    return pageX.$eval('#org-admin-status', (el) => ({
      teks: el.textContent.trim(),
      sukses: /success/.test(el.className)
    }));
  }

  // Pencabutan yang sah: peran calon dicabut dari panel pemilik.
  const cabutCalon = await cabut(page, 'Calon Pengelola');
  cek('pencabutan yang sah menjawab status sukses', Boolean(cabutCalon) && cabutCalon.sukses, cabutCalon?.teks || '(tanpa tombol)');
  // Status sukses tampil sebelum daftar anggota dimuat ulang; tunggu daftarnya.
  try {
    await page.waitForFunction(
      () => !/Calon Pengelola/.test(document.getElementById('oa-managers').textContent),
      { timeout: 8000 }
    );
  } catch { /* dihitung di bawah */ }
  const setelahCabut = await page.$eval('#oa-managers', (el) => el.textContent);
  cek('pencabutan menghapus pengelola dari daftar', !/Calon Pengelola/.test(setelahCabut));

  // Sisa satu pengelola: mencabutnya harus ditolak dengan penjelasan.
  const cabutTerakhir = await cabut(page, 'Pemilik Organisasi');
  cek(
    'ORG_OWNER terakhir tidak bisa dicabut dan penjelasannya tampil',
    Boolean(cabutTerakhir) && !cabutTerakhir.sukses && /setidaknya satu pengelola/i.test(cabutTerakhir.teks),
    cabutTerakhir?.teks.slice(0, 110) || '(tanpa tombol)'
  );
  const masihAda = await page.$eval('#oa-managers', (el) => el.textContent);
  cek('penolakan tidak mengubah daftar pengelola', /Pemilik Organisasi/.test(masihAda));

  // 7c. Akun 2 sudah kehilangan peran: panelnya tertutup lagi setelah muat ulang.
  await page2.reload({ waitUntil: 'networkidle2' });
  await page2.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 10000 }
  );
  await tunggu(900);
  const panelTertutup = await page2.$eval('#org-admin-panel', (el) => el.classList.contains('hidden'));
  cek('panel tertutup lagi setelah perannya dicabut', panelTertutup);

  // 400 (peran unit ditolak) dan 409 (ORG_OWNER terakhir) memang diharapkan:
  // keduanya adalah penolakan server yang justru diuji di atas.
  const takTerduga = galatKonsol.filter((m) => !/Failed to load resource.*\b(400|403|404|409)\b/.test(m));
  cek('tidak ada galat konsol tak terduga', takTerduga.length === 0, takTerduga.join(' ; '));
} finally {
  await browser.close();
  await srv.matikan();
}

console.log(hasil.join('\n'));
console.log(gagal === 0 ? '\nSEMUA LULUS' : `\n${gagal} GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
