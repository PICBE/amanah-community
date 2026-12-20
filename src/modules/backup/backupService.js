/**
 * Layanan Backup & Restore aman untuk Amanah Community.
 *
 * Prinsip utama:
 * - Selalu pakai parameter binding (?) untuk nilai data — tidak ada SQL dihasilkan dari file backup.
 * - Nama tabel dan kolom hanya dari internal allowlist, bukan dari file backup.
 * - Transaksi (BEGIN/COMMIT/ROLLBACK) untuk atomicity restore.
 * - Tidak menyimpan session, token, password hash, platform_staff, push subscription, VAPID secret di dalam file backup.
 * - Session aktif pemohon tetap ada setelah restore.
 * - Import idempotent: restore dua kali tidak menggandakan data.
 * - File backup yang membawa organization_id berbeda dari org aktif ditolak (kecuali mode Replace dengan konfirmasi eksplisit).
 */

import { generateId } from '../../core/crypto.js';

/* ------------------------------------------------------------------ allowlist */

// Urutan ini juga urutan impor: tabel induk lebih dulu supaya kunci asing tujuan
// (kalau dinyalakan) tidak mematahkan restore.
//
// `users` sengaja TIDAK ada di sini: barisnya memuat email, telepon, dan
// password_hash, dan skemanya mewajibkan keduanya terisi (password_hash NOT NULL,
// CHECK email/telepon). Anggota cukup dirujuk lewat user_id di `memberships`;
// akun nyata sudah ada di database tujuan sebelum restore dijalankan.
export const EXPORT_TABLES = [
  'roles',
  'permissions',
  'role_permissions',
  'organizations',
  'organization_units',
  'memberships',
  'organization_memberships',
  'institution_profiles',
  'member_profiles',
  'audit_logs',
  'schema_migrations'
];

// Tabel katalog: isinya global dan sama di setiap instalasi, jadi selalu
// dimasukkan secara idempotent (INSERT OR IGNORE) apa pun modenya. Tanpa ini,
// restore ke database yang sudah punya peran bawaan akan bentrok di roles.code.
const REFERENCE_TABLES = new Set([
  'roles',
  'permissions',
  'role_permissions',
  'schema_migrations'
]);

// Kolom kunci utama tiap tabel. Dipakai saat restore untuk mengenali baris yang
// sudah ada di database tujuan, supaya memulihkan backup ke perangkat yang masih
// berisi data tidak berhenti karena bentrok PRIMARY KEY / UNIQUE.
const PRIMARY_KEYS = {
  organizations: ['id'],
  organization_units: ['id'],
  memberships: ['id'],
  organization_memberships: ['id'],
  institution_profiles: ['unit_id'],
  member_profiles: ['user_id'],
  audit_logs: ['id'],
  roles: ['id'],
  permissions: ['id']
};

// Tabel yang punya kolom organization_id (jadi disaring saat ekspor).
const SCOPED_TABLES = new Set([
  'organization_units',
  'organization_memberships',
  'institution_profiles',
  'member_profiles',
  'audit_logs'
]);

