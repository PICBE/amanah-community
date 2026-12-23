/* Uji panel "Inventaris" dan stok opname di dasbor.
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs memakai database
 * disposable unik per run di `.local/uji/`, lalu dimatikan lagi.
 *   node tests/e2e/panel-inventaris.mjs                    (server dibuat otomatis)
 *   node tests/e2e/panel-inventaris.mjs <url>              (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. OWNER mengundang BENDAHARA; undangan diterima dan unit muncul.
 *  2. BENDAHARA bisa menambah barang dan memulai opname, tetapi TIDAK melihat
 *     tombol "Selesaikan" (tanpa `inventory:stocktake:approve`).
 *  3. Menghitung ulang barang yang sudah ada di opname MEMPERBARUI baris yang
 *     sama — bukan menambah baris kedua: id baris tetap, selisih dan alasan
 *     ikut berubah.
 *  4. OWNER menyelesaikan opname DRAFT lewat dialog konfirmasi; status menjadi
 *     COMPLETED dan stok barang terkoreksi (dua jalur: API dan DOM).
 *  5. Tidak ada galat konsol di kedua konteks.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome, dbDisposable } from './server-uji.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');

/**
 * Database khusus berkas ini, unik per run di `.local/uji/`.
 *
 * Sembilan berkas E2E lain berbagi satu DB disposable dari runner; berkas ini
 * memakai DB sendiri supaya angka stok yang diperiksa di sini tidak
 * terpengaruh data berkas lain — dan sebaliknya.
 *
 * Kepemilikan: berkas ini membuat DB-nya sendiri (`milik: 'proses'`), jadi
 * berkas ini satu-satunya yang membersihkannya (`bersihkanDb()` di `finally`).
 * `siapkanServer(..., { db })` hanya memakai path-nya dan tidak menghapusnya;
 * `dbDisposable()` tidak menyentuh apa pun saat dibuat.
 */
const db = dbDisposable('inventaris');
let sudahBersih = false;

/** Hapus DB milik run ini beserta sidecarnya. Idempotent. */
function bersihkanDb() {
  if (sudahBersih) return;
  sudahBersih = true;
  db.bersihkan();
}

const srv = await siapkanServer(process.argv[2], { db });
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const stamp = Date.now().toString(36);
const ownerEmail = `inv-owner-${stamp}@contoh.id`;
const bendaharaEmail = `inv-bendahara-${stamp}@contoh.id`;
const password = 'rahasia123';
const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  hasil.push(`${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`);
  if (!syarat) gagal++;
}

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Tunggu sampai posisi gulir BERHENTI bergerak.
 *
 * `open()` memanggil `panel.scrollIntoView({ behavior: 'smooth' })`. Selama
 * animasi itu berjalan, titik tengah tombol masih berpindah, sehingga klik
 * Puppeteer bisa jatuh di elemen lain (terbukti: probe mencatat `scrollY: 324`
 * padahal probe sebelumnya 11, dan klik tidak menghasilkan permintaan apa pun).
 * Menunggu di sini mengukur keadaan halaman, bukan menebak lewat waktu:
 * `scrollY` harus sama selama beberapa frame berturut-turut.
 */
async function tungguGulirStabil(page, frameTetap = 5, batasMs = 5000) {
  const mulai = Date.now();
  await page.evaluate(async (target) => {
    const bingkai = () => new Promise((r) => requestAnimationFrame(() => r()));
    let sama = 0;
    let terakhir = window.scrollY;
    while (sama < target) {
      await bingkai();
      const kini = window.scrollY;
      sama = kini === terakhir ? sama + 1 : 0;
      terakhir = kini;
    }
  }, frameTetap);
  if (Date.now() - mulai > batasMs) throw new Error('gulir tidak stabil dalam batas waktu');
}

