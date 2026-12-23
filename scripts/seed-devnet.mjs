#!/usr/bin/env node
/**
 * Seed devnet untuk D1 LOKAL — satu akun admin, satu organisasi, satu unit,
 * satu keanggotaan OWNER, satu tahun ajaran tingkat unit.
 *
 * Penjagaan:
 *  - HANYA jalan dengan argumen "--local". Tanpa itu: galat + exit 1.
 *    Tidak ada jalur ke remote di berkas ini (tidak ada --remote sama sekali).
 *  - Semua INSERT memakai INSERT OR IGNORE, jadi menjalankan berkas ini
 *    berkali-kali tidak menambah baris.
 *  - role_id TIDAK di-hardcode: dibaca dari tabel `roles` saat runtime.
 *
 * Pemakaian:
 *   node scripts/seed-devnet.mjs --local
 *
 * Kata sandi admin diambil dari DEVNET_ADMIN_PASSWORD; bila kosong dipakai
 * nilai bawaan yang jelas-jelas bukan rahasia devnet.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATABASE_NAME = 'amanah-community-d1';
const WRANGLER = 'npx';

/* ------------------------------- penjagaan -------------------------------- */

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] !== '--local') {
  console.error(
    'GALAT: skrip ini hanya boleh dijalankan untuk database LOKAL.\n' +
      'Pakai: node scripts/seed-devnet.mjs --local'
  );
  process.exit(1);
}

/* ---------------------------- ID deterministik ---------------------------- */

const ID_USER = 'usr_devnet_admin';
const ID_ORG = 'org_devnet_01';
const ID_UNIT = 'unit_devnet_01';
const ID_MEMBERSHIP = 'mem_devnet_owner';
const ID_AY = 'ay_devnet_2026';

const EMAIL = 'admin@devnet.local';
const FULL_NAME = 'Admin Devnet';
const ORG_CODE = 'DEVNET';
const ORG_NAME = 'Devnet Amanah';
const UNIT_CODE = 'DEVNET';
const UNIT_NAME = 'Devnet Amanah';
const INSTITUTION_TYPE = 'TPQ';
const AY_CODE = '2026-2027';
const AY_STARTS = '2026-07-01';
const AY_ENDS = '2027-06-30';

const PASSWORD = process.env.DEVNET_ADMIN_PASSWORD || 'devnet-only-not-secret';

/* ------------------------------- hashing ---------------------------------- */
/* Tiruan PERSIS src/core/crypto.js:18-46: PBKDF2-HMAC-SHA256, 600.000 iterasi,
   salt 16 byte acak, kunci turunan 256 bit, salt dan hash di-hex. */

async function hashPassword(plainPassword) {
  const enc = new TextEncoder();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(plainPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveBits', 'deriveKey']
  );

  const iterations = 600000;
  const derivedKey = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  const saltHex = Array.from(salt, (b) => b.toString(16).padStart(2, '0')).join('');
  const hashHex = Array.from(new Uint8Array(derivedKey), (b) => b.toString(16).padStart(2, '0')).join('');

  return `pbkdf2_sha256$${iterations}$${saltHex}$${hashHex}`;
}

/* ------------------------------ akses wrangler ---------------------------- */

