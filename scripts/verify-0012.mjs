/**
 * Verifikasi migrasi 0012 (mencabut `organization:notify` dari peran unit).
 *
 * Memeriksa, tanpa menyentuh database sungguhan:
 *   A. sesudah 0001..0011, izin `organization:notify` memang dipegang peran unit
 *      (kondisi "sebelum 0012" — kalau tidak, uji ini tidak membuktikan apa pun)
 *   B. sesudah 0012, hanya `ORG_OWNER` yang memegangnya
 *   C. `role_permissions` untuk izin lain TIDAK ikut tercabut (hanya satu baris
 *      yang hilang per peran)
 *   D. migrasi aman dijalankan dua kali (applyMigrations mengulang semua file)
 *   E. PRAGMA foreign_key_check kosong
 *   F. database kosong → 0012 jalan tanpa galat
 *
 * Jalankan: node scripts/verify-0012.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(__dirname, '../migrations');

let gagal = 0;
function cek(label, kondisi, detail = '') {
  const tanda = kondisi ? 'OK  ' : 'GAGAL';
  if (!kondisi) gagal++;
  console.log(`  [${tanda}] ${label}${detail ? ' — ' + detail : ''}`);
}

const one = (db, sql, ...p) => db.prepare(sql).bind(...p).first();
const all = (db, sql, ...p) => {
  const r = db.prepare(sql).bind(...p).all();
  return r.results ?? r;
};

// `roles.code` peran unit adalah 'OWNER'/'KETUA' (peran organisasi bermarka
// ORG_). ID-nya `role_unit_owner`/`role_unit_leader`.
const PERAN_UNIT = ['OWNER', 'KETUA'];
const ID_PERAN_UNIT = ['role_unit_owner', 'role_unit_leader'];

function pemegangNotify(db) {
  return all(
    db,
    `SELECT r.code AS code
       FROM role_permissions rp
       JOIN roles r ON r.id = rp.role_id
      WHERE rp.permission_id = 'p_org_notify'
      ORDER BY r.code`
  ).map((r) => r.code);
}

/** Terapkan semua migrasi kecuali 0012 (kondisi "sebelum 0012"). */
async function migrasiSampai0011(db) {
  const berkas = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .filter((f) => f < '0012')
    .sort();
  for (const f of berkas) {
    const sql = readFileSync(join(MIGRATIONS, f), 'utf8');
    await db.exec(sql);
  }
}

async function main() {
  console.log('verify-0012: cakupan izin organization:notify');

  /* ---------------------------------------------------------- A */
  console.log('\nA. Kondisi sebelum 0012 (0001..0011)');
  const dbAwal = new D1DatabaseAdapter(':memory:');
  await migrasiSampai0011(dbAwal);
  const sebelum = pemegangNotify(dbAwal);
  cek(
    'peran unit memegang organization:notify sebelum 0012 (prasyarat uji)',
    PERAN_UNIT.every((k) => sebelum.includes(k)),
    sebelum.join(', ') || 'kosong'
  );

  /* ---------------------------------------------------------- B */
  console.log('\nB. Sesudah 0012 pada database yang sama (upgrade)');
  await dbAwal.exec(readFileSync(join(MIGRATIONS, '0012_organization_notify_scope.sql'), 'utf8'));
  const sesudah = pemegangNotify(dbAwal);
  cek('hanya ORG_OWNER yang memegang organization:notify', sesudah.length === 1 && sesudah[0] === 'ORG_OWNER', sesudah.join(', ') || 'kosong');
  cek('peran unit OWNER kehilangan izinnya', !sesudah.includes('OWNER'));
  cek('peran unit KETUA kehilangan izinnya', !sesudah.includes('KETUA'));

  /* ---------------------------------------------------------- C */
  console.log('\nC. Izin lain tidak ikut tercabut');
  const peranList = ID_PERAN_UNIT;
  for (const roleId of peranList) {
    const izin = all(
      dbAwal,
      `SELECT p.code AS code FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
        WHERE rp.role_id = ? ORDER BY p.code`,
      roleId
    ).map((r) => r.code);
    cek(
      `${roleId} masih memegang izin lain`,
      izin.length > 0 && !izin.includes('organization:notify'),
      `${izin.length} izin`
    );
  }

  /* ---------------------------------------------------------- D */
  console.log('\nD. Idempotensi: 0012 dijalankan dua kali');
  const salinanSql = readFileSync(join(MIGRATIONS, '0012_organization_notify_scope.sql'), 'utf8');
  await dbAwal.exec(salinanSql);
  const ketiga = pemegangNotify(dbAwal);
  cek('hasil kedua sama dengan yang pertama', ketiga.join(',') === sesudah.join(','), ketiga.join(', '));

  /* ---------------------------------------------------------- E */
  console.log('\nE. Integritas foreign key');
  const fk = all(dbAwal, 'PRAGMA foreign_key_check');
  cek('foreign_key_check kosong', fk.length === 0, `${fk.length} pelanggaran`);

  /* ---------------------------------------------------------- F */
  console.log('\nF. Database kosong → semua migrasi termasuk 0012');
  const dbBaru = new D1DatabaseAdapter(':memory:');
  let galatBaru = null;
  try {
    await applyMigrations(dbBaru, MIGRATIONS);
  } catch (err) {
    galatBaru = err;
  }
  cek('applyMigrations selesai tanpa galat', !galatBaru, galatBaru ? galatBaru.message : '');
  if (!galatBaru) {
    const akhir = pemegangNotify(dbBaru);
    cek('database baru: hanya ORG_OWNER', akhir.length === 1 && akhir[0] === 'ORG_OWNER', akhir.join(', '));
    const organisasiTanpaOwner = all(
      dbBaru,
      `SELECT o.id AS id FROM organizations o
        WHERE NOT EXISTS (
          SELECT 1 FROM organization_memberships om
           WHERE om.organization_id = o.id AND om.status = 'ACTIVE'
        )`
    );
    cek('tidak ada organisasi tanpa pengelola', organisasiTanpaOwner.length === 0, `${organisasiTanpaOwner.length}`);
  }

  console.log(`\n${gagal === 0 ? 'SEMUA CEK LULUS' : gagal + ' CEK GAGAL'}`);
  process.exit(gagal === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('verify-0012 gagal menjalankan diri:', err);
  process.exit(1);
});
