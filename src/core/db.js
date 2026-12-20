import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Adapter pembungkus SQLite yang menyediakan API menyerupai Cloudflare D1
 * untuk lingkungan pengujian dan Workers lokal.
 */
export class D1DatabaseAdapter {
  constructor(filePath = ':memory:') {
    this.db = new DatabaseSync(filePath);
    // SQLite-only: D1 tidak pernah menolak tulisan karena kunci berkas, tetapi
    // berkas .sqlite lokal dipakai bersama server dev dan uji/E2E yang membuka
    // file yang sama untuk memberi peran. Tanpa busy_timeout, tulisan yang
    // bertabrakan langsung gagal dengan "database is locked" — dan karena galat
    // ini dilempar sebagai 500, satu permintaan biasa bisa tampak seperti bug
    // aplikasi. 3 detik cukup: transaksi di sini hanya milidetik.
    if (filePath !== ':memory:') this.db.exec('PRAGMA busy_timeout = 3000');
  }

  exec(sql) {
    this.db.exec(sql);
  }

  /**
   * Jalankan beberapa pernyataan dalam SATU transaksi, meniru `env.DB.batch()`
   * milik Cloudflare D1. Dipakai supaya operasi majemuk (mis. unit + keanggotaan
   * awal) tidak meninggalkan data separuh jadi bila salah satu gagal.
   */
  batch(statements = []) {
    const results = [];
    this.db.exec('BEGIN');
    try {
      for (const statement of statements) {
        results.push(statement.run());
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Transaksi sudah batal dengan sendirinya; galat asli yang dilaporkan.
      }
      throw err;
    }
    return results;
  }

  /**
   * Siapkan pernyataan SQL.
   * Parameter boleh ikut di sini: db.prepare(sql, [a, b]).first()
   * atau menyusul lewat .bind(a, b).
   */
  prepare(query, params = []) {
    const stmt = this.db.prepare(query);
    return new D1PreparedStatement(stmt, params);
  }

  close() {
    this.db.close();
  }
}

class D1PreparedStatement {
  constructor(stmt, params = []) {
    this.stmt = stmt;
    this.params = params;
  }

  bind(...values) {
    return new D1PreparedStatement(this.stmt, values);
  }

  first(col) {
    const row = this.stmt.get(...this.params);
    if (!row) return null;
    if (col) return row[col];
    return row;
  }

  all() {
    const results = this.stmt.all(...this.params);
    return {
      results,
      success: true,
      meta: { changes: 0 }
    };
  }

  run() {
    const info = this.stmt.run(...this.params);
    return {
      success: true,
      meta: {
        changes: info.changes,
        last_row_id: Number(info.lastInsertRowid)
      }
    };
  }
}

/**
 * Jalankan semua migrasi SQL di folder migrations/ (urut nama file), idempotent.
 */
export function applyMigrations(adapter, migrationsDir) {
  const dir = migrationsDir || join(__dirname, '../../migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    execTolerant(adapter, readFileSync(join(dir, file), 'utf8'));
    // Dicatat setelah sukses supaya panel Pemeliharaan bisa melaporkan
    // migrasi mana yang benar-benar sudah terpasang di database ini.
    try {
      adapter
        .prepare('INSERT OR IGNORE INTO schema_migrations (file_name) VALUES (?)')
        .bind(file)
        .run();
    } catch {
      // Migrasi 0006 belum jalan (tabel belum ada): catat pada eksekusi berikutnya.
    }
  }
  return files;
}

/**
 * Jalankan skrip SQL pernyataan demi pernyataan.
 *
 * SQLite tidak mengenal `ADD COLUMN IF NOT EXISTS`, jadi migrasi yang menambah
 * kolom akan gagal saat dijalankan ulang. Galat "duplicate column name" diabaikan
 * karena artinya kolom sudah ada (migrasi memang idempotent).
 */
function execTolerant(adapter, sql) {
  try {
    adapter.exec(sql);
    return;
  } catch (err) {
    if (!/duplicate column name/i.test(err.message || '')) throw err;
  }

  // Ada kolom duplikat: jalankan ulang pernyataan satu per satu.
  for (const statement of splitStatements(sql)) {
    try {
      adapter.exec(statement);
    } catch (err) {
      if (!/duplicate column name/i.test(err.message || '')) throw err;
    }
  }
}

/** Pecah skrip SQL pada titik koma di luar string dan komentar. */
function splitStatements(sql) {
  const out = [];
  let current = '';
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += next;
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '-' && next === '-') {
      current += ch + next;
      i++;
      inLineComment = true;
      continue;
    }
    if (ch === '/' && next === '*') {
      current += ch + next;
      i++;
      inBlockComment = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ';') {
      if (current.trim()) out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/**
 * Helper untuk inisialisasi database memori yang sudah di-migrate
 */
export function createTestDatabase() {
  const adapter = new D1DatabaseAdapter(':memory:');
  applyMigrations(adapter);
  return adapter;
}
