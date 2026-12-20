/**
 * Verifikasi migrasi 0010 (pendekatan B).
 *
 * Memeriksa, tanpa menyentuh database sungguhan:
 *   A. migrasi jalan dari database kosong
 *   B. migrasi jalan sebagai UPGRADE dari database berisi data, dan jumlah
 *      baris roles / role_permissions / memberships / unit_invitations /
 *      organization_memberships identik sebelum dan sesudah
 *   C. PRAGMA foreign_key_check kosong
 *   D. `roles.scope` menerima 'ORGANIZATION' dan menolak nilai lain
 *   E. daftar organisasi yang TIDAK mendapat ORG_OWNER
 *   F. migrasi aman dijalankan dua kali (applyMigrations mengulang semua file)
 *   G. perilaku otorisasi tidak berubah: izin peran unit tetap sama
 *
 * Jalankan: node scripts/verify-0010.mjs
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

function hitungTabel(db, daftar) {
  const out = {};
  for (const t of daftar) {
    try {
      const row = one(db, `SELECT COUNT(*) AS n FROM ${t}`);
      out[t] = row ? row.n : null;
    } catch {
      out[t] = null; // tabel belum ada pada kondisi "sebelum 0010"
    }
  }
  return out;
}

const TABEL_TERKAIT = [
  'roles',
  'role_permissions',
  'memberships',
  'unit_invitations',
  'organization_memberships'
];

/** Terapkan 0001..0009 saja (kondisi "sebelum 0010"). */
function migrasiSampai0009(db) {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (f >= '0010') continue;
    db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
    try {
      db.prepare('INSERT OR IGNORE INTO schema_migrations (file_name) VALUES (?)').bind(f).run();
    } catch {
      /* tabel schema_migrations belum ada */
    }
  }
  return files.filter((f) => f < '0010');
}

/* ------------------------------------------------ data contoh untuk upgrade */

function isiDataContoh(db) {
  db.exec(`
    INSERT INTO users (id, email, password_hash, full_name, is_active) VALUES
      ('usr_aktif',    'aktif@contoh.id',    'x', 'Pengurus Aktif',   1),
      ('usr_nonaktif', 'nonaktif@contoh.id', 'x', 'Pengurus Nonaktif', 0),
      ('usr_anggota',  'anggota@contoh.id',  'x', 'Anggota Biasa',    1);

    INSERT INTO organizations (id, code, name, created_by_user_id, is_active) VALUES
      ('org_sehat',    'SEHAT',    'Yayasan Sehat',    'usr_aktif',    1),
      ('org_pendiri_nonaktif', 'PNON', 'Yayasan Pendiri Nonaktif', 'usr_nonaktif', 1),
      ('org_nonaktif', 'NONORG',   'Yayasan Nonaktif', 'usr_aktif',    0);

    INSERT INTO organization_units (id, organization_id, code, name, institution_type) VALUES
      ('unt_a', 'org_sehat', 'A', 'Masjid Al-A', 'MASJID'),
      ('unt_b', 'org_sehat', 'B', 'TPQ B',       'TPQ');

    INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id) VALUES
      ('mem_1', 'usr_aktif',    'unt_a', 'role_unit_owner',    'ACTIVE', 'org_sehat'),
      ('mem_2', 'usr_anggota',  'unt_a', 'role_unit_member',   'ACTIVE', 'org_sehat'),
      ('mem_3', 'usr_nonaktif', 'unt_b', 'role_unit_treasurer','ACTIVE', 'org_sehat');

    INSERT INTO unit_invitations
      (id, unit_id, organization_id, role_id, email_normalized, token_hash,
       status, invited_by_user_id, expires_at)
    VALUES
      ('inv_1', 'unt_a', 'org_sehat', 'role_unit_member', 'baru@contoh.id', 'hash_1',
       'PENDING', 'usr_aktif', '2030-01-01T00:00:00.000Z'),
      ('inv_2', 'unt_b', 'org_sehat', 'role_unit_guardian', 'wali@contoh.id', 'hash_2',
       'ACCEPTED', 'usr_aktif', '2030-01-01T00:00:00.000Z');
  `);
}

/* ============================================================ A. database kosong */

