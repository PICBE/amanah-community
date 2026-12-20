/**
 * Audit adversarial: isolasi tenant pada impor berkas backup.
 *
 * Bukan uji regresi — berkas ini SENGAJA tidak memakai akhiran `.test.js`
 * supaya `npm test` (glob `tests/**\/*.test.js`) tidak ikut menjalankannya dan
 * suite tetap hijau.
 *
 * Yang diukur adalah perilaku NYATA kode hari ini terhadap berkas backup yang
 * dibuat atau diubah di luar aplikasi. Setiap probe menjawab satu pertanyaan:
 * «apakah kebocoran/penyalahgunaan yang dijelaskan di sana TERJADI?»
 *
 *   AMAN  → tidak terjadi (impor menolak, atau data tidak berubah)
 *   BOCOR → terjadi, beserta buktinya di baris berikutnya
 *
 * Jalankan:
 *   node tests/audit/backup-adversarial.mjs
 *
 * Tidak ada kode produk yang diubah oleh skrip ini; semuanya bekerja pada
 * database SQLite `:memory:` yang baru dibuat.
 */
import { createTestDatabase } from '../../src/core/db.js';
import { exportBackup, importBackup } from '../../src/modules/backup/backupService.js';

const ORG_A = 'org_a';
const ORG_B = 'org_b';
const USER_A = 'usr_pemilik_a';
const USER_B = 'usr_pemilik_b';
const USER_LAIN = 'usr_anggota_lain';
const PW = 'rahasia123';

/* ------------------------------------------------------------------ bantu */

const hex = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

function hex2buf(h) {
  const b = new Uint8Array(h.length / 2);
  for (let i = 0; i < h.length; i += 2) b[i / 2] = parseInt(h.slice(i, i + 2), 16);
  return b;
}

/** Bungkus payload sembarang menjadi berkas backup terenkripsi yang sah. */
async function wrapPayload(payload, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveBits']
  );
  const raw = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, material, 256
  );
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt']);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(payload))
  );
  return JSON.stringify({
    amanah_backup: {
      alg: 'AES-GCM', kdf: 'PBKDF2-SHA256', kdfIter: 100000,
      salt: hex(salt), iv: hex(iv), ciphertext: hex(new Uint8Array(cipher))
    }
  });
}

/** Baca kembali isi berkas backup (untuk memeriksa apa yang benar-benar terbawa). */
async function bacaPayload(berkas, password) {
  const enc = JSON.parse(berkas).amanah_backup;
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveBits']
  );
  const raw = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hex2buf(enc.salt), iterations: enc.kdfIter, hash: 'SHA-256' },
    material, 256
  );
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: hex2buf(enc.iv) }, key, hex2buf(enc.ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

function seedUser(db, id, email, isActive = 1) {
  db.prepare(`
    INSERT INTO users (id, email, password_hash, full_name, is_active)
    VALUES (?, ?, ?, ?, ?)
  `).bind(id, email, 'pbkdf2_sha256$100000$aa$bb', 'Pengguna ' + id, isActive).run();
}

function seedOrg(db, id, code, name, ownerUserId) {
  db.prepare(`
    INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
    VALUES (?, ?, ?, ?, ?)
  `).bind(id, code, name, 'YAYASAN', ownerUserId).run();
}

function seedUnit(db, id, orgId, code, name) {
  db.prepare(`
    INSERT INTO organization_units (id, organization_id, code, name, institution_type)
    VALUES (?, ?, ?, ?, ?)
  `).bind(id, orgId, code, name, 'MASJID').run();
}

function seedOrgOwner(db, id, userId, orgId) {
  db.prepare(`
    INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
    VALUES (?, ?, ?, ?, ?)
  `).bind(id, userId, orgId, 'role_org_owner', 'ACTIVE').run();
}

function count(db, sql, ...params) {
  const stmt = db.prepare(sql);
  return (params.length ? stmt.bind(...params) : stmt).first('n');
}

/** Payload minimal milik organisasi A (satu unit + satu anggota). */
function payloadOrgA(extra = {}) {
  return {
    _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_A },
    data: {
      organizations: [{
        id: ORG_A, code: 'ORG-A', name: 'Organisasi A', legal_type: 'YAYASAN',
        is_active: 1, created_by_user_id: USER_A
      }],
      organization_units: [{
        id: 'unt_a', organization_id: ORG_A, code: 'MSJ-A',
        name: 'Masjid A', institution_type: 'MASJID', is_active: 1
      }],
      memberships: [{
        id: 'mbr_a', user_id: USER_LAIN, unit_id: 'unt_a', role_id: 'role_unit_member',
        status: 'ACTIVE', organization_id: ORG_A
      }],
      ...extra
    }
  };
}