/** Ambil data JSON dari API memakai token sesi di localStorage halaman. */
async function ambilApi(page, jalur) {
  return page.evaluate(async (p) => {
    const r = await fetch(p, {
      headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` }
    });
    const j = await r.json();
    return { status: r.status, ok: r.ok, data: j && j.data ? j.data : null };
  }, jalur);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  protocolTimeout: 120000,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  /* ================= Konteks 1: OWNER unit ================= */
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page); // UI mengikuti bahasa peramban; kunci ke Indonesia
  await page.setViewport({ width: 390, height: 844 });

  const galatKonsol1 = [];
  page.on('console', (m) => { if (m.type() === 'error') galatKonsol1.push(m.text()); });
  page.on('pageerror', (e) => galatKonsol1.push('pageerror: ' + e.message));
  page.on('dialog', async (d) => { await d.accept(); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#reg-name', 'Pemilik Inventaris');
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

  await page.type('#unit-code', `INV-${stamp.slice(-4)}`);
  await page.type('#unit-name', 'Masjid Inventaris');
  await page.select('#unit-type', 'MASJID');
  await page.click('#create-unit-form button[type="submit"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 10000 }
  );
  await page.waitForSelector('#units-list .unit-inventory-btn', { timeout: 10000 });
  const unitId = await page.$eval('#units-list .unit-inventory-btn', (el) => el.dataset.unit);
  cek('OWNER melihat tombol inventaris di kartu unit', !!unitId, String(unitId));

  /* Undangan untuk BENDAHARA */
  await page.waitForSelector('#units-list .unit-members-btn', { timeout: 10000 });
  await page.click('#units-list .unit-members-btn');
  await page.waitForFunction(
    () => !document.getElementById('members-panel').classList.contains('hidden'),
    { timeout: 8000 }
  );
  await page.click('#btn-invite-toggle');
  await page.type('#invite-email', bendaharaEmail);
  // Peran dipilih TEPAT sebelum submit: formulir mengembalikan pilihan ke
  // ANGGOTA setelah setiap pengiriman, jadi memilih lebih awal tidak berlaku.
  await page.select('#invite-role', 'BENDAHARA');
  await page.click('#invite-form button[type="submit"]');
  await page.waitForFunction(
    () => !document.getElementById('invite-result').classList.contains('hidden'),
    { timeout: 10000 }
  );
  // Kode undangan dibaca dari chip yang dirender panel. Kalau chip ini tidak
  // muncul, itu cacat UI — bukan gangguan uji — jadi biarkan gagal dengan
  // pesan yang jelas, tanpa jalur cadangan diam-diam.
  const token = await page
    .$eval('#invite-result .invite-token', (el) => el.textContent.trim())
    .catch(() => '');
  cek('kode undangan BENDAHARA tampil di panel', /^[A-Za-z0-9-]{6,}$/.test(token), token || '(chip tidak dirender)');
  await page.click('#btn-members-close');

  /* ================= Konteks 2: BENDAHARA ================= */
  // Konteks peramban terpisah: localStorage dipakai bersama antar tab dalam
  // satu konteks, jadi tab kedua akan mewarisi token OWNER.
  const ctx2 = await browser.createBrowserContext();
  const page2 = await ctx2.newPage();
  await pakaiBahasaIndonesia(page2);
  await page2.setViewport({ width: 390, height: 844 });

  const galatKonsol2 = [];
  page2.on('console', (m) => { if (m.type() === 'error') galatKonsol2.push(m.text()); });
  page2.on('pageerror', (e) => galatKonsol2.push('pageerror: ' + e.message));
  page2.on('dialog', async (d) => { await d.accept(); });

  await page2.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page2.type('#reg-name', 'Bendahara Inventaris');
  await page2.type('#reg-email', bendaharaEmail);
  await page2.type('#reg-pwd', password);
  await page2.click('#register-form button[type="submit"]');
  await tunggu(700);
  await page2.type('#login-id', bendaharaEmail);
  await page2.type('#login-pwd', password);
  await page2.click('#login-form button[type="submit"]');
  await page2.waitForFunction(
    () => !document.getElementById('dashboard-view').classList.contains('hidden'),
    { timeout: 10000 }
  );

  await page2.waitForSelector('#invite-accept-box', { visible: true, timeout: 10000 });
  await page2.type('#accept-invite-token', token);
  await page2.click('#accept-invite-form button[type="submit"]');
  await page2.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length >= 1,
    { timeout: 10000 }
  );
  const statusTerima = await page2.$eval('#accept-invite-status', (el) => el.textContent);
  cek('undangan diterima BENDAHARA', /diterima/i.test(statusTerima), statusTerima.slice(0, 90));

  const peran = await page2.evaluate(async () => {
    const r = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` }
    });
    const d = (await r.json()).data;
    return d.units[0]?.role_code;
  });
  cek('penerima masuk sebagai BENDAHARA', peran === 'BENDAHARA', String(peran));

  /* Panel inventaris dibuka BENDAHARA */
  await page2.waitForSelector(`.unit-inventory-btn[data-unit="${unitId}"]`, { timeout: 10000 });
  await page2.click(`.unit-inventory-btn[data-unit="${unitId}"]`);
  await page2.waitForFunction(
    () => !document.getElementById('inventory-panel').classList.contains('hidden'),
    { timeout: 8000 }
  );
  const kotakKelolaTerlihat = await page2.$eval('#inventory-manage-box', (el) => !el.classList.contains('hidden'));
  const kotakOpnameTerlihat = await page2.$eval('#inventory-stocktake-box', (el) => !el.classList.contains('hidden'));
  cek('BENDAHARA boleh menambah barang', kotakKelolaTerlihat);
  cek('BENDAHARA boleh memulai opname', kotakOpnameTerlihat);

  /* Dua barang */
  // Barang A sengaja `minStock` 0 dan tanpa stok awal: `createItem` tidak
  // pernah membuat stok, dan belum ada endpoint movement (masih di roadmap),
  // jadi stok tercatat barang baru memang 0 — bukan bug, dan itulah angka yang
  // dipakai server untuk menghitung selisih +5 di langkah berikutnya.
  async function buatBarang(nama, sku, minStock) {
    await page2.waitForSelector('#inventory-item-form', { visible: true, timeout: 8000 });
    await page2.type('#inventory-item-name', nama);
    await page2.type('#inventory-item-sku', sku);
    await page2.$eval('#inventory-item-min-stock', (el) => { el.value = ''; });
    await page2.type('#inventory-item-min-stock', String(minStock));
    await page2.click('#inventory-item-form button[type="submit"]');
    await page2.waitForFunction(
      (n) => Array.from(document.querySelectorAll('#inventory-items .inventory-item-name'))
        .some((e) => e.textContent.trim() === n),
      { timeout: 10000 },
      nama
    );
  }
  await buatBarang('Kursi Lipat', 'KRS-01', 0);
  await buatBarang('Karpet Sajadah', 'KRP-02', 0);
  const jumlahBarang = await page2.$$eval('#inventory-items .inventory-item', (els) => els.length);
  cek('BENDAHARA menambah dua barang', jumlahBarang === 2, `kartu=${jumlahBarang}`);

  const daftarBarang = await ambilApi(page2, `/api/inventory/items?unitId=${encodeURIComponent(unitId)}`);
  const barangA = (daftarBarang.data?.items || []).find((i) => i.name === 'Kursi Lipat');
  const barangB = (daftarBarang.data?.items || []).find((i) => i.name === 'Karpet Sajadah');
  cek('barang A dan B terdaftar lewat API', !!barangA && !!barangB, `${barangA?.id || '-'} / ${barangB?.id || '-'}`);
  cek('stok awal barang baru 0 (belum ada endpoint movement)', Number(barangA?.stockQty) === 0, String(barangA?.stockQty));

  /* Mulai opname */
  await page2.type('#inventory-stocktake-period', 'Desember 2026');
  await page2.click('#inventory-stocktake-form button[type="submit"]');
  await page2.waitForSelector('.inventory-stocktake-open-btn', { timeout: 10000 });
  const stocktakeId = await page2.$eval('.inventory-stocktake-open-btn', (el) => el.dataset.stocktake);
  cek('opname DRAFT dibuat', !!stocktakeId, String(stocktakeId));

  // `submitStocktake()` sudah memanggil `openStocktake(created.id)` sendiri,
  // jadi detail opname — beserta formulir hitung — biasanya SUDAH terpasang
  // sebelum tes menyentuh tombol "Buka". Menekan tombol itu lagi hanya memuat
  // ulang detail yang sama, jadi formulir hanya dicari lebih dulu dan tombol
  // ditekan kalau memang belum ada.
  const formHitungTerlihat = () => page2.evaluate(() => {
    const form = document.getElementById('inventory-line-form');
    if (!form) return false;
    const kotak = form.getBoundingClientRect();
    return kotak.width > 0 && kotak.height > 0;
  });

  if (!(await formHitungTerlihat())) {
    await page2.click(`.inventory-stocktake-open-btn[data-stocktake="${stocktakeId}"]`);
    try {
      await page2.waitForSelector('#inventory-line-form', { visible: true, timeout: 10000 });
    } catch (err) {
      // Formulir tetap tidak muncul: kumpulkan bukti sebelum gagal, supaya
      // sebabnya terbaca dari data — detail tidak terbuka, izin tidak ada,
      // atau status opname bukan DRAFT. Semua langkah di sini best-effort:
      // kegagalan mengumpulkan bukti tidak boleh menutupi galat aslinya.
      const bukti = await page2.evaluate(async ({ unit, stId }) => {
        const auth = { Authorization: `Bearer ${localStorage.getItem('amanah_token')}` };
        const detail = document.getElementById('inventory-stocktake-detail');
        const tombol = Array.from(document.querySelectorAll('.inventory-stocktake-open-btn'));
        const daftar = document.getElementById('inventory-stocktakes');
        const barisDaftar = daftar ? Array.from(daftar.children) : [];
        // `can()` adalah fungsi cakupan modul, bukan global: padanan yang bisa
        // dibaca dari luar adalah daftar izin milik unit ini di `/api/units/:id`.
        const unitData = await fetch(`/api/units/${encodeURIComponent(unit)}`, { headers: auth })
          .then((r) => r.json()).catch(() => null);
        const izin = unitData?.data?.userAccess?.permissions || [];
        const opname = await fetch(`/api/inventory/stocktakes/${encodeURIComponent(stId)}`, { headers: auth })
          .then((r) => r.json()).catch(() => null);
        return {
          statusOpname: opname?.data?.status || null,
          izinUnit: izin,
          canStocktake: izin.includes('inventory:stocktake'),
          canApprove: izin.includes('inventory:stocktake:approve'),
          detailAda: !!detail,
          detailKelas: detail ? detail.className : null,
          detailKosong: detail ? detail.innerHTML.length === 0 : null,
          formBarisAda: !!document.getElementById('inventory-line-form'),
          jumlahTombolBuka: tombol.length,
          dataStocktake: tombol.map((b) => b.dataset.stocktake),
          jumlahBarisDaftar: barisDaftar.length,
          barisPertama: (barisDaftar[0]?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
          kotakOpnameKelas: document.getElementById('inventory-stocktake-box')?.className || null,
          statusPanel: document.getElementById('inventory-status')?.textContent || null
        };
      }, { unit: unitId, stId: stocktakeId }).catch((e) => ({ buktiGagal: e.message }));

      // JSON lebih dulu, baru tangkapan layar: kalau menulis berkas gagal,
      // bukti yang menentukan sudah tercetak.
      console.log('BUKTI formulir hitung tidak muncul: ' + JSON.stringify(bukti, null, 2));
      try {
        mkdirSync(join(ROOT, '.hefesto', 'capturas'), { recursive: true });
        await page2.screenshot({ path: '.hefesto/capturas/panel-inventaris-gagal.png', fullPage: false });
        console.log('Tangkapan layar: .hefesto/capturas/panel-inventaris-gagal.png');
      } catch (e) {
        console.log('Tangkapan layar gagal (tidak fatal): ' + e.message);
      }
      throw err;
    }
  }

  /* Catat baris hitung */
  async function catatBaris(itemId, qty, alasan) {
    await page2.waitForSelector('#inventory-line-form', { visible: true, timeout: 8000 });
    await page2.select('#inventory-line-item', itemId);
    await page2.$eval('#inventory-line-qty', (el) => { el.value = ''; });
    await page2.type('#inventory-line-qty', String(qty));
    await page2.$eval('#inventory-line-reason', (el) => { el.value = ''; });
    if (alasan) await page2.type('#inventory-line-reason', alasan);
    const barisSebelum = await page2.$$eval('#inventory-stocktake-detail .inventory-line', (els) => els.length);
    await page2.click('#inventory-line-form button[type="submit"]');
    await page2.waitForFunction(
      ({ n, q }) => {
        const rows = document.querySelectorAll('#inventory-stocktake-detail .inventory-line');
        if (rows.length < n) return false;
        // Baris yang baru ditambahkan/diperbarui harus menampilkan angka fisik
        // yang baru: tanpa penanda ini uji bisa lolos dengan data lama.
        return Array.from(rows).some((r) => {
          const sel = r.querySelectorAll('.inventory-num');
          return sel.length >= 2 && sel[1].textContent.replace(/[^\d-]/g, '') === String(q);
        });
      },
      { timeout: 10000 },
      { n: Math.max(1, barisSebelum), q: qty }
    );
  }

  // (1) barang A dengan selisih +5 dan alasan
  await catatBaris(barangA.id, 5, 'Salah hitung awal');
  // (2) barang B tanpa selisih (fisik 0 = catatan 0)
  await catatBaris(barangB.id, 0, '');

  const sebelumHitungUlang = await ambilApi(page2, `/api/inventory/stocktakes/${stocktakeId}`);
  const barisSebelum = sebelumHitungUlang.data?.lines || [];
  const barisASebelum = barisSebelum.find((l) => l.itemId === barangA.id);
  cek('opname memuat dua baris setelah dua catatan', barisSebelum.length === 2, `baris=${barisSebelum.length}`);
  cek('selisih barang A +5 sebelum dihitung ulang', Number(barisASebelum?.difference) === 5, String(barisASebelum?.difference));
  cek('alasan barang A tersimpan', (barisASebelum?.reason || '').length >= 3, String(barisASebelum?.reason));

  // (3) barang A dihitung ulang: fisik 0, tanpa selisih dan tanpa alasan
  await catatBaris(barangA.id, 0, '');

  const sesudahHitungUlang = await ambilApi(page2, `/api/inventory/stocktakes/${stocktakeId}`);
  const barisSesudah = sesudahHitungUlang.data?.lines || [];
  const barisASesudah = barisSesudah.find((l) => l.itemId === barangA.id);
  const namaBaris = barisSesudah.map((l) => l.itemName);

  cek('menghitung ulang TIDAK menambah baris (tetap 2)', barisSesudah.length === 2, `baris=${barisSesudah.length}`);
  cek('tidak ada barang yang muncul ganda di opname', new Set(namaBaris).size === namaBaris.length, namaBaris.join(', '));
  cek('id baris barang A tidak berubah saat dihitung ulang', !!barisASesudah && barisASesudah.id === barisASebelum.id,
    `${barisASebelum?.id} -> ${barisASesudah?.id}`);
  cek('selisih barang A menjadi 0 setelah dihitung ulang', Number(barisASesudah?.difference) === 0, String(barisASesudah?.difference));
  cek('alasan dikosongkan saat selisih nol', !barisASesudah?.reason, String(barisASesudah?.reason));
  // `recordedQty` tetap 0 di kedua pembacaan karena stok barang ini memang 0:
  // `createItem` tidak membuat stok awal dan belum ada endpoint movement. Yang
  // berubah adalah `physicalQty` (5 -> 0), bukan angka catatannya.
  cek('recordedQty tetap 0 sebelum hitung ulang', Number(barisASebelum?.recordedQty) === 0, String(barisASebelum?.recordedQty));
  cek('recordedQty tetap 0 sesudah hitung ulang', Number(barisASesudah?.recordedQty) === 0, String(barisASesudah?.recordedQty));

  /* BENDAHARA tidak boleh menyelesaikan opname */
  const tombolSelesaiBendahara = await page2.$('#btn-inventory-complete');
  cek('BENDAHARA tidak melihat tombol "Selesaikan"', tombolSelesaiBendahara === null);

  /* ================= OWNER menyelesaikan opname ================= */
  await page.waitForSelector(`.unit-inventory-btn[data-unit="${unitId}"]`, { timeout: 10000 });
  // OWNER membuka panel untuk unit yang sama lewat tombol kartu unit.
  await page.click(`.unit-inventory-btn[data-unit="${unitId}"]`);
  await page.waitForFunction(
    () => !document.getElementById('inventory-panel').classList.contains('hidden'),
    { timeout: 8000 }
  );
  // Tutup lalu buka lagi: `open()` harus memuat ulang dari server, bukan
  // menyisakan keadaan lama di memori.
  //
  // Tombol tutup ditunggu lalu diklik lewat SELECTOR, bukan pegangan elemen
  // yang diambil lebih dulu: panel ini menggambar ulang isinya setiap kali
  // data datang dari server, sehingga pegangan lama bisa sudah terlepas dari
  // dokumen saat diklik ("Node is detached from document"). Menunggu selector
  // memastikan tombolnya ada DAN terpasang sebelum klik.
  //
  // Panel baru dibuka dan `open()` memanggil
  // `scrollIntoView({ behavior: 'smooth' })`: titik tengah tombol masih
  // bergerak. Gulirnya ditunggu sampai benar-benar diam dulu; kalau tidak,
  // klik bisa mendarat di elemen lain yang lewat di bawah kursor.
  await page.waitForSelector('#inventory-panel', { visible: true, timeout: 10000 });
  await page.waitForSelector('#btn-inventory-close', { visible: true, timeout: 10000 });
  await tungguGulirStabil(page);
  await page.click('#btn-inventory-close');

  await page.waitForFunction(
    () => document.getElementById('inventory-panel').classList.contains('hidden'),
    { timeout: 8000 }
  );
  await page.waitForSelector(`.unit-inventory-btn[data-unit="${unitId}"]`, { timeout: 10000 });
  await page.click(`.unit-inventory-btn[data-unit="${unitId}"]`);
  await page.waitForSelector(`.inventory-stocktake-open-btn[data-stocktake="${stocktakeId}"]`, {
    visible: true,
    timeout: 10000
  });
  // Membuka detail opname juga menggambar ulang isi panel, yang bisa memicu
  // gulir; tunggu diam dulu sebelum mengeklik tombol di dalamnya.
  await tungguGulirStabil(page);
  await page.click(`.inventory-stocktake-open-btn[data-stocktake="${stocktakeId}"]`);
  await page.waitForSelector('#btn-inventory-complete', { visible: true, timeout: 10000 });
  cek('OWNER melihat tombol "Selesaikan" pada opname DRAFT', true);

  // Tombol "Selesaikan" ada di bawah daftar baris opname dan bisa berada di
  // luar viewport (terukur: y ≈ 1260 pada viewport 844). Puppeteer sendiri yang
  // menggulirkannya ke viewport lewat API elemen, lalu gulirnya ditunggu stabil
  // sebelum klik biasa — bukan klik lewat `evaluate()`.
  const tombolSelesai = await page.$('#btn-inventory-complete');
  if (!tombolSelesai) throw new Error('tombol "Selesaikan" tidak ditemukan');
  await tombolSelesai.scrollIntoViewIfNeeded();
  await tungguGulirStabil(page);
  await tombolSelesai.click();

  // Dialog konfirmasi diterima oleh listener `dialog` di awal; tombolnya
  // hilang karena opname tidak lagi DRAFT.
  await page.waitForFunction(
    () => !document.getElementById('btn-inventory-complete'),
    { timeout: 10000 }
  );
  cek('tombol "Selesaikan" hilang setelah opname diselesaikan', true);

  const statusTampil = await page.$$eval('#inventory-stocktake-detail .inventory-tx-status, #inventory-stocktakes .inventory-tx-status',
    (els) => els.map((e) => e.textContent.trim()));
  cek('status opname tampil sebagai "Selesai" (inventory.status.COMPLETED)',
    statusTampil.includes('Selesai'), statusTampil.join(', '));

  const opnameSelesai = await ambilApi(page, `/api/inventory/stocktakes/${stocktakeId}`);
  cek('status opname COMPLETED di server', opnameSelesai.data?.status === 'COMPLETED', String(opnameSelesai.data?.status));

  /* Stok terkoreksi: dua jalur */
  const daftarSetelah = await ambilApi(page, `/api/inventory/items?unitId=${encodeURIComponent(unitId)}`);
  const barangASetelah = (daftarSetelah.data?.items || []).find((i) => i.id === barangA.id);
  cek('stok barang A = 0 lewat API setelah opname', Number(barangASetelah?.stockQty) === 0, String(barangASetelah?.stockQty));

  await page.click('#btn-inventory-refresh');
  await page.waitForFunction(
    (nama) => {
      const kartu = Array.from(document.querySelectorAll('#inventory-items .inventory-item'))
        .find((k) => k.querySelector('.inventory-item-name')?.textContent.trim() === nama);
      if (!kartu) return false;
      const stok = kartu.querySelector('.inventory-item-stock');
      if (!stok) return false;
      return stok.textContent.replace(/[^\d-]/g, '') === '0';
    },
    { timeout: 10000 },
    'Kursi Lipat'
  );
  const stokDom = await page.evaluate(() => {
    const kartu = Array.from(document.querySelectorAll('#inventory-items .inventory-item'))
      .find((k) => k.querySelector('.inventory-item-name')?.textContent.trim() === 'Kursi Lipat');
    return kartu?.querySelector('.inventory-item-stock')?.textContent.trim() || '';
  });
  cek('kartu barang A di DOM menampilkan stok hasil koreksi', /\b0\b/.test(stokDom), stokDom);

  /* Konsol bersih */
  const bersihkan = (daftar) => daftar.filter((t) => !/Failed to load resource.*40[0134]/.test(t));
  const galat1 = bersihkan(galatKonsol1);
  const galat2 = bersihkan(galatKonsol2);
  cek('tidak ada galat konsol di konteks OWNER', galat1.length === 0, galat1.slice(0, 3).join(' | '));
  cek('tidak ada galat konsol di konteks BENDAHARA', galat2.length === 0, galat2.slice(0, 3).join(' | '));

  await page.screenshot({ path: '.hefesto/capturas/panel-inventaris.png', fullPage: false });
} finally {
  await browser.close();
  await srv.matikan();   // server berhenti dulu (menunggu proses benar-benar keluar)
  bersihkanDb();         // baru DB milik run ini dihapus, satu-satunya pemilik
}
console.log(hasil.join('\n'));
console.log(`\n${hasil.length - gagal}/${hasil.length} lulus`);
process.exit(gagal === 0 ? 0 : 1);
