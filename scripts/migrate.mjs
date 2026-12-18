#!/usr/bin/env node
/**
 * Menjalankan migrasi SQL ke database lokal pengembangan (.local/dev.sqlite).
 * Berguna sebelum menjalankan dev server atau untuk mengosongkan ulang DB lokal.
 *
 *   node scripts/migrate.mjs            -> terapkan migrasi (idempotent)
 *   node scripts/migrate.mjs --reset    -> hapus DB lokal lalu terapkan ulang
 */
import { readFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DB_DIR = join(ROOT, '.local');
const DB_FILE = join(DB_DIR, 'dev.sqlite');

const reset = process.argv.includes('--reset');

if (reset && existsSync(DB_FILE)) {
  await rm(DB_FILE);
  console.log('Database lokal dihapus:', DB_FILE);
}

if (!existsSync(DB_DIR)) await mkdir(DB_DIR, { recursive: true });

const db = new D1DatabaseAdapter(DB_FILE);

try {
  const files = applyMigrations(db);
  const roles = db.prepare('SELECT COUNT(*) AS n FROM roles').first('n');
  const perms = db.prepare('SELECT COUNT(*) AS n FROM permissions').first('n');
  const tables = db.prepare(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
  ).first('n');
  console.log('Migrasi diterapkan pada', DB_FILE, `(${files.length} file)`);
  console.log(`  tabel: ${tables} | roles: ${roles} | permissions: ${perms}`);
} finally {
  db.close();
}