// Kolom yang diizinkan per tabel (sesuai skema nyata di database).
const TABLE_COLUMNS = {
  roles: ['id', 'code', 'name', 'scope', 'description'],
  permissions: ['id', 'code', 'module', 'description'],
  role_permissions: ['role_id', 'permission_id'],
  organizations: [
    'id', 'code', 'name', 'legal_type', 'description', 'is_active',
    'created_by_user_id', 'created_at', 'updated_at'
  ],
  organization_units: [
    'id', 'organization_id', 'code', 'name', 'institution_type',
    'parent_unit_id', 'is_active', 'created_at', 'updated_at'
  ],
  memberships: [
    'id', 'user_id', 'unit_id', 'role_id', 'status',
    'created_at', 'updated_at', 'organization_id'
  ],
  // Peran tingkat organisasi (ADR 0002, migrasi 0010). Tanpa tabel ini, backup
  // yang dipulihkan ke perangkat baru kehilangan seluruh pengelola organisasi —
  // dan sejak Fase 2 merekalah satu-satunya sumber wewenang tingkat organisasi.
  organization_memberships: [
    'id', 'user_id', 'organization_id', 'role_id', 'status',
    'created_at', 'updated_at'
  ],
  // Sama seperti audit_logs: `organization_id` ditambahkan migrasi 0007 dan ikut
  // terkirim oleh `SELECT *`, jadi harus ada di allowlist supaya impor tidak
  // menolak profil lembaga/anggota milik file backup sendiri.
  institution_profiles: [
    'unit_id', 'organization_id', 'address', 'region', 'district', 'village',
    'phone', 'email', 'description', 'created_at', 'updated_at'
  ],
  member_profiles: [
    'user_id', 'organization_id', 'birth_date', 'gender', 'address', 'updated_at'
  ],
  // Identitas saja: email, telepon, dan password_hash TIDAK pernah diimpor dari file.
  users: ['id', 'full_name', 'is_active', 'created_at', 'updated_at'],
  // `organization_id` masuk sejak migrasi 0007 (backup berskop organisasi).
  // Ekspor memakai `SELECT *`, jadi kolom itu IKUT terkirim di file; tanpa
  // didaftarkan di sini, setiap impor ditolak "Kolom tidak dikenal pada tabel
  // audit_logs: organization_id" — backup buatan aplikasi sendiri tidak bisa
  // dipulihkan. Gejalanya dulu tertutup karena uji E2E tidak mengirim konteks
  // organisasi sehingga selalu berhenti lebih awal di 403.
  audit_logs: [
    'id', 'unit_id', 'organization_id', 'actor_user_id', 'action', 'target_type',
    'target_id', 'diff_json', 'ip_address', 'created_at'
  ],
  schema_migrations: ['file_name', 'applied_at']
};

const MAX_STRING_LEN = 4000;
const MAX_ROWS_PER_TABLE = 50_000;
const MAX_TABLES = 200;

const VALID_GENDER = new Set(['L', 'P']);
const VALID_STATUS = new Set(['ACTIVE', 'INVITED', 'SUSPENDED', 'RESIGNED']);
// 'ORGANIZATION' masuk sejak migrasi 0010 (peran tingkat organisasi, ADR 0002).
// Tanpa ini, restore file backup yang berisi peran ORG_OWNER ditolak dengan
// "Scope peran tidak valid: ORGANIZATION".
const VALID_SCOPE = new Set(['PLATFORM', 'UNIT', 'ORGANIZATION']);

/* ------------------------------------------------------------------ helpers util */

function buf2hex(buf) {
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

function hex2buf(hex) {
  const h = String(hex).replace(/\s/g, '');
  if (h.length % 2 !== 0) throw new Error('Hex tidak valid: panjang ganjil');
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < h.length; i += 2) {
    bytes[i / 2] = parseInt(h.slice(i, i + 2), 16);
  }
  return bytes;
}

async function deriveKey(password, saltHex) {
  const salt = hex2buf(saltHex);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']
  );
  const rawKey = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial, 256
  );
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptData(plaintext, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, buf2hex(salt));
  const enc = new TextEncoder();
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, enc.encode(plaintext)
  );
  return {
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    kdfIter: 100_000,
    salt: buf2hex(salt),
    iv: buf2hex(iv),
    ciphertext: buf2hex(cipherBuf)
  };
}

async function decryptData(encObj, password) {
  if (!encObj || !encObj.ciphertext || !encObj.salt || !encObj.iv) {
    throw new Error('Format backup tidak valid');
  }
  const key = await deriveKey(password, encObj.salt);
  const ctBuf = hex2buf(encObj.ciphertext);
  const ivBuf = hex2buf(encObj.iv);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBuf }, key, ctBuf
  );
  return new TextDecoder().decode(plainBuf);
}

function safeVal(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return v;
  return String(v);
}

/**
 * Kumpulkan semua user_id yang dirujuk file backup (pemilik organisasi, anggota,
 * profil anggota, pelaku audit). File tidak pernah membawa tabel users, jadi
 * database tujuan bisa saja belum mengenal sebagian akun ini.
 */
