/**
 * Verifikasi migrasi 0013 (backup pindah ke ORG_OWNER, ADR 0002 Fase 4).
 *
 * Memeriksa, tanpa menyentuh database sungguhan:
 *   A. sesudah 0001..0012, peran unit OWNER memang memegang ketiga izin backup
 *      (kondisi "sebelum 0013" — kalau tidak, uji ini tidak membuktikan apa pun)
 *   B. sesudah 0013, hanya `ORG_OWNER` yang memegang ketiganya
 *   C. izin lain milik peran unit OWNER TIDAK ikut tercabut
 *   D. baris `permissions` tetap ada (izin tidak dihapus, hanya pemegangnya)
 *   E. migrasi aman dijalankan dua kali
 *   F. PRAGMA foreign_key_check kosong
 *   G. database kosong → semua migrasi termasuk 0013 jalan tanpa galat
 *
 * Jalankan: node scripts/verify-0013.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(__dirname, '../migrations');
const BERKAS_0013 = '0013_backup_scope_organization.sql';

let gagal = 0;
function cek(label, kondisi, detail = '') {
  const tanda = kondisi ? 'OK  ' : 'GAGAL';
  if (!kondisi) gagal++;
  console.log(`  [${tanda}] ${label}${detail ? ' — ' + detail : ''}`);
}

const all = (db, sql, ...p) => {
  const r = db.prepare(sql).bind(...p).all();
  return r.results ?? r;
};

const IZIN_BACKUP = [
  'organization:backup:export',
  'organization:backup:import',
  'organization:backup:merge'
];

/** Kode peran yang memegang izin backup pada satu database. */
function pemegangBackup(db) {
  return all(
    db,
    `SELECT DISTINCT r.code AS code
       FROM role_permissions rp
       JOIN roles r ON r.id = rp.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE p.code LIKE 'organization:backup:%'
      ORDER BY r.code`
  ).map((r) => r.code);
}