/* ------------------------------------------------------------------ harness */

const hasil = [];

/**
 * @param {string} nama pertanyaan yang diuji
 * @param {string} bahaya kebocoran yang dicari
 * @param {() => Promise<string|void>} fn kembalikan teks bukti bila BOCOR,
 *   biarkan kosong bila AMAN. Galat apa pun dari jalur impor = AMAN (ditolak).
 */
async function probe(nama, bahaya, fn) {
  let nyata = 'AMAN';
  let catatan = '';
  try {
    const bukti = await fn();
    if (bukti) { nyata = 'BOCOR'; catatan = bukti; }
  } catch (e) {
    catatan = 'ditolak: ' + e.message;
  }
  hasil.push({ nama, bahaya, nyata, catatan });
}

/* ------------------------------------------------------------------ perangkat uji */

// Perangkat milik A: A (pemilik USER_A) dan B (pemilik USER_B), masing-masing
// satu unit. Akun USER_LAIN aktif di unit A — dipakai sebagai «orang lain».
function deviceMilikA() {
  const db = createTestDatabase();
  seedUser(db, USER_A, 'a@amanah.org');
  seedUser(db, USER_B, 'b@amanah.org');
  seedUser(db, USER_LAIN, 'lain@amanah.org');
  seedOrg(db, ORG_A, 'ORG-A', 'Organisasi A', USER_A);
  seedOrg(db, ORG_B, 'ORG-B', 'Organisasi B', USER_B);
  seedUnit(db, 'unt_a', ORG_A, 'MSJ-A', 'Masjid A');
  seedUnit(db, 'unt_b', ORG_B, 'MSJ-B', 'Masjid B');
  seedOrgOwner(db, 'omem_a', USER_A, ORG_A);
  seedOrgOwner(db, 'omem_b', USER_B, ORG_B);
  return db;
}

const KONTEKS_A = { organizationId: ORG_A, actorUserId: USER_A };

/* ------------------------------------------------------------------ skenario */

// 1. `organizations` tidak termasuk tabel berskop, jadi tidak ada pemeriksaan
//    organisasi per baris. Berkas A bisa membawa organisasi ketiga yang belum
//    ada di perangkat.
await probe(
  '1. Baris organisasi asing di dalam berkas A ikut dibuat',
  'file A menciptakan organisasi baru (org_c) yang tidak ada di perangkat',
  async () => {
    const db = deviceMilikA();
    const payload = payloadOrgA({
      organizations: [
        { id: ORG_A, code: 'ORG-A', name: 'Organisasi A', legal_type: 'YAYASAN', created_by_user_id: USER_A },
        { id: 'org_c', code: 'ORG-C', name: 'Organisasi Selundupan', legal_type: 'YAYASAN', created_by_user_id: USER_B }
      ]
    });
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'merge', KONTEKS_A);
    const ada = count(db, 'SELECT COUNT(*) AS n FROM organizations WHERE id = ?', 'org_c');
    return ada > 0 ? 'organisasi org_c tercipta; total organisasi di perangkat: ' +
      count(db, 'SELECT COUNT(*) AS n FROM organizations') : '';
  }
);

