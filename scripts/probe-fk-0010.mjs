/**
 * Probe FK untuk Migrasi 0010 — bukti, bukan simpulan.
 *
 * Menjawab tiga pertanyaan Langkah 0 dengan output mentah:
 *   1. Apakah CREATE TABLE baru ber-FK menolak baris di tabel LAIN (memberships)?
 *   2. Apakah DROP TABLE roles gagal saat FK aktif dan masih dirujuk
 *      role_permissions / memberships? Bagaimana kalau rujukannya dikosongkan?
 *   3. Kenapa rebuild platform_staff (0004/0007) berhasil: tanpa FK masuk,
 *      atau karena urutan khusus?
 *
 * Hanya database di memori. Tidak menyentuh migrations/ maupun data proyek.
 * Jalankan: node scripts/probe-fk-0010.mjs
 */
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const line = (t) => console.log(`\n=== ${t} ===`);
const show = (label, fn) => {
  try {
    const r = fn();
    console.log(`${label} -> OK${r === undefined ? '' : ' ' + JSON.stringify(r)}`);
    return true;
  } catch (e) {
    console.log(`${label} -> GAGAL: ${e.message}`);
    return false;
  }
};
const count = (db, sql) => JSON.stringify(db.prepare(sql).first());

const db = new D1DatabaseAdapter(':memory:');
applyMigrations(db);

line('KONTEKS AWAL');
console.log('PRAGMA foreign_keys:', JSON.stringify(db.prepare('PRAGMA foreign_keys').first()));
console.log('sqlite_version:', JSON.stringify(db.prepare('SELECT sqlite_version() AS v').first()));

db.exec(`
  INSERT INTO users (id, email, password_hash, full_name)
    VALUES ('usr_1', 'satu@contoh.id', 'x', 'Pengguna Satu'),
           ('usr_2', 'dua@contoh.id', 'x', 'Pengguna Dua');
  INSERT INTO organizations (id, code, name, created_by_user_id)
    VALUES ('org_1', 'ORG1', 'Organisasi Satu', 'usr_1');
  INSERT INTO organization_units (id, organization_id, code, name, institution_type)
    VALUES ('unt_1', 'org_1', 'U1', 'Unit Satu', 'MASJID'),
           ('unt_2', 'org_1', 'U2', 'Unit Dua', 'MUSHOLA');
  INSERT INTO memberships (id, user_id, unit_id, role_id, status)
    VALUES ('mem_1', 'usr_1', 'unt_1', 'role_unit_owner', 'ACTIVE');
`);

/* ------------------------------------------------ PERTANYAAN 0: siapa merujuk roles */
line('0. TABEL YANG MERUJUK roles (parent)');
const refs = db
  .prepare(
    `SELECT m.name AS child, f."from" AS col, f."table" AS parent, f.on_delete
       FROM sqlite_master m
       JOIN pragma_foreign_key_list(m.name) f
      WHERE m.type = 'table' AND f."table" = 'roles'
      ORDER BY m.name`
  )
  .all();
console.log(JSON.stringify(refs.results || refs, null, 1));

/* ------------------------------------------------ PERTANYAAN 1: tabel LAIN */
line('1a. SEBELUM organization_memberships dibuat');
show('INSERT memberships (baru)', () =>
  db.prepare("INSERT INTO memberships (id, user_id, unit_id, role_id) VALUES ('mem_2','usr_2','unt_1','role_unit_member')").run()
);
show('UPDATE memberships.status', () =>
  db.prepare("UPDATE memberships SET status = 'SUSPENDED' WHERE id = 'mem_1'").run()
);
show('INSERT memberships + role_id hantu (kontrol FK ke roles) ', () =>
  db.prepare("INSERT INTO memberships (id, user_id, unit_id, role_id) VALUES ('mem_x','usr_2','unt_1','role_hantu')").run()
);

line('1b. BUAT organization_memberships (FK ke organizations/users/roles)');
show('CREATE TABLE organization_memberships', () =>
  db.exec(`
    CREATE TABLE IF NOT EXISTS organization_memberships (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      role_id         TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED')),
      created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (role_id) REFERENCES roles(id),
      UNIQUE (user_id, organization_id, role_id)
    );
  `)
);

line('1c. SESUDAH organization_memberships ada — memberships dipakai lagi');
show('INSERT memberships (baru)', () =>
  db.prepare("INSERT INTO memberships (id, user_id, unit_id, role_id) VALUES ('mem_3','usr_2','unt_2','role_unit_member')").run()
);
show('UPDATE memberships.status', () =>
  db.prepare("UPDATE memberships SET status = 'ACTIVE' WHERE id = 'mem_1'").run()
);
show('UPDATE memberships.role_id ke role valid', () =>
  db.prepare("UPDATE memberships SET role_id = 'role_unit_treasurer' WHERE id = 'mem_3'").run()
);
show('DELETE memberships', () => db.prepare("DELETE FROM memberships WHERE id = 'mem_2'").run());
console.log('jumlah memberships:', count(db, 'SELECT COUNT(*) AS n FROM memberships'));

