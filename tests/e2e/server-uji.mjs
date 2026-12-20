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
 * Catatan: server dev memakai satu berkas DB (.local/dev.sqlite), jadi uji E2E
 * harus dijalankan berurutan, bukan paralel. Lihat jalankan-semua.mjs.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const DIR_NAVEGADOR = '/opt/hefesto/navegador';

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
 * @param {{ timeout?: number, pollMs?: number, port?: number }} [opts]
 * @returns {Promise<{ baseUrl: string, port: number|null, menyalakanSendiri: boolean, matikan: () => Promise<void> }>}
 */
export async function siapkanServer(baseUrl, opts = {}) {
  if (baseUrl) {
    const url = baseUrl.replace(/\/$/, '');
    return {
      baseUrl: url,
      port: Number(new URL(url).port) || null,
      menyalakanSendiri: false,
      matikan: async () => {},
      shutdown: async () => {}
    };
  }

  const timeout = opts.timeout ?? 30000;
  const pollMs = opts.pollMs ?? 150;
  const port = opts.port ?? (await portBebas());

  const anak = spawn(process.execPath, [join(ROOT, 'scripts', 'dev-server.mjs'), '--port', String(port)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test' }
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
    if (mati) return;
    await new Promise((resolve) => {
      const jaga = setTimeout(() => {
        try { anak.kill('SIGKILL'); } catch { /* sudah mati */ }
        resolve();
      }, 2000);
      anak.once('exit', () => { clearTimeout(jaga); resolve(); });
      try { anak.kill('SIGTERM'); } catch { clearTimeout(jaga); resolve(); }
    });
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
