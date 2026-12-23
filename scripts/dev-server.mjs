#!/usr/bin/env node
/**
 * Dev server lokal tanpa wrangler:
 * - Menyajikan aset statis dari public/
 * - Menjalankan workers/index.js dengan database SQLite lokal (.local/dev.sqlite)
 * Jalankan: node scripts/dev-server.mjs [--port 8787]
 */
import { createServer } from 'node:http';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname, isAbsolute, resolve, relative, sep } from 'node:path';
import worker from '../workers/index.js';
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PUBLIC_DIR = join(ROOT, 'public');
const DB_DIR = join(ROOT, '.local');

/**
 * Tentukan berkas database dari `AMANAH_DB_FILE` (opsional).
 *
 * Dipakai supaya uji E2E bisa memakai database sekali pakai tanpa mengotori
 * `.local/dev.sqlite` milik pengembang. Sengaja DIBATASI pada direktori
 * `.local/` di dalam proyek: berkas di luar sana tidak ikut dihapus oleh
 * pembersihan uji, dan server dev tidak boleh menulis database ke sembarang
 * tempat di mesin.
 *
 * Path relatif dihitung dari akar proyek, jadi `AMANAH_DB_FILE=.local/uji.sqlite`
 * dan path absolut di dalam `.local/` sama-sama sah.
 */
function resolveDbFile(raw) {
  const fallback = join(DB_DIR, 'dev.sqlite');
  if (!raw) return fallback;

  const candidate = isAbsolute(raw) ? resolve(raw) : resolve(ROOT, raw);
  const rel = relative(DB_DIR, candidate);
  // relative() memberi '' bila sama persis dan diawali '..' bila keluar folder.
  if (rel === '' || rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) {
    console.error(
      `AMANAH_DB_FILE harus berada di dalam ${DB_DIR}\n` +
      `Diterima: ${candidate}`
    );
    process.exit(2);
  }
  return candidate;
}

const DB_FILE = resolveDbFile(process.env.AMANAH_DB_FILE);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function parseArgs(argv) {
  const args = { port: 8787 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) args.port = Number(argv[i + 1]);
  }
  return args;
}

async function ensureDatabase() {
  if (!existsSync(DB_DIR)) await mkdir(DB_DIR, { recursive: true });
  // Folder induk berkas database dibuat juga, karena `AMANAH_DB_FILE` boleh
  // menunjuk subfolder di dalam `.local/` (mis. `.local/uji-1234/dev.sqlite`).
  const dbDir = dirname(DB_FILE);
  if (!existsSync(dbDir)) await mkdir(dbDir, { recursive: true });
  const db = new D1DatabaseAdapter(DB_FILE);
  // Terapkan SEMUA migrasi berurutan (idempotent: IF NOT EXISTS / INSERT OR IGNORE),
  // supaya tabel baru seperti platform_notifications ikut terpasang di DB lokal.
  const files = applyMigrations(db);
  console.log(`Migrasi terpasang: ${files.length} file -> ${DB_FILE}`);
  return db;
}

async function serveStatic(pathname) {
  const clean = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(PUBLIC_DIR, clean);
  if (clean === '/' || clean === '.') filePath = join(PUBLIC_DIR, 'index.html');

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, 'index.html');
    const body = await readFile(filePath);
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' }
    });
  } catch {
    // Fallback SPA
    try {
      const body = await readFile(join(PUBLIC_DIR, 'index.html'));
      return new Response(body, { status: 200, headers: { 'Content-Type': MIME['.html'] } });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  }
}

/**
 * Baca secret lokal dari .local/dev.vars (format KEY=VALUE, diabaikan Git).
 * Kunci VAPID sengaja tidak ditulis di kode maupun database: hanya dari sini
 * (lokal) atau `wrangler secret` (produksi).
 */
async function loadDevVars(filePath) {
  const vars = {};
  if (!existsSync(filePath)) return vars;
  const text = await readFile(filePath, 'utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) vars[key] = value;
  }
  return vars;
}

const { port } = parseArgs(process.argv.slice(2));
const db = await ensureDatabase();
const devVars = await loadDevVars(join(DB_DIR, 'dev.vars'));
if (devVars.VAPID_PUBLIC_KEY && devVars.VAPID_PRIVATE_KEY) {
  console.log('VAPID: terkonfigurasi dari .local/dev.vars');
} else {
  console.log('VAPID: BELUM terkonfigurasi (push dilewati, notifikasi tetap tersimpan)');
}
const env = { DB: db, ENVIRONMENT: 'development', SESSION_TTL_DAYS: '30', LOGIN_MAX_ATTEMPTS: '5', LOGIN_WINDOW_MINUTES: '15', ...devVars };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);

  const request = new Request(url.toString(), {
    method: req.method,
    headers: Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]),
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)
  });

  let response;
  try {
    response = url.pathname.startsWith('/api/')
      ? await worker.fetch(request, env)
      : await serveStatic(url.pathname);
  } catch (err) {
    response = new Response(JSON.stringify({ success: false, error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Amanah Community dev server: http://127.0.0.1:${port}`);
  console.log(`Database lokal: ${DB_FILE}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
