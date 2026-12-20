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
      organizationId: ORG_ID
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
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', { organizationId: ORG_ID });
    const sesudahSatu = {
      units: count(target, 'organization_units'),
      members: count(target, 'memberships'),
      orgs: count(target, 'organizations')
    };

    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'merge', { organizationId: ORG_ID });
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
    const target = createTestDatabase();
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', {
      organizationId: ORG_ID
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
      organizationId: ORG_ID
    });
    assert.equal(count(target, 'organization_memberships'), 1);
  });

  it('Nilai berisi karakter SQL dan apostrof tersimpan sebagai data biasa', async () => {
    const namaAneh = `Masjid O'Brien; DROP TABLE memberships;-- \"emoji 🕌\nbaris dua`;

    db.prepare(`UPDATE organization_units SET name = ? WHERE id = ?`).bind(namaAneh, UNIT_ID).run();

    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    const target = createTestDatabase();
    await importBackup(backup, 'rahasia123', target, 'ses_baru', 'empty', { organizationId: ORG_ID });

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
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
      /tidak diizinkan/
    );
  });

  it('File dengan organization_id berbeda ditolak saat mode empty/merge', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    await assert.rejects(
      () => importBackup(backup, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_LOCKED }),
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
      () => importBackup(file, 'rahasia123', target, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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

    await importBackup(backup, 'rahasia123', db, 'ses_aktif', 'merge', { organizationId: ORG_ID });

    const sesi = db.prepare('SELECT id FROM user_sessions WHERE id = ?').bind('ses_aktif').first();
    assert.ok(sesi, 'sesi aktif tidak boleh terhapus');
  });

  it('Password salah dan file korup ditolak', async () => {
    const backup = await exportBackup(db, 'rahasia123', ORG_ID);

    await assert.rejects(
      () => importBackup(backup, 'password_salah', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
      /Gagal mendekripsi/
    );

    await assert.rejects(
      () => importBackup('{ bukan json', 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
      /tidak valid/
    );

    await assert.rejects(
      () => importBackup(JSON.stringify({ sesuatu: 1 }), 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      () => importBackup(backupA, 'rahasia123', db, 'ses_aktif', 'merge', { organizationId: ORG_LOCKED }),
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
      organizationId: ORG_ID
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
      organizationId: ORG_ID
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
      organizationId: ORG_ID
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
      () => importBackup(backup, 'rahasia123', target, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      organizationId: ORG_ID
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
        () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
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
      () => importBackup(file, 'rahasia123', db, 'ses_aktif', 'empty', { organizationId: ORG_ID }),
      /Kolom tidak dikenal/
    );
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