/* ------------------------------------------------ PERTANYAAN 2: DROP roles */
line('2a. DROP TABLE roles saat FK AKTIF, rujukan masih berisi');
show('DROP TABLE roles', () => db.exec('DROP TABLE roles'));
console.log('roles ada?', count(db, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='roles'"));
console.log('role_permissions:', count(db, 'SELECT COUNT(*) AS n FROM role_permissions'));
console.log('memberships:', count(db, 'SELECT COUNT(*) AS n FROM memberships'));

line('2b. role_permissions dikosongkan (CASCADE-nya hilang), memberships masih berisi');
show('DELETE role_permissions', () => db.prepare('DELETE FROM role_permissions').run());
show('DROP TABLE roles', () => db.exec('DROP TABLE roles'));

line('2c. SEMUA tabel anak dikosongkan dulu (memberships juga)');
show('DELETE memberships', () => db.prepare('DELETE FROM memberships').run());
show('DELETE organization_memberships', () => db.prepare('DELETE FROM organization_memberships').run());
show('DROP TABLE roles', () => db.exec('DROP TABLE roles'));
console.log('roles ada?', count(db, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='roles'"));
console.log('role_permissions sisa:', count(db, 'SELECT COUNT(*) AS n FROM role_permissions'));

line('2d. PRAGMA defer_foreign_keys di dalam transaksi (bisakah defisit ditutup?)');
const db2 = new D1DatabaseAdapter(':memory:');
applyMigrations(db2);
db2.exec(`
  INSERT INTO users (id, email, password_hash, full_name) VALUES ('usr_1','a@b.id','x','Satu');
  INSERT INTO organizations (id, code, name, created_by_user_id) VALUES ('org_1','O1','O','usr_1');
  INSERT INTO organization_units (id, organization_id, code, name, institution_type) VALUES ('unt_1','org_1','U1','U','MASJID');
  INSERT INTO memberships (id, user_id, unit_id, role_id) VALUES ('mem_1','usr_1','unt_1','role_unit_owner');
`);
try {
  db2.exec('BEGIN');
  db2.exec('PRAGMA defer_foreign_keys = ON');
  db2.exec('DELETE FROM roles');
  db2.exec('COMMIT');
  console.log('COMMIT -> OK (defisit FK lolos)');
} catch (e) {
  console.log('COMMIT -> GAGAL:', e.message);
  try { db2.exec('ROLLBACK'); } catch {}
}
console.log('roles rows:', count(db2, 'SELECT COUNT(*) AS n FROM roles'));
console.log('memberships rows:', count(db2, 'SELECT COUNT(*) AS n FROM memberships'));

/* ------------------------------------------------ PERTANYAAN 3: platform_staff */
line('3a. Apakah ada tabel yang MERUJUK platform_staff?');
const refsStaff = db2
  .prepare(
    `SELECT m.name AS child, f."from" AS col
       FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
      WHERE m.type='table' AND f."table" = 'platform_staff'`
  )
  .all();
console.log(JSON.stringify(refsStaff.results || refsStaff));

line('3b. DROP TABLE platform_staff saat FK AKTIF (isinya ada)');
console.log('isi:', count(db2, 'SELECT COUNT(*) AS n FROM platform_staff'));
show('DROP TABLE platform_staff', () => db2.exec('DROP TABLE platform_staff'));

line('3c. Kontrol: beri platform_staff SATU FK masuk, lalu DROP lagi');
db2.exec(`
  CREATE TABLE IF NOT EXISTS platform_staff (
    user_id TEXT PRIMARY KEY,
    role_code TEXT NOT NULL,
    granted_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  INSERT INTO platform_staff (user_id, role_code) VALUES ('usr_1','PLATFORM_OWNER');
  CREATE TABLE buatan_anak (
    id TEXT PRIMARY KEY,
    staff_user_id TEXT NOT NULL,
    FOREIGN KEY (staff_user_id) REFERENCES platform_staff(user_id)
  );
  INSERT INTO buatan_anak (id, staff_user_id) VALUES ('a1','usr_1');
`);
show('DROP TABLE platform_staff (ada FK masuk)', () => db2.exec('DROP TABLE platform_staff'));
show('DROP TABLE buatan_anak dulu', () => db2.exec('DROP TABLE buatan_anak'));
show('DROP TABLE platform_staff (FK masuk hilang)', () => db2.exec('DROP TABLE platform_staff'));

/* ------------------------------------------------ PERTANYAAN 4: ALTER RENAME */
line('4. ALTER TABLE roles RENAME: apakah referensi FK anak ikut berubah?');
const db3 = new D1DatabaseAdapter(':memory:');
applyMigrations(db3);
show('ALTER TABLE roles RENAME TO roles__old', () => db3.exec('ALTER TABLE roles RENAME TO roles__old'));
const refsAfter = db3
  .prepare(
    `SELECT m.name AS child, f."table" AS parent FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
      WHERE m.type='table' AND m.name IN ('role_permissions','memberships')`
  )
  .all();
console.log('FK anak setelah rename:', JSON.stringify(refsAfter.results || refsAfter));
