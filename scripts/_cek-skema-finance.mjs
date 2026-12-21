// Skrip sementara: memeriksa tabel finance/inventory yang benar-benar ada
// setelah semua migrasi dijalankan pada database memori.
import { createTestDatabase } from '../src/core/db.js';

const db = createTestDatabase();
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
  .all().results.map((r) => r.name);

const cols = (n) => db.prepare(`PRAGMA table_info(${n})`).all().results.map((c) => c.name);

const wanted = [
  'finance_accounts',
  'finance_categories',
  'finance_transactions',
  'finance_audit_events',
  'finance_settings',
  'inventory_items',
  'inventory_movements',
  'finance_periods',
  'inventory_stocktakes',
  'inventory_stocktake_lines'
];

for (const name of wanted) {
  console.log(`${name}: ${tables.includes(name) ? cols(name).join(',') : '*** TIDAK ADA ***'}`);
}

const mig = db.prepare("SELECT file_name FROM schema_migrations ORDER BY file_name").all().results
  .map((r) => r.file_name);
console.log('MIGRATIONS:', mig.join(', '));

const perms = db.prepare("SELECT code FROM permissions WHERE code LIKE 'finance:%' OR code LIKE 'inventory:%' ORDER BY code")
  .all().results.map((r) => r.code);
console.log('PERMISSIONS:', perms.join(', '));