function collectReferencedUserIds(payload, tablesToImport) {
  const ids = new Set();
  const sources = {
    organizations: ['created_by_user_id'],
    memberships: ['user_id'],
    organization_memberships: ['user_id'],
    member_profiles: ['user_id'],
    audit_logs: ['actor_user_id']
  };

  for (const table of tablesToImport) {
    const kolom = sources[table];
    if (!kolom) continue;
    for (const row of payload.data[table] || []) {
      for (const c of kolom) {
        const v = row[c];
        if (typeof v === 'string' && v.length > 0) ids.add(v);
      }
    }
  }
  return ids;
}

/**
 * Buat akun penampung untuk user_id yang belum ada. Akun ini tidak bisa dipakai
 * masuk (password_hash tidak cocok dengan skema verifikasi mana pun) dan hanya
 * bertugas menjaga keutuhan relasi keanggotaan.
 * Akun yang sudah ada TIDAK diubah: pemilik nyata tetap utuh setelah restore.
 */
/**
 * Masukkan/menyegarkan satu baris organisasi dari file backup.
 *
 * `organizations.code` UNIQUE secara global (bukan per organisasi), jadi
 * `INSERT` biasa gagal ("UNIQUE constraint failed: organizations.code") ketika
 * database tujuan sudah punya organisasi dengan code yang sama — termasuk
 * kasus memulihkan backup milik sendiri setelah login ulang.
 *
 * - Baris dicocokkan lewat id lebih dulu, lalu lewat code.
 * - mode 'empty': organisasi memang harus kosong. Kalau barisnya sudah ada persis
 *   (id sama) perintah ini tidak mengubah apa pun; kalau code dipakai organisasi
 *   lain, tetap dilaporkan sebagai bentrok supaya restore tidak diam-diam
 *   menerima data asing.
 * - mode 'merge'/'replace': baris diperbarui (nama, jenis hukum, status, dst).
 *
 * @returns {number} jumlah baris yang ditulis (0 = tidak ada perubahan)
 */