/** Terapkan semua migrasi sebelum 0013 (kondisi "sebelum 0013"). */
async function migrasiSampai0012(db) {
  const berkas = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .filter((f) => f < '0013')
    .sort();
  for (const f of berkas) {
    await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  return berkas;
}

async function main() {
  console.log('verify-0013: cakupan izin backup organisasi (ADR 0002 Fase 4)');

  /* ---------------------------------------------------------- A */
  console.log('\nA. Kondisi sebelum 0013 (0001..0012)');
  const dbAwal = new D1DatabaseAdapter(':memory:');
  const dipakai = await migrasiSampai0012(dbAwal);
  cek('0012 ikut dijalankan sebagai prasyarat', dipakai.some((f) => f.startsWith('0012')), `${dipakai.length} berkas`);
  const sebelum = pemegangBackup(dbAwal);
  cek(
    'peran unit OWNER memegang ketiga izin backup sebelum 0013 (prasyarat uji)',
    sebelum.includes('OWNER'),
    sebelum.join(', ') || 'kosong'
  );
  const perIzinSebelum = new Map();
  for (const kode of IZIN_BACKUP) {
    const peran = all(
      dbAwal,
      `SELECT r.code AS code FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE p.code = ? ORDER BY r.code`,
      kode
    ).map((r) => r.code);
    perIzinSebelum.set(kode, peran);
    cek(`${kode} dipegang OWNER sebelum 0013`, peran.includes('OWNER'), peran.join(', ') || 'kosong');
  }

  /* ---------------------------------------------------------- B */
  console.log('\nB. Sesudah 0013 pada database yang sama (upgrade)');
  await dbAwal.exec(readFileSync(join(MIGRATIONS, BERKAS_0013), 'utf8'));
  const sesudah = pemegangBackup(dbAwal);
  cek(
    'hanya ORG_OWNER yang memegang izin backup',
    sesudah.length === 1 && sesudah[0] === 'ORG_OWNER',
    sesudah.join(', ') || 'kosong'
  );
  cek('peran unit OWNER kehilangan izin backup', !sesudah.includes('OWNER'));
  for (const kode of IZIN_BACKUP) {
    const peran = all(
      dbAwal,
      `SELECT r.code AS code FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE p.code = ? ORDER BY r.code`,
      kode
    ).map((r) => r.code);
    cek(`${kode} kini hanya ORG_OWNER`, peran.length === 1 && peran[0] === 'ORG_OWNER', peran.join(', ') || 'kosong');
  }

  /* ---------------------------------------------------------- C */
  console.log('\nC. Izin lain peran unit OWNER tidak ikut tercabut');
  const izinOwner = all(
    dbAwal,
    `SELECT p.code AS code FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = 'role_unit_owner' ORDER BY p.code`
  ).map((r) => r.code);
  const diharapkanHilang = new Set([...IZIN_BACKUP, 'organization:notify']);
  const tersisaSalah = izinOwner.filter((c) => diharapkanHilang.has(c));
  cek('tidak ada izin backup/notify yang tersisa di OWNER', tersisaSalah.length === 0, tersisaSalah.join(', '));
  cek(
    'OWNER masih memegang izin lain',
    izinOwner.length > 0,
    `${izinOwner.length} izin: ${izinOwner.slice(0, 6).join(', ')}${izinOwner.length > 6 ? ', …' : ''}`
  );
  cek('unit:edit tetap milik OWNER', izinOwner.includes('unit:edit'));

  /* ---------------------------------------------------------- D */
  console.log('\nD. Baris `permissions` tidak dihapus');
  const kodeIzin = all(dbAwal, 'SELECT code FROM permissions').map((r) => r.code);
  for (const kode of IZIN_BACKUP) {
    cek(`${kode} masih terdaftar di permissions`, kodeIzin.includes(kode));
  }

  /* ---------------------------------------------------------- E */
  console.log('\nE. Idempotensi: 0013 dijalankan dua kali');
  const sql0013 = readFileSync(join(MIGRATIONS, BERKAS_0013), 'utf8');
  await dbAwal.exec(sql0013);
  const ketiga = pemegangBackup(dbAwal);
  cek('hasil kedua sama dengan yang pertama', ketiga.join(',') === sesudah.join(','), ketiga.join(', '));
  const jumlahRp = all(dbAwal, `SELECT COUNT(*) AS n FROM role_permissions`)[0].n;
  await dbAwal.exec(sql0013);
  const jumlahRp2 = all(dbAwal, `SELECT COUNT(*) AS n FROM role_permissions`)[0].n;
  cek('jumlah role_permissions tidak berubah pada eksekusi ketiga', jumlahRp === jumlahRp2, `${jumlahRp} vs ${jumlahRp2}`);

  /* ---------------------------------------------------------- F */
  console.log('\nF. Integritas foreign key');
  const fk = all(dbAwal, 'PRAGMA foreign_key_check');
  cek('foreign_key_check kosong', fk.length === 0, `${fk.length} pelanggaran`);

  /* ---------------------------------------------------------- G */
  console.log('\nG. Database kosong → semua migrasi termasuk 0013');
  const dbBaru = new D1DatabaseAdapter(':memory:');
  let galatBaru = null;
  try {
    await applyMigrations(dbBaru, MIGRATIONS);
  } catch (err) {
    galatBaru = err;
  }
  cek('applyMigrations selesai tanpa galat', !galatBaru, galatBaru ? galatBaru.message : '');
  if (!galatBaru) {
    const akhir = pemegangBackup(dbBaru);
    cek('database baru: hanya ORG_OWNER', akhir.length === 1 && akhir[0] === 'ORG_OWNER', akhir.join(', '));
    const yatim = all(
      dbBaru,
      `SELECT rp.role_id AS r, rp.permission_id AS p FROM role_permissions rp
        LEFT JOIN roles r ON r.id = rp.role_id
        LEFT JOIN permissions p ON p.id = rp.permission_id
       WHERE r.id IS NULL OR p.id IS NULL`
    );
    cek('tidak ada role_permissions yatim', yatim.length === 0, `${yatim.length}`);
  }

  console.log(`\n${gagal === 0 ? 'SEMUA CEK LULUS' : gagal + ' CEK GAGAL'}`);
  process.exit(gagal === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('verify-0013 gagal menjalankan diri:', err);
  process.exit(1);
});
