/* Uji ujung-ke-ujung BACKUP & RESTORE di browser sungguhan.
 *
 * Mandiri: server dev dinyalakan sendiri lewat server-uji.mjs, lalu dimatikan,
 * jadi tidak perlu lagi satu perintah yang menyalakan server lebih dulu.
 *   node tests/e2e/backup-restore.mjs                   (server dibuat otomatis)
 *   node tests/e2e/backup-restore.mjs <url>             (menumpang server luar)
 *
 * Yang diperiksa:
 *  1. Ekspor -> file JSON terenkripsi, password TIDAK ada di dalam file.
 *  2. Impor file yang sama -> data pulih (simulasi HP reset / pindah perangkat).
 *  3. Impor dengan password salah -> ditolak dengan pesan jelas.
 *  4. Impor file korup -> ditolak dengan pesan jelas.
 *  5. Instruksi penyimpanan aman tampil di UI.
 */
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pakaiBahasaIndonesia } from './helper-bahasa.mjs';
import { siapkanServer, cariChrome } from './server-uji.mjs';

const srv = await siapkanServer(process.argv[2]);
const BASE = srv.baseUrl;
const CHROME = cariChrome();

const PASSWORD = 'rahasia123';
const FILE_BACKUP = '/tmp/amanah-backup-e2e.json';
const FILE_KORUP = '/tmp/amanah-backup-korup.json';
const hasil = [];
let gagal = 0;