// 2. upsertOrganization mencocokkan lewat id/code untuk mode merge/replace,
//    sehingga baris organisasi B di berkas A MENIMPA identitas B.
await probe(
  '2. Berkas A menimpa identitas organisasi B di perangkat',
  'nama/kode organisasi B berubah di luar kerelaan pengurusnya',
  async () => {
    const db = deviceMilikA();
    const payload = payloadOrgA({
      organizations: [
        { id: ORG_A, code: 'ORG-A', name: 'Organisasi A', legal_type: 'YAYASAN', created_by_user_id: USER_A },
        { id: ORG_B, code: 'ORG-B-DIBUATULANG', name: 'Nama Diubah Berkas A', legal_type: 'YAYASAN', created_by_user_id: USER_B }
      ]
    });
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'merge', KONTEKS_A);
    const b = db.prepare('SELECT code, name FROM organizations WHERE id = ?').bind(ORG_B).first();
    return (b.code !== 'ORG-B' || b.name !== 'Organisasi B')
      ? 'organisasi B sekarang code=' + b.code + ', name=' + b.name : '';
  }
);

// 3. Tidak ada pemeriksaan bahwa peran ORG_OWNER di berkas hanya diberikan
//    kepada pemulih atau pengelola yang sudah ada, walau komentar di route
//    menyatakan begitu. Akun aktif milik orang lain bisa dijadikan pemilik.
await probe(
  '3. Berkas A menghibahkan ORG_OWNER kepada akun aktif orang lain',
  'wewenang penuh organisasi A berpindah tanpa persetujuan pemilik',
  async () => {
    const db = deviceMilikA();
    const payload = payloadOrgA({
      organization_memberships: [{
        id: 'omem_hibah', user_id: USER_LAIN, organization_id: ORG_A,
        role_id: 'role_org_owner', status: 'ACTIVE'
      }]
    });
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'merge', KONTEKS_A);
    const n = count(db,
      'SELECT COUNT(*) AS n FROM organization_memberships WHERE user_id = ? AND role_id = ?',
      USER_LAIN, 'role_org_owner');
    return n > 0 ? 'akun ' + USER_LAIN + ' kini ORG_OWNER di organisasi A' : '';
  }
);

// 4. Berkas tanpa `_meta.organizationId` (format lama) di perangkat tanpa
//    organisasi: apakah baris berskop bisa ditulis ke organisasi sembarang?
await probe(
  '4. Berkas tanpa _meta.organizationId menulis baris ke organisasi lain',
  'baris unit ditulis ke organization_id yang tidak ada hubungannya dengan pemulih',
  async () => {
    const db = createTestDatabase();
    seedUser(db, USER_A, 'a@amanah.org');
    const payload = payloadOrgA();
    delete payload._meta.organizationId;
    // Organisasi asing ikut dikirim supaya FOREIGN KEY tidak menahannya.
    payload.data.organizations.push({
      id: 'org_asing', code: 'ORG-ASING', name: 'Organisasi Asing',
      legal_type: 'YAYASAN', created_by_user_id: USER_A
    });
    payload.data.organization_units[0].organization_id = 'org_asing';
    payload.data.memberships[0].organization_id = 'org_asing';
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'empty', {
      organizationId: ORG_A, actorUserId: USER_A
    });
    const n = count(db,
      'SELECT COUNT(*) AS n FROM organization_units WHERE organization_id = ?', 'org_asing');
    return n > 0 ? n + ' unit tertulis ke org_asing, bukan ke organisasi pemulih' : '';
  }
);

// 5. KONTROL: berkas A dipulihkan ke konteks B harus ditolak.
await probe(
  '5. (kontrol) Berkas A dipulihkan ke konteks organisasi B',
  '_meta.organizationId tidak dibandingkan dengan konteks',
  async () => {
    const db = deviceMilikA();
    const berkasA = await exportBackup(db, PW, ORG_A);
    await importBackup(berkasA, PW, db, 'ses_a', 'merge', {
      organizationId: ORG_B, actorUserId: USER_B
    });
    return 'berkas A diterima di konteks B';
  }
);