console.log('\n=== A. Migrasi dari database KOSONG ===');
{
  const db = new D1DatabaseAdapter(':memory:');
  const files = applyMigrations(db);
  cek('0010 termasuk yang dijalankan', files.includes('0010_organization_memberships.sql'));
  const s = hitungTabel(db, TABEL_TERKAIT);
  console.log('  baris:', JSON.stringify(s));
  cek('roles terisi 15 (14 lama + ORG_OWNER)', s.roles === 15, String(s.roles));
  cek('role_permissions terisi', s.role_permissions > 0, String(s.role_permissions));
  cek('tabel organization_memberships ada', s.organization_memberships === 0);
  const fk = all(db, 'PRAGMA foreign_key_check');
  cek('foreign_key_check kosong', fk.length === 0, JSON.stringify(fk));

  // D. CHECK scope (butuh satu user + organisasi yang sah karena FK aktif)
  db.exec(`INSERT INTO users (id, email, password_hash, full_name)
           VALUES ('usr_u','u@contoh.id','x','Uji');
           INSERT INTO organizations (id, code, name, created_by_user_id)
           VALUES ('o1','O1','O','usr_u');`);
  cek('scope ORGANIZATION diterima',
    (() => { try { db.exec(`INSERT INTO roles (id,code,name,scope) VALUES ('r_x','X','X','ORGANIZATION')`); return true; } catch { return false; } })());
  cek('scope ngawur ditolak CHECK',
    (() => { try { db.exec(`INSERT INTO roles (id,code,name,scope) VALUES ('r_y','Y','Y','NGARUR')`); return false; } catch (e) { return /CHECK constraint failed/.test(e.message); } })());

  // ORG_TREASURER / ORG_AUDITOR tidak boleh ada
  const lain = all(db, "SELECT code FROM roles WHERE code LIKE 'ORG_%'").map((r) => r.code);
  cek('hanya ORG_OWNER yang di-seed', lain.length === 1 && lain[0] === 'ORG_OWNER', lain.join(','));

  // G. izin peran unit tidak berubah
  const izinUnit = all(db,
    `SELECT r.code AS peran, COUNT(rp.permission_id) AS n
     FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
     WHERE r.scope = 'UNIT' GROUP BY r.code ORDER BY r.code`);
  console.log('  izin peran unit:', izinUnit.map((r) => `${r.peran}=${r.n}`).join(' '));

  // FK organization_memberships benar-benar menunjuk roles (bukan roles__old)
  const fkOrg = all(db, `SELECT "table" AS p, "from" AS c FROM pragma_foreign_key_list('organization_memberships')`);
  cek('organization_memberships.role_id -> roles',
    fkOrg.some((r) => r.c === 'role_id' && r.p === 'roles'),
    fkOrg.map((r) => `${r.c}->${r.p}`).join(', '));
  cek('tabel roles__old_0010 sudah hilang',
    all(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='roles__old_0010'").length === 0);

  const integ = one(db, 'PRAGMA integrity_check');
  cek('integrity_check ok', (integ.integrity_check || Object.values(integ)[0]) === 'ok');
  db.close();
}

/* =================================== B. upgrade dari database berisi data */

console.log('\n=== B. Migrasi sebagai UPGRADE dari database BERISI DATA ===');
{
  const db = new D1DatabaseAdapter(':memory:');
  const sampai = migrasiSampai0009(db);
  isiDataContoh(db);

  const sebelum = hitungTabel(db, TABEL_TERKAIT);
  const izinSebelum = all(db,
    `SELECT r.code AS peran, COUNT(rp.permission_id) AS n
     FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
     GROUP BY r.code ORDER BY r.code`);
  console.log(`  migrasi terpasang sebelum 0010: ${sampai.length} file`);
  console.log('  baris SEBELUM:', JSON.stringify(sebelum));

  // Jalankan HANYA 0010, seperti applyMigrations.
  db.exec(readFileSync(join(MIGRATIONS, '0010_organization_memberships.sql'), 'utf8'));

  const sesudah = hitungTabel(db, TABEL_TERKAIT);
  console.log('  baris SESUDAH:', JSON.stringify(sesudah));

  // E. organisasi tanpa ORG_OWNER
  const tanpaOwner = all(db,
    `SELECT o.id, o.code, o.name,
            CASE WHEN o.is_active = 0 THEN 'organisasi nonaktif'
                 WHEN u.id IS NULL THEN 'pendiri tidak ditemukan'
                 WHEN u.is_active = 0 THEN 'pendiri nonaktif'
                 ELSE 'lain' END AS alasan
     FROM organizations o
     LEFT JOIN users u ON u.id = o.created_by_user_id
     WHERE NOT EXISTS (
       SELECT 1 FROM organization_memberships om
       WHERE om.organization_id = o.id AND om.role_id = 'role_org_owner'
     )
     ORDER BY o.code`);

  const owner = all(db,
    `SELECT om.organization_id, om.user_id, om.role_id, om.status
     FROM organization_memberships om ORDER BY om.organization_id`);
  console.log('  organization_memberships:', JSON.stringify(owner));

  // Cek hitungan baris: roles bertambah tepat 1 (ORG_OWNER), sisanya sama
  const selisih = {};
  for (const t of ['role_permissions', 'memberships', 'unit_invitations']) {
    selisih[t] = sesudah[t] - sebelum[t];
  }
  cek('roles bertambah tepat 1 (seed ORG_OWNER)', sesudah.roles - sebelum.roles === 1,
    `${sebelum.roles} -> ${sesudah.roles}`);
  cek('role_permissions tidak ada baris hilang', selisih.role_permissions >= 0,
    `${sebelum.role_permissions} -> ${sesudah.role_permissions} (selisih ${selisih.role_permissions}, = izin ORG_OWNER)`);
  cek('memberships identik', selisih.memberships === 0,
    `${sebelum.memberships} -> ${sesudah.memberships}`);
  cek('unit_invitations identik', selisih.unit_invitations === 0,
    `${sebelum.unit_invitations} -> ${sesudah.unit_invitations}`);

  const fk = all(db, 'PRAGMA foreign_key_check');
  cek('foreign_key_check kosong', fk.length === 0, JSON.stringify(fk));

  // Isi kolom tidak berubah (bukan hanya jumlahnya)
  const memAsli = all(db, 'SELECT id, user_id, unit_id, role_id, status, organization_id FROM memberships ORDER BY id');
  const invAsli = all(db, 'SELECT id, token_hash, status, role_id FROM unit_invitations ORDER BY id');
  console.log('  memberships setelah rebuild:', JSON.stringify(memAsli));
  console.log('  unit_invitations setelah rebuild:', JSON.stringify(invAsli));
  const semuaUnit = memAsli.every((m) => m.organization_id === 'org_sehat');
  cek('memberships.organization_id terbawa utuh', semuaUnit);
  cek('unit_invitations.token_hash & status utuh',
    invAsli.length === 2 && invAsli[0].token_hash === 'hash_1' && invAsli[1].status === 'ACCEPTED');

  // G. izin peran tidak berubah setelah migrasi
  const izinSesudah = all(db,
    `SELECT r.code AS peran, COUNT(rp.permission_id) AS n
     FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
     WHERE r.code <> 'ORG_OWNER' GROUP BY r.code ORDER BY r.code`);
  const izinSebelumUnit = izinSebelum.filter((r) => r.peran !== 'ORG_OWNER');
  cek('izin semua peran lama tidak berubah',
    JSON.stringify(izinSebelumUnit) === JSON.stringify(izinSesudah),
    `${JSON.stringify(izinSebelumUnit)} vs ${JSON.stringify(izinSesudah)}`);

  cek('organization:notify TETAP dipegang peran unit (belum dipindah)',
    all(db, "SELECT role_id FROM role_permissions WHERE permission_id='p_org_notify' ORDER BY role_id")
      .map((r) => r.role_id).join(',') === 'role_org_owner,role_unit_leader,role_unit_owner',
    all(db, "SELECT role_id FROM role_permissions WHERE permission_id='p_org_notify' ORDER BY role_id")
      .map((r) => r.role_id).join(','));

  // Daftar organisasi tanpa ORG_OWNER — WAJIB dilaporkan
  console.log('\n  ORGANISASI TANPA ORG_OWNER:');
  if (!tanpaOwner.length) console.log('    (tidak ada — semua organisasi dapat ORG_OWNER)');
  for (const r of tanpaOwner) console.log(`    - ${r.code} | ${r.name} | alasan: ${r.alasan}`);
  cek('org_sehat mendapat ORG_OWNER dari pendirinya',
    owner.some((o) => o.organization_id === 'org_sehat' && o.user_id === 'usr_aktif' && o.status === 'ACTIVE'));
  cek('org_pendiri_nonaktif TIDAK mendapat ORG_OWNER',
    !owner.some((o) => o.organization_id === 'org_pendiri_nonaktif'));
  cek('org_nonaktif TIDAK mendapat ORG_OWNER',
    !owner.some((o) => o.organization_id === 'org_nonaktif'));
  cek('backfill TIDAK memakai OWNER unit tertua sebagai cadangan',
    !owner.some((o) => o.user_id === 'usr_nonaktif'));

  /* ---------------------------------------- F. jalankan ulang (idempotensi) */
  console.log('\n=== F. 0010 dijalankan DUA KALI (applyMigrations mengulang semua file) ===');
  let ulangOk = true;
  try {
    db.exec(readFileSync(join(MIGRATIONS, '0010_organization_memberships.sql'), 'utf8'));
  } catch (e) {
    ulangOk = false;
    console.log('  galat saat menjalankan ulang:', e.message);
  }
  cek('jalan kedua tidak melempar galat', ulangOk);
  const sesudah2 = hitungTabel(db, TABEL_TERKAIT);
  console.log('  baris setelah jalan kedua:', JSON.stringify(sesudah2));
  for (const t of ['memberships', 'unit_invitations', 'organization_memberships']) {
    cek(`${t} tidak berganda`, sesudah2[t] === sesudah[t], `${sesudah[t]} -> ${sesudah2[t]}`);
  }
  const fk2 = all(db, 'PRAGMA foreign_key_check');
  cek('foreign_key_check kosong setelah jalan kedua', fk2.length === 0, JSON.stringify(fk2));
  const fkOrg2 = all(db, `SELECT "table" AS p, "from" AS c FROM pragma_foreign_key_list('organization_memberships')`);
  cek('organization_memberships masih menunjuk roles',
    fkOrg2.some((r) => r.c === 'role_id' && r.p === 'roles'),
    fkOrg2.map((r) => `${r.c}->${r.p}`).join(', '));

  db.close();
}

/* -------------------------------- H. seluruh rangkaian lewat applyMigrations */

console.log('\n=== H. applyMigrations penuh (semua 10 file, dua kali) ===');
{
  const db = new D1DatabaseAdapter(':memory:');
  migrasiSampai0009(db);
  isiDataContoh(db);
  applyMigrations(db);
  const a = hitungTabel(db, TABEL_TERKAIT);
  applyMigrations(db);
  const b = hitungTabel(db, TABEL_TERKAIT);
  console.log('  setelah pass 1:', JSON.stringify(a));
  console.log('  setelah pass 2:', JSON.stringify(b));
  cek('dua pass menghasilkan hitungan sama', JSON.stringify(a) === JSON.stringify(b));

  // Organisasi yang dibuat SETELAH migrasi: backfill tidak menjangkaunya,
  // jadi ORG_OWNER-nya harus dibuat oleh kode pembuatan organisasi (Fase 2).
  db.exec(`
    INSERT INTO users (id, email, password_hash, full_name) VALUES ('usr_baru','baru@contoh.id','x','Pendiri Baru');
    INSERT INTO organizations (id, code, name, created_by_user_id) VALUES ('org_baru','BARU','Yayasan Baru','usr_baru');
  `);
  applyMigrations(db);
  const ownerBaru = all(db,
    "SELECT organization_id FROM organization_memberships WHERE organization_id='org_baru'");
  console.log('  ORG_OWNER untuk organisasi yang dibuat setelah migrasi:',
    ownerBaru.length ? 'ADA (backfill menjangkau)' : 'TIDAK ADA (perlu dibuat oleh kode, Fase 2)');
  cek('backfill tidak menggandakan ORG_OWNER organisasi lama',
    all(db, "SELECT COUNT(*) n FROM organization_memberships WHERE organization_id='org_sehat'")[0].n === 1);

  const fk = all(db, 'PRAGMA foreign_key_check');
  cek('foreign_key_check kosong', fk.length === 0, JSON.stringify(fk));
  db.close();
}

console.log(`\n=== HASIL: ${gagal === 0 ? 'SEMUA OK' : gagal + ' PEMERIKSAAN GAGAL'} ===`);
process.exit(gagal === 0 ? 0 : 1);