function cek(nama, syarat, detail = '') {
  hasil.push(`${syarat ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`);
  if (!syarat) gagal++;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  const page = await browser.newPage();
  await pakaiBahasaIndonesia(page); // UI mengikuti bahasa peramban; kunci ke Indonesia
  await page.setViewport({ width: 390, height: 844 });

  const galatKonsol = [];
  page.on('console', (m) => {
    if (m.type() === 'error') galatKonsol.push(m.text());
  });
  page.on('pageerror', (e) => galatKonsol.push('pageerror: ' + e.message));
  page.on('dialog', async (d) => {
    await d.accept();
  });

  // --- Siapkan akun baru + login supaya ada sesi ---
  const stamp = Date.now().toString(36);
  const email = `backup-${stamp}@contoh.id`;

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#reg-name', 'Pegawai Backup');
  await page.type('#reg-email', email);
  await page.type('#reg-pwd', PASSWORD);
  await page.click('#register-form button[type="submit"]');
  await page.waitForFunction(
    () => {
      const el = document.getElementById('reg-pwd');
      return el && el.value === '';
    },
    { timeout: 15000 }
  ).catch(() => {});

  await page.waitForSelector('#login-id', { visible: true, timeout: 15000 });
  await page.type('#login-id', email);
  await page.type('#login-pwd', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#dashboard-view:not(.hidden)', { timeout: 15000 });

  // --- Sebelum punya lembaga: tombol Ekspor mati DAN alasannya terlihat ---
  // Dulu tombolnya hanya disabled tanpa penjelasan, sehingga akun baru
  // mengira aplikasinya rusak (atau membaca pesan "hubungi pengelola
  // organisasi" padahal belum punya organisasi sama sekali).
  const tanpaLembaga = await page.evaluate(() => {
    const alasan = document.getElementById('backup-blocked-reason');
    return {
      eksporMati: document.getElementById('btn-backup-export')?.disabled ?? null,
      alasanTampil: !!alasan && !alasan.classList.contains('hidden'),
      teks: alasan ? alasan.textContent.replace(/\s+/g, ' ').trim() : '',
      kunciMentah: alasan ? /backup\.(?:needOrg|warn|reminder|noPermission)/.test(alasan.textContent) : false,
      tautan: Array.from(alasan?.querySelectorAll('a') || []).map((a) => ({
        href: a.getAttribute('href'),
        teks: a.textContent.trim()
      })),
      hintIzinTersembunyi: document.getElementById('backup-export-hint')?.classList.contains('hidden') ?? null,
      hintIzinTeks: document.getElementById('backup-export-hint')?.textContent.trim() || ''
    };
  });
  cek('Akun tanpa lembaga: tombol Ekspor mati', tanpaLembaga.eksporMati === true);
  cek('Alasan tombol Ekspor mati terlihat (bukan tombol bisu)', tanpaLembaga.alasanTampil === true);
  cek(
    'Alasan menyebut pembuatan/penggabungan lembaga',
    /lembaga/i.test(tanpaLembaga.teks),
    tanpaLembaga.teks.slice(0, 90)
  );
  cek('Alasan memakai kalimat terjemahan, bukan kunci mentah', !tanpaLembaga.kunciMentah);
  cek(
    'Alasan menyediakan dua jalan keluar (buat lembaga / gabung)',
    tanpaLembaga.tautan.length === 2 &&
      tanpaLembaga.tautan.some((t) => t.href === '#create-unit-box') &&
      tanpaLembaga.tautan.some((t) => t.href === '#invite-accept-box'),
    tanpaLembaga.tautan.map((t) => t.href).join(' | ')
  );
  cek(
    'Tanpa lembaga TIDAK memakai pesan "hubungi pengelola organisasi"',
    !/pengelola organisasi/i.test(tanpaLembaga.hintIzinTeks),
    tanpaLembaga.hintIzinTeks.slice(0, 80)
  );

  // Tautan harus benar-benar menggulir ke sasaran yang ada di halaman
  // (aplikasi ini satu halaman tanpa router, jadi #anchor polos tidak cukup).
  const sasaranTautan = await page.evaluate(() => ({
    buat: !!document.getElementById('create-unit-box'),
    gabung: !!document.getElementById('invite-accept-box')
  }));
  cek(
    'Sasaran tautan alasan ada di halaman (buat & gabung lembaga)',
    sasaranTautan.buat && sasaranTautan.gabung
  );

  // Klik tautan "buat lembaga": sasaran disorot (bukti handler terpasang).
  await page.evaluate(() => document.getElementById('link-backup-create-unit').click());
  const sorot = await page.evaluate(() =>
    document.getElementById('create-unit-box').classList.contains('lembaga-focus')
  );
  cek('Tautan "buat lembaga" menyorot formulir yang benar', sorot === true);
  await page.evaluate(() => document.getElementById('create-unit-box').classList.remove('lembaga-focus'));

  // Daftarkan satu unit lembaga (data yang nanti harus pulih)
  await page.evaluate(() => {
    const codeEl = document.getElementById('unit-code');
    const nameEl = document.getElementById('unit-name');
    if (codeEl) codeEl.value = 'MSJ-BACKUP';
    if (nameEl) nameEl.value = 'Mushola Uji Backup';
  });
  const adaFormUnit = await page.evaluate(() => {
    const form = document.getElementById('create-unit-form');
    if (!form) return false;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return true;
  });

  await page.waitForFunction(
    () => document.querySelectorAll('#units-list .unit-card').length > 0,
    { timeout: 15000 }
  ).catch(() => {});

  // Setelah punya lembaga, alasan "belum ada lembaga" harus hilang sendiri.
  await page.waitForFunction(
    () => document.getElementById('backup-blocked-reason')?.classList.contains('hidden'),
    { timeout: 15000 }
  ).catch(() => {});
  const alasanSetelahLembaga = await page.evaluate(() => ({
    tersembunyi: document.getElementById('backup-blocked-reason')?.classList.contains('hidden') ?? null
  }));
  cek('Alasan "belum ada lembaga" hilang setelah lembaga dibuat', alasanSetelahLembaga.tersembunyi === true);
  const jumlahUnit = await page.evaluate(
    () => document.querySelectorAll('#units-list .unit-card').length
  );
  cek('Data awal tersedia (unit lembaga terdaftar)', jumlahUnit > 0, `unit=${jumlahUnit}`);

  // --- Masuk pengaturan, cek instruksi penyimpanan aman ---
  await page.evaluate(() => {
    document.getElementById('backup-panel').scrollIntoView();
  });
  const panelAda = await page.evaluate(() => !!document.getElementById('backup-panel'));
  cek('Panel backup tampil di pengaturan', panelAda);

  const teksInstruksi = await page.evaluate(() => {
    const p = document.getElementById('backup-panel');
    return p ? p.textContent.toLowerCase() : '';
  });
  cek(
    'Instruksi simpan di tempat aman tampil',
    teksInstruksi.includes('aman') && teksInstruksi.includes('enkripsi')
  );

  // --- Peringatan kejujuran: tidak ada backup otomatis / OAuth Google ---
  // Kartu ini harus MENGATAKAN bahwa tidak ada salinan otomatis di Drive.
  // Kalau nanti ada yang menuliskan seolah aplikasi mengunggah sendiri,
  // kompirmasi ini yang menangkapnya.
  const kartu = await page.evaluate(() => {
    const el = document.getElementById('backup-warning-card');
    return el ? { ada: true, teks: el.textContent.replace(/\s+/g, ' ').trim() } : { ada: false, teks: '' };
  });
  cek('Kartu peringatan backup manual tampil', kartu.ada);
  cek(
    'Kartu menyatakan tidak ada salinan otomatis di Google Drive',
    /belum menyimpan salinan backup otomatis/i.test(kartu.teks),
    kartu.teks.slice(0, 90)
  );

  const langkah = await page.$$eval('#backup-warning-card .backup-steps li', (ls) => ls.map((l) => l.textContent.trim()));
  cek('Panduan backup berisi 3 langkah', langkah.length === 3, langkah.join(' | '));

  // Tautan keluar harus aman: tab baru + noopener, dan menuju drive.google.com.
  const tautan = await page.evaluate(() => {
    const a = document.getElementById('btn-open-gdrive');
    if (!a) return null;
    return { href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') || '' };
  });
  cek('Tombol "Buka Google Drive" ada', !!tautan);
  cek('Tautan Drive membuka tab baru dengan noopener', !!tautan && tautan.target === '_blank' && /noopener/.test(tautan.rel));
  cek('Tautan Drive menuju host drive.google.com', !!tautan && /^https:\/\/drive\.google\.com\//.test(tautan.href), tautan && tautan.href);

  // Pengingat awal: perangkat baru belum punya backup.
  const pengingatAwal = await page.$eval('#backup-reminder', (el) => ({
    teks: el.textContent.trim(),
    tersembunyi: el.classList.contains('hidden')
  }));
  cek('Pengingat "belum ada backup" tampil di perangkat baru', !pengingatAwal.tersembunyi && /Belum ada backup/i.test(pengingatAwal.teks), pengingatAwal.teks);

  // --- 1. Ekspor ---
  const enabledAfterLogin = await page.evaluate(() => {
    const el = document.getElementById('btn-backup-export');
    return el && !el.disabled;
  });
  cek('Tombol Ekspor aktif setelah login', enabledAfterLogin);

  if (!enabledAfterLogin) {
    throw new Error('Tombol Ekspor masih disabled setelah login');
  }

  await page.type('#backup-export-password', PASSWORD);

  // Ambil token sesi dari localStorage (apiRequest di app memakai Bearer token)
  const tokenSesi = await page.evaluate(() => localStorage.getItem('amanah_token'));
  cek('Sesi login tersimpan (token lokal)', !!tokenSesi);

  // Panggil API backup langsung dan tangkap response-nya
  let backupJson = null;
  let exportErr = null;
  try {
    backupJson = await page.evaluate(async () => {
      const pw = 'rahasia123';
      const token = localStorage.getItem('amanah_token');
      // Sejak ADR 0002 Fase 4 backup adalah tindakan tingkat ORGANISASI: server
      // membangun ulang konteks dari DB dan sengaja TIDAK menebak organisasi
      // bila klien tidak menyebutnya. Aplikasi mengirimnya dari
      // `state.currentContext` (disimpan di localStorage sebagai amanah_context),
      // jadi uji ini harus melakukan hal yang sama — kalau tidak, jawabannya 403
      // "Organisasi tidak ditemukan" dan itu perilaku yang benar, bukan bug.
      let ctx = {};
      try {
        ctx = JSON.parse(localStorage.getItem('amanah_context') || '{}') || {};
      } catch { ctx = {}; }
      const res = await fetch('/api/user/backup/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          password: pw,
          organizationId: ctx.organizationId || undefined,
          unitId: ctx.unitId || undefined
        })
      });
      if (!res.ok) {
        const teks = await res.text().catch(() => '');
        throw new Error('export failed: ' + res.status + ' ' + teks.slice(0, 300));
      }
      return await res.text();
    });
  } catch (err) {
    exportErr = err.message;
  }

  if (exportErr) {
    // Cek apakah ini karena tombol export membuka window baru (download browser)
    // dan bukan karena error API — cek konsol
    const konsolSaatExport = await page.evaluate(() => {
      // Kembalikan pesan error dari fetch terakhir jika ada
      return window.__lastBackupError || 'tidak ada';
    });
    throw new Error('Gagal ekspor backup: ' + exportErr + ' (konsol: ' + konsolSaatExport + ')');
  }

  writeFileSync(FILE_BACKUP, backupJson);

  cek('Ekspor menghasilkan file backup', existsSync(FILE_BACKUP), `${readFileSync(FILE_BACKUP).length} byte`);

  let terbaca = null;
  try {
    terbaca = JSON.parse(backupJson.toString('utf8'));
  } catch {
    terbaca = null;
  }
  cek('File backup berupa JSON yang bisa dibaca', !!terbaca);
  cek(
    'Isi backup terenkripsi (ada ciphertext)',
    !!(terbaca && terbaca.amanah_backup && terbaca.amanah_backup.ciphertext),
    terbaca ? 'kunci: ' + Object.keys(terbaca).join(',') : 'bukan JSON'
  );
  cek(
    'Password TIDAK tersimpan di file backup',
    !backupJson.toString('utf8').includes(PASSWORD)
  );

  // --- 2. Hapus data lokal (simulasi HP reset), lalu impor kembali ---
  await page.evaluate(() => {
    localStorage.removeItem('amanah_token');
  });
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#login-id', email);
  await page.type('#login-pwd', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#dashboard-view:not(.hidden)', { timeout: 15000 });

  const inputBerkas = await page.$('#backup-import-file');
  await inputBerkas.uploadFile(FILE_BACKUP);
  await page.type('#backup-import-password', PASSWORD);
  await page.click('#btn-backup-import');
  try {
    await page.waitForFunction(
      () => {
        const el = document.getElementById('backup-status');
        return el && (el.className.includes('success') || el.className.includes('error'));
      },
      { timeout: 20000 }
    );
  } catch (err) {
    const diag = await page.evaluate(() => {
      const el = document.getElementById('backup-status');
      return {
        status: el ? el.textContent : '(tidak ada #backup-status)',
        kelas: el ? el.className : '',
        tombolAda: !!document.getElementById('btn-backup-import'),
        tombolDisabled: document.getElementById('btn-backup-import')?.disabled ?? null,
        berkasTerpilih: document.getElementById('backup-import-file')?.files?.length ?? null
      };
    });
    console.log('DIAGNOSA impor:', JSON.stringify(diag));
    console.log('GALAT KONSOL:', galatKonsol.slice(-5).join(' | ') || 'tidak ada');
    throw err;
  }
  const statusImpor = await page.$eval('#backup-status', (el) => el.textContent);
  cek('Impor memulihkan data dari file backup', /Impor selesai/.test(statusImpor), statusImpor);

  // --- 3. Impor dengan password salah ---
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('#dashboard-view:not(.hidden)', { timeout: 15000 });
  const input2 = await page.$('#backup-import-file');
  await input2.uploadFile(FILE_BACKUP);
  await page.type('#backup-import-password', 'password-salah');
  await page.click('#btn-backup-import');
  await page.waitForFunction(
    () => {
      const el = document.getElementById('backup-status');
      return el && el.className.includes('error');
    },
    { timeout: 20000 }
  );
  const statusSalah = await page.$eval('#backup-status', (el) => el.textContent);
  cek('Impor dengan password salah ditolak', /Gagal/.test(statusSalah), statusSalah);

  // --- 4. Impor file korup ---
  writeFileSync(FILE_KORUP, '{"ini": "bukan backup amanah"');
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('#dashboard-view:not(.hidden)', { timeout: 15000 });
  const input3 = await page.$('#backup-import-file');
  await input3.uploadFile(FILE_KORUP);
  await page.type('#backup-import-password', PASSWORD);
  await page.click('#btn-backup-import');
  await page.waitForFunction(
    () => {
      const el = document.getElementById('backup-status');
      return el && el.className.includes('error');
    },
    { timeout: 20000 }
  );
  const statusKorup = await page.$eval('#backup-status', (el) => el.textContent);
  cek('Impor file korup ditolak dengan pesan jelas', /Gagal/.test(statusKorup), statusKorup);

  // --- 5. Pengingat mengikuti waktu backup terakhir ---
  // Disetel langsung di localStorage supaya tidak bergantung pada jam mesin:
  // yang diuji adalah kalimat yang muncul, bukan aritmetika tanggal.
  const ujiPengingat = async (msLalu, pola, nama) => {
    await page.evaluate((ms) => {
      localStorage.setItem('amanah_backup_last_at', String(ms));
    }, Date.now() - msLalu);
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#backup-reminder', { timeout: 15000 });
    const teks = await page.$eval('#backup-reminder', (el) => el.textContent.trim());
    cek(nama, pola.test(teks), teks);
  };
  await ujiPengingat(3 * 3600 * 1000, /dibuat hari ini/i, 'Pengingat: backup hari ini dikenali');
  await ujiPengingat(3 * 86400000, /3 hari lalu/i, 'Pengingat: hitungan hari backup terakhir');
  await ujiPengingat(30 * 86400000, /lebih dari 7 hari/i, 'Pengingat: backup basi (>7 hari) diperingatkan');

  // --- 6. Tidak ada galat konsol tak terduga ---
  const galatNyata = galatKonsol.filter(
    (t) => !/status of 4\d\d/i.test(t) && !/Failed to load resource/i.test(t)
  );
  cek('Tidak ada galat konsol tak terduga', galatNyata.length === 0, galatNyata.join(' | '));
} finally {
  await browser.close();
  await srv.matikan();
}

console.log('\n' + hasil.join('\n'));
console.log(`\n${gagal === 0 ? 'SEMUA UJIAN LULUS' : gagal + ' UJIAN GAGAL'}`);
process.exit(gagal === 0 ? 0 : 1);
