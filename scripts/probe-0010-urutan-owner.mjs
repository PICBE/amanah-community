/**
 * Probe urutan 0010 PERSIS seperti yang diperintahkan (pendekatan B),
 * untuk menemukan titik gagal SEBELUM menulis migrasi.
 *
 * Dugaan yang diuji: kalau organization_memberships dibuat di langkah 1
 * (FK ke roles), lalu roles di-RENAME di langkah 2, SQLite menulis ulang
 * FK anak menjadi `roles__old_0010`; pada langkah 6 DROP roles__old_0010,
 * organization_memberships jadi menunjuk tabel yang hilang.
 *
 * Hanya database di memori.
 */
import { D1DatabaseAdapter, applyMigrations } from '../src/core/db.js';

const db = new D1DatabaseAdapter(':memory:');
applyMigrations(db);
db.exec(`
  INSERT INTO users (id, email, password_hash, full_name) VALUES ('usr_1','a@b.id','x','Satu');
  INSERT INTO organizations (id, code, name, created_by_user_id) VALUES ('org_1','O1','O','usr_1');
  INSERT INTO organization_units (id, organization_id, code, name, institution_type) VALUES ('unt_1','org_1','U1','U','MASJID');
  INSERT INTO memberships (id, user_id, unit_id, role_id) VALUES ('mem_1','usr_1','unt_1','role_unit_owner');
`);

const fkOf = (t) => {
  const r = db.prepare(`SELECT "table" AS parent, "from" AS col FROM pragma_foreign_key_list('${t}')`).all();
  const rows = r.results ?? r;
  return rows.length ? rows.map((x) => `${x.col}->${x.parent}`).join(', ') : '(tidak ada)';
};

console.log('LANGKAH 1: buat organization_memberships');
db.exec(`
  CREATE TABLE IF NOT EXISTS organization_memberships (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, organization_id TEXT NOT NULL, role_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INVITED','SUSPENDED','RESIGNED')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (role_id) REFERENCES roles(id),
    UNIQUE (user_id, organization_id, role_id)
  );
`);
console.log('  org_memberships FK:', fkOf('organization_memberships'));

console.log('LANGKAH 2: ALTER TABLE roles RENAME TO roles__old_0010');
db.exec('ALTER TABLE roles RENAME TO roles__old_0010');
console.log('  org_memberships FK:', fkOf('organization_memberships'));
console.log('  memberships FK    :', fkOf('memberships'));
console.log('  role_permissions  :', fkOf('role_permissions'));
console.log('  unit_invitations  :', fkOf('unit_invitations'));

console.log('LANGKAH 3-4: roles baru + salin');
db.exec(`CREATE TABLE roles (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('PLATFORM','UNIT','ORGANIZATION')), description TEXT);`);
db.exec('INSERT INTO roles (id,code,name,scope,description) SELECT id,code,name,scope,description FROM roles__old_0010;');
console.log('  roles rows:', db.prepare('SELECT COUNT(*) n FROM roles').first().n);

console.log('LANGKAH 5: rebuild role_permissions');
db.exec(`CREATE TABLE role_permissions__baru (
  role_id TEXT NOT NULL, permission_id TEXT NOT NULL, PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE);
INSERT INTO role_permissions__baru (role_id, permission_id) SELECT role_id, permission_id FROM role_permissions;
DROP TABLE role_permissions;
ALTER TABLE role_permissions__baru RENAME TO role_permissions;`);
console.log('  ok, rows:', db.prepare('SELECT COUNT(*) n FROM role_permissions').first().n);

console.log('LANGKAH 6: DROP TABLE roles__old_0010');
try {
  db.exec('DROP TABLE roles__old_0010');
  console.log('  DROP -> OK');
} catch (e) {
  console.log('  DROP -> GAGAL:', e.message);
}
const fk = db.prepare('PRAGMA foreign_key_check').all();
console.log('foreign_key_check:', JSON.stringify(fk.results ?? fk));
console.log('org_memberships FK:', fkOf('organization_memberships'));
