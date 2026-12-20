import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { exportBackup, importBackup, checkAllowlistAgainstSchema } from '../../src/modules/backup/backupService.js';

const ORG_ID = 'org_owner_01';
const ORG_LOCKED = 'org_locked_01';
const USER_ID = 'usr_owner';
const UNIT_ID = 'unt_01';

/**
 * Siapkan satu organisasi lengkap dengan pemilik, unit, dan sesi aktif.
 * Semua nilai dikirim lewat parameter binding — tidak ada SQL yang dirangkai dari data.
 */
function seed(db) {
  db.prepare(`
    INSERT INTO users (id, email, phone, password_hash, full_name)
    VALUES (?, ?, ?, ?, ?)
  `).bind(
    USER_ID, 'owner@amanah.org', '08123456789',
    'pbkdf2_sha256$100000$aa$bb', 'Owner Amanah'
  ).run();

  db.prepare(`
    INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
    VALUES (?, ?, ?, ?, ?)
  `).bind(ORG_ID, 'ORG-001', 'Organisasi Owner', 'YAYASAN', USER_ID).run();

  db.prepare(`
    INSERT INTO organization_units (id, organization_id, code, name, institution_type)
    VALUES (?, ?, ?, ?, ?)
  `).bind(UNIT_ID, ORG_ID, 'MSJ-01', 'Masjid Uji', 'MASJID').run();

  db.prepare(`
    INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind('mbr_01', USER_ID, UNIT_ID, 'role_unit_owner', 'ACTIVE', ORG_ID).run();

  // Sesi aktif milik pemohon — harus bertahan setelah restore
  db.prepare(`
    INSERT INTO user_sessions (id, user_id, token_hash, expires_at)
    VALUES (?, ?, ?, ?)
  `).bind('ses_aktif', USER_ID, 'hash_sesi_aktif', '2099-01-01T00:00:00.000Z').run();
}

/** Hitung baris satu tabel. */
function count(db, table) {
  return db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).first('n');
}

/** Bongkar file backup tanpa lewat layanan, untuk memeriksa isinya. */
async function decryptPayload(backupJson, password) {
  const wrapper = JSON.parse(backupJson);
  const enc = wrapper.amanah_backup;
  const hex2buf = (hex) => {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
    return bytes;
  };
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

/** Bungkus payload sembarang menjadi file backup terenkripsi yang sah. */
async function wrapPayload(payload, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const hex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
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
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA256',
      kdfIter: 100000,
      salt: hex(salt),
      iv: hex(iv),
      ciphertext: hex(new Uint8Array(cipher))
    }
  });
}

describe('Backup & Restore — lingkup organisasi', () => {
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    seed(db);
  });

  it('Ekspor memakai .first() dan hanya memuat tabel organisasi', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    const payload = await decryptPayload(backup, 'rahasia123');

    assert.equal(payload._meta.organizationId, ORG_ID);
    assert.equal(payload.data.user_sessions, undefined, 'user_sessions tidak boleh diekspor');
    assert.equal(payload.data.platform_staff, undefined, 'platform_staff tidak boleh diekspor');
    assert.equal(payload.data.users, undefined, 'users tidak boleh diekspor (berisi password_hash)');
    assert.equal(payload.data.push_subscriptions, undefined, 'push_subscriptions tidak boleh diekspor');

    // Unit organisasi ini ada, unit asing tidak
    const unitIds = (payload.data.organization_units || []).map(u => u.id);
    assert.deepEqual(unitIds, [UNIT_ID]);
  });

  it('Restore ke database kosong memakai .first() dan mengembalikan data', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    // Database tujuan: kosong, hanya strukturnya
    const target = createTestDatabase();
    const result = await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(result.result, 'SUCCESS');
    assert.ok(result.imported > 0, 'harus ada baris yang diimpor');
    assert.equal(count(target, 'organization_units'), 1);
    assert.equal(count(target, 'memberships'), 1);
    assert.equal(count(target, 'organizations'), 1);
  });

  it('Impor dua kali tidak menggandakan data', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID });
    const sesudahSatu = {
      units: count(target, 'organization_units'),
      members: count(target, 'memberships'),
      orgs: count(target, 'organizations')
    };

    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'merge', { organizationId: ORG_ID, actorUserId: USER_ID });
    const sesudahDua = {
      units: count(target, 'organization_units'),
      members: count(target, 'memberships'),
      orgs: count(target, 'organizations')
    };

    assert.deepEqual(sesudahDua, sesudahSatu, 'impor kedua tidak boleh menambah baris');
  });

  it('Peran tingkat organisasi ikut terekspor dan terpulihkan (ADR 0002)', async () => {
    // Pengelola organisasi kedua: hanya ada di organization_memberships, tidak
    // punya keanggotaan unit sama sekali. Sejak Fase 2, dialah satu-satunya
    // sumber wewenang tingkat organisasi — kalau tidak ikut backup, restore ke
    // perangkat baru meninggalkan organisasi tanpa pengelola.
    db.prepare(`
      INSERT INTO users (id, email, phone, password_hash, full_name)
      VALUES (?, ?, ?, ?, ?)
    `).bind('usr_mgr', 'pengelola@amanah.org', '08120000000',
      'pbkdf2_sha256$100000$cc$dd', 'Pengelola Organisasi').run();

    db.prepare(`
      INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
      VALUES (?, ?, ?, ?, ?)
    `).bind(ORG_LOCKED, 'ORG-002', 'Organisasi Lain', 'YAYASAN', 'usr_mgr').run();

    db.prepare(`
      INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
      VALUES (?, ?, ?, ?, ?)
    `).bind('omem_01', 'usr_mgr', ORG_ID, 'role_org_owner', 'ACTIVE').run();

    // Baris organisasi lain: tidak boleh ikut terekspor.
    db.prepare(`
      INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
      VALUES (?, ?, ?, ?, ?)
    `).bind('omem_asing', 'usr_mgr', ORG_LOCKED, 'role_org_owner', 'ACTIVE').run();

    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    const payload = await decryptPayload(backup, 'rahasia123');

    assert.ok(payload.data.organization_memberships, 'tabel harus ada di payload');
    assert.deepEqual(
      payload.data.organization_memberships.map(r => r.id),
      ['omem_01'],
      'hanya pengelola organisasi ini yang diekspor'
    );

    // Restore ke perangkat kosong: pengelolanya harus selamat.
    //
    // Pelakunya adalah pengelola itu sendiri (kasus nyata: ia memulihkan backup
    // organisasinya di HP baru). Sejak B6/B11 gagal-tertutup, berkas yang
    // mengangkat pengelola yang akunnya belum ada di perangkat ini hanya
    // diterima bila pelakunya akun itu sendiri atau pengelola yang sudah ada di
    // sini — jadi memakai `USER_ID` (pemilik sumber, tidak berwenang di
    // perangkat kosong) membuat uji ini berubah menjadi uji penolakan.
    const target = createTestDatabase();
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', {
      organizationId: ORG_ID, actorUserId: 'usr_mgr'
    });
    assert.equal(count(target, 'organization_memberships'), 1);
    const pulih = target
      .prepare('SELECT user_id, organization_id, role_id, status FROM organization_memberships')
      .first();
    assert.equal(pulih.role_id, 'role_org_owner');
    assert.equal(pulih.status, 'ACTIVE');
    assert.equal(pulih.organization_id, ORG_ID);

    // Wewenangnya benar-benar berfungsi di database hasil restore.
    const peran = target
      .prepare(
        `SELECT r.code AS code FROM organization_memberships om
         JOIN roles r ON r.id = om.role_id
         WHERE om.user_id = ? AND om.organization_id = ? AND om.status = 'ACTIVE'`
      )
      .bind('usr_mgr', ORG_ID)
      .first();
    assert.ok(peran && peran.code === 'ORG_OWNER', 'pengelola harus tetap ORG_OWNER');

    // Impor kedua tidak menggandakan baris.
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'merge', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });
    assert.equal(count(target, 'organization_memberships'), 1);
  });

  it('Nilai berisi karakter SQL dan apostrof tersimpan sebagai data biasa', async () => {
    const namaAneh = `Masjid O'Brien; DROP TABLE memberships;-- \"emoji 🕌\nbaris dua`;

    db.prepare(`UPDATE organization_units SET name = ? WHERE id = ?`).bind(namaAneh, UNIT_ID).run();

    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID });

    const baris = target.prepare('SELECT name FROM organization_units WHERE id = ?').bind(UNIT_ID).first();
    assert.equal(baris.name, namaAneh, 'nilai harus utuh');
    assert.equal(count(target, 'memberships'), 1, 'tabel memberships harus tetap ada');
  });

  it('Nama tabel palsu dari file backup ditolak', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: { tabel_palsu: [{ id: 'x' }] }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /tidak diizinkan/
    );
  });

  it('Kolom palsu pada tabel yang dikenal ditolak', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_units: [{
          id: UNIT_ID, organization_id: ORG_ID, code: 'MSJ-01', name: 'Masjid Uji',
          institution_type: 'MASJID', kolom_selundupan: 'x'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /Kolom tidak dikenal/
    );
  });

  it('File yang membawa user_sessions atau token ditolak', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        user_sessions: [{ id: 'ses_palsu', user_id: USER_ID, token_hash: 'x', expires_at: '2099-01-01T00:00:00.000Z' }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /tidak diizinkan/
    );
  });

  it('File dengan organization_id berbeda ditolak saat mode empty/merge', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    await assert.rejects(
      () => importBackup(backup, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_LOCKED, actorUserId: USER_ID }),
      /tidak cocok/
    );
  });

  it('Kegagalan di tengah restore mengembalikan database ke keadaan semula', async () => {
    const target = createTestDatabase();
    seed(target);
    const sebelum = {
      units: count(target, 'organization_units'),
      members: count(target, 'memberships')
    };

    // Baris kedua melanggar CHECK institution_type → memaksa COMMIT gagal
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_units: [
          {
            id: 'unt_baru_1', organization_id: ORG_ID, code: 'MSJ-99',
            name: 'Masjid Baru Satu', institution_type: 'MASJID', is_active: 1
          },
          {
            id: 'unt_baru_2', organization_id: ORG_ID, code: 'MSJ-98',
            name: 'Masjid Baru Dua', institution_type: 'JENIS_TIDAK_ADA', is_active: 1
          }
        ]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', target, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /Gagal memulihkan|CHECK/
    );

    const sesudah = {
      units: count(target, 'organization_units'),
      members: count(target, 'memberships')
    };
    assert.deepEqual(sesudah, sebelum, 'database harus kembali ke keadaan semula');
    assert.equal(
      target.prepare('SELECT COUNT(*) AS n FROM organization_units WHERE id = ?').bind('unt_baru_1').first('n'),
      0,
      'baris pertama yang sempat masuk harus dibatalkan'
    );
  });

  it('Sesi aktif pemohon tetap ada setelah restore', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'merge', { organizationId: ORG_ID, actorUserId: USER_ID });

    const sesi = db.prepare('SELECT id FROM user_sessions WHERE id = ?').bind('ses_aktif').first();
    assert.ok(sesi, 'sesi aktif tidak boleh terhapus');
  });

  it('Password salah dan file korup ditolak', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    await assert.rejects(
      () => importBackup(backup, 'password_salah', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /Gagal mendekripsi/
    );

    await assert.rejects(
      () => importBackup('{ bukan json', 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /tidak valid/
    );

    await assert.rejects(
      () => importBackup(JSON.stringify({ sesuatu: 1 }), 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /tidak dikenali/
    );
  });

  it('Backup organisasi A tidak memasukkan data ke organisasi B', async () => {
    // Organisasi B yang sah, terpisah
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)
    `).bind('usr_b', 'pemilik-b@amanah.org', 'pbkdf2_sha256$100000$cc$dd', 'Pemilik B').run();
    db.prepare(`
      INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
      VALUES (?, ?, ?, ?, ?)
    `).bind(ORG_LOCKED, 'ORG-002', 'Organisasi B', 'YAYASAN', 'usr_b').run();

    const backupA = await exportBackup(db, 'rahasia123', ORG_ID);
    const payloadA = await decryptPayload(backupA, 'rahasia123');
    assert.equal(payloadA._meta.organizationId, ORG_ID, 'metadata harus menyebut organisasi A');

    // Memulihkan ke B lewat mode empty/merge harus ditolak
    await assert.rejects(
      () => importBackup(backupA, 'rahasia123', db, 'ses_aktif', 'merge', { organizationId: ORG_LOCKED, actorUserId: USER_ID }),
      /tidak cocok/
    );

    // Pastikan tidak ada satu pun unit A yang bocor ke B
    const unitA = db.prepare(
      'SELECT COUNT(*) AS n FROM organization_units WHERE organization_id = ? AND id = ?'
    ).bind(ORG_LOCKED, UNIT_ID).first('n');
    assert.equal(unitA, 0, 'data organisasi A tidak boleh masuk ke organisasi B');
  });

  it('Restore ke perangkat yang masih berisi data tidak gagal karena UNIQUE code', async () => {
    // Kasus nyata: HP login ulang (datanya masih ada) lalu memulihkan backup-nya
    // sendiri. Dulu berhenti di "UNIQUE constraint failed: organizations.code".
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    const sebelum = {
      orgs: count(db, 'organizations'),
      units: count(db, 'organization_units'),
      members: count(db, 'memberships')
    };

    const hasil = await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    assert.deepEqual(
      {
        orgs: count(db, 'organizations'),
        units: count(db, 'organization_units'),
        members: count(db, 'memberships')
      },
      sebelum,
      'tidak boleh ada baris ganda setelah restore ulang'
    );
  });

  it('Restore ke perangkat yang punya baris berskup organisasi tidak menggandakan data', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    seed(target);
    target.prepare(
      'INSERT INTO institution_profiles (unit_id, address, region) VALUES (?, ?, ?)'
    ).bind(UNIT_ID, 'Jl. Lama No. 1', 'Jawa Barat').run();
    target.prepare(
      'INSERT INTO member_profiles (user_id, birth_date, organization_id) VALUES (?, ?, ?)'
    ).bind(USER_ID, '1990-01-01', ORG_ID).run();

    const hasil = await importBackup(backup, 'rahasia123', target, 'ses_aktif', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(count(target, 'institution_profiles'), 1);
    assert.equal(count(target, 'member_profiles'), 1);
    assert.equal(count(target, 'organizations'), 1);
  });

  it('Code organisasi yang sama dengan id berbeda diadopsi saat mode merge', async () => {
    // Setelah instalasi ulang organisasi yang sama punya id baru tetapi code
    // tetap. Mode merge harus memperbarui organisasi yang ada dan menempelkan
    // unit/anggota ke id nyata itu, bukan membuat organisasi kembar.
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    target.prepare(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
    ).bind(USER_ID, 'owner@amanah.org', 'pbkdf2_sha256$100000$aa$bb', 'Owner Amanah').run();
    target.prepare(
      'INSERT INTO organizations (id, code, name, legal_type, created_by_user_id) VALUES (?, ?, ?, ?, ?)'
    ).bind('org_baru', 'ORG-001', 'Nama Sebelum Restore', 'YAYASAN', USER_ID).run();

    const hasil = await importBackup(backup, 'rahasia123', target, 'ses_aktif', 'merge', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(count(target, 'organizations'), 1, 'tidak boleh ada organisasi kembar');

    const org = target.prepare('SELECT id, name FROM organizations').first();
    assert.equal(org.id, 'org_baru', 'organisasi lama dipertahankan, bukan diganti id baru');
    assert.equal(org.name, 'Organisasi Owner', 'identitas organisasi disegarkan dari file');

    const unit = target.prepare('SELECT organization_id FROM organization_units WHERE id = ?').bind(UNIT_ID).first();
    assert.equal(unit.organization_id, 'org_baru', 'unit harus menempel ke id organisasi yang nyata');

    const anggota = target.prepare('SELECT organization_id FROM memberships WHERE id = ?').bind('mbr_01').first();
    assert.equal(anggota.organization_id, 'org_baru');
  });

  it('Mode empty tetap menolak code yang dipakai organisasi lain', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    target.prepare(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
    ).bind('usr_lain', 'lain@amanah.org', 'pbkdf2_sha256$100000$ee$ff', 'Pemilik Lain').run();
    target.prepare(
      'INSERT INTO organizations (id, code, name, legal_type, created_by_user_id) VALUES (?, ?, ?, ?, ?)'
    ).bind('org_lain', 'ORG-001', 'Organisasi Lain', 'YAYASAN', 'usr_lain').run();

    await assert.rejects(
      () => importBackup(backup, 'rahasia123', target, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /sudah dipakai organisasi lain/
    );

    assert.equal(count(target, 'organizations'), 1, 'database tujuan harus utuh setelah penolakan');
    assert.equal(count(target, 'organization_units'), 0, 'tidak ada unit yang boleh masuk');
  });

  it('Allowlist tabel backup sama persis dengan skema nyata', () => {
    // Ekspor memakai SELECT *, jadi kolom yang lupa didaftarkan di TABLE_COLUMNS
    // tidak membuat ekspor gagal — impornya yang menolak seluruh file. Uji ini
    // menangkap selisih itu lebih awal (kasus nyata: audit_logs.organization_id).
    const selisih = checkAllowlistAgainstSchema(db);
    assert.deepEqual(selisih, [], 'ada kolom skema yang tidak cocok dengan allowlist');
  });

  it('File backup buatan sendiri bisa dipulihkan utuh, termasuk audit_logs', async () => {
    db.prepare(`
      INSERT INTO audit_logs (id, unit_id, organization_id, actor_user_id, action, target_type, target_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind('adt_01', UNIT_ID, ORG_ID, USER_ID, 'UNIT_CREATE', 'unit', UNIT_ID).run();

    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    const target = createTestDatabase();
    const hasil = await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(count(target, 'audit_logs'), 1, 'baris audit_logs harus ikut pulih');
    const audit = target.prepare('SELECT organization_id, action FROM audit_logs').first();
    assert.equal(audit.organization_id, ORG_ID);
    assert.equal(audit.action, 'UNIT_CREATE');
  });

  it('Peran PLATFORM/UNIT tidak bisa dipakai sebagai peran tingkat organisasi', async () => {
    // organization_memberships satu-satunya sumber wewenang tingkat organisasi
    // (ADR 0002). File yang diubah manual tidak boleh menempelkan peran PLATFORM
    // atau UNIT ke baris itu — hasilnya wewenang lintas unit tanpa keputusan.
    for (const roleId of ['role_platform_owner', 'role_unit_owner', 'role_platform_support']) {
      const payload = {
        _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
        data: {
          organization_memberships: [{
            id: 'omem_palsu', user_id: USER_ID, organization_id: ORG_ID,
            role_id: roleId, status: 'ACTIVE'
          }]
        }
      };
      const file = await wrapPayload(payload, 'rahasia123');

      await assert.rejects(
        () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
        /bukan ORGANIZATION/,
        'peran ' + roleId + ' harus ditolak'
      );
    }
    assert.equal(count(db, 'organization_memberships'), 0, 'tidak ada baris yang boleh masuk');
  });

  it('Peran organisasi yang tidak dikenal ditolak dengan pesan jelas, bukan galat kunci asing', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_memberships: [{
          id: 'omem_hantu', user_id: USER_ID, organization_id: ORG_ID,
          role_id: 'role_hantu_tidak_ada', status: 'ACTIVE'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /tidak dikenal di database tujuan/
    );
  });

  it('Status peran tingkat organisasi divalidasi sebelum transaksi berjalan', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_memberships: [{
          id: 'omem_status', user_id: USER_ID, organization_id: ORG_ID,
          role_id: 'role_org_owner', status: 'AKTIF'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /Status anggota tidak valid: AKTIF/
    );
  });

  it('organization_memberships menolak kolom di luar allowlist (token undangan)', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_memberships: [{
          id: 'omem_token', user_id: USER_ID, organization_id: ORG_ID,
          role_id: 'role_org_owner', status: 'ACTIVE', invite_token_hash: 'palsu'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID, actorUserId: USER_ID }),
      /Kolom tidak dikenal/
    );
  });

  it('memberships organisasi lain tidak ikut terekspor (B1)', async () => {
    // Sebelum perbaikan, `memberships` tidak ada di SCOPED_TABLES sehingga file
    // backup satu organisasi membawa daftar anggota SEMUA organisasi.
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)
    `).bind('usr_b', 'pemilik-b@amanah.org', 'pbkdf2_sha256$100000$cc$dd', 'Pemilik B').run();
    db.prepare(`
      INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
      VALUES (?, ?, ?, ?, ?)
    `).bind(ORG_LOCKED, 'ORG-002', 'Organisasi B', 'YAYASAN', 'usr_b').run();
    db.prepare(`
      INSERT INTO organization_units (id, organization_id, code, name, institution_type)
      VALUES (?, ?, ?, ?, ?)
    `).bind('unt_b', ORG_LOCKED, 'MSJ-02', 'Masjid B', 'MASJID').run();
    db.prepare(`
      INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind('mbr_b', 'usr_b', 'unt_b', 'role_unit_owner', 'ACTIVE', ORG_LOCKED).run();

    const payload = await decryptPayload(await exportBackup(db, 'rahasia123', ORG_ID), 'rahasia123');
    const ids = (payload.data.memberships || []).map(m => m.id);

    assert.deepEqual(ids, ['mbr_01'], 'hanya keanggotaan organisasi A yang boleh ikut');
  });

  it('Baris memberships warisan (organization_id NULL) diikutkan bila unitnya milik organisasi ini (B2)', async () => {
    // Baris sebelum migrasi 0010 tidak punya organization_id. Menyaring dengan
    // `organization_id = ?` saja membuatnya hilang diam-diam dari backup.
    db.prepare(`
      INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
      VALUES (?, ?, ?, ?, ?, NULL)
    `).bind('mbr_lama', USER_ID, UNIT_ID, 'role_unit_treasurer', 'ACTIVE').run();

    // Baris warisan yang unitnya milik organisasi lain: TIDAK boleh ikut, karena
    // tidak ada bukti baris itu milik organisasi pemohon.
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)
    `).bind('usr_x', 'asing@amanah.org', 'pbkdf2_sha256$100000$ee$ff', 'Pengguna Asing').run();
    db.prepare(`
      INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
      VALUES (?, ?, ?, ?, ?)
    `).bind(ORG_LOCKED, 'ORG-002', 'Organisasi B', 'YAYASAN', 'usr_x').run();
    db.prepare(`
      INSERT INTO organization_units (id, organization_id, code, name, institution_type)
      VALUES (?, ?, ?, ?, ?)
    `).bind('unt_x', ORG_LOCKED, 'MSJ-02', 'Masjid B', 'MASJID').run();
    db.prepare(`
      INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
      VALUES (?, ?, ?, ?, ?, NULL)
    `).bind('mbr_asing', 'usr_x', 'unt_x', 'role_unit_owner', 'ACTIVE').run();

    const payload = await decryptPayload(await exportBackup(db, 'rahasia123', ORG_ID), 'rahasia123');
    const ids = (payload.data.memberships || []).map(m => m.id).sort();

    assert.deepEqual(ids, ['mbr_01', 'mbr_lama']);
  });

  it('Mode replace ikut menghapus baris warisan milik organisasi ini (B2)', async () => {
    db.prepare(`
      INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
      VALUES (?, ?, ?, ?, ?, NULL)
    `).bind('mbr_lama', USER_ID, UNIT_ID, 'role_unit_treasurer', 'ACTIVE').run();

    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    db.prepare('DELETE FROM memberships WHERE id = ?').bind('mbr_lama').run();

    const hasil = await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'replace', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });
    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(
      count(db, 'memberships'), 2,
      'dua keanggotaan (satu normal, satu warisan) harus kembali setelah replace'
    );
  });

  it('Mode merge melaporkan baris yang dilewati (B3)', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    const hasil = await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'merge', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    assert.ok(hasil.skippedRows > 0, 'baris yang sudah ada harus dihitung sebagai dilewati');
  });

  it('Mode replace tidak menghapus pemilik organisasi yang tidak ada di file (B4)', async () => {
    // File dibuat SEBELUM ada pengelola: isinya tidak memuat baris ORG_OWNER.
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    db.prepare(`
      INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
      VALUES (?, ?, ?, ?, ?)
    `).bind('omem_lokal', USER_ID, ORG_ID, 'role_org_owner', 'ACTIVE').run();

    const hasil = await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'replace', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    const pemilik = db.prepare(
      'SELECT user_id FROM organization_memberships WHERE organization_id = ? AND role_id = ?'
    ).bind(ORG_ID, 'role_org_owner').first();
    assert.ok(pemilik, 'organisasi tidak boleh berakhir tanpa pemilik setelah replace');
    assert.equal(pemilik.user_id, USER_ID);
  });

  it('Hasil impor melaporkan pemilik yang akunnya masih terkunci (B4)', async () => {
    // Pemilik di file belum ada di perangkat tujuan: akun penampung terkunci
    // dibuat, dan organisasi belum punya pemilik yang bisa masuk di sini.
    db.prepare(`
      INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
      VALUES (?, ?, ?, ?, ?)
    `).bind('omem_owner', USER_ID, ORG_ID, 'role_org_owner', 'ACTIVE').run();
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    const hasil = await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.deepEqual(hasil.ownerUserIds, [USER_ID]);
    assert.deepEqual(hasil.ownerLockedIds, [USER_ID], 'pemilik belum bisa masuk di sini');
    assert.equal(hasil.hasActiveOwner, false);
  });

  it('Pemilik yang akunnya aktif dilaporkan sebagai pemilik yang bisa masuk (B4)', async () => {
    db.prepare(`
      INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
      VALUES (?, ?, ?, ?, ?)
    `).bind('omem_owner', USER_ID, ORG_ID, 'role_org_owner', 'ACTIVE').run();
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    // Perangkat yang sudah punya akun pemilik itu (kasus: restore di HP sendiri).
    const target = createTestDatabase();
    seed(target);

    const hasil = await importBackup(backup, 'rahasia123', target, 'ses_aktif', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.deepEqual(hasil.ownerUserIds, [USER_ID]);
    assert.deepEqual(hasil.ownerLockedIds, []);
    assert.equal(hasil.hasActiveOwner, true);
  });

  it('Mode replace mempertahankan pemilik lokal dan laporannya dibaca dari database (B8)', async () => {
    // Berkas memuat pemilik usr_owner; perangkat tujuan sudah punya pemilik lain
    // (usr_lokal) yang tidak ada di berkas. Mode replace sengaja TIDAK menghapus
    // baris ORG_OWNER lokal, jadi laporan "organisasi tanpa pemilik aktif" yang
    // dihitung dari isi berkas saja akan menyesatkan.
    db.prepare(`
      INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
      VALUES (?, ?, ?, ?, ?)
    `).bind('omem_src', USER_ID, ORG_ID, 'role_org_owner', 'ACTIVE').run();
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    target.prepare(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
    ).bind('usr_lokal', 'lokal@amanah.org', 'pbkdf2_sha256$100000$11$22', 'Pemilik Lokal').run();
    target.prepare(
      'INSERT INTO organizations (id, code, name, legal_type, created_by_user_id) VALUES (?, ?, ?, ?, ?)'
    ).bind(ORG_ID, 'ORG-001', 'Organisasi Lokal', 'YAYASAN', 'usr_lokal').run();
    target.prepare(
      'INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status) VALUES (?, ?, ?, ?, ?)'
    ).bind('omem_lokal', 'usr_lokal', ORG_ID, 'role_org_owner', 'ACTIVE').run();

    // Tanpa `actorUserId`: `validateOwnerGrant()` (B6) sengaja menolak berkas
    // yang mengangkat pemilik lain begitu pelakunya diketahui. Uji ini memeriksa
    // jalur laporan, jadi pelakunya tidak diisi.
    const hasil = await importBackup(backup, 'rahasia123', target, 'ses_lokal', 'replace', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.ok(hasil.ownerUserIds.includes('usr_lokal'), 'pemilik lokal harus terlihat di laporan');
    assert.ok(hasil.ownerUserIds.includes(USER_ID), 'pemilik dari berkas tetap dilaporkan');
    assert.ok(hasil.ownerLockedIds.includes(USER_ID), 'akun berkas memang belum ada di perangkat ini');
    assert.ok(!hasil.ownerLockedIds.includes('usr_lokal'), 'akun aktif tidak boleh dilaporkan terkunci');
    assert.equal(hasil.hasActiveOwner, true, 'organisasi masih punya pemilik yang bisa masuk');
  });

  it('Ekspor tanpa menyebut organisasi ditolak, bukan mengeluarkan semua tenant', async () => {
    await assert.rejects(
      () => exportBackup(db, 'rahasia123'),
      /harus menyebutkan satu organisasi/
    );
    await assert.rejects(
      () => exportBackup(db, 'rahasia123', ''),
      /harus menyebutkan satu organisasi/
    );
  });

  it('Berkas lama tanpa organisasi asal tetap tidak bisa menulis ke organisasi lain (B7)', async () => {
    // Berkas format lama (tanpa `_meta.organizationId`) hanya diterima di
    // perangkat yang belum punya organisasi. Dulu cabang itu `return` sebelum
    // `validateScopedRows()` dipanggil, sehingga baris berskop bebas menunjuk
    // organisasi mana pun yang ikut di dalam berkas.
    const perangkatKosong = createTestDatabase();
    perangkatKosong.prepare(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
    ).bind(USER_ID, 'owner@amanah.org', 'pbkdf2_sha256$100000$aa$bb', 'Owner Amanah').run();

    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0' },
      data: {
        organizations: [{
          id: ORG_ID, code: 'ORG-001', name: 'Organisasi Owner',
          legal_type: 'YAYASAN', created_by_user_id: USER_ID
        }],
        organization_units: [{
          id: 'unt_asing', organization_id: ORG_LOCKED, code: 'MSJ-99',
          name: 'Masjid Asing', institution_type: 'MASJID'
        }]
      }
    };

    await assert.rejects(
      async () => importBackup(
        await wrapPayload(payload, 'rahasia123'), 'rahasia123', perangkatKosong, 'ses_1', 'empty', {
        organizationId: ORG_ID, actorUserId: USER_ID
      }),
      /tanpa keterangan organisasi asal/
    );
    assert.equal(
      perangkatKosong.prepare(
        'SELECT COUNT(*) AS n FROM organization_units WHERE organization_id = ?'
      ).bind(ORG_LOCKED).first('n'),
      0,
      'tidak boleh ada unit yang tertulis ke organisasi lain'
    );
  });

  it('Berkas lama tanpa organisasi asal yang menunjuk organisasi tujuan tetap diterima (B7)', async () => {
    const perangkatKosong = createTestDatabase();
    perangkatKosong.prepare(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
    ).bind(USER_ID, 'owner@amanah.org', 'pbkdf2_sha256$100000$aa$bb', 'Owner Amanah').run();

    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0' },
      data: {
        organizations: [{
          id: ORG_ID, code: 'ORG-001', name: 'Organisasi Owner',
          legal_type: 'YAYASAN', created_by_user_id: USER_ID
        }],
        organization_units: [{
          id: UNIT_ID, organization_id: ORG_ID, code: 'MSJ-01',
          name: 'Masjid Uji', institution_type: 'MASJID'
        }]
      }
    };

    const hasil = await importBackup(
      await wrapPayload(payload, 'rahasia123'), 'rahasia123', perangkatKosong, 'ses_1', 'empty', {
        organizationId: ORG_ID, actorUserId: USER_ID
      }
    );
    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(
      perangkatKosong.prepare(
        'SELECT COUNT(*) AS n FROM organization_units WHERE organization_id = ?'
      ).bind(ORG_ID).first('n'),
      1
    );
  });

  it('Mode replace menghapus audit_logs warisan sebelum unitnya hilang (B9)', async () => {
    // `audit_logs.unit_id` memakai ON DELETE SET NULL. Kalau unit organisasi
    // dihapus lebih dulu, baris audit warisan (organization_id NULL) kehilangan
    // satu-satunya petunjuk pemiliknya dan tidak pernah terhapus: mode replace
    // menjanjikan ganti penuh, tetapi riwayat organisasi ini tetap tinggal.
    db.prepare(
      'INSERT INTO organizations (id, code, name, legal_type, created_by_user_id) VALUES (?, ?, ?, ?, ?)'
    ).bind(ORG_LOCKED, 'ORG-002', 'Organisasi Lain', 'YAYASAN', USER_ID).run();
    db.prepare(
      'INSERT INTO organization_units (id, organization_id, code, name, institution_type) VALUES (?, ?, ?, ?, ?)'
    ).bind('unt_asing', ORG_LOCKED, 'MSJ-02', 'Masjid Lain', 'MASJID').run();

    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const audit = db.prepare(`
      INSERT INTO audit_logs (id, unit_id, organization_id, actor_user_id, action, target_type, target_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    audit.bind('adt_lama', UNIT_ID, null, USER_ID, 'UJI', 'unit', UNIT_ID).run();
    audit.bind('adt_asing', 'unt_asing', null, USER_ID, 'UJI', 'unit', 'unt_asing').run();

    const hasil = await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'replace', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });
    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE id = ?").bind('adt_lama').first('n'),
      0,
      'audit warisan milik organisasi ini harus ikut terhapus'
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE id = ?").bind('adt_asing').first('n'),
      1,
      'audit milik organisasi lain tidak boleh tersentuh'
    );
  });

  it('Berkas yang menyelipkan pengelola tak dikenal ditolak bila pelakunya tanpa wewenang (B11)', async () => {
    // Pelaku tidak memegang peran/pengelola apa pun, dan akun yang ditempelkan
    // berkas tidak ada di perangkat ini. Dulu berkas seperti ini lolos:
    // `collectReferencedUserIds()` membuat akun penampung terkunci, jadi
    // organisasi berakhir dengan pengelola yang tidak bisa masuk.
    // Peran sengaja bukan ORG_OWNER: kasus pemilik sudah dijaga
    // `validateOwnerGrant()` (B6), jadi di sini yang diuji penjaga B11 untuk
    // SEMUA peran berskop ORGANIZATION.
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        roles: [{
          id: 'role_org_bendahara', code: 'ORG_TREASURER', name: 'Bendahara Organisasi',
          scope: 'ORGANIZATION'
        }],
        organization_memberships: [{
          id: 'omem_selundupan', user_id: 'usr_selundupan', organization_id: ORG_ID,
          role_id: 'role_org_bendahara', status: 'ACTIVE'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', {
        organizationId: ORG_ID, actorUserId: 'usr_pelaku_biasa'
      }),
      /memberikan wewenang pengelola organisasi kepada akun lain \(usr_selundupan\) tanpa dasar/
    );

    assert.equal(count(db, 'organization_memberships'), 0, 'tidak ada pengelola yang boleh masuk');
    assert.ok(
      !db.prepare('SELECT 1 AS ada FROM users WHERE id = ?').bind('usr_selundupan').first(),
      'akun penampung tidak boleh dibuat sebelum pemeriksaan lolos'
    );
  });

  it('Nama akun di dalam berkas bukan bukti: akun penampung tetap ditolak (B11)', async () => {
    // Tabel `users` tidak pernah ikut berkas (`EXPORT_TABLES`), jadi nama akun
    // hanya bisa datang dari database perangkat ini. Uji ini menjaga agar
    // pemeriksaan tidak pernah "melunak" dengan menerima identitas dari berkas:
    // akun yang hanya punya nama di berkas tetap dianggap tidak ada.
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        users: [{
          id: 'usr_selundupan',
          full_name: 'Owner Amanah',
          is_active: 1
        }],
        organization_memberships: [{
          id: 'omem_selundupan', user_id: 'usr_selundupan', organization_id: ORG_ID,
          role_id: 'role_org_owner', status: 'ACTIVE'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', {
        organizationId: ORG_ID, actorUserId: 'usr_pelaku_biasa'
      }),
      /tidak diizinkan untuk impor: users/,
      'tabel users tidak boleh ikut berkas; identitas akun hanya dari database'
    );
  });

  it('Pelaku boleh memulihkan baris pengelolanya sendiri (B11)', async () => {
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_memberships: [{
          id: 'omem_aku', user_id: USER_ID, organization_id: ORG_ID,
          role_id: 'role_org_owner', status: 'ACTIVE'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    const hasil = await importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', {
      organizationId: ORG_ID, actorUserId: USER_ID
    });

    assert.equal(hasil.result, 'SUCCESS');
    assert.equal(count(db, 'organization_memberships'), 1);
  });

  it('Tanpa pelaku, pemulihan ditolak: penjagaan B11 gagal-tertutup', async () => {
    // Dulu pemeriksaan ini dilewati bila `actorUserId` tidak dikirim, dengan
    // alasan "skrip dan uji memanggil importBackup() langsung". Akibatnya jalur
    // mana pun yang lupa mengisi pelaku kehilangan penjagaan B11 secara utuh.
    // Sekarang ketiadaan pelaku adalah alasan menolak, sama seperti
    // `validateOwnerGrant()` (B6): `importBackup()` menolak lebih dulu (§0) dan
    // `validateEntityAccounts()` menolak lagi bila dipanggil terpisah.
    const payload = {
      _meta: { app: 'amanah-community', version: '0.2.0', organizationId: ORG_ID },
      data: {
        organization_memberships: [{
          id: 'omem_tanpa_aktor', user_id: 'usr_selundupan', organization_id: ORG_ID,
          role_id: 'role_org_owner', status: 'ACTIVE'
        }]
      }
    };
    const file = await wrapPayload(payload, 'rahasia123');

    await assert.rejects(
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', {
        organizationId: ORG_ID
      }),
      /tanpa identitas pemulih ditolak/
    );
    assert.equal(count(db, 'organization_memberships'), 0, 'tidak boleh ada baris yang ditulis');
  });

  it('Isi backup tidak memuat password hash, token, atau kunci VAPID', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);
    const payload = await decryptPayload(backup, 'rahasia123');
    const teks = JSON.stringify(payload);

    assert.ok(!teks.includes('pbkdf2_sha256$'), 'password hash tidak boleh ada di file backup');
    assert.ok(!teks.includes('hash_sesi_aktif'), 'token sesi tidak boleh ada di file backup');
    assert.ok(!/vapid/i.test(teks), 'kunci VAPID tidak boleh ada di file backup');
  });
});