function upsertOrganization(db, row, mode) {
  if (!row || typeof row.id !== 'string' || !row.id) return 0;

  const existingById = db.prepare('SELECT id, code FROM organizations WHERE id = ?').bind(row.id).first();
  const existingByCode = typeof row.code === 'string' && row.code
    ? db.prepare('SELECT id, code FROM organizations WHERE code = ?').bind(row.code).first()
    : null;

  if (!existingById && existingByCode) {
    if (mode === 'empty') {
      throw new Error(
        `Kode organisasi "${row.code}" sudah dipakai organisasi lain di perangkat ini`
      );
    }
    // merge/replace: organisasi yang sama setelah instalasi ulang (id baru).
    // Data anak (unit, anggota) memakai id organisasi aktif, bukan id di file,
    // jadi yang diperbarui hanya identitas organisasi yang sudah ada.
    const cols = ['name', 'legal_type', 'description', 'is_active'].filter(c => row[c] !== undefined);
    if (cols.length === 0) return 0;
    db.prepare(
      `UPDATE organizations SET ${cols.map(c => `"${c}" = ?`).join(', ')},
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).bind(...cols.map(c => safeVal(row[c])), existingByCode.id).run();
    return 1;
  }

  if (existingById) {
    if (mode === 'empty') {
      // Sudah ada dengan id yang sama: restore idempotent, tidak perlu menulis.
      return 0;
    }
    const cols = ['code', 'name', 'legal_type', 'description', 'is_active'].filter(c => row[c] !== undefined);
    if (cols.length === 0) return 0;
    db.prepare(
      `UPDATE organizations SET ${cols.map(c => `"${c}" = ?`).join(', ')},
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).bind(...cols.map(c => safeVal(row[c])), row.id).run();
    return 1;
  }

  const cols = TABLE_COLUMNS.organizations.filter(c => row[c] !== undefined && row[c] !== null);
  if (cols.length === 0) return 0;
  db.prepare(
    `INSERT INTO organizations (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
  ).bind(...cols.map(c => safeVal(row[c]))).run();
  return 1;
}

function ensurePlaceholderUsers(db, userIds) {
  if (!userIds || userIds.size === 0) return 0;

  let dibuat = 0;
  for (const userId of userIds) {
    const ada = db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
    if (ada) continue;

    // Email penanda unik per id: skema mewajibkan email atau telepon terisi.
    const emailPengganti = `restore+${userId}@invalid.local`;
    const hashTerkunci = '!restore-locked!';

    try {
      db.prepare(`
        INSERT INTO users (id, email, phone, password_hash, full_name, is_active)
        VALUES (?, ?, ?, ?, ?, 0)
      `).bind(userId, emailPengganti, null, hashTerkunci, 'Anggota (belum tersinkron)').run();
      dibuat += 1;
    } catch {
      // Kalau skema menolak (mis. email unik sudah dipakai), biarkan: baris
      // keanggotaan tetap akan gagal dengan pesan FK yang jelas.
    }
  }
  return dibuat;
}

/* ------------------------------------------------------------------ keep in sync */

/**
 * Daftar tabel/kolom di atas adalah allowlist yang harus SAMA dengan skema nyata.
 * Ekspor memakai `SELECT *`, jadi setiap kolom baru yang ditambahkan migrasi
 * otomatis ikut di file backup — dan impor akan menolaknya sebagai "kolom tidak
 * dikenal" kalau allowlist ketinggalan. Itulah bug yang membuat file backup
 * buatan aplikasi sendiri tidak bisa dipulihkan (audit_logs.organization_id,
 * migrasi 0007). Fungsi ini memeriksa keduanya terhadap `PRAGMA table_info`
 * supaya selisihnya ketahuan di uji, bukan saat pengguna memulihkan data.
 *
 * @param {import('../core/db.js').D1DatabaseAdapter} db
 * @returns {Array<{table: string, missingInAllowlist: string[], missingInSchema: string[]}>}
 */
export function checkAllowlistAgainstSchema(db) {
  const selisih = [];
  for (const table of EXPORT_TABLES) {
    const info = db.prepare(`PRAGMA table_info("${table}")`).all();
    const diSkema = (info.results || []).map((c) => c.name);
    if (diSkema.length === 0) {
      selisih.push({ table, missingInAllowlist: [], missingInSchema: ['(tabel tidak ada di skema)'] });
      continue;
    }
    const allowed = TABLE_COLUMNS[table] || [];
    const missingInAllowlist = diSkema.filter((c) => !allowed.includes(c));
    const missingInSchema = allowed.filter((c) => !diSkema.includes(c));
    if (missingInAllowlist.length > 0 || missingInSchema.length > 0) {
      selisih.push({ table, missingInAllowlist, missingInSchema });
    }
  }
  return selisih;
}

/* ------------------------------------------------------------------ validasi payload */

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Data backup tidak valid');
  }
  if (!payload._meta) {
    throw new Error('Metadata backup tidak ditemukan');
  }
  if (payload._meta.app !== 'amanah-community') {
    throw new Error('Format backup tidak kompatibel dengan aplikasi ini');
  }
  if (!payload.data || typeof payload.data !== 'object') {
    throw new Error('Data tabel tidak ditemukan dalam file backup');
  }

  const tabelTidakDiizinkan = [];
  for (const table of Object.keys(payload.data)) {
    if (!EXPORT_TABLES.includes(table)) {
      tabelTidakDiizinkan.push(table);
    }
  }
  if (tabelTidakDiizinkan.length > 0) {
    throw new Error(
      'File berisi tabel yang tidak diizinkan untuk impor: ' + tabelTidakDiizinkan.join(', ')
    );
  }

  if (Object.keys(payload.data).length > MAX_TABLES) {
    throw new Error('Terlalu banyak tabel dalam file backup (maksimal ' + MAX_TABLES + ')');
  }
}

function validateRow(table, row) {
  if (!row || typeof row !== 'object') {
    throw new Error('Baris data tidak valid pada tabel ' + table);
  }

  const allowed = TABLE_COLUMNS[table];
  if (!allowed) {
    throw new Error('Tabel tidak diizinkan untuk impor: ' + table);
  }

  for (const key of Object.keys(row)) {
    if (!allowed.includes(key)) {
      throw new Error('Kolom tidak dikenal pada tabel ' + table + ': ' + key);
    }
  }

  for (const col of allowed) {
    const val = row[col];
    if (val === null || val === undefined) continue;

    if (typeof val === 'string' && val.length > MAX_STRING_LEN) {
      throw new Error('Nilai terlalu panjang pada kolom ' + table + '.' + col);
    }

    if (table === 'member_profiles' && col === 'gender' && val !== null && val !== undefined) {
      if (!VALID_GENDER.has(val)) throw new Error('Gender tidak valid: ' + val);
    }

    // organization_memberships memakai himpunan status yang sama (migrasi 0010
    // menyalin CHECK-nya dari memberships). Sebelum ini hanya `memberships` yang
    // diperiksa, sehingga status ngawur pada peran tingkat organisasi lolos
    // validasi lalu berhenti sebagai "Gagal memulihkan data: CHECK constraint failed".
    if ((table === 'memberships' || table === 'organization_memberships') && col === 'status' && val) {
      if (!VALID_STATUS.has(val)) throw new Error('Status anggota tidak valid: ' + val);
    }

    if (table === 'roles' && col === 'scope' && val) {
      if (!VALID_SCOPE.has(val)) throw new Error('Scope peran tidak valid: ' + val);
    }
  }
}

/**
 * Pastikan setiap baris `organization_memberships` menunjuk peran berskop
 * ORGANIZATION yang benar-benar dikenal (di database tujuan atau di file itu
 * sendiri).
 *
 * Dua kegagalan ditutup di sini:
 * 1. Esktalasi wewenang: peran PLATFORM atau UNIT ditempelkan ke baris peran
 *    organisasi. Baris itu dibaca `rbacService.getOrganizationPermissions()`
 *    sebagai sumber wewenang organisasi, jadi file backup yang diubah manual
 *    bisa memberi wewenang lintas unit kepada orang yang salah.
 * 2. Peran yang tidak ada sama sekali: tanpa pemeriksaan ini restore berhenti
 *    dengan "FOREIGN KEY constraint failed" yang tidak menjelaskan apa pun.
 *
 * Peran yang ikut dikirim file tetap diterima asalkan scope-nya ORGANIZATION,
 * supaya backup yang membawa peran organisasi tambahan tidak ikut ditolak.
 */
function validateOrganizationRoles(payload, tablesToImport, db) {
  if (!tablesToImport.includes('organization_memberships')) return;

  const scopePeran = new Map();

  // Peran di file (diproses lebih dulu: isinya yang akan dipulihkan).
  for (const row of payload.data.roles || []) {
    if (row && row.id) scopePeran.set(row.id, row.scope || null);
  }

  // Peran yang sudah ada di database tujuan, untuk id yang tidak ada di file.
  const perluTanyaDb = (payload.data.organization_memberships || [])
    .map(r => r && r.role_id)
    .filter(id => id && !scopePeran.has(id));
  for (const roleId of new Set(perluTanyaDb)) {
    const baris = db.prepare('SELECT scope FROM roles WHERE id = ?').bind(roleId).first();
    scopePeran.set(roleId, baris ? baris.scope : null);
  }

  for (const row of payload.data.organization_memberships || []) {
    if (!row || !row.role_id) continue;
    const scope = scopePeran.get(row.role_id);
    if (!scope) {
      throw new Error(
        'Peran pada organization_memberships tidak dikenal di database tujuan: ' + row.role_id +
        '. Impor dibatalkan agar tidak ada wewenang yang hilang separuh.'
      );
    }
    if (scope !== 'ORGANIZATION') {
      throw new Error(
        'Peran ' + row.role_id + ' berskop ' + scope + ', bukan ORGANIZATION, dan tidak boleh ' +
        'dipakai sebagai peran tingkat organisasi.'
      );
    }
  }
}

/* ------------------------------------------------------------------ API utama */

/**
 * Ekspor data organisasi ke file backup terenkripsi.
 * Hanya menyertakan tabel yang dimiliki oleh organizationId yang diberikan.
 *
 * @param {import('../core/db.js').D1DatabaseAdapter} db
 * @param {string} password
 * @param {string|null} organizationId
 * @returns {string} JSON terenkripsi (wrapper amanah_backup)
 */
export async function exportBackup(db, password, organizationId) {
  if (!password || password.length < 4) {
    throw new Error('Password backup minimal 4 karakter');
  }

  const payload = {
    _meta: {
      app: 'amanah-community',
      version: '0.2.0',
      exportedAt: new Date().toISOString()
    },
    data: {}
  };

  if (organizationId) {
    payload._meta.organizationId = organizationId;
  }

  for (const table of EXPORT_TABLES) {
    let rows;

    if (SCOPED_TABLES.has(table) && organizationId) {
      // Tabel berskop organisasi: saring di SQL dengan parameter binding
      const stmt = db.prepare(`SELECT * FROM "${table}" WHERE organization_id = ?`, [organizationId]);
      const result = stmt.all();
      rows = result.results || [];
    } else {
      // Tabel tidak berskop: ambil semua
      const stmt = db.prepare(`SELECT * FROM "${table}"`);
      const result = stmt.all();
      rows = result.results || [];
    }

    if (rows && rows.length > MAX_ROWS_PER_TABLE) {
      rows = rows.slice(0, MAX_ROWS_PER_TABLE);
    }

    payload.data[table] = rows;
  }

  const jsonStr = JSON.stringify(payload);
  const encrypted = await encryptData(jsonStr, password);
  return JSON.stringify({ amanah_backup: encrypted });
}

/**
 * Impor / restore file backup terenkripsi.
 *
 * Method adapter yang digunakan:
 * - db.prepare(sql) → D1PreparedStatement
 * - .bind(...values) → D1PreparedStatement (parameter binding)
 * - .run() → { success, meta: { changes, last_row_id } }
 * - db.exec('BEGIN IMMEDIATE') / 'COMMIT' / 'ROLLBACK' → transaksi
 *
 * Semua nilai data dikirim melalui .bind(), bukan dirakiti string SQL.
 * Nama tabel dan kolom hanya dari TABLE_COLUMNS (internal allowlist).
 *
 * @param {string} backupJson
 * @param {string} password
 * @param {import('../core/db.js').D1DatabaseAdapter} db
 * @param {string} [aktifSessionId]
 * @param {'empty'|'merge'|'replace'} [mode='empty']
 * @param {object} [context] - { organizationId, organizationName }
 * @returns {object}
 */
export async function importBackup(backupJson, password, db, aktifSessionId = null, mode = 'empty', context = null) {
  // 1. Parse wrapper JSON
  let wrapper;
  try {
    wrapper = JSON.parse(backupJson);
  } catch {
    throw new Error('File backup tidak valid (JSON rusak)');
  }

  if (!wrapper.amanah_backup || !wrapper.amanah_backup.ciphertext) {
    throw new Error('Format backup tidak dikenali');
  }

  // 2. Dekripsi
  let decrypted;
  try {
    decrypted = await decryptData(wrapper.amanah_backup, password);
  } catch {
    throw new Error('Gagal mendekripsi: password salah atau data korup');
  }

  // 3. Parse payload
  let payload;
  try {
    payload = JSON.parse(decrypted);
  } catch {
    throw new Error('Data backup korup setelah dekripsi');
  }

  validatePayload(payload);

  const meta = payload._meta || {};
  const backupOrgId = meta.organizationId || null;
  const backupOrgName = meta.orgName || null;
  const formatVersion = meta.version || '0.1.0';

  // 4. Validasi konteks organisasi
  if (context && context.organizationId && backupOrgId && backupOrgId !== context.organizationId) {
    if (mode !== 'replace') {
      throw new Error(
        'Organization ID dari file backup tidak cocok dengan organisasi aktif. ' +
        'Gunakan mode Replace untuk memulihkan ke organisasi baru, atau pilih file backup yang benar.'
      );
    }
  }

  // 5. Validasi mode
  if (mode !== 'empty' && mode !== 'merge' && mode !== 'replace') {
    mode = 'empty';
  }

  // 6. Tentukan tabel yang akan diimpor (kecuali user_sessions)
  const tablesToImport = Object.keys(payload.data).filter(
    t => EXPORT_TABLES.includes(t) && t !== 'user_sessions'
  );

  // 7. Validasi semua baris sebelum memulai transaksi
  for (const table of tablesToImport) {
    const rows = payload.data[table];
    if (!Array.isArray(rows)) continue;
    if (rows.length > MAX_ROWS_PER_TABLE) {
      throw new Error('Tabel ' + table + ' melebihi batas jumlah record (' + MAX_ROWS_PER_TABLE + ')');
    }
    for (const row of rows) {
      validateRow(table, row);
    }
  }

  // 7b. Esktalasi wewenang lewat file backup (ADR 0002 §2).
  //
  // `organization_memberships` adalah SATU-SATUNYA sumber wewenang tingkat
  // organisasi sejak Fase 2. Sebelum ini `role_id`-nya tidak diperiksa sama
  // sekali: file yang diubah manual bisa menuliskan peran PLATFORM
  // (mis. `role_platform_admin`) atau peran UNIT (mis. `role_unit_owner`) ke
  // baris peran organisasi, lalu restore mengembalikannya sebagai wewenang
  // penuh atas organisasi. Yang dijaga di sini hanya bentuk datanya — bukan
  // siapa berhak memulihkan (itu urusan rute) — karena validasi bentuk harus
  // berlaku walau rute lupa memeriksanya.
  validateOrganizationRoles(payload, tablesToImport, db);

  // 8. Kumpulkan user_id yang dirujuk file, supaya akun yang belum ada di database
  // tujuan bisa dibuat sebagai penampung terkunci sebelum baris lain dimasukkan.
  const referencedUserIds = collectReferencedUserIds(payload, tablesToImport);

  // 9. Eksekusi restore dalam transaksi
  let totalImported = 0;
  let placeholderCount = 0;
  const tablesImported = {};
  // Id organisasi yang benar-benar dipakai di database tujuan, dipetakan dari id
  // di file. Biasanya sama; bisa berbeda bila organisasi yang sama sudah ada
  // dengan code yang sama tetapi id baru (instalasi ulang lalu restore).
  // Pemetaan, bukan satu nilai tunggal: file backup memuat SEMUA baris
  // `organizations` (tabel itu tidak berskop), jadi menyimpan satu id saja
  // membuat seluruh baris anak ditulis ke organisasi terakhir yang diproses.
  const orgIdMap = new Map();

  try {
    db.exec('BEGIN IMMEDIATE');

    // Akun penampung lebih dulu: baris organisasi/anggota/audit merujuk users.id,
    // dan file backup memang tidak membawa tabel users.
    const createdPlaceholders = ensurePlaceholderUsers(db, referencedUserIds);
    placeholderCount = createdPlaceholders;

    // Mode replace: hapus data lama dari tabel scoped milik organisasi ini
    if (mode === 'replace' && context && context.organizationId) {
      for (const table of tablesToImport) {
        if (SCOPED_TABLES.has(table)) {
          db.prepare(`DELETE FROM "${table}" WHERE organization_id = ?`)
            .bind(context.organizationId)
            .run();
        }
      }
    }

    for (const table of tablesToImport) {
      const rows = payload.data[table];
      if (!Array.isArray(rows) || rows.length === 0) {
        tablesImported[table] = 0;
        continue;
      }

      let inserted = 0;
      for (const row of rows) {
        // Organisasi ditangani khusus: `organizations.code` UNIQUE di tingkat
        // global, jadi restore ke database yang sudah punya organisasi (kasus
        // nyata: HP yang baru login lalu memulihkan backup-nya sendiri) akan
        // gagal "UNIQUE constraint failed" walau id-nya sama. Di sini baris
        // dicocokkan lewat id, lalu lewat code (organisasi yang sama setelah
        // instalasi ulang punya id baru tapi code tetap).
        if (table === 'organizations') {
          const jumlah = upsertOrganization(db, row, mode);
          if (jumlah > 0) inserted += jumlah;
          const orgNyata = db.prepare('SELECT id FROM organizations WHERE id = ?').bind(row.id).first()
            || db.prepare('SELECT id FROM organizations WHERE code = ?').bind(row.code).first();
          if (orgNyata && orgNyata.id) orgIdMap.set(row.id, orgNyata.id);
          continue;
        }

        const cols = TABLE_COLUMNS[table];
        const colList = cols.filter(c => row[c] !== undefined && row[c] !== null);
        if (colList.length === 0) continue;

        // Bila organisasi di database tujuan punya id berbeda dari file,
        // baris anak harus menunjuk organisasi yang nyata itu, bukan id lama.
        let rowData = row;
        if (row.organization_id && orgIdMap.has(row.organization_id)) {
          const idNyata = orgIdMap.get(row.organization_id);
          if (idNyata !== row.organization_id) {
            rowData = { ...row, organization_id: idNyata };
          }
        }

        const placeholders = colList.map(() => '?').join(', ');
        const params = colList.map(c => safeVal(rowData[c]));

        // Tabel katalog selalu idempotent (INSERT OR IGNORE) karena isinya sama
        // di setiap instalasi. Tabel lain: mode merge selalu idempotent, dan mode
        // empty tetap idempotent bila baris itu sudah ada di database tujuan
        // (memulihkan backup ke perangkat yang masih berisi data). Baris baru
        // tetap memakai INSERT biasa supaya pelanggaran CHECK/FK langsung
        // ketahuan dan seluruh restore dibatalkan.
        const kunci = PRIMARY_KEYS[table];
        const sudahAda = !REFERENCE_TABLES.has(table) && kunci &&
          kunci.every(c => rowData[c] !== undefined && rowData[c] !== null) &&
          !!db.prepare(
            `SELECT 1 AS ada FROM "${table}" WHERE ${kunci.map(c => `"${c}" = ?`).join(' AND ')} LIMIT 1`
          ).bind(...kunci.map(c => safeVal(rowData[c]))).first();

        const insertModifier =
          REFERENCE_TABLES.has(table) || mode === 'merge' || sudahAda ? 'INSERT OR IGNORE' : 'INSERT';
        const sql = `${insertModifier} INTO "${table}" (${colList.join(', ')}) VALUES (${placeholders})`;
        const res = db.prepare(sql).bind(...params).run();
        if (res.success) {
          inserted += (res.meta && res.meta.changes ? res.meta.changes : 1);
        }
      }

      tablesImported[table] = inserted;
      totalImported += inserted;
    }

    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw new Error('Gagal memulihkan data: ' + e.message);
  }

  // 9. Catat audit log backup (di luar transaksi restore)
  try {
    const auditId = generateId('adt');
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO backup_audit_log (id, user_id, organization_id, action, mode, format_version, record_count, table_count, result, error_message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      auditId,
      aktifSessionId || null,
      backupOrgId || (context && context.organizationId) || null,
      'BACKUP_IMPORT',
      mode,
      formatVersion,
      totalImported,
      tablesToImport.length,
      totalImported > 0 ? 'SUCCESS' : 'CANCELLED',
      null,
      now
    ).run();
  } catch (e) {
    // Gagal catat audit, jangan hentikan restore
  }

  return {
    imported: totalImported,
    tables: Object.keys(tablesImported),
    mode,
    result: totalImported > 0 ? 'SUCCESS' : 'NO_DATA',
    placeholderUsers: placeholderCount,
    backupOrgId,
    backupOrgName,
    formatVersion
  };
}

export function createBackupFile(encryptedJson) {
  const payload = JSON.parse(encryptedJson);
  const cipher = payload.amanah_backup;
  const blob = new Blob([JSON.stringify(cipher)], { type: 'application/json' });
  const filename = `amanah-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const url = URL.createObjectURL(blob);
  return { blob, filename, contentType: 'application/json', url };
}
