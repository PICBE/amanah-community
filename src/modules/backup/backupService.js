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
 * - File backup yang membawa organization_id berbeda dari org aktif ditolak untuk
 *   SEMUA mode (termasuk Replace), sebelum satu baris pun dihapus/ditulis.
 * - Setiap baris berskop organisasi dipetakan lewat satu aturan eksplisit
 *   (lihat PEMETAAN ORGANISASI di bawah): organization_id sumber → organization_id
 *   tujuan yang sudah diverifikasi RBAC oleh pemanggil.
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
  // Modul keuangan & inventaris (migrasi 0019–0021). Induk terlebih dahulu:
  // finance_accounts & finance_categories sebelum finance_transactions;
  // inventory_stocktakes sebelum inventory_stocktake_lines.
  'finance_accounts',
  'finance_categories',
  'finance_transactions',
  'finance_settings',
  'finance_periods',
  'inventory_items',
  'inventory_stocktakes',
  'inventory_stocktake_lines',
  'inventory_movements',
  'print_templates',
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
// `memberships` WAJIB ada di sini: kolomnya ditambahkan migrasi 0010 dan tanpa
// penyaringan, file backup satu organisasi membawa daftar anggota SEMUA
// organisasi di database (data pribadi keluar dari lingkupnya).
const SCOPED_TABLES = new Set([
  'organization_units',
  'memberships',
  'organization_memberships',
  'institution_profiles',
  'member_profiles',
  'audit_logs',
  'finance_accounts',
  'finance_categories',
  'finance_transactions',
  'finance_settings',
  'finance_periods',
  'inventory_items',
  'inventory_stocktakes',
  'inventory_stocktake_lines',
  'inventory_movements',
  'print_templates'
]);

