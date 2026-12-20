/**
 * Probe lanjutan: URUTAN AMAN rebuild `roles` dengan FK aktif.
 *
 * Dua kandidat:
 *   (A) PRAGMA foreign_keys = OFF di luar transaksi, tukar tabel, lalu ON lagi.
 *   (B) rename roles -> roles__old, buat roles baru, salin, lalu REBUILD ketiga
 *       tabel anak (role_permissions, memberships, unit_invitations) supaya
 *       menunjuk ke tabel `roles` yang baru, baru DROP roles__old.
 *
 * Setiap urutan diperiksa dengan PRAGMA foreign_key_check + integrity_check
 * dan dibandingkan jumlah barisnya. Hanya database di memori.
 */
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const NEW_ROLES = `
CREATE TABLE roles__baru (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('PLATFORM', 'UNIT', 'ORGANIZATION')),
  description TEXT
);`;

function seed(db) {
  db.exec(`
    INSERT INTO users (id, email, password_hash, full_name)
      VALUES ('usr_1','a@b.id','x','Satu'), ('usr_2','c@d.id','x','Dua');
    INSERT INTO organizations (id, code, name, created_by_user_id)
      VALUES ('org_1','O1','Organisasi','usr_1');
    INSERT INTO organization_units (id, organization_id, code, name, institution_type)
      VALUES ('unt_1','org_1','U1','Unit','MASJID');
    INSERT INTO memberships (id, user_id, unit_id, role_id, organization_id)
      VALUES ('mem_1','usr_1','unt_1','role_unit_owner','org_1'),
             ('mem_2','usr_2','unt_1','role_unit_member','org_1');
    INSERT INTO unit_invitations (id, unit_id, organization_id, role_id, email_normalized, token_hash, expires_at)
      VALUES ('inv_1','unt_1','org_1','role_unit_member','x@y.id','h1','2027-01-01T00:00:00.000Z');
  `);
}

const snapshot = (db) => ({
  roles: db.prepare('SELECT COUNT(*) AS n FROM roles').first().n,
  role_permissions: db.prepare('SELECT COUNT(*) AS n FROM role_permissions').first().n,
  memberships: db.prepare('SELECT COUNT(*) AS n FROM memberships').first().n,
  unit_invitations: db.prepare('SELECT COUNT(*) AS n FROM unit_invitations').first().n
});

const cek = (db, label) => {
  const fk = db.prepare('PRAGMA foreign_key_check').all();
  const ok = db.prepare('PRAGMA integrity_check').first();
  const rows = fk.results || fk;
  console.log(`${label} foreign_key_check: ${JSON.stringify(rows)}`);
  console.log(`${label} integrity_check: ${JSON.stringify(ok)}`);
  return rows.length === 0;
};

/* ============================================================ (A) FK OFF */
console.log('\n########## (A) PRAGMA foreign_keys = OFF ##########');
{
  const db = new D1DatabaseAdapter(':memory:');
  applyMigrations(db);
  seed(db);
  const before = snapshot(db);
  console.log('sebelum:', JSON.stringify(before));

  try {
    db.exec('PRAGMA foreign_keys = OFF');
    console.log('pragma setelah OFF:', JSON.stringify(db.prepare('PRAGMA foreign_keys').first()));
    db.exec(NEW_ROLES);
    db.exec('INSERT INTO roles__baru (id, code, name, scope, description) SELECT id, code, name, scope, description FROM roles;');
    db.exec('DROP TABLE roles');
    db.exec('ALTER TABLE roles__baru RENAME TO roles');
    db.exec('PRAGMA foreign_keys = ON');
    console.log('urutan (A) -> OK');
  } catch (e) {
    console.log('urutan (A) -> GAGAL:', e.message);
    try { db.exec('PRAGMA foreign_keys = ON'); } catch {}
  }
  console.log('sesudah:', JSON.stringify(snapshot(db)));
  cek(db, 'A>');
  console.log('pragma akhir:', JSON.stringify(db.prepare('PRAGMA foreign_keys').first()));
  const orgOwner = (() => {
    try {
      db.prepare("INSERT INTO roles (id, code, name, scope) VALUES ('role_org_owner','ORG_OWNER','Pengelola Organisasi','ORGANIZATION')").run();
      return 'scope ORGANIZATION diterima';
    } catch (e) { return 'GAGAL: ' + e.message; }
  })();
  console.log('uji seed ORG_OWNER:', orgOwner);
  console.log('FK memberships masih menunjuk roles?', JSON.stringify(
    db.prepare("SELECT m.name child, f.\"table\" parent FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type='table' AND m.name IN ('memberships','role_permissions','unit_invitations')").all()
  ));
}