function d1(command, { json = false } = {}) {
  const argv = [WRANGLER, 'wrangler', 'd1', 'execute', DATABASE_NAME, '--local', '--command', command, '-y'];
  if (json) argv.push('--json');
  return execFileSync(argv[0], argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * wrangler mencetak pemberitahuan "Unable to find and open the program
 * executable..." ke STDOUT, bukan STDERR (terbukti: stderr 0 byte, stdout
 * berisi baris itu lalu JSON). Jadi baris non-JSON di depan dibuang, dan
 * JSON.parse TIDAK PERNAH diganti nilai cadangan: kalau tetap gagal, pemanggil
 * berhenti dengan exit 1.
 */
function parseJsonPayload(raw, { requireRows = false } = {}) {
  const start = raw.search(/[[{]/);
  if (start === -1) {
    throw new Error('keluaran wrangler tidak memuat JSON sama sekali');
  }
  const parsed = JSON.parse(raw.slice(start));
  if (requireRows) {
    const rows = parsed?.[0]?.results;
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('kueri diharapkan mengembalikan baris, tetapi hasilnya kosong');
    }
  }
  return parsed;
}

function out(line) {
  process.stdout.write(line + '\n');
}

function q(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  out('== Seed devnet (LOKAL) ==');
  out(`skrip     : scripts/seed-devnet.mjs --local`);
  out(`database  : ${DATABASE_NAME} (local)`);

  let roleId;
  try {
    const raw = d1("SELECT id FROM roles WHERE code = 'OWNER'", { json: true });
    const parsed = parseJsonPayload(raw, { requireRows: true });
    roleId = parsed?.[0]?.results?.[0]?.id || null;
  } catch (err) {
    console.error('GALAT: gagal membaca tabel roles lokal.');
    console.error(String(err.stderr || err.message).slice(0, 500));
    process.exit(1);
  }

  if (!roleId) {
    console.error("GALAT: peran dengan code = 'OWNER' tidak ditemukan di tabel roles. Berhenti.");
    process.exit(1);
  }
  out(`role OWNER: ${roleId} (dibaca dari tabel roles)`);

  const passwordHash = await hashPassword(PASSWORD);
  out(`hash      : PBKDF2-HMAC-SHA256 600000 iterasi, salt 16 byte, kunci 256 bit (format pbkdf2_sha256$...)`);

  const sql = [
    '-- Seed devnet, idempoten (INSERT OR IGNORE).',
    'INSERT OR IGNORE INTO users (id, email, phone, password_hash, full_name, is_active)',
    `  VALUES (${q(ID_USER)}, ${q(EMAIL)}, NULL, ${q(passwordHash)}, ${q(FULL_NAME)}, 1);`,
    '',
    'INSERT OR IGNORE INTO organizations (id, code, name, legal_type, description, created_by_user_id, is_active)',
    `  VALUES (${q(ID_ORG)}, ${q(ORG_CODE)}, ${q(ORG_NAME)}, NULL, NULL, ${q(ID_USER)}, 1);`,
    '',
    'INSERT OR IGNORE INTO organization_units (id, organization_id, code, name, institution_type, parent_unit_id, is_active)',
    `  VALUES (${q(ID_UNIT)}, ${q(ID_ORG)}, ${q(UNIT_CODE)}, ${q(UNIT_NAME)}, ${q(INSTITUTION_TYPE)}, NULL, 1);`,
    '',
    'INSERT OR IGNORE INTO memberships (id, user_id, unit_id, role_id, status, organization_id)',
    `  VALUES (${q(ID_MEMBERSHIP)}, ${q(ID_USER)}, ${q(ID_UNIT)}, ${q(roleId)}, 'ACTIVE', ${q(ID_ORG)});`,
    '',
    'INSERT OR IGNORE INTO academic_years (id, organization_id, unit_id, code, name, starts_on, ends_on, is_active)',
    `  VALUES (${q(ID_AY)}, ${q(ID_ORG)}, ${q(ID_UNIT)}, ${q(AY_CODE)}, ${q(AY_CODE)}, ${q(AY_STARTS)}, ${q(AY_ENDS)}, 1);`,
    ''
  ].join('\n');

  const tmpFile = join(tmpdir(), `seed-devnet-${process.pid}-${Date.now()}.sql`);
  try {
    writeFileSync(tmpFile, sql, 'utf8');
    const argv = [WRANGLER, 'wrangler', 'd1', 'execute', DATABASE_NAME, '--local', `--file=${tmpFile}`, '-y'];
    const result = execFileSync(argv[0], argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    out('insert    : berhasil (semua INSERT OR IGNORE)');
    const tail = result.trim().split('\n').slice(-2).join(' | ');
    if (tail) out(`wrangler  : ${tail.slice(0, 200)}`);
  } catch (err) {
    console.error('GALAT: wrangler d1 execute gagal.');
    console.error(String(err.stderr || err.message).slice(0, 1500));
    process.exit(1);
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {
      /* berkas sementara mungkin sudah hilang */
    }
  }

  out('');
  out('== jumlah baris ==');
  const tables = ['users', 'organizations', 'organization_units', 'memberships', 'academic_years'];
  const counts = {};
  for (const table of tables) {
    const raw = d1(`SELECT COUNT(*) AS n FROM ${table}`, { json: true });
    const n = parseJsonPayload(raw)?.[0]?.results?.[0]?.n ?? null;
    counts[table] = n;
    out(`${table.padEnd(20)} ${n}`);
  }

  out('');
  out(`devnet admin: ${ID_USER} / ${EMAIL} / unit ${ID_UNIT} / organisasi ${ID_ORG}`);
  out('CATATAN: skrip ini tidak pernah menyentuh platform_staff dan tidak menyisipkan PLATFORM_OWNER.');
}

main().catch((err) => {
  console.error('GALAT tak terduga:', err?.message || err);
  process.exit(1);
});