// 6. KONTROL: baris berskop milik B di dalam berkas A ditolak.
await probe(
  '6. (kontrol) Berkas A membawa baris membership milik B',
  'satu baris organisasi B lolos lewat berkas A',
  async () => {
    const db = deviceMilikA();
    const payload = payloadOrgA();
    payload.data.memberships.push({
      id: 'mbr_b', user_id: USER_B, unit_id: 'unt_b', role_id: 'role_unit_owner',
      status: 'ACTIVE', organization_id: ORG_B
    });
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'merge', KONTEKS_A);
    return 'baris mbr_b (organisasi B) diterima';
  }
);

// 7. Mode replace mempertahankan baris ORG_OWNER lokal, tetapi laporan hasil
//    hanya melihat baris di dalam berkas — pengguna diberi kabar yang salah.
await probe(
  '7. Laporan hasil restore melaporkan hasActiveOwner padahal pemilik aktif',
  'pengguna diberi tahu organisasinya tanpa pemilik aktif padahal ada',
  async () => {
    const db = deviceMilikA();
    // Berkas dibuat SEBELUM pengelola ada (kasus yang memang ditangani mode
    // replace di baris `OWNER_ROLE_IDS`): file tidak membawa baris ORG_OWNER.
    const berkasA = await wrapPayload(payloadOrgA(), PW);
    const r = await importBackup(berkasA, PW, db, 'ses_a', 'replace', KONTEKS_A);
    const pemilik = count(db,
      'SELECT COUNT(*) AS n FROM organization_memberships WHERE organization_id = ? AND role_id = ?',
      ORG_A, 'role_org_owner');
    return (r.hasActiveOwner === false && pemilik > 0)
      ? 'ORG_OWNER aktif di perangkat: ' + pemilik + ', tetapi hasActiveOwner=' +
        r.hasActiveOwner + ' dan ownerUserIds=' + JSON.stringify(r.ownerUserIds) : '';
  }
);

// 8. KONTROL: akun penampung pemilik harus terkunci dan tanpa kata sandi sah.
await probe(
  '8. (kontrol) Akun penampung pemilik bisa dipakai masuk',
  'akun penampung aktif atau punya hash kata sandi yang sah',
  async () => {
    const db = createTestDatabase();
    const payload = payloadOrgA({
      organization_memberships: [{
        id: 'omem_a', user_id: USER_A, organization_id: ORG_A,
        role_id: 'role_org_owner', status: 'ACTIVE'
      }]
    });
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'empty', {
      organizationId: ORG_A
    });
    const u = db.prepare('SELECT password_hash, is_active FROM users WHERE id = ?').bind(USER_A).first();
    if (!u) return 'akun penampung tidak dibuat sama sekali';
    if (u.is_active !== 0) return 'akun penampung AKTIF (is_active=' + u.is_active + ')';
    if (String(u.password_hash).startsWith('pbkdf2_sha256$')) {
      return 'akun penampung punya hash kata sandi yang sah';
    }
    return '';
  }
);