// Tabel berskop yang organisasinya masih bisa ditelusuri lewat `unit_id` saat
// `organization_id`-nya NULL (warisan sebelum migrasi 0010). Diperlakukan sama
// saat ekspor DAN saat mode replace, supaya "hapus lalu pulihkan" tidak
// menyisakan baris yatim di perangkat.
//
// `audit_logs` ikut di sini karena kolom `organization_id`-nya juga ditambahkan
// belakangan (migrasi 0001 membuat tabelnya tanpa kolom itu), jadi baris audit
// lama bisa memiliki `organization_id` NULL yang hanya bisa ditelusuri lewat
// `unit_id`. Tanpa ini, mode replace menghapus audit organisasi ini dengan pola
// yang lebih sempit daripada pola ekspornya dan menyisakan riwayat lama.
const LEGACY_OWNED_VIA_UNIT = new Set(['memberships', 'audit_logs']);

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
  // Modul keuangan & inventaris (migrasi 0019–0021). `locked_period_id`
  // ditambahkan migrasi 0020 lewat ALTER TABLE — ikut terkirim oleh `SELECT *`,
  // jadi wajib ada di allowlist. Setiap tabel punya organization_id NOT NULL
  // dan masuk SCOPED_TABLES: file backup satu organisasi tidak boleh membawa
  // buku kas atau stok lembaga lain. Urutan: induk (akun/kategori) dulu,
  // transaksi/movement kemudian. `inventory_stocktakes` sebelum `inventory_stocktake_lines`
  // supaya kunci asing baris terpenuhi saat impor.
  finance_accounts: [
    'id', 'organization_id', 'unit_id', 'code', 'name', 'account_type',
    'fund_restriction', 'fund_purpose', 'bank_name', 'account_number',
    'opening_balance', 'is_active', 'created_by_user_id', 'created_at', 'updated_at'
  ],
  finance_categories: [
    'id', 'organization_id', 'code', 'name', 'direction', 'parent_id',
    'is_active', 'created_at'
  ],
  finance_transactions: [
    'id', 'organization_id', 'unit_id', 'account_id', 'category_id', 'direction',
    'amount', 'occurred_on', 'description', 'counterparty', 'transfer_group_id',
    'transfer_peer_id', 'restriction_purpose', 'reverses_id', 'status',
    'approval_mode', 'created_by_user_id', 'approved_by_user_id', 'approved_at',
    'voided_by_user_id', 'voided_at', 'void_reason', 'client_key', 'locked_period_id',
    'created_at', 'updated_at'
  ],
  finance_settings: [
    'organization_id', 'approval_mode', 'strict_threshold',
    'require_separate_approver', 'period_close_mode', 'updated_by_user_id', 'updated_at'
  ],
  finance_periods: [
    'id', 'organization_id', 'account_id', 'period_start', 'period_end',
    'period_kind', 'status', 'currency', 'opening_balance', 'total_in',
    'total_out', 'closing_balance', 'counted_rows', 'closed_by', 'closed_at',
    'reopened_by', 'reopened_at', 'reopen_reason', 'reopen_count', 'created_by',
    'created_at'
  ],
  inventory_items: [
    'id', 'organization_id', 'unit_id', 'sku', 'name', 'category', 'kind',
    'is_restricted', 'uom', 'min_stock', 'is_active', 'created_at', 'updated_at'
  ],
  inventory_stocktakes: [
    'id', 'organization_id', 'unit_id', 'location_id', 'stocktake_no',
    'period_label', 'started_at', 'completed_at', 'status', 'performed_by',
    'approved_by', 'total_items', 'total_difference', 'notes', 'mode', 'scheduled_for', 'created_at', 'updated_at'
  ],
  inventory_stocktake_lines: [
    'id', 'stocktake_id', 'organization_id', 'item_id', 'recorded_qty',
    'physical_qty', 'difference', 'reason', 'created_at'
  ],
  print_templates: [
    'id', 'organization_id', 'document_type', 'name', 'paper_size', 'orientation',
    'header_title', 'header_subtitle', 'footer_text', 'logo_file_id',
    'signer_1_label', 'signer_1_name', 'signer_2_label', 'signer_2_name',
    'signer_3_label', 'signer_3_name', 'is_default', 'created_at', 'updated_at'
  ],
  inventory_movements: [
    'id', 'organization_id', 'item_id', 'unit_id', 'location_id', 'movement_type',
    'quantity', 'occurred_on', 'counterparty', 'receipt_no', 'transfer_group_id',
    'stocktake_id', 'note', 'status', 'approval_mode', 'created_by_user_id',
    'approved_by_user_id', 'approved_at', 'voided_by_user_id', 'voided_at',
    'void_reason', 'client_key', 'created_at', 'updated_at'
  ],
  // Data anak TIDAK PERNAH ikut file backup: `students`, `student_guardians`,
  // `class_*`, `attendance_records`, `assessments*` (migrasi 0030) sengaja
  // tidak didaftarkan di EXPORT_TABLES (white-paper §4: perlindungan data anak).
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
function upsertOrganization(db, row, mode, targetOrgId = null) {
  if (!row || typeof row.id !== 'string' || !row.id) return 0;

  const existingById = db.prepare('SELECT id, code FROM organizations WHERE id = ?').bind(row.id).first();
  const existingByCode = typeof row.code === 'string' && row.code
    ? db.prepare('SELECT id, code FROM organizations WHERE code = ?').bind(row.code).first()
    : null;

  // Berkas hanya boleh menuliskan organisasi ASALNYA (B5): berkas A tidak boleh
  // menimpa identitas organisasi B hanya karena ia menuliskan id B, atau karena
  // ia menuliskan `code` milik B.
  //
  // Pencocokan lewat `code` tetap diperlukan untuk kasus instalasi ulang (id
  // baru, code tetap), jadi yang dibedakan begini: bila organisasi TUJUAN ada di
  // perangkat ini dan barisnya ditemukan lewat `code`, id nyata itu harus sama
  // dengan organisasi tujuan. Bila organisasi tujuan belum ada di sini (perangkat
  // baru, atau id lama tidak dikenal), baris ber-code sama adalah organisasi yang
  // sama setelah instalasi ulang — kalau bukan, mode `empty` tetap menolaknya.
  const orgTujuanLokal = targetOrgId
    ? db.prepare('SELECT id FROM organizations WHERE id = ?').bind(targetOrgId).first()
    : null;
  const bolehLewatCode = !targetOrgId || !orgTujuanLokal || existingByCode?.id === targetOrgId;
  const bolehLewatId = !targetOrgId || !orgTujuanLokal || row.id === targetOrgId;

  if (!existingById && existingByCode && bolehLewatCode) {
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
    // Id sama tetapi bukan organisasi tujuan: jangan sentuh identitasnya.
    if (!bolehLewatId) return 0;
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

/* ------------------------------------------------------------------ isolasi tenant (B4) */

/**
 * Periksa baris kepemilikan (`organization_memberships`) sebelum transaksi.
 *
 * `organization_memberships` adalah satu-satunya sumber wewenang tingkat
 * organisasi, jadi `user_id` di dalamnya menentukan SIAPA yang memegang
 * organisasi ini. Yang DITOLAK di sini hanya bentuk yang tidak bisa
 * dipertanggungjawabkan sama sekali — bukan pemulihan lintas perangkat, yang
 * memang sah (backup dipulihkan di HP baru: akun aslinya belum ada di sana dan
 * sengaja dibuat sebagai akun terkunci sampai pemiliknya masuk).
 *
 * Ditolak:
 *  - baris pengelola tanpa `user_id` (tidak jelas siapa pemegang wewenangnya).
 *
 * Dilaporkan (tidak menggagalkan):
 *  - berapa pemilik hasil restore berupa akun terkunci yang belum bisa masuk,
 *    supaya pengguna tahu organisasinya belum punya pemilik aktif di perangkat
 *    ini. Antarmuka bisa menyarankan pemulihan berikutnya setelah pemilik
 *    masuk, atau penunjukan pengelola dari akun yang aktif.
 *
 * @param {object} payload payload hasil dekripsi
 * @param {string[]} tablesToImport tabel yang akan diimpor
 * @param {object} db database tujuan
 * @param {{organizationId?: string, actorUserId?: string}|null} context
 * @returns {{ownerUserIds: string[], lockedOwnerIds: string[], hasActiveOwner: boolean}}
 */
function validateOrganizationOwners(payload, tablesToImport, db, context) {
  const kosong = { ownerUserIds: [], lockedOwnerIds: [], hasActiveOwner: false };
  if (!tablesToImport.includes('organization_memberships')) return kosong;

  const targetOrgId = context && context.organizationId ? context.organizationId : null;
  const actorUserId = context && context.actorUserId ? context.actorUserId : null;
  if (!targetOrgId) return kosong;

  const ownerUserIds = [];
  for (const row of payload.data.organization_memberships || []) {
    if (!row || typeof row !== 'object') continue;
    const userId = row.user_id;
    if (typeof userId !== 'string' || !userId) {
      throw new Error(
        'Baris pengelola organisasi tidak menyebutkan akun pemiliknya. Pemulihan dibatalkan ' +
        'karena tidak jelas siapa yang akan memegang wewenang itu.'
      );
    }
    if (OWNER_ROLE_IDS.includes(row.role_id) && !ownerUserIds.includes(userId)) {
      ownerUserIds.push(userId);
    }
  }

  const aktifLokal = akunAktifLokal(db);
  const lockedOwnerIds = ownerUserIds.filter(id => !aktifLokal.has(id));
  // Sengaja TIDAK ada pengecualian untuk `actorUserId`. Pemulih yang sah selalu
  // punya akun aktif di perangkat ini (sesinya sedang berjalan), jadi ia sudah
  // terhitung oleh `aktifLokal`. Menambahkannya sebagai pengecualian membuat
  // laporan bisa berkata "ada pemilik yang bisa masuk" padahal baris yang
  // dipertahankan hanyalah akun penampung terkunci (B4).
  const hasActiveOwner = ownerUserIds.some(id => aktifLokal.has(id));

  return { ownerUserIds, lockedOwnerIds, hasActiveOwner };
}

/** Akun yang ada di perangkat ini DAN bisa masuk. Akun penampung (is_active = 0)
 *  hasil restore sebelumnya tidak dihitung. */
function akunAktifLokal(db) {
  const aktif = new Set();
  const daftar = db.prepare('SELECT id FROM users WHERE is_active IS NOT 0').all();
  for (const r of (daftar && daftar.results) || []) {
    if (r && r.id) aktif.add(r.id);
  }
  return aktif;
}

/**
 * Keadaan kepemilikan organisasi SEBENARNYA setelah transaksi selesai (B8).
 *
 * `validateOrganizationOwners()` hanya melihat baris di dalam berkas, padahal
 * mode `replace` sengaja mempertahankan baris ORG_OWNER yang sudah ada di
 * perangkat. Akibatnya laporan hasil bisa mengatakan "organisasi ini belum punya
 * pemilik aktif" padahal pemiliknya ada — dan sebaliknya, berkas yang membawa
 * pemilik palsu dilaporkan seolah organisasi sudah aman. Setelah COMMIT isi
 * database adalah kebenaran, jadi laporan dibaca dari sana.
 *
 * @param {object} db database tujuan
 * @param {string} organizationId organisasi yang baru dipulihkan
 * @param {string|null} actorUserId akun yang menjalankan restore
 */
function readOwnerStateSetelahRestore(db, organizationId, actorUserId) {
  const ownerUserIds = [];
  const baris = db.prepare(
    `SELECT user_id FROM organization_memberships
     WHERE organization_id = ? AND role_id IN (${OWNER_ROLE_IDS.map(() => '?').join(', ')})`
  ).bind(organizationId, ...OWNER_ROLE_IDS).all();
  for (const r of (baris && baris.results) || []) {
    if (r && typeof r.user_id === 'string' && r.user_id && !ownerUserIds.includes(r.user_id)) {
      ownerUserIds.push(r.user_id);
    }
  }

  const aktifLokal = akunAktifLokal(db);
  const lockedOwnerIds = ownerUserIds.filter(id => !aktifLokal.has(id));
  // Sengaja TIDAK ada pengecualian untuk `actorUserId`. Pemulih yang sah selalu
  // punya akun aktif di perangkat ini (sesinya sedang berjalan), jadi ia sudah
  // terhitung oleh `aktifLokal`. Menambahkannya sebagai pengecualian membuat
  // laporan bisa berkata "ada pemilik yang bisa masuk" padahal baris yang
  // dipertahankan hanyalah akun penampung terkunci (B4).
  const hasActiveOwner = ownerUserIds.some(id => aktifLokal.has(id));
  return { ownerUserIds, lockedOwnerIds, hasActiveOwner };
}

/**
 * Wewenang ORG_OWNER tidak boleh berpindah lewat berkas (B6).
 *
 * Komentar di rute impor sudah menjanjikan bahwa peran pemilik dari file hanya
 * diberikan kepada pemohon sendiri atau pengelola yang sudah ada, tetapi
 * `validateOrganizationOwners()` hanya melaporkan keadaan — tidak ada yang
 * menolak. Akibatnya berkas backup bisa menjadikan akun aktif mana pun sebagai
 * pemilik organisasi tujuan, dan pemulihan itu tidak bisa dibedakan dari
 * pemulihan yang sah.
 *
 * Aturan yang ditegakkan di sini:
 *   - bila `context.actorUserId` diketahui (dipanggil dari rute), pemilik di
 *     file harus pemohon itu sendiri, atau akun yang di perangkat ini SUDAH
 *     memegang peran pengelola organisasi tujuan (mengangkat pengelola lama
 *     tetap sah, mis. berkas dibuat sebelum perannya berubah);
 *   - bila `actorUserId` tidak dikirim, pemulihan DITOLAK (gagal-tertutup).
 *     Sebelumnya pemeriksaan dilewati, dan itu berarti jalur mana pun yang lupa
 *     mengisi pelaku — termasuk rute yang keliru — menjadi jalan bebas untuk
 *     mengangkat pemilik. Uji dan pemulihan lokal memakai
 *     `konteksInternal()` supaya tetap jelas bahwa pelakunya fiktif dan hanya
 *     berlaku di dalam proses, bukan perilaku API.
 *
 * @param {object} payload payload hasil dekripsi
 * @param {string[]} tablesToImport tabel yang akan diimpor
 * @param {object} db database tujuan
 * @param {{organizationId?: string, actorUserId?: string}|null} context
 */
function validateOwnerGrant(payload, tablesToImport, db, context) {
  if (!tablesToImport.includes('organization_memberships')) return;
  const targetOrgId = context && context.organizationId ? context.organizationId : null;
  const actorUserId = context && context.actorUserId ? context.actorUserId : null;

  // Gagal-tertutup (B6): tanpa pelaku, pemeriksaan ini tidak punya pembanding,
  // jadi TIDAK boleh dilewati. Melewatinya berarti siapa pun yang memanggil
  // `importBackup()` tanpa mengisi pelaku mendapat jalur bebas untuk mengangkat
  // pemilik organisasi. `importBackup()` sudah menolak lebih dulu (§0), dan
  // penjagaan ganda di sini membuat pemanggilan langsung pun aman.
  if (!actorUserId) {
    throw new Error(
      'Pemulihan backup harus menyebutkan akun pemulih. Berkas tidak bisa ' +
      'diperiksa kepemilikannya tanpa identitas pemulih, jadi pemulihan dibatalkan.'
    );
  }
  if (!targetOrgId) {
    throw new Error(
      'Pemulihan backup harus menyebutkan organisasi tujuan. Pemulihan dibatalkan.'
    );
  }

  const pengelolaLokal = new Set();
  const baris = db.prepare(
    `SELECT user_id FROM organization_memberships
     WHERE organization_id = ? AND role_id IN (${OWNER_ROLE_IDS.map(() => '?').join(', ')})`
  ).bind(targetOrgId, ...OWNER_ROLE_IDS).all();
  for (const r of (baris && baris.results) || []) {
    if (r && r.user_id) pengelolaLokal.add(r.user_id);
  }

  for (const row of payload.data.organization_memberships || []) {
    if (!row || typeof row !== 'object') continue;
    if (!OWNER_ROLE_IDS.includes(row.role_id)) continue;
    if (row.user_id === actorUserId || pengelolaLokal.has(row.user_id)) continue;
    throw new Error(
      'File backup memberikan wewenang pemilik organisasi kepada akun lain. ' +
      'Pemulihan dibatalkan: wewenang pemilik hanya boleh dipegang akun yang ' +
      'memulihkan sendiri atau pengelola yang sudah ada di perangkat ini.'
    );
  }
}

/**
 * Peran yang mengelola organisasi. Baris ini TIDAK boleh hilang diam-diam saat
 * restore: sebelum perbaikan B4, mode `replace` menghapus seluruh
 * `organization_memberships` organisasi tujuan lalu menulis ulang isi file —
 * kalau file itu milik organisasi lain (atau tidak membawa pengelola sama
 * sekali), organisasi tujuan berakhir tanpa ORG_OWNER dan tidak ada satu pun
 * akun yang bisa mengelolanya lagi.
 */
const OWNER_ROLE_IDS = ['role_org_owner'];

/**
 * Peran yang boleh berisi AKUN (bukan sekadar penanda) di dalam berkas backup.
 *
 * `collectReferencedUserIds()` membuat akun penampung TERKUNCI untuk setiap
 * `user_id` yang disebut berkas. Fitur itu benar untuk anggota: akun nyata milik
 * orang lain memang tidak dibawa berkas. Tetapi bila yang disebut adalah PEMILIK
 * atau PENGELOLA organisasi, hasilnya organisasi yang kepalanya adalah akun yang
 * tidak bisa masuk — dan berkas yang mengaku berasal dari organisasi sendiri bisa
 * sengaja menukar pemilik nyata dengan akun terkunci seperti itu (B11).
 *
 * Karena itu `user_id` pada `organization_memberships` hanya diterima bila salah
 * satu dari ini benar: ia pemulihnya sendiri, ia sudah terbukti memegang
 * wewenang di organisasi tujuan, pemulihnya memang berwenang (pengelola atau
 * pemegang izin impor/merge), atau akunnya sudah ada di perangkat ini. Selain
 * itu restore ditolak sebelum transaksi.
 *
 * `users` sendiri memang tidak pernah ikut berkas (`EXPORT_TABLES`), jadi tidak
 * ada nama/email dari berkas yang bisa dipakai sebagai bukti: satu-satunya
 * pembanding adalah keadaan database perangkat ini. Penampung terkunci hasil
 * `collectReferencedUserIds()` tetap diinginkan untuk ANGGOTA unit; untuk
 * pengelola organisasi, pemulihan sungguhan di HP baru selalu punya akun
 * pemulih yang berwenang (atau pengelola yang sudah ada di sini).
 * Peran unit (`memberships`) tidak dibatasi: anggota dari perangkat lain memang
 * belum ada di sini dan penampung terkunci adalah perilaku yang diinginkan.
 */
const ENTITAS_PERAN = {
  organization_memberships: 'pengelola organisasi'
};

/**
 * Izin yang membuat seseorang berhak memulihkan/meringkas backup sebuah
 * organisasi yang sudah berjalan (lihat migrations/0013 & route impor).
 */
const IZIN_PEMULIH = ['organization:backup:import', 'organization:backup:merge'];

/**
 * Apakah `userId` benar-benar punya wewenang atas organisasi ini di perangkat
 * sekarang — lewat peran organisasi ATAU peran unit yang aktif. Dipakai sebagai
 * pembanding saat memeriksa siapa yang boleh muncul sebagai pemilik/pengelola di
 * dalam berkas.
 */
function pengelolaTerbukti(db, userId, organizationId) {
  if (!userId || !organizationId) return false;
  const baris = db.prepare(
    `SELECT 1 AS ada FROM organization_memberships
       WHERE user_id = ? AND organization_id = ? AND status = 'ACTIVE'
     UNION ALL
     SELECT 1 AS ada FROM memberships m
       JOIN organization_units u ON u.id = m.unit_id
      WHERE m.user_id = ? AND u.organization_id = ? AND m.status = 'ACTIVE'
     LIMIT 1`
  ).bind(userId, organizationId, userId, organizationId).first();
  return !!baris;
}

/**
 * Tolak berkas yang menjadikan akun TIDAK DIKENAL sebagai pengelola organisasi.
 *
 * Ini penjaga B11 dan sengaja lebih sempit daripada `validateOwnerGrant()`, yang
 * hanya memeriksa peran pemilik (`role_org_owner`) dan hanya bila
 * `context.actorUserId` diketahui. Di sini SEMUA baris `organization_memberships`
 * diperiksa — peran apa pun yang berskop ORGANIZATION membawa wewenang tingkat
 * organisasi.
 *
 * Yang membedakan temuan B11 dari pemulihan biasa: **siapa yang memulihkan**.
 * Berkas yang dipulihkan pemegang izin `organization:backup:import`/`merge`
 * memang boleh membawa pengelola yang akunnya belum ada di perangkat ini — itu
 * justru inti pemulihan di HP baru. Tetapi berkas yang diimpor orang yang TIDAK
 * punya wewenang apa pun atas organisasi ini hanya boleh menyentuh barisnya
 * sendiri atau baris pengelola yang sudah ada; selain itu berkas cuma alat
 * menyelipkan pengelola baru (atau menukar pemilik nyata dengan akun yang tidak
 * akan pernah bisa masuk).
 *
 * Seperti `validateOwnerGrant()`, pemeriksaan ini butuh pelaku: tanpa
 * `context.actorUserId` tidak ada yang bisa dinilai. Karena itu ketiadaannya
 * DITOLAK, bukan dilewati — kalau dilewati, jalur mana pun yang lupa mengisi
 * pelaku otomatis kehilangan penjagaan B11.
 */
function validateEntityAccounts(payload, tablesToImport, db, context) {
  const tabel = Object.keys(ENTITAS_PERAN).filter((t) => tablesToImport.includes(t));
  if (tabel.length === 0) return;

  const targetOrgId = context && context.organizationId ? context.organizationId : null;
  const actorUserId = context && context.actorUserId ? context.actorUserId : null;

  // Gagal-tertutup, sama dengan `validateOwnerGrant()`. Dulu di sini `return`:
  // tanpa pelaku, pemeriksaan penyelipan pengelola dilewati. Itu berarti setiap
  // jalur yang lupa mengisi pelaku membuka kembali temuan B11 secara utuh, jadi
  // sekarang ketiadaannya adalah alasan untuk menolak, bukan untuk melewati.
  if (!actorUserId || !targetOrgId) {
    throw new Error(
      'Pemulihan backup harus menyebutkan akun pemulih dan organisasi tujuan. ' +
      'Berkas tidak bisa diperiksa wewenangnya tanpa keduanya, jadi pemulihan dibatalkan.'
    );
  }

  // Pelaku boleh menulis baris pengelola bila ia pengelola yang terbukti di
  // organisasi tujuan atau memegang izin impor/merge. Selain itu ia hanya boleh
  // menyentuh barisnya sendiri dan baris pengelola yang sudah ada.
  const aktorBerwenang = pengelolaTerbukti(db, actorUserId, targetOrgId) ||
    izinPemulih(db, actorUserId, targetOrgId);
  if (aktorBerwenang) return;

  for (const table of tabel) {
    for (const row of payload.data[table] || []) {
      if (!row || typeof row.user_id !== 'string' || !row.user_id) continue;
      const userId = row.user_id;

      if (userId === actorUserId) continue;
      if (pengelolaTerbukti(db, userId, targetOrgId)) continue;
      if (db.prepare('SELECT 1 AS ada FROM users WHERE id = ?').bind(userId).first()) continue;

      throw new Error(
        'Berkas backup memberikan wewenang ' + ENTITAS_PERAN[table] + ' kepada akun lain ' +
        '(' + userId + ') tanpa dasar. Pemulihan dibatalkan; mintalah pemilik organisasi ' +
        'menambah pengelola dari dalam aplikasi.'
      );
    }
  }
}

/**
 * Apakah pengguna memegang izin impor/merge tingkat organisasi di perangkat ini.
 * Dibaca langsung dari tabel peran supaya pemeriksaan ini tidak bergantung pada
 * layanan RBAC yang berjalan di request.
 */
function izinPemulih(db, userId, organizationId) {
  if (!userId || !organizationId) return false;
  const baris = db.prepare(
    `SELECT 1 AS ada
       FROM organization_memberships om
       JOIN role_permissions rp ON rp.role_id = om.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE om.user_id = ? AND om.organization_id = ? AND om.status = 'ACTIVE'
        AND p.code IN (${IZIN_PEMULIH.map(() => '?').join(', ')})
     LIMIT 1`
  ).bind(userId, organizationId, ...IZIN_PEMULIH).first();
  return !!baris;
}

/**
 * PEMETAAN ORGANISASI SUMBER → TUJUAN (satu aturan, berlaku untuk semua tabel).
 *
 * Aturan yang ditegakkan `validateScopedRows()`:
 *
 *   1. Baris berskop dengan `organization_id` terisi WAJIB menunjuk organisasi
 *      sumber yang dinyatakan `_meta.organizationId`. Tidak ada pengecualian
 *      per tabel: `organization_units`, `memberships`, `organization_memberships`,
 *      `institution_profiles`, `member_profiles`, `audit_logs` dan setiap tabel
 *      baru yang masuk `SCOPED_TABLES` diperiksa dengan aturan yang sama.
 *   2. Saat restore, satu-satunya pemetaan yang sah adalah
 *      `_meta.organizationId → context.organizationId`, dan keduanya harus sama
 *      (lihat `validateTenantIsolation`). Karena itu pemetaan yang dipakai saat
 *      menulis baris adalah `id file → id organisasi tujuan yang terverifikasi`,
 *      bukan `organization_id` apa adanya dari file.
 *   3. Baris berskop dengan organisasi lain, atau tanpa `organization_id` yang
 *      bisa dibuktikan kepemilikannya (lihat aturan warisan `memberships`),
 *      menolak SELURUH file sebelum transaksi dibuka.
 *
 * Akibatnya file organisasi A tidak pernah bisa menyisipkan, menimpa, atau
 * menghapus baris organisasi B — termasuk pada mode `replace`, yang memakai
 * pemetaan yang sama saat menghapus.
 */
const TABEL_BERSKOP = SCOPED_TABLES;

/** Nama kolom yang menunjukkan pemilik baris pada tiap tabel (untuk pesan galat). */
function labelTabelBerskop(table) {
  return SCOPE_LABEL[table] || table;
}

/** Tabel berskop yang menjelaskan siapa pemegang datanya (dipakai pesan galat). */
const SCOPE_LABEL = {
  organization_units: 'unit organisasi',
  memberships: 'keanggotaan unit',
  organization_memberships: 'pengelola organisasi',
  institution_profiles: 'profil lembaga',
  member_profiles: 'profil anggota',
  audit_logs: 'catatan audit'
};

/**
 * Validasi isolasi tenant (B4) — dijalankan SEBELUM transaksi restore.
 *
 * Aturan yang ditegakkan di sini:
 *
 * 1. File backup hanya boleh membawa baris milik SATU organisasi: organisasi
 *    yang tercatat di `_meta.organizationId`. Sebelumnya `organization_id` tiap
 *    baris diterima apa adanya, jadi file bisa menyelipkan unit, anggota, atau
 *    peran organisasi ke organisasi lain — dan mode `replace` bahkan menghapus
 *    data organisasi tujuan sebelum menulis isi file organisasi lain.
 * 2. Restore hanya sah ke organisasi yang sama dengan metadata file. Konteks
 *    sudah diverifikasi RBAC oleh pemanggil (`context.organizationId`), jadi
 *    inilah otorisasi + identitasnya. Menyalin organisasi A ke organisasi B
 *    ("pulihkan ke organisasi baru") TIDAK didukung: tidak ada rute yang bisa
 *    membuktikan hak si pemulih atas organisasi hasil salinan.
 * 3. Setiap `unit_id` yang dirujuk file harus berada di organisasi sumber itu,
 *    baik unitnya ikut di file maupun sudah ada di database tujuan.
 * 4. Baris legacy (`memberships.organization_id` NULL) hanya diterima bila
 *    unitnya terbukti milik organisasi sumber. Baris yang unitnya sudah tidak
 *    ada (yatim) tidak bisa dibuktikan kepemilikannya: tidak diekspor, dan
 *    kalau tetap muncul di file, impor ditolak.
 *
 * @param {object} payload payload hasil dekripsi
 * @param {string[]} tablesToImport tabel yang akan diimpor
 * @param {import('../core/db.js').D1DatabaseAdapter} db
 * @param {'empty'|'merge'|'replace'} mode
 * @param {{organizationId?: string}|null} context konteks terverifikasi
 */
function validateTenantIsolation(payload, tablesToImport, db, mode, context) {
  const meta = payload._meta || {};
  const backupOrgId = meta.organizationId || null;
  const targetOrgId = context && context.organizationId ? context.organizationId : null;

  // (a) Restore harus punya organisasi tujuan yang terverifikasi.
  if (!targetOrgId) {
    throw new Error(
      'Organisasi tujuan pemulihan tidak diverifikasi. Pilih organisasi aktif yang sah ' +
      'sebelum memulihkan backup.'
    );
  }

  // (b) File tanpa identitas organisasi hanya boleh dipulihkan ke database yang
  //     belum punya data organisasi sama sekali — tidak ada tenant lain yang
  //     bisa tertimpa, jadi tidak ada kepemilikan yang perlu dibuktikan.
  if (!backupOrgId) {
    const jumlahOrganisasi = db.prepare('SELECT COUNT(*) AS n FROM organizations').first('n');
    if (jumlahOrganisasi > 0) {
      throw new Error(
        'File backup tidak mencantumkan organisasi asal, sedangkan perangkat ini sudah ' +
        'berisi data organisasi. Pemulihan dibatalkan agar data organisasi lain tidak tertimpa.'
      );
    }
    // B7: di perangkat kosong ini pun baris berskop TIDAK boleh bebas menunjuk
    // organisasi mana saja yang kebetulan ikut di dalam berkas. Satu-satunya
    // tujuan yang sah adalah organisasi yang sedang dipulihkan, jadi aturan
    // pemetaan tetap dijalankan di sini — sebelumnya cabang ini `return` lebih
    // dulu sehingga `validateScopedRows()` tidak pernah dipanggil untuk berkas
    // format lama dan pemeriksaan per baris dilewati seluruhnya.
    validateScopedRows(payload, tablesToImport, db, null, targetOrgId);
    return;
  }

  // (c) Sumber harus sama dengan tujuan. Berlaku untuk SEMUA mode, termasuk
  //     replace — inilah celah B4 yang lama: replace melewati pemeriksaan ini.
  if (backupOrgId !== targetOrgId) {
    throw new Error(
      mode === 'replace'
        ? 'File backup milik organisasi lain. Mode Replace hanya boleh memulihkan ' +
          'organisasi yang sama; pemulihan dibatalkan sebelum ada data yang dihapus.'
        : 'Organization ID dari file backup tidak cocok dengan organisasi aktif. ' +
          'Pilih file backup yang benar untuk organisasi ini.'
    );
  }

  // (d) Unit yang dirujuk file harus milik organisasi sumber.
  const unitDiFile = new Set();
  for (const row of payload.data.organization_units || []) {
    if (row && row.id) unitDiFile.add(row.id);
  }

  const unitIdFile = [];
  for (const table of tablesToImport) {
    if (!SCOPED_TABLES.has(table) && table !== 'membership_requests') continue;
    for (const row of payload.data[table] || []) {
      if (!row) continue;
      // `institution_profiles` memakai unit_id sebagai kunci, sisanya merujuk
      // unit tempat anggota bernaung.
      const uid = row.unit_id;
      if (typeof uid === 'string' && uid) unitIdFile.push({ table, unitId: uid });
    }
  }
  for (const { table, unitId } of unitIdFile) {
    if (unitDiFile.has(unitId)) continue;
    const unitLokal = db.prepare(
      'SELECT organization_id FROM organization_units WHERE id = ?'
    ).bind(unitId).first();
    if (unitLokal && unitLokal.organization_id === backupOrgId) continue;
    throw new Error(
      'Backup merujuk unit yang bukan milik organisasi asal file (tabel ' + table +
      '). Pemulihan dibatalkan agar data tidak masuk ke organisasi lain.'
    );
  }

  // (e) Aturan pemetaan sumber → tujuan per baris, untuk SEMUA tabel berskop.
  validateScopedRows(payload, tablesToImport, db, backupOrgId, targetOrgId);
}

/**
 * Tegakkan aturan pemetaan organisasi per baris pada seluruh tabel berskop.
 *
 * Dijalankan sebelum transaksi (bersama `validateTenantIsolation`) sehingga
 * file yang menyelipkan baris organisasi lain ditolak tanpa satu baris pun
 * berubah — juga pada mode `replace`, yang menghapus data sebelum menulis.
 *
 * Dua hal yang ditegakkan:
 *   - `organization_id` pada baris berskop harus organisasi sumber file; setiap
 *     nilai lain berarti file itu membawa data organisasi ketiga.
 *   - Satu-satunya pemetaan yang sah adalah sumber → tujuan yang sudah
 *     diverifikasi, dan keduanya wajib sama. Tidak ada pemetaan lain yang
 *     diterima, jadi tidak ada jalan bagi file A untuk menulis ke B atau C.
 *
 * Aturan warisan (`memberships.organization_id` NULL): baris hanya diterima bila
 * unitnya terbukti milik organisasi sumber — entah unit itu ikut di file, atau
 * sudah ada di perangkat ini dan memang organisasi yang sama. Baris tanpa unit,
 * atau yang unitnya tidak bisa dibuktikan, DITOLAK; tidak ada tebakan dari nama
 * atau urutan baris.
 *
 * @param {object} payload payload hasil dekripsi
 * @param {string[]} tablesToImport tabel yang akan diimpor
 * @param {object} db database tujuan
 * @param {string} backupOrgId organisasi sumber dari `_meta`
 * @param {string} targetOrgId organisasi tujuan yang sudah diverifikasi
 */
function validateScopedRows(payload, tablesToImport, db, backupOrgId, targetOrgId) {
  if (!targetOrgId) return;

  // File lama tanpa `_meta.organizationId` diterima hanya di perangkat yang
  // belum punya organisasi sama sekali (lihat validateTenantIsolation (b)).
  // Di situ tetap ada SATU pemetaan yang masuk akal: setiap baris menjadi milik
  // organisasi pemulih. Sebelumnya fungsi ini berhenti di sini tanpa memeriksa
  // apa pun, sehingga baris berskop bebas menunjuk organization_id mana saja
  // yang kebetulan ikut di dalam file.
  if (!backupOrgId) {
    return validateScopedRowsTanpaAsal(payload, tablesToImport, db, targetOrgId);
  }

  // Pemetaan yang sah — satu entri, sudah diperiksa sama di langkah (c).
  const peta = new Map([[backupOrgId, targetOrgId]]);

  // Unit yang boleh dirujuk: unit di file (milik organisasi sumber) atau unit
  // yang sudah ada di perangkat ini dan memang miliknya.
  const unitSumber = new Set();
  for (const row of payload.data.organization_units || []) {
    if (row && row.id && (!row.organization_id || row.organization_id === backupOrgId)) {
      unitSumber.add(row.id);
    }
  }

  for (const table of tablesToImport) {
    if (table === 'organizations') {
      // `organizations` tidak punya kolom `organization_id` (kunci primernya id
      // sendiri), jadi tidak pernah masuk TABEL_BERSKOP dan barisnya lolos tanpa
      // diperiksa. File hanya boleh menuliskan SATU organisasi: organisasi
      // sumber yang id-nya sudah dipetakan ke organisasi tujuan. Baris lain —
      // organisasi ketiga yang belum ada di perangkat, atau organisasi lain yang
      // id/code-nya kebetulan sama — ditolak di sini, sebelum transaksi.
      for (const row of payload.data.organizations || []) {
        if (!row || typeof row !== 'object') continue;
        if (typeof row.id !== 'string' || !peta.has(row.id)) {
          throw new Error(
            'File backup memuat baris organisasi yang bukan organisasi asal file. ' +
            'Pemulihan dibatalkan agar organisasi lain tidak dibuat atau ditimpa.'
          );
        }
      }
      continue;
    }
    if (!TABEL_BERSKOP.has(table)) continue;
    const rows = payload.data[table];
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const orgRow = row.organization_id;

      if (orgRow === null || orgRow === undefined) {
        // Hanya tabel dalam LEGACY_OWNED_VIA_UNIT yang boleh memiliki baris
        // tanpa organization_id; tabel lain wajib menyebutkannya.
        if (!LEGACY_OWNED_VIA_UNIT.has(table)) {
          throw new Error(
            'Baris ' + labelTabelBerskop(table) + ' tidak menyebutkan organisasi asalnya, ' +
            'jadi kepemilikannya tidak bisa dibuktikan. Pemulihan dibatalkan.'
          );
        }
        const unitRow = row.unit_id;
        if (typeof unitRow !== 'string' || !unitRow) {
          throw new Error(
            'Baris ' + labelTabelBerskop(table) + ' tidak menyebutkan organisasi maupun unit, ' +
            'jadi kepemilikannya tidak bisa dibuktikan. Pemulihan dibatalkan.'
          );
        }
        if (unitSumber.has(unitRow)) continue;

        // Unit di luar file: sah hanya bila ada di perangkat ini dan memang
        // milik organisasi sumber (sama dengan tujuan, sudah diperiksa di (c)).
        const unitLokal = db.prepare(
          'SELECT organization_id FROM organization_units WHERE id = ?'
        ).bind(unitRow).first();
        if (unitLokal && unitLokal.organization_id === backupOrgId) continue;

        throw new Error(
          'Baris ' + labelTabelBerskop(table) + ' tidak bisa dihubungkan ke organisasi ' +
          'asalnya lewat unit yang sah. Pemulihan dibatalkan.'
        );
      }

      if (typeof orgRow !== 'string' || !peta.has(orgRow)) {
        throw new Error(
          'File backup memuat baris ' + labelTabelBerskop(table) + ' milik organisasi lain. ' +
          'Pemulihan dibatalkan agar organisasi tujuan tidak tertimpa data asing.'
        );
      }
    }
  }
}

/**
 * Aturan pemetaan untuk file lama TANPA `_meta.organizationId`.
 *
 * File seperti ini hanya diterima bila perangkat belum punya organisasi sama
 * sekali (dijaga `validateTenantIsolation` (b)). Ketiadaan organisasi asal
 * BUKAN izin untuk menulis ke organisasi mana pun: satu-satunya tujuan yang
 * sah adalah organisasi yang sedang dipulihkan. Jadi setiap baris berskop harus
 * menunjuk organisasi itu, dan baris tanpa organisasi hanya diterima bila
 * unitnya ikut di file (atau memang sudah ada di perangkat dan milik tujuan).
 *
 * @param {object} payload payload hasil dekripsi
 * @param {string[]} tablesToImport tabel yang akan diimpor
 * @param {object} db database tujuan
 * @param {string} targetOrgId organisasi tujuan yang sudah diverifikasi
 */
function validateScopedRowsTanpaAsal(payload, tablesToImport, db, targetOrgId) {
  const unitTujuan = new Set();
  for (const row of payload.data.organization_units || []) {
    if (!row || !row.id) continue;
    if (row.organization_id && row.organization_id !== targetOrgId) continue;
    unitTujuan.add(row.id);
  }

  for (const table of tablesToImport) {
    if (!TABEL_BERSKOP.has(table)) continue;
    const rows = payload.data[table];
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const orgRow = row.organization_id;

      if (orgRow === null || orgRow === undefined) {
        if (!LEGACY_OWNED_VIA_UNIT.has(table)) {
          throw new Error(
            'Baris ' + labelTabelBerskop(table) + ' tidak menyebutkan organisasi asalnya, ' +
            'jadi kepemilikannya tidak bisa dibuktikan. Pemulihan dibatalkan.'
          );
        }
        const unitRow = row.unit_id;
        if (typeof unitRow !== 'string' || !unitRow) {
          throw new Error(
            'Baris ' + labelTabelBerskop(table) + ' tidak menyebutkan organisasi maupun unit, ' +
            'jadi kepemilikannya tidak bisa dibuktikan. Pemulihan dibatalkan.'
          );
        }
        if (unitTujuan.has(unitRow)) continue;
        const unitLokal = db.prepare(
          'SELECT organization_id FROM organization_units WHERE id = ?'
        ).bind(unitRow).first();
        if (unitLokal && unitLokal.organization_id === targetOrgId) continue;
        throw new Error(
          'Baris ' + labelTabelBerskop(table) + ' tidak bisa dihubungkan ke organisasi ' +
          'tujuan lewat unit yang sah. Pemulihan dibatalkan.'
        );
      }

      if (typeof orgRow !== 'string' || orgRow !== targetOrgId) {
        throw new Error(
          'File backup tanpa keterangan organisasi asal memuat baris ' +
          labelTabelBerskop(table) + ' untuk organisasi lain. Pemulihan dibatalkan.'
        );
      }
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

  // Penjaga berlapis (B10): parameter kosong berarti "semua organisasi", dan
  // satu pemanggilan yang lupa mengirim id akan mengeluarkan data seluruh
  // tenant dalam satu berkas tanpa jejak. Ekspor lintas tenant bukan fitur:
  // setiap berkas menyebutkan satu organisasi, seperti restore yang menolak
  // berkas tanpa organisasi asal.
  if (!organizationId) {
    throw new Error(
      'Ekspor backup harus menyebutkan satu organisasi. Berkas tanpa organisasi ' +
      'asal tidak bisa dipulihkan dengan aman karena tidak ada batas data di dalamnya.'
    );
  }

  payload._meta.organizationId = organizationId;

  for (const table of EXPORT_TABLES) {
    let rows;

    if (table === 'organizations') {
      // `organizations` tidak punya kolom organization_id, jadi tanpa cabang ini
      // ekspor mengambil SELURUH organisasi di database — termasuk organisasi
      // lain yang tidak berhak dibawa pemohon. File cukup memuat organisasi
      // yang diminta; baris lain hanya akan ditolak/abaikan saat impor.
      const stmt = db.prepare('SELECT * FROM "organizations" WHERE id = ?', [organizationId]);
      const result = stmt.all();
      rows = result.results || [];
    } else if (SCOPED_TABLES.has(table)) {
      // Tabel berskop organisasi: saring di SQL dengan parameter binding.
      //
      // `memberships` butuh satu tambahan: `organization_id`-nya nullable dan
      // baris lama (sebelum migrasi 0010) tidak pernah di-backfill. Kalau
      // disaring dengan `organization_id = ?` saja, keanggotaan itu hilang
      // diam-diam dari backup — padahal kewenangan unit seseorang bisa ikut
      // hilang saat perangkat baru dipulihkan. Jadi baris NULL hanya diikutkan
      // bila unitnya memang milik organisasi ini. Baris yang tidak bisa
      // ditelusuri ke unit mana pun tetap TIDAK diekspor: tidak ada yang
      // membuktikan baris itu milik organisasi pemohon.
      const sql = LEGACY_OWNED_VIA_UNIT.has(table)
        ? `SELECT * FROM "${table}" WHERE organization_id = ?
             OR (organization_id IS NULL AND unit_id IN
                 (SELECT id FROM organization_units WHERE organization_id = ?))`
        : `SELECT * FROM "${table}" WHERE organization_id = ?`;
      const params = LEGACY_OWNED_VIA_UNIT.has(table)
        ? [organizationId, organizationId]
        : [organizationId];
      const stmt = db.prepare(sql, params);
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
  // 0. Penjaga B6: pemulihan tanpa pelaku ditolak SEBELUM apa pun dibaca.
  //
  // `context.actorUserId` hanya boleh berasal dari sesi yang sudah lolos
  // autentikasi di server (lihat rute /api/user/backup/import). Tanpa pelaku,
  // validasi kepemilikan tidak punya pembanding dan berkas bisa mengangkat
  // pemilik organisasi tanpa jejak — jadi jalurnya ditutup di sini, bukan
  // dilewati. Penjagaan ini sengaja berada di awal fungsi supaya berkas yang
  // gagal tidak sempat didekripsi maupun ditulis.
  if (!context || typeof context.actorUserId !== 'string' || !context.actorUserId) {
    throw new Error(
      'Pemulihan backup harus berasal dari sesi pengguna yang sah. ' +
      'Permintaan tanpa identitas pemulih ditolak.'
    );
  }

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

  // 5. Validasi mode
  if (mode !== 'empty' && mode !== 'merge' && mode !== 'replace') {
    mode = 'empty';
  }

  // 6. Tentukan tabel yang akan diimpor (kecuali user_sessions)
  const tablesToImport = Object.keys(payload.data).filter(
    t => EXPORT_TABLES.includes(t) && t !== 'user_sessions'
  );

  // 6b. Isolasi tenant (B4). Semua pemeriksaan organisasi dilakukan di sini,
  //     SEBELUM satu baris pun diubah — termasuk sebelum mode `replace`
  //     menghapus data. Sebelumnya pemeriksaan konteks dilewati untuk mode
  //     `replace`, sehingga file organisasi A bisa menghapus pengelola, unit,
  //     anggota, dan audit organisasi B lalu menuliskan isinya sendiri.
  //     Pemeriksaan `organization_id` per baris ada di validateTenantRows()
  //     (langkah 7c) karena butuh allowlist tabel yang sama.
  validateTenantIsolation(payload, tablesToImport, db, mode, context);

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

  // 7c. Kepemilikan akun (B4): ORG_OWNER dan pengelola tidak boleh jatuh ke
  //     akun yang salah. Dijalankan sebelum transaksi, jadi file yang gagal di
  //     sini tidak mengubah apa pun.
  const kepemilikan = validateOrganizationOwners(payload, tablesToImport, db, context);
  validateOwnerGrant(payload, tablesToImport, db, context);
  // 7d. B11: pengelola organisasi di dalam berkas harus akun NYATA yang sudah
  //     ada di perangkat ini. Tanpa ini, `user_id` asing berubah menjadi akun
  //     penampung terkunci dan organisasi kehilangan pemilik yang bisa masuk.
  validateEntityAccounts(payload, tablesToImport, db, context);

  // 8. Kumpulkan user_id yang dirujuk file, supaya akun yang belum ada di database
  // tujuan bisa dibuat sebagai penampung terkunci sebelum baris lain dimasukkan.
  const referencedUserIds = collectReferencedUserIds(payload, tablesToImport);

  // 9. Eksekusi restore dalam transaksi
  let totalImported = 0;
  let placeholderCount = 0;
  // Baris file yang tidak dipakai karena mode merge mempertahankan data lokal.
  let skippedRows = 0;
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
      // Urutan hapus penting (B9): tabel yang kepemilikannya hanya bisa
      // ditelusuri lewat `unit_id` harus dihapus SEBELUM `organization_units`.
      // `audit_logs.unit_id` memakai ON DELETE SET NULL (migrasi 0001), jadi
      // begitu unit organisasi ini dihapus, baris audit warisan kehilangan
      // satu-satunya petunjuk pemiliknya dan DELETE berbasis unit tidak lagi
      // menemukan apa pun: riwayat audit lama tetap tinggal setelah "replace".
      // `memberships` tidak terpengaruh (unit_id-nya NOT NULL + CASCADE), tetapi
      // diurutkan bersama supaya aturan warisan selalu diperlakukan sama.
      const urutanHapus = tablesToImport.filter(t => LEGACY_OWNED_VIA_UNIT.has(t))
        .concat(tablesToImport.filter(t => !LEGACY_OWNED_VIA_UNIT.has(t)));
      for (const table of urutanHapus) {
        if (SCOPED_TABLES.has(table)) {
          // Baris warisan (organization_id NULL) ikut dihapus bila unitnya
          // milik organisasi ini — sama dengan aturan ekspor, supaya mode
          // replace benar-benar "hapus dulu, pulihkan kemudian".
          //
          // PENGECUALIAN: peran pemilik organisasi tidak pernah dihapus di sini.
          // Berkas yang dibuat sebelum ada pengelola (atau yang sengaja diubah)
          // bisa saja tidak memuat baris ORG_OWNER sama sekali; tanpa pengecualian
          // ini organisasi tujuan berakhir tanpa pemilik dan tidak ada seorang pun
          // yang bisa mengelolanya lagi. Baris pemilik yang sudah ada dibiarkan,
          // lalu baris dari file tetap ditulis di bawah (INSERT OR IGNORE
          // mencegah duplikat).
          if (table === 'organization_memberships') {
            db.prepare(
              `DELETE FROM "${table}" WHERE organization_id = ?
                 AND role_id NOT IN (${OWNER_ROLE_IDS.map(() => '?').join(', ')})`
            ).bind(context.organizationId, ...OWNER_ROLE_IDS).run();
          } else if (LEGACY_OWNED_VIA_UNIT.has(table)) {
            db.prepare(
              `DELETE FROM "${table}" WHERE organization_id = ?
                 OR (organization_id IS NULL AND unit_id IN
                     (SELECT id FROM organization_units WHERE organization_id = ?))`
            ).bind(context.organizationId, context.organizationId).run();
          } else {
            db.prepare(`DELETE FROM "${table}" WHERE organization_id = ?`)
              .bind(context.organizationId)
              .run();
          }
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
          const jumlah = upsertOrganization(
            db, row, mode, context && context.organizationId ? context.organizationId : null
          );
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
        const perubahan = res.meta && res.meta.changes ? res.meta.changes : 0;
        if (res.success) {
          inserted += (res.meta && res.meta.changes ? res.meta.changes : 1);
        }
        // Baris dari file yang TIDAK ditulis karena baris serupa sudah ada di
        // perangkat (mode merge selalu begini, mode empty saat memulihkan ke
        // perangkat yang masih berisi data). Itu memang perilaku yang benar,
        // tetapi sebelumnya tidak dilaporkan sama sekali: pengguna melihat
        // "Impor selesai" tanpa tahu sebagian isi file tidak dipakai. Tabel
        // katalog (roles/permissions) tidak dihitung — isinya sama di setiap
        // instalasi, jadi 0 perubahan di sana bukan hal yang perlu dilaporkan.
        if (perubahan === 0 && !REFERENCE_TABLES.has(table)) skippedRows += 1;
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

  // 9b. Laporan kepemilikan dibaca dari database SETELAH COMMIT (B8), bukan dari
  //     isi berkas: mode replace sengaja mempertahankan pemilik yang sudah ada di
  //     perangkat, jadi berkas saja tidak menggambarkan keadaan sebenarnya.
  const keadaanPemilik = (context && context.organizationId)
    ? readOwnerStateSetelahRestore(db, context.organizationId, context.actorUserId || null)
    : kepemilikan;

  return {
    imported: totalImported,
    tables: Object.keys(tablesImported),
    mode,
    result: totalImported > 0 ? 'SUCCESS' : 'NO_DATA',
    placeholderUsers: placeholderCount,
    // Hanya terisi pada mode merge: baris file yang dilewati karena data di
    // perangkat sudah ada dan dipertahankan. 0 berarti seluruh isi file masuk.
    skippedRows,
    // Kepemilikan setelah restore (B4). `ownerLockedIds` berisi akun pemilik
    // yang belum ada/aktif di perangkat ini — akun penampung terkunci hasil
    // restore di HP lain. Selama daftar itu tidak kosong, organisasi belum
    // punya pemilik yang bisa masuk di perangkat ini; pengguna perlu tahu agar
    // tidak mengira dirinya sudah memegang organisasi.
    ownerUserIds: keadaanPemilik.ownerUserIds,
    ownerLockedIds: keadaanPemilik.lockedOwnerIds,
    hasActiveOwner: keadaanPemilik.hasActiveOwner,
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
