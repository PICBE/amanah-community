import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes lanjutan tinjauan keamanan:
 *   1. Bentuk respons POST /api/units/invite untuk tiga keadaan email
 *      (belum terdaftar, sudah anggota, punya undangan PENDING).
 *   2. Cakupan pencabutan sesi pada removeMember() dan apakah sesi yang sama
 *      tetap bisa memakai unit LAIN yang keanggotaannya masih aktif.
 *
 * Model perizinan mengikuti seed migrasi 0001:
 *   member:invite → OWNER, KETUA   member:remove → OWNER
 */

describe('Security: respons undangan dan pencabutan sesi', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    // Token undangan mentah hanya dikembalikan di ENVIRONMENT 'development'.
    env = { DB: db, ENVIRONMENT: 'development' };
  });

  /* ------------------------------------------------------------ bantuan */

  async function apiCall(path, { method = 'GET', body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    const res = await worker.fetch(req, env);
    const raw = await res.text();
    return { status: res.status, raw, data: raw ? JSON.parse(raw) : null, headers: res.headers };
  }

  async function daftar(email) {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName: email.split('@')[0] }
    });
    assert.equal(reg.status, 201, 'registrasi harus berhasil');
    return login(email);
  }

  async function login(email) {
    const res = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(res.status, 200, 'login harus berhasil');
    return { token: res.data.data.token, userId: res.data.data.user.id, email };
  }

  async function buatOrgDenganUnit(token, code) {
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      token,
      body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(org.status, 201, 'pembuatan organisasi harus berhasil');
    const unit = await apiCall('/api/units', {
      method: 'POST',
      token,
      body: {
        organizationId: org.data.data.id,
        code: `UNIT-${code}`,
        name: `Unit ${code}`,
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201, 'unit pertama harus bisa dibuat');
    return { orgId: org.data.data.id, unitId: unit.data.data.id };
  }

  function tandaiAnggota(userId, unitId, roleCode) {
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran ${roleCode} harus ada di seed`);
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
       VALUES (?, ?, ?, ?, 'ACTIVE', (SELECT organization_id FROM organization_units WHERE id = ?))`
    )
      .bind(`mbr_test_${userId}_${unitId}_${roleCode}`, userId, unitId, role.id, unitId)
      .run();
  }

  function undang(token, unitId, roleCode, email) {
    return apiCall('/api/units/invite', {
      method: 'POST',
      token,
      body: { unitId, roleCode, email }
    });
  }

  /* ================================================================
   * 1. RESPONS UNDANGAN: tiga keadaan email
   * ================================================================ */

  it('tiga keadaan email menghasilkan status HTTP, bentuk JSON, dan pesan yang sama', async () => {
    const owner = await daftar('owner-banding@amanah.org');
    const anggota = await daftar('anggota-banding@amanah.org');
    const pending = await daftar('pending-banding@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-BANDING');

    // Keadaan 2: email sudah anggota aktif unit ini
    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');

    // Keadaan 3: email punya undangan PENDING
    const pra = await undang(owner.token, unitId, 'ANGGOTA', pending.email);
    assert.equal(pra.status, 201);

    // Keadaan 1: email belum pernah terdaftar
    const belumTerdaftar = await undang(owner.token, unitId, 'ANGGOTA', 'belum-terdaftar@amanah.org');
    const sudahAnggota = await undang(owner.token, unitId, 'ANGGOTA', anggota.email);
    const sudahPending = await undang(owner.token, unitId, 'ANGGOTA', pending.email);

    const tiga = [
      ['belum terdaftar', belumTerdaftar],
      ['sudah anggota', sudahAnggota],
      ['punya undangan pending', sudahPending]
    ];

    // a. Status HTTP identik
    for (const [nama, res] of tiga) {
      assert.equal(res.status, 201, `${nama}: harus 201, bukan error yang membedakannya`);
      assert.equal(res.data.success, true, `${nama}: success harus true`);
    }

    // b. Bentuk (kunci) JSON identik, termasuk kunci di dalam `data`
    const kunciAtas = Object.keys(belumTerdaftar.data).sort();
    const kunciData = Object.keys(belumTerdaftar.data.data).sort();
    for (const [nama, res] of tiga) {
      assert.deepEqual(Object.keys(res.data).sort(), kunciAtas, `${nama}: kunci respons berbeda`);
      assert.deepEqual(Object.keys(res.data.data).sort(), kunciData, `${nama}: kunci data berbeda`);
    }

    // c. Tidak ada pesan/keterangan yang berbeda: klien tidak bisa membedakan
    //    ketiganya selain dari kedua bendera di bawah (lihat uji berikutnya).
    const tanpaBendera = (res) => {
      const salinan = JSON.parse(JSON.stringify(res.data));
      delete salinan.data.alreadyMember;
      delete salinan.data.alreadyPending;
      delete salinan.data.token;          // token hanya ada di development
      delete salinan.data.invitationId;   // berasal dari email/jendela waktu
      delete salinan.data.expiresAt;
      return salinan;
    };
    for (const [nama, res] of tiga) {
      assert.deepEqual(tanpaBendera(res), tanpaBendera(belumTerdaftar), `${nama}: isi respons berbeda`);
    }

    // d. Tidak ada nama unit/organisasi/daftar anggota di respons undangan
    for (const [nama, res] of tiga) {
      assert.equal(/Unit YYS-BANDING|Organisasi YYS|anggota-banding|pending-banding|masjid|Masjid/i.test(res.raw), false,
        `${nama}: respons undangan tidak boleh memuat nama unit/organisasi/email`);
    }
  });

  it('alreadyMember / alreadyPending masih dikirim ke klien dan hanya menandai keadaan yang benar', async () => {
    const owner = await daftar('owner-flag@amanah.org');
    const anggota = await daftar('anggota-flag@amanah.org');
    const pending = await daftar('pending-flag@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-FLAG');

    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');
    assert.equal((await undang(owner.token, unitId, 'ANGGOTA', pending.email)).status, 201);

    const belum = await undang(owner.token, unitId, 'ANGGOTA', 'baru-flag@amanah.org');
    const sudah = await undang(owner.token, unitId, 'ANGGOTA', anggota.email);
    const ulang = await undang(owner.token, unitId, 'ANGGOTA', pending.email);

    // Dokumen perilaku saat ini: kedua bendera MEMANG keluar ke klien.
    // Email yang belum terdaftar: dua-duanya false.
    assert.equal(belum.data.data.alreadyMember, false);
    assert.equal(belum.data.data.alreadyPending, false);
    assert.ok(belum.data.data.invitationId, 'undangan baru harus punya id');

    // Sudah anggota: sudahMember true, sudahPending false, tanpa undangan baru.
    assert.equal(sudah.data.data.alreadyMember, true);
    assert.equal(sudah.data.data.alreadyPending, false);
    assert.equal(sudah.data.data.invitationId, null, 'tidak boleh membuat undangan untuk anggota aktif');

    // Undangan pending: sudahPending true, sudahMember false, id undangan yang lama.
    assert.equal(ulang.data.data.alreadyMember, false);
    assert.equal(ulang.data.data.alreadyPending, true);

    // Efek samping: tidak ada undangan ganda di database
    const jumlah = db.prepare(
      `SELECT COUNT(*) AS c FROM unit_invitations WHERE unit_id = ? AND email_normalized = ?`
    ).bind(unitId, pending.email).first();
    assert.equal(Number(jumlah.c), 1, 'undangan pending tidak boleh terduplikasi');

    // Dan undangan untuk anggota aktif tidak pernah ditulis
    const untukAnggota = db.prepare(
      `SELECT COUNT(*) AS c FROM unit_invitations WHERE unit_id = ? AND email_normalized = ?`
    ).bind(unitId, anggota.email).first();
    assert.equal(Number(untukAnggota.c), 0);
  });

  it('bendera only-member ini tidak membuka orakel lintas organisasi/unit', async () => {
    const ownerA = await daftar('owner-orakel-a@amanah.org');
    const ownerB = await daftar('owner-orakel-b@amanah.org');
    const target = await daftar('target-orakel@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(ownerA.token, 'YYS-ORK-A');
    const { unitId: unitB } = await buatOrgDenganUnit(ownerB.token, 'YYS-ORK-B');

    // target hanya anggota unit A
    tandaiAnggota(target.userId, unitA, 'ANGGOTA');

    // OWNER B mengundang target ke unit B: yang diperiksa hanya keanggotaan B,
    // sehingga hasilnya identik dengan email yang belum terdaftar sama sekali.
    const b = await undang(ownerB.token, unitB, 'ANGGOTA', target.email);
    const asing = await undang(ownerB.token, unitB, 'ANGGOTA', 'orang-asing@amanah.org');
    assert.equal(b.status, 201);
    assert.equal(b.data.data.alreadyMember, false, 'keanggotaan unit A tidak boleh terlihat dari unit B');
    assert.equal(b.data.data.alreadyPending, false);
    assert.deepEqual(Object.keys(b.data.data).sort(), Object.keys(asing.data.data).sort());

    // OWNER B tetap tidak bisa mengundang ke unit A (403 tanpa detail)
    const lintas = await undang(ownerB.token, unitA, 'ANGGOTA', target.email);
    assert.equal(lintas.status, 403);
    assert.equal(/Unit YYS-ORK-A|Organisasi YYS-ORK-A|target-orakel/i.test(lintas.raw), false);
  });

  it('penerima yang cocok dengan email undangan tetap dapat menerima, akun lain ditolak, undangan tetap PENDING', async () => {
    const owner = await daftar('owner-terima@amanah.org');
    const cocok = await daftar('cocok-terima@amanah.org');
    const lain = await daftar('lain-terima@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-TERIMA');

    const invite = await undang(owner.token, unitId, 'ANGGOTA', cocok.email);
    assert.equal(invite.status, 201);
    const tokenMentah = invite.data.data.token;
    assert.ok(tokenMentah, 'development: token mentah harus tersedia untuk uji');

    // 1. Akun lain ditolak
    const tolak = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: lain.token,
      body: { token: tokenMentah }
    });
    assert.equal(tolak.status, 400);
    assert.match(tolak.data.error, /bukan untuk akun Anda/i);

    // Undangan harus TETAP PENDING setelah percobaan akun yang salah
    const statusSetelahSalah = db.prepare(
      `SELECT status FROM unit_invitations WHERE id = ?`
    ).bind(invite.data.data.invitationId).first();
    assert.equal(statusSetelahSalah.status, 'PENDING', 'percobaan yang gagal tidak boleh menghanguskan undangan');
    assert.equal(
      db.prepare(`SELECT COUNT(*) AS c FROM memberships WHERE user_id = ?`).bind(lain.userId).first().c, 0,
      'akun yang ditolak tidak boleh mendapat keanggotaan'
    );

    // 2. Email tidak peka huruf besar/kecil: pemilik email yang cocok diterima
    //    walau login memakai huruf besar (undangan disimpan lowercase).
    const loginBesar = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: cocok.email.toUpperCase(), password: 'passwordRahasia123' }
    });
    assert.equal(loginBesar.status, 200, 'login tidak boleh peka huruf besar/kecil');
    const terima = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: loginBesar.data.data.token,
      body: { token: tokenMentah }
    });
    assert.equal(terima.status, 200, 'penerima yang cocok harus bisa menerima undangan');
    assert.equal(terima.data.data.unitId, unitId);

    const statusAkhir = db.prepare(`SELECT status FROM unit_invitations WHERE id = ?`)
      .bind(invite.data.data.invitationId).first();
    assert.equal(statusAkhir.status, 'ACCEPTED');
  });

  it('token undangan mentah tidak pernah dicatat ke log', async () => {
    const dicatat = [];
    const asli = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
    for (const nama of Object.keys(asli)) {
      console[nama] = (...args) => {
        dicatat.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
        return asli[nama].apply(console, args);
      };
    }

    let tokenMentah = null;
    try {
      const owner = await daftar('owner-log@amanah.org');
      const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-LOG');
      const invite = await undang(owner.token, unitId, 'ANGGOTA', 'log-target@amanah.org');
      tokenMentah = invite.data.data.token;
      assert.ok(tokenMentah);
      // undangan ganda + penolakan akun lain juga tidak boleh membocorkan token
      await undang(owner.token, unitId, 'ANGGOTA', 'log-target@amanah.org');
      const lain = await daftar('lain-log@amanah.org');
      await apiCall('/api/invitations/accept', {
        method: 'POST',
        token: lain.token,
        body: { token: tokenMentah }
      });
    } finally {
      Object.assign(console, asli);
    }

    const bocor = dicatat.filter((baris) => tokenMentah && baris.includes(tokenMentah));
    assert.equal(bocor.length, 0, `token undangan mentah muncul di log: ${bocor.join(' | ')}`);
  });

  /* ================================================================
   * 2. PENCABUTAN MEMBERSHIP DAN SESI
   * ================================================================ */

  it('pencabutan hanya menonaktifkan keanggotaan unit, bukan seluruh sesi pengguna', async () => {
    const owner = await daftar('owner-cabut-sesi@amanah.org');
    const anggota = await daftar('anggota-cabut-sesi@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-CABUT');
    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');

    // Sesi kedua dari perangkat lain, dibuat sebelum pencabutan
    const sesiKedua = await login(anggota.email);
    assert.notEqual(sesiKedua.token, anggota.token);

    const membership = db.prepare(
      `SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?`
    ).bind(anggota.userId, unitId).first();

    const remove = await apiCall(`/api/units/${unitId}/members/${membership.id}`, {
      method: 'DELETE',
      token: owner.token
    });
    assert.equal(remove.status, 200);

    // Perilaku sekarang: keanggotaan ditandai RESIGNED, sesi TIDAK disentuh.
    // Model perizinan memeriksa keanggotaan di setiap request, jadi mencabut
    // sesi global akan menghukum orang itu di unit lain yang masih sah.
    const sisa = db.prepare(
      `SELECT COUNT(*) AS c FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL`
    ).bind(anggota.userId).first();
    assert.equal(Number(sisa.c), 2, 'kedua sesi harus tetap hidup setelah pencabutan keanggotaan');

    const baris = db.prepare('SELECT status FROM memberships WHERE id = ?').bind(membership.id).first();
    assert.ok(baris, 'baris keanggotaan tidak dihapus (riwayat transaksi/kegiatan tetap utuh)');
    assert.equal(baris.status, 'RESIGNED');

    // Kedua token lama masih sah sebagai identitas, tetapi tidak lagi punya
    // akses ke unit ini: 404, bukan 401 dan bukan 403.
    for (const [nama, token] of [['sesi-1', anggota.token], ['sesi-2', sesiKedua.token]]) {
      const keUnit = await apiCall(`/api/units/${unitId}`, { token });
      assert.equal(keUnit.status, 404, `${nama}: unit yang dicabut harus tertutup pada request berikutnya`);
      const profil = await apiCall('/api/auth/me', { token });
      assert.equal(profil.status, 200, `${nama}: sesi tetap sah untuk kebutuhan lain`);
      const unitDiProfil = (profil.data.data.units || []).map((u) => u.unit_id);
      assert.equal(unitDiProfil.includes(unitId), false, `${nama}: unit yang dicabut tidak boleh muncul di profil`);
    }
  });

  it('pencabutan tercatat di audit_logs lengkap dengan organization_id', async () => {
    const owner = await daftar('owner-audit-cabut@amanah.org');
    const anggota = await daftar('anggota-audit-cabut@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(owner.token, 'YYS-AUDIT');
    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');

    const membership = db.prepare(
      `SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?`
    ).bind(anggota.userId, unitId).first();
    assert.equal(
      (await apiCall(`/api/units/${unitId}/members/${membership.id}`, { method: 'DELETE', token: owner.token })).status,
      200
    );

    const jejak = db.prepare(`
      SELECT actor_user_id, unit_id, organization_id, target_type, target_id, diff_json, created_at
      FROM audit_logs WHERE action = 'MEMBERSHIP_REMOVE' AND target_id = ?
    `).bind(membership.id).first();
    assert.ok(jejak, 'pencabutan harus meninggalkan jejak audit');
    assert.equal(jejak.organization_id, orgId, 'organization_id wajib terisi agar ikut tersaring saat backup');
    assert.equal(jejak.unit_id, unitId);
    assert.equal(jejak.actor_user_id, owner.userId);
    assert.equal(jejak.target_type, 'MEMBERSHIP');
    assert.ok(jejak.created_at, 'waktu pencabutan harus tercatat');

    // Isi jejak tidak boleh memuat token atau kata sandi apa pun.
    const isi = String(jejak.diff_json || '');
    assert.equal(/token|password|hash|secret/i.test(isi), false, `jejak audit memuat data sensitif: ${isi}`);
    assert.equal(JSON.parse(isi).targetUserId, anggota.userId, 'target pencabutan harus terbaca dari audit');
  });

  it('setiap request memeriksa keanggotaan terkini (tanpa cache): keanggotaan RESIGNED langsung menutup akses', async () => {
    const owner = await daftar('owner-cache@amanah.org');
    const anggota = await daftar('anggota-cache@amanah.org');
    const { unitId } = await buatOrgDenganUnit(owner.token, 'YYS-CACHE');
    tandaiAnggota(anggota.userId, unitId, 'ANGGOTA');

    // Sebelum: akses jalan (permission & unit ikut terbaca segar)
    assert.equal((await apiCall(`/api/units/${unitId}`, { token: anggota.token })).status, 200);
    assert.equal((await apiCall('/api/auth/me', { token: anggota.token })).status, 200);

    // Ubah keanggotaan langsung di DB, TANPA menyentuh sesi: meniru keadaan
    // di mana sesi masih hidup (mis. proses lain mengubah membership).
    db.prepare(`UPDATE memberships SET status = 'RESIGNED' WHERE user_id = ? AND unit_id = ?`)
      .bind(anggota.userId, unitId).run();

    // Sesi masih sah (200 di /auth/me) …
    assert.equal((await apiCall('/api/auth/me', { token: anggota.token })).status, 200);
    // … tetapi akses ke data unit langsung ditolak oleh pemeriksaan izin segar
    const akses = await apiCall(`/api/units/${unitId}`, { token: anggota.token });
    assert.equal(akses.status, 404, 'keanggotaan RESIGNED harus langsung menutup akses unit');

    const daftarAnggota = await apiCall(`/api/units/${unitId}/members`, { token: anggota.token });
    assert.equal(daftarAnggota.status, 404);

    const profil = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token: anggota.token,
      body: { region: 'X' }
    });
    assert.equal(profil.status, 404);
  });

  it('sesi yang sama tetap dipakai untuk unit LAIN selama keanggotaannya aktif (Unit A dicabut, Unit B tetap)', async () => {
    // Unit A: milik organisasi buatan `pemilikA`
    const pemilikA = await daftar('pemilik-a-dua@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(pemilikA.token, 'YYS-DUA-A');

    // Unit B: organisasi lain, buatan `pemilikB`
    const pemilikB = await daftar('pemilik-b-dua@amanah.org');
    const { unitId: unitB } = await buatOrgDenganUnit(pemilikB.token, 'YYS-DUA-B');

    // Pengguna yang menjadi anggota aktif di KEDUA unit
    const ganda = await daftar('ganda-dua@amanah.org');
    tandaiAnggota(ganda.userId, unitA, 'ANGGOTA');
    tandaiAnggota(ganda.userId, unitB, 'ANGGOTA');

    // a. Sebelum pencabutan: kedua unit terbuka dengan sesi yang sama
    assert.equal((await apiCall(`/api/units/${unitA}`, { token: ganda.token })).status, 200);
    assert.equal((await apiCall(`/api/units/${unitB}`, { token: ganda.token })).status, 200);

    // b. Cabut keanggotaan pada Unit A (oleh OWNER A)
    const membershipA = db.prepare(
      `SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?`
    ).bind(ganda.userId, unitA).first();
    const remove = await apiCall(`/api/units/${unitA}/members/${membershipA.id}`, {
      method: 'DELETE',
      token: pemilikA.token
    });
    assert.equal(remove.status, 200);

    // c. Akses ke Unit A langsung ditolak (keanggotaan baru dibaca ulang → 404)
    const keA = await apiCall(`/api/units/${unitA}`, { token: ganda.token });
    assert.equal(keA.status, 404);

    // d. Akses ke Unit B dengan sesi yang SAMA tetap jalan: pencabutan di satu
    //    unit tidak lagi mematikan sesi, jadi tidak perlu login ulang.
    const keB = await apiCall(`/api/units/${unitB}`, { token: ganda.token });
    assert.equal(keB.status, 200, 'keanggotaan Unit B tidak boleh ikut tercabut');

    // e. Keanggotaan Unit B masih ACTIVE, Unit A sudah RESIGNED di database.
    const barisB = db.prepare(`SELECT status FROM memberships WHERE user_id = ? AND unit_id = ?`)
      .bind(ganda.userId, unitB).first();
    assert.equal(barisB.status, 'ACTIVE');
    const barisA = db.prepare(`SELECT status FROM memberships WHERE user_id = ? AND unit_id = ?`)
      .bind(ganda.userId, unitA).first();
    assert.equal(barisA.status, 'RESIGNED');
  });

  it('hak istimewa di unit lain hilang setelah keanggotaannya dicabut (tanpa sisa izin)', async () => {
    const pemilikA = await daftar('pemilik-a-hak@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(pemilikA.token, 'YYS-HAK-A');
    const pemilikB = await daftar('pemilik-b-hak@amanah.org');
    const { unitId: unitB } = await buatOrgDenganUnit(pemilikB.token, 'YYS-HAK-B');

    const ganda = await daftar('ganda-hak@amanah.org');
    tandaiAnggota(ganda.userId, unitA, 'ANGGOTA');
    tandaiAnggota(ganda.userId, unitB, 'KETUA');
    const sesiAwal = ganda.token;

    // Sebagai KETUA di B, undangan diterima
    assert.equal((await undang(sesiAwal, unitB, 'ANGGOTA', 'calon@amanah.org')).status, 201);

    // OWNER B mencabut keanggotaan ganda di B
    const membershipB = db.prepare(
      `SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?`
    ).bind(ganda.userId, unitB).first();
    assert.equal(
      (await apiCall(`/api/units/${unitB}/members/${membershipB.id}`, { method: 'DELETE', token: pemilikB.token })).status,
      200
    );

    // 1. Dengan token lama: akses ke B tertutup seketika, karena izin dibaca
    //    ulang dari database pada setiap permintaan (bukan dari isi token).
    //    403 di endpoint anggota = tidak berwenang lagi di unit itu;
    //    404 di detail unit = unit itu tidak lagi terlihat olehnya.
    assert.equal((await undang(sesiAwal, unitB, 'ANGGOTA', 'calon2@amanah.org')).status, 403);
    assert.equal((await apiCall(`/api/units/${unitB}/members`, { token: sesiAwal })).status, 404);
    assert.equal((await apiCall(`/api/units/${unitB}`, { token: sesiAwal })).status, 404);

    // 2. Sesi itu TIDAK dimatikan: tanpa login ulang, Unit A tetap terbuka.
    assert.equal((await apiCall(`/api/units/${unitA}`, { token: sesiAwal })).status, 200,
      'pencabutan di B tidak boleh mengeluarkan pengguna dari A');

    // 3. Izin KETUA di B tidak boleh hidup kembali lewat token maupun login baru.
    const undangLagi = await undang(sesiAwal, unitB, 'ANGGOTA', 'calon3@amanah.org');
    assert.equal(undangLagi.status, 403, 'izin KETUA harus hilang bersama keanggotaannya');
    const loginUlang = await login(ganda.email);
    assert.equal((await apiCall(`/api/units/${unitB}`, { token: loginUlang.token })).status, 404);
  });

  /* ================================================================
   * 3. ISI RESPONS 403 (tidak membocorkan data privat)
   * ================================================================ */

  it('403 lintas organisasi tidak memuat nama unit, nama organisasi, atau daftar anggota', async () => {
    const ownerA = await daftar('owner-isi-a@amanah.org');
    const ownerB = await daftar('owner-isi-b@amanah.org');
    const { unitId: unitA } = await buatOrgDenganUnit(ownerA.token, 'YYS-ISI-A');
    await buatOrgDenganUnit(ownerB.token, 'YYS-ISI-B');

    const anggotaA = await daftar('anggota-isi-a@amanah.org');
    tandaiAnggota(anggotaA.userId, unitA, 'ANGGOTA');

    const membershipA = db.prepare(
      `SELECT id FROM memberships WHERE user_id = ? AND unit_id = ?`
    ).bind(anggotaA.userId, unitA).first();

    const percobaan = [
      ['invite', () => undang(ownerB.token, unitA, 'ANGGOTA', 'x@amanah.org')],
      ['ubah role', () => apiCall(`/api/units/${unitA}/members/${membershipA.id}/role`, {
        method: 'PUT', token: ownerB.token, body: { roleCode: 'BENDAHARA' }
      })],
      ['cabut anggota', () => apiCall(`/api/units/${unitA}/members/${membershipA.id}`, {
        method: 'DELETE', token: ownerB.token
      })]
    ];

    for (const [nama, jalankan] of percobaan) {
      const res = await jalankan();
      assert.equal(res.status, 403, `${nama}: kontrak 403 dipertahankan`);
      assert.equal(/YYS-ISI-A|Unit YYS|Organisasi YYS|anggota-isi-a|masjid/i.test(res.raw), false,
        `${nama}: respons 403 tidak boleh memuat nama unit/organisasi/email anggota`);
      assert.deepEqual(Object.keys(res.data).sort(), ['error', 'success'], `${nama}: bentuk error minimal`);
    }
  });
});