/* ============================== (A2) apakah FK OFF berfungsi dalam transaksi */
console.log('\n########## (A2) FK OFF DI DALAM transaksi ##########');
{
  const db = new D1DatabaseAdapter(':memory:');
  applyMigrations(db);
  try {
    db.exec('BEGIN');
    db.exec('PRAGMA foreign_keys = OFF');
    console.log('pragma di dalam transaksi:', JSON.stringify(db.prepare('PRAGMA foreign_keys').first()));
    db.exec(NEW_ROLES);
    db.exec('INSERT INTO roles__baru (id, code, name, scope, description) SELECT id, code, name, scope, description FROM roles;');
    db.exec('DROP TABLE roles');
    db.exec('ALTER TABLE roles__baru RENAME TO roles');
    db.exec('COMMIT');
    console.log('urutan (A2) -> OK');
  } catch (e) {
    console.log('urutan (A2) -> GAGAL:', e.message);
    try { db.exec('ROLLBACK'); } catch {}
  }
  console.log('roles rows:', db.prepare('SELECT COUNT(*) AS n FROM roles').first().n);
}

/* ================================ (B) REBUILD roles + ketiga tabel anak */
console.log('\n########## (B) rename + rebuild tabel anak ##########');
{
  const db = new D1DatabaseAdapter(':memory:');
  applyMigrations(db);
  seed(db);
  const before = snapshot(db);
  console.log('sebelum:', JSON.stringify(before));

  const steps = [
    ['rename roles -> roles__old', 'ALTER TABLE roles RENAME TO roles__old'],
    ['buat roles baru', NEW_ROLES.replace('roles__baru', 'roles')],
    ['salin isi roles',
      'INSERT INTO roles (id, code, name, scope, description) SELECT id, code, name, scope, description FROM roles__old'],
    ['rebuild role_permissions',
      `CREATE TABLE role_permissions__baru (
         role_id TEXT NOT NULL, permission_id TEXT NOT NULL,
         PRIMARY KEY (role_id, permission_id),
         FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
         FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE);
       INSERT INTO role_permissions__baru (role_id, permission_id) SELECT role_id, permission_id FROM role_permissions;
       DROP TABLE role_permissions;
       ALTER TABLE role_permissions__baru RENAME TO role_permissions;`],
    ['rebuild memberships',
      `CREATE TABLE memberships__baru (
         id TEXT PRIMARY KEY, user_id TEXT NOT NULL, unit_id TEXT NOT NULL, role_id TEXT NOT NULL,
         status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INVITED','SUSPENDED','RESIGNED')),
         created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
         updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
         organization_id TEXT,
         FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
         FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
         FOREIGN KEY (role_id) REFERENCES roles(id),
         UNIQUE (user_id, unit_id, role_id));
       INSERT INTO memberships__baru (id,user_id,unit_id,role_id,status,created_at,updated_at,organization_id)
         SELECT id,user_id,unit_id,role_id,status,created_at,updated_at,organization_id FROM memberships;
       DROP TABLE memberships;
       ALTER TABLE memberships__baru RENAME TO memberships;`],
    ['rebuild unit_invitations',
      `CREATE TABLE unit_invitations__baru (
         id TEXT PRIMARY KEY, unit_id TEXT NOT NULL, organization_id TEXT, role_id TEXT NOT NULL,
         email_normalized TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
         status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REVOKED','EXPIRED')),
         invited_by_user_id TEXT, accepted_by_user_id TEXT,
         expires_at TEXT NOT NULL, accepted_at TEXT, revoked_at TEXT,
         created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
         updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
         FOREIGN KEY (unit_id) REFERENCES organization_units(id) ON DELETE CASCADE,
         FOREIGN KEY (role_id) REFERENCES roles(id),
         FOREIGN KEY (invited_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
         FOREIGN KEY (accepted_by_user_id) REFERENCES users(id) ON DELETE SET NULL);
       INSERT INTO unit_invitations__baru (id,unit_id,organization_id,role_id,email_normalized,token_hash,status,invited_by_user_id,accepted_by_user_id,expires_at,accepted_at,revoked_at,created_at,updated_at)
         SELECT id,unit_id,organization_id,role_id,email_normalized,token_hash,status,invited_by_user_id,accepted_by_user_id,expires_at,accepted_at,revoked_at,created_at,updated_at FROM unit_invitations;
       DROP TABLE unit_invitations;
       ALTER TABLE unit_invitations__baru RENAME TO unit_invitations;`],
    ['drop roles__old', 'DROP TABLE roles__old']
  ];

  for (const [label, sql] of steps) {
    try { db.exec(sql); console.log(`  ${label} -> OK`); }
    catch (e) { console.log(`  ${label} -> GAGAL: ${e.message}`); }
  }

  console.log('sesudah:', JSON.stringify(snapshot(db)));
  cek(db, 'B>');
  try {
    db.prepare("INSERT INTO roles (id, code, name, scope) VALUES ('role_org_owner','ORG_OWNER','Pengelola Organisasi','ORGANIZATION')").run();
    console.log('uji seed ORG_OWNER: diterima');
    db.prepare("INSERT INTO roles (id, code, name, scope) VALUES ('role_x','X','X','NGAWUR')").run();
    console.log('uji scope tidak sah: DITERIMA (salah!)');
  } catch (e) { console.log('uji scope:', e.message); }
  console.log('index & trigger roles hilang? cek sqlite_master:', JSON.stringify(
    db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='roles'").all()
  ));
}