// 9. Mode replace tidak menghapus baris warisan `organization_id NULL` pada
//    audit_logs (hanya `memberships` yang punya aturan itu).
//
//    Baris ujinya sengaja dibuat SETELAH berkas backup selesai diekspor: kalau
//    dibuat sebelumnya, baris itu ikut masuk ke dalam berkas (aturan B2) dan
//    muncul lagi setelah replace sebagai data hasil restore — itu perilaku
//    benar, bukan kebocoran. Yang diukur di sini hanya «apakah baris yang TIDAK
//    ada di dalam berkas ikut terhapus mode replace», karena `audit_logs.unit_id`
//    memakai ON DELETE SET NULL: begitu unitnya dihapus lebih dulu, baris ini
//    kehilangan satu-satunya petunjuk pemiliknya.
await probe(
  '9. Replace menyisakan audit_logs warisan milik organisasi A',
  'riwayat audit lama bertahan padahal mode replace menjanjikan ganti penuh',
  async () => {
    const db = deviceMilikA();
    const berkasA = await exportBackup(db, PW, ORG_A);
    db.prepare(`
      INSERT INTO audit_logs (id, unit_id, organization_id, actor_user_id, action, target_type, target_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind('adt_lama', 'unt_a', null, USER_A, 'UJI', 'unit', 'unt_a').run();
    await importBackup(berkasA, PW, db, 'ses_a', 'replace', KONTEKS_A);
    const n = count(db, 'SELECT COUNT(*) AS n FROM audit_logs WHERE id = ?', 'adt_lama');
    return n > 0 ? 'audit_logs warisan masih ada setelah replace' : '';
  }
);

// 10. Pertahanan berlapis: ekspor tanpa organizationId tidak dibatasi tenant.
//     Route selalu mengirim konteks, jadi ini hanya jaring pengaman.
await probe(
  '10. Ekspor dengan organizationId null membawa semua organisasi',
  'satu berkas memuat data lebih dari satu organisasi',
  async () => {
    const db = deviceMilikA();
    const isi = await bacaPayload(await exportBackup(db, PW, null), PW);
    const orgs = (isi.data?.organizations || []).map(o => o.id);
    return orgs.length > 1 ? orgs.length + ' organisasi dalam satu berkas: ' + orgs.join(', ') : '';
  }
);

// 11. Berkas milik organisasi sendiri, pelakunya anggota biasa tanpa wewenang
//     organisasi apa pun, dan peran yang diselundupkan BUKAN ORG_OWNER — jadi
//     `validateOwnerGrant()` (B6) tidak ikut memeriksa. Yang diuji penjaga B11:
//     akun yang tidak ada di perangkat ini diangkat jadi pengelola organisasi.
await probe(
  '11. Berkas A mengangkat akun tak dikenal sebagai pengelola organisasi',
  'akun usr_selundupan menjadi pengelola organisasi A tanpa dasar',
  async () => {
    const db = deviceMilikA();
    const payload = payloadOrgA({
      roles: [{
        id: 'role_org_bendahara', code: 'ORG_TREASURER', name: 'Bendahara Organisasi',
        scope: 'ORGANIZATION'
      }],
      organization_memberships: [{
        id: 'omem_selundupan', user_id: 'usr_selundupan', organization_id: ORG_A,
        role_id: 'role_org_bendahara', status: 'ACTIVE'
      }]
    });
    // USER_LAIN: anggota unit A, bukan pengelola organisasi, tanpa izin pemulih.
    await importBackup(await wrapPayload(payload, PW), PW, db, 'ses_a', 'merge', {
      organizationId: ORG_A, actorUserId: USER_LAIN
    });
    const n = count(db, 'SELECT COUNT(*) AS n FROM organization_memberships WHERE user_id = ?',
      'usr_selundupan');
    return n > 0 ? 'pengelola usr_selundupan tersimpan di organisasi A' : '';
  }
);

/* ------------------------------------------------------------------ laporan */

console.log('');
console.log('Audit adversarial impor backup — perilaku NYATA kode hari ini');
console.log('='.repeat(78));
for (const r of hasil) {
  const tanda = r.nyata === 'BOCOR' ? 'BOCOR ' : 'AMAN  ';
  console.log(`${tanda}  ${r.nama}`);
  if (r.nyata === 'BOCOR') console.log('        → ' + r.catatan);
  else if (r.catatan) console.log('        · ' + r.catatan);
}
const bocor = hasil.filter(r => r.nyata === 'BOCOR').length;
console.log('='.repeat(78));
console.log(`${hasil.length} probe, ${bocor} BOCOR, ${hasil.length - bocor} AMAN.`);
console.log('');
