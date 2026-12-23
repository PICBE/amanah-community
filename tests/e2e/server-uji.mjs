/* Helper bersama uji E2E: menyalakan scripts/dev-server.mjs sendiri.
 *
 * Masalah yang dipecahkan: dulu setiap uji E2E mengharuskan server dinyalakan
 * manual di terminal lain dengan port yang ditulis di kepala berkas
 * (8787/8788). Di lingkungan ini tiap perintah berjalan di sesi terpisah,
 * server latar itu mati sebelum uji jalan, dan uji gagal dengan
 * ERR_CONNECTION_REFUSED — artefak lingkungan, bukan bug aplikasi.
 *
 * Sekarang uji menyalakan servernya sendiri di port bebas, menunggu sampai
 * benar-benar menjawab GET /, dan selalu mematikannya lagi.
 *
 * Pakai:
 *   import { siapkanServer, cariChrome } from './server-uji.mjs';
 *   const srv = await siapkanServer(process.argv[2]);   // URL opsional
 *   try {
 *     // ... uji memakai srv.baseUrl ...
 *   } finally {
 *     await srv.matikan();                              // jangan tinggalkan proses
 *   }
 *
 * Aturan:
 *  - Tanpa argumen URL: server dinyalakan pada port bebas (bukan 8787/8788),
 *    dipilih dengan mendengarkan port 0 lalu ditutup lagi.
 *  - cariChrome() memakai env CHROME bila ada, kalau tidak mencari biner
 *    chromium Hefesto sendiri, jadi uji tidak perlu menyetel CHROME manual.
 *  - Dengan argumen URL: helper tidak menyalakan apa pun (menumpang server
 *    milik pemanggil) dan `matikan()` tidak melakukan apa-apa.
 *  - Bila server tidak siap dalam batas waktu: proses anak dimatikan dan
 *    dilempar Error('server uji tidak siap ...') berisi potongan stdout/stderr.
 *  - `matikan()` aman dipanggil berkali-kali; proses anak juga dibunuh lewat
 *    hook `exit` supaya uji yang gagal di tengah tidak meninggalkan server.
 *
 * Isolasi database (sejak P0):
 *  - Setiap pemanggilan tanpa DB yang ditentukan mendapat berkas disposable
 *    SENDIRI di `.local/uji/<nama>-<run-id>.sqlite`. Tidak ada uji yang
 *    menyentuh `.local/dev.sqlite` milik pengembang.
 *  - `run-id` dibuat sekali per proses (`DB_RUN_ID`), jadi semua subprocess
 *    dalam satu run memakai berkas yang sama dan unik terhadap run lain.
 *  - Kepemilikan eksplisit lewat `db.milik`:
 *      'proses' → dibuat proses ini, boleh (dan harus) dihapusnya sendiri;
 *      'runner' → DB bersama milik `jalankan-semua.mjs`, anak TIDAK PERNAH
 *                 menghapusnya, sehingga skrip berikutnya masih menemukan data.
 *  - `AMANAH_DB_FILE` yang diwariskan divalidasi `dbWarisan()`: wajib di dalam
 *    `.local/uji/`, wajib `.sqlite`, menolak `.local/dev.sqlite`, menolak path
 *    traversal dan jalur absolut di luar folder itu.
 *  - Daftar sidecar yang dibersihkan ada di satu tempat (`AKHIRAN_DB`):
 *    `''`, `-wal`, `-shm`, `-journal`.
 *  - `matikan()` menunggu proses anak benar-benar keluar, baru menghapus, dan
 *    hanya menghapus bila `db.milik === 'proses'`.
 *  - `siapkanServer(baseUrl)` dengan URL eksplisit kini DITOLAK, karena itu
 *    berarti menumpang server yang DB-nya tidak kita kendalikan. Setel
 *    `AMANAH_IZINKAN_SERVER_LUAR=1` hanya bila memang sadar risikonya.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const DIR_NAVEGADOR = '/opt/hefesto/navegador';
/** Satu-satunya direktori yang boleh berisi DB uji disposable. */
const DIR_UJI = join(ROOT, '.local', 'uji');
/** Berkas DB yang dipertahankan pengembang: tidak pernah dibuat/dibuka/dihapus. */
const DB_TERLARANG = join(ROOT, '.local', 'dev.sqlite');
/** Satu id per proses: semua subprocess run ini memakai DB yang sama. */
const DB_RUN_ID = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${process.pid}-${randomUUID().slice(0, 6)}`;

/**
 * Artefak sebuah DB SQLite. Satu daftar dipakai semua pihak yang membersihkan,
 * supaya tidak ada sidecar yang tertinggal (atau terhapus setengah).
 */
export const AKHIRAN_DB = ['', '-wal', '-shm', '-journal'];

/** Hapus satu DB beserta sidecarnya. Aman dipanggil berulang (`force`). */
export function hapusArtefakDb(file) {
  for (const akhiran of AKHIRAN_DB) {
    try { rmSync(file + akhiran, { force: true }); } catch { /* sudah tidak ada */ }
  }
}

/**
 * Buat jalur DB disposable yang unik untuk run ini.
 *
 * `milik: 'proses'` berarti berkas ini dibuat oleh proses ini, jadi proses ini
 * pula yang boleh menghapusnya. DB warisan dari runner bertanda `'runner'` dan
 * tidak pernah dibersihkan oleh anak (lihat `dbWarisan`).
 *
 * @param {string} [nama] label agar mudah dikenali saat diperiksa manual
 * @returns {{ file: string, relatif: string, milik: 'proses', bersihkan: () => void }}
 */
export function dbDisposable(nama = 'e2e') {
  const slug = String(nama).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'e2e';
  const file = join(DIR_UJI, `${slug}-${DB_RUN_ID}.sqlite`);
  mkdirSync(DIR_UJI, { recursive: true });
  return { file, relatif: relative(ROOT, file), milik: 'proses', bersihkan: () => hapusArtefakDb(file) };
}

/**
 * Validasi jalur DB yang diwariskan (dari runner atau `opts.env`).
 *
 * Hanya jalur di dalam `.local/uji/` yang diterima. Path traversal, jalur
 * absolut di luar folder itu, `.local/dev.sqlite` yang dipertahankan, dan nama
 * berkas yang bukan `.sqlite` semuanya ditolak — supaya tidak ada kode uji yang
 * bisa menghapus berkas sembarang hanya karena env-nya disetel.
 *
 * @param {string} raw jalur relatif (dari akar proyek) atau absolut
 * @returns {{ file: string, relatif: string, milik: 'runner', bersihkan: () => void }}
 */
export function dbWarisan(raw) {
  const tolak = (alasan) => {
    throw new Error(
      `AMANAH_DB_FILE ditolak (${alasan}). Hanya DB disposable di ${relative(ROOT, DIR_UJI)}${sep} ` +
      `yang boleh dipakai uji E2E; diterima: ${JSON.stringify(raw)}`
    );
  };
  if (typeof raw !== 'string' || raw.trim() === '') tolak('kosong atau bukan teks');
  if (raw.includes('\0')) tolak('mengandung byte NUL');
  if (raw === '.local/dev.sqlite' || raw === 'dev.sqlite') tolak('itu DB milik pengembang');
  if (raw.split(/[\\/]/).includes('..')) tolak('path traversal');

  const file = isAbsolute(raw) ? resolve(raw) : resolve(ROOT, raw);
  if (file === DB_TERLARANG) tolak('itu DB milik pengembang');
  if (!file.endsWith('.sqlite')) tolak('bukan berkas .sqlite');
  // `relative()` memberi '' bila sama persis dan diawali '..' bila keluar folder.
  const rel = relative(DIR_UJI, file);
  if (rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    tolak('di luar folder DB uji');
  }
  return { file, relatif: relative(ROOT, file), milik: 'runner', bersihkan: () => {} };
}

/** Satu port TCP yang bebas saat ini. */
export function portBebas() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Cari Chromium yang terpasang tanpa perlu menyetel CHROME.
 * Urutan: env CHROME, lalu biner chrome di dalam folder chromium Hefesto.
 */
export function cariChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME;
  const calon = [];
  try {
    for (const dir of readdirSync(DIR_NAVEGADOR)) {
      if (!dir.startsWith('chromium-')) continue;
      for (const plat of readdirSync(join(DIR_NAVEGADOR, dir))) {
        for (const bin of ['chrome', 'chrome-headless-shell']) {
          calon.push(join(DIR_NAVEGADOR, dir, plat, bin));
        }
      }
    }
  } catch { /* direktori navigator tidak ada: pakai env saja */ }
  const ada = calon.find((p) => existsSync(p));
  if (!ada) {
    console.error('Chromium tidak ditemukan. Setel CHROME=/path/ke/chrome');
    process.exit(2);
  }
  return ada;
}

/**
 * Nyalakan server dev sampai GET / menjawab 200.
 * @param {string} [baseUrl] URL server yang sudah jalan; kalau ada, tidak menyalakan apa pun.
 * @param {{ timeout?: number, pollMs?: number, port?: number, env?: Record<string,string> }} [opts]
 *   `env` ditambahkan di atas env proses untuk proses `dev-server.mjs`. Dipakai uji
 *   yang ingin database terpisah (`AMANAH_DB_FILE=.local/uji-xxx.sqlite`) tanpa
 *   menyentuh `.local/dev.sqlite`. Tanpa `env`, perilakunya sama seperti dulu.
 * @returns {Promise<{ baseUrl: string, port: number|null, menyalakanSendiri: boolean, matikan: () => Promise<void> }>}
 */
export async function siapkanServer(baseUrl, opts = {}) {
  if (baseUrl) {
    // Menumpang server milik orang lain berarti memakai DB yang tidak kita
    // kendalikan — persis yang dilarang pada P0. Jadi ditolak, kecuali
    // pemanggil menyatakan sadar lewat AMANAH_IZINKAN_SERVER_LUAR=1.
    if (process.env.AMANAH_IZINKAN_SERVER_LUAR !== '1') {
      throw new Error(
        `siapkanServer() menolak menumpang server luar (${baseUrl}): DB-nya tidak ` +
        'bisa diisolasi. Jalankan tanpa argumen URL, atau setel ' +
        'AMANAH_IZINKAN_SERVER_LUAR=1 bila memang disengaja.'
      );
    }
    const url = baseUrl.replace(/\/$/, '');
    return {
      baseUrl: url,
      port: Number(new URL(url).port) || null,
      dbFile: null,
      menyalakanSendiri: false,
      matikan: async () => {},
      shutdown: async () => {}
    };
  }

  const timeout = opts.timeout ?? 30000;
  const pollMs = opts.pollMs ?? 150;
  const port = opts.port ?? (await portBebas());

  // DB disposable: dipakai bila pemanggil tidak menentukan sendiri. Urutan:
  // opts.db (pemanggil sudah membuat & memiliki DB sendiri) → opts.env →
  // env proses yang diwariskan runner (divalidasi, tidak boleh dihapus anak) →
  // berkas baru khusus proses ini.
  const db = opts.db
    || (opts.env?.AMANAH_DB_FILE
      ? dbWarisan(opts.env.AMANAH_DB_FILE)
      : process.env.AMANAH_DB_FILE
        ? dbWarisan(process.env.AMANAH_DB_FILE)
        : dbDisposable(opts.nama || 'e2e'));

  const anak = spawn(process.execPath, [join(ROOT, 'scripts', 'dev-server.mjs'), '--port', String(port)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      AMANAH_DB_FILE: db.relatif,
      ...(opts.env || {})
    }
  });

  let out = '';
  let err = '';
  anak.stdout.on('data', (c) => { out += c.toString(); });
  anak.stderr.on('data', (c) => { err += c.toString(); });

  let mati = false;
  anak.on('exit', () => { mati = true; });

  const url = `http://127.0.0.1:${port}`;
  let sudahMati = false;

  async function matikan() {
    if (sudahMati) return;
    sudahMati = true;
    if (!mati) {
      await new Promise((resolve2) => {
        const jaga = setTimeout(() => {
          try { anak.kill('SIGKILL'); } catch { /* sudah mati */ }
          resolve2();
        }, 2000);
        anak.once('exit', () => { clearTimeout(jaga); resolve2(); });
        try { anak.kill('SIGTERM'); } catch { clearTimeout(jaga); resolve2(); }
      });
    }
    // Tunggu proses benar-benar selesai sebelum menyentuh berkas: kalau SQLite
    // masih menulis saat `rmSync` jalan, `-wal` bisa hilang di tengah flush.
    if (!mati) {
      await new Promise((resolve2) => {
        const jaga = setTimeout(resolve2, 2000);
        anak.once('exit', () => { clearTimeout(jaga); resolve2(); });
      });
    }
    // Hanya artefak milik proses ini yang dihapus, dan hanya bila server yang
    // membuatnya: `opts.db` diserahkan pemanggil, jadi pemanggil pula yang
    // membersihkannya (satu pemilik cleanup, tidak dobel). DB bersama milik
    // runner (dan `.local/dev.sqlite` milik pengembang) tidak pernah disentuh.
    if (db.milik === 'proses' && !opts.db) db.bersihkan();
  }

  process.once('exit', () => {
    if (!mati) { try { anak.kill('SIGKILL'); } catch { /* sudah mati */ } }
  });

  const mulai = Date.now();
  let siap = false;
  let galatTerakhir = '';
  while (Date.now() - mulai < timeout) {
    if (mati) break;
    try {
      const res = await fetch(url + '/', { signal: AbortSignal.timeout(1500) });
      if (res.ok) { siap = true; break; }
      galatTerakhir = `HTTP ${res.status}`;
    } catch (e) {
      galatTerakhir = e.message;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }

  if (!siap) {
    await matikan();
    const potongan = (t) => (t || '').trim().split('\n').slice(-8).join('\n');
    throw new Error(
      `server uji tidak siap dalam ${timeout}ms di ${url} ` +
      `(${galatTerakhir || 'tanpa jawaban'}, anak ${mati ? 'sudah mati' : 'masih hidup'})\n` +
      `--- stdout ---\n${potongan(out) || '(kosong)'}\n--- stderr ---\n${potongan(err) || '(kosong)'}`
    );
  }

  return {
    baseUrl: url,
    port,
    /** Jalur DB disposable milik run ini (relatif terhadap akar proyek). */
    dbFile: db.relatif,
    menyalakanSendiri: true,
    matikan,
    shutdown: matikan,
    /**
     * Keluaran server sejauh ini (`{ stdout, stderr }`).
     *
     * Berguna saat uji gagal: 500 di peramban hanya terlihat sebagai
     * "Failed to load resource", sedangkan penyebabnya (stack trace atau
     * `eventId`) hanya ada di log server. Tanpa ini satu-satunya jalan adalah
     * menyalakan server manual, yang tidak bertahan antar-perintah.
     */
    keluaran: () => ({ stdout: out, stderr: err })
  };
}

export default siapkanServer;
