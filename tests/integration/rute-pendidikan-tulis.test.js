import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { hashPassword, generateToken, hashToken, generateId } from '../../src/core/crypto.js';
import worker from '../../workers/index.js';

/**
 * POST /api/education/students — daftarkan satu santri.
 *
 * Fixture: satu helper `siapkanUnit()` (dipanggil `beforeEach`) adalah
 * SATU-SATUNYA tempat matriks keanggotaan didefinisikan. Ia SELALU membuat
 * KELIMA pengguna sebagai anggota unit A — tanpa kecuali, tanpa lazy:
 *   owner      -> role_unit_owner      (student:manage YA)
 *   sekretaris -> role_unit_secretary  (student:manage YA)
 *   ketua      -> role_unit_leader     (student:manage TIDAK)
 *   guru       -> role_unit_teacher    (student:manage TIDAK)
 *   wali       -> role_unit_guardian   (student:manage TIDAK)
 * Alasannya: uji 403 hanya bermakna bila KETUA benar-benar anggota unit A —
 * kalau bukan anggota, 403 datang dari resolveContext (bukan anggota), bukan
 * dari pagar izin, dan sabotase pagar izin tidak akan memerahkan apa pun.
 *
 * Matriks izin itu sendiri dibuktikan LANGSUNG lewat DB di uji 18, bukan
 * lewat HTTP: uji 3 hanya membuktikan 403, bukan MENGAPA 403.
 */
describe('POST /api/education/students — daftarkan satu santri', () => {
  let env;
  let db;
  let ctx;
  // T1/T7: TIDAK ADA token tingkat modul. Token hanya hidup sebagai variabel
  // lokal di dalam uji yang memakainya, dan WAJIB dioper eksplisit ke
  // postJson(token, url, init). State mati yang tampak hidup (ditulis tapi
  // tidak pernah dibaca) lebih berbahaya daripada tidak ada state sama sekali:
  // uji yang lupa memanggil sesi() akan hijau dengan identitas uji sebelumnya.

  beforeEach(async () => {
    db = createTestDatabase();
    env = { DB: db };
    ctx = await siapkanUnit();
  });

  /* ============================================================ helper */

  /**
   * UUID v4 asli dari crypto.getRandomValues().
   *
   * DILARANG memakai `generateId()` untuk id santri: keluarannya
   * (prefix_waktu+acak) BUKAN UUID v4 dan akan ditolak 400 oleh
   * POLA_UUID_V4 di service. Uji 11 membuktikan itu secara eksplisit.
   */
  function uuidV4() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // versi 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // varian 89ab
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /** Kolom wajib users: id, email, password_hash, full_name, is_active NOT NULL. */
  async function mkUser(id, email) {
    const hash = await hashPassword('passwordRahasia123');
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, full_name, is_active)
         VALUES (?, ?, ?, ?, 1)`
      )
      .bind(id, email, `Pengguna ${id}`.replace('Pengguna ', ''), hash)
      .run();
    return id;
  }

  /** Sesi langsung: validateSession() mencocokkan hashToken dengan user_sessions.token_hash. */
  async function mkSession(userId) {
    const token = generateToken();
    const digest = await hashToken(token);
    await db
      .prepare(
        `INSERT INTO user_sessions (id, user_id, token_hash, device_name, expires_at)
         VALUES (?, ?, ?, 'Tes', ?)`
      )
      .bind(generateId('ses'), userId, digest, new Date(Date.now() + 3600_000).toISOString())
      .run();
    return token;
  }

  /** Kolom wajib organizations: code, name, created_by_user_id NOT NULL; code UNIQUE GLOBAL. */
  async function mkOrganization(id, code, createdByUserId) {
    await db
      .prepare(
        `INSERT INTO organizations (id, code, name, legal_type, created_by_user_id, is_active)
         VALUES (?, ?, ?, 'YAYASAN', ?, 1)`
      )
      .bind(id, code, `Organisasi ${code}`, createdByUserId)
      .run();
    return id;
  }

  /** Kolom wajib organization_units: organization_id, code, name, institution_type NOT NULL. */
  async function mkUnit(id, organizationId, code) {
    await db
      .prepare(
        `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
         VALUES (?, ?, ?, ?, 'MASJID', 1)`
      )
      .bind(id, organizationId, code, `Unit ${code}`)
      .run();
    return id;
  }

  /** role_id selalu dibaca dari tabel roles, tidak pernah ditulis harfiah. */
  function roleId(code) {
    const row = db.prepare('SELECT id FROM roles WHERE code = ?').bind(code).first();
    assert.ok(row, `peran ${code} harus ada di seed roles`);
    return row.id;
  }

  async function mkMembership(userId, unitId, roleCode, organizationId = null) {
    const mid = `mbr_${userId}_${unitId}_${roleCode}`;
    await db
      .prepare(
        `INSERT INTO memberships (id, user_id, organization_id, unit_id, role_id, status)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE')`
      )
      .bind(mid, userId, organizationId, unitId, roleId(roleCode))
      .run();
    return mid;
  }

  /** Kolom wajib students: organization_id, unit_id, registration_no, full_name NOT NULL. */
  async function mkStudent(id, organizationId, unitId, registrationNo, fullName) {
    await db
      .prepare(
        `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, nickname, gender, status)
         VALUES (?, ?, ?, ?, ?, ?, 'L', 'ACTIVE')`
      )
      .bind(id, organizationId, unitId, registrationNo, fullName, fullName.split(' ')[0])
      .run();
    return id;
  }

  /**
   * Fixture matriks keanggotaan — SATU-SATUNYA tempat ia didefinisikan.
   *
   * Unit A bersih WAJIB dibuktikan, bukan diasumsikan: asersi count(*) == 0
   * membuat kebocoran fixture terlihat, bukan diam-diam.
   */
  async function siapkanUnit() {
    const owner = await mkUser('usr_owner', 'owner@contoh.test');
    const sekretaris = await mkUser('usr_sekretaris', 'sekretaris@contoh.test');
    const ketua = await mkUser('usr_ketua', 'ketua@contoh.test');
    const guru = await mkUser('usr_guru', 'guru@contoh.test');
    const wali = await mkUser('usr_wali', 'wali@contoh.test');

    const org = await mkOrganization('org_uji', 'ORG-UJI', owner);
    const unitA = await mkUnit('unit_tulis_a', org, 'TULIS-A');
    const unitB = await mkUnit('unit_tulis_b', org, 'TULIS-B');

    // Kelima pengguna SELALU anggota unit A. KETUA WAJIB di sini: tanpa
    // keanggotaan ini, 403-nya datang dari resolveContext, bukan pagar izin.
    await mkMembership(owner, unitA, 'OWNER', org);
    await mkMembership(sekretaris, unitA, 'SEKRETARIS', org);
    await mkMembership(ketua, unitA, 'KETUA', org);
    await mkMembership(guru, unitA, 'GURU_USTAZ', org);
    await mkMembership(wali, unitA, 'WALI', org);

    // Bukti unit A kosong — bukan asumsi.
    const count = await db
      .prepare('SELECT count(*) AS cnt FROM students WHERE organization_id = ?')
      .bind(org)
      .first();
    assert.strictEqual(count.cnt, 0, 'unit A (seluruh organisasi fixture) wajib kosong sebelum tiap uji');

    return { owner, sekretaris, ketua, guru, wali, org, unitA, unitB };
  }

  /**
   * Sesi untuk pengguna fixture; MENGEMBALIKAN token, tidak menyimpan apa pun
   * di tingkat modul (T2).
   *
   * Pemanggil WAJIB mengoper token itu eksplisit ke `postJson(token, url, init)`.
   * Tidak ada jalan bagi token satu uji untuk terbawa ke uji berikutnya.
   */
  async function sesi(userId) {
    return await mkSession(userId);
  }

  /**
   * Pembantu POST: membungkus `new Request` seperti pola berkas GET sibling.
   * Tanda tangan sengaja (url, init) supaya badan uji terbaca seperti `fetch`;
   * `init.body` sudah berupa string JSON, header Authorization diisi pemanggil.
   */
  async function postJson(token, url, init = {}) {
    // T2/T3: token WAJIB argumen eksplisit. Tidak ada token tingkat modul yang
    // bisa "tersisa" dari uji sebelumnya — uji yang lupa memanggil sesi()
    // harus gagal keras di sini, bukan hijau dengan identitas yang salah.
    // Alasannya konkret: untuk 403 (uji 3 dan 17), 403 dari identitas keliru
    // tidak bisa dibedakan dari 403 dari pagar izin.
    if (typeof token !== 'string' || token === '') {
      throw new Error('postJson(token, url, init): token wajib diberikan eksplisit');
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const res = await worker.fetch(new Request(url, { ...init, headers }), env);
    const data = await res.json();
    return { status: res.status, ...data };
  }

  /** Badan POST standar untuk satu santri. */
  function badanSantri(student) {
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ student })
    };
  }

  const URL_A = () => `http://localhost/api/education/students?unit_id=${ctx.unitA}`;

  /* ============================================================ uji 1: OWNER -> 201 */
  it('OWNER -> 201, created:true, baris ada di DB', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), badanSantri({
      id: uuidV4(),
      registration_no: 'TULIS-A-0001',
      full_name: 'Ahmad Fauzi',
      nickname: 'ahmad',
      gender: 'L',
      birth_date: '2025-01-01',
      notes: ''
    }));

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.data.created, true);
    const student = await db.prepare(
      `SELECT * FROM students WHERE organization_id = ? AND unit_id = ? AND id = ?`
    ).bind(ctx.org, ctx.unitA, res.data.student.id).first();
    assert.ok(student, 'baris harus ada di DB');
    assert.strictEqual(student.registration_no, 'TULIS-A-0001');
  });

  /* ============================================================ uji 2: SEKRETARIS -> 201 */
  it('SEKRETARIS -> 201', async () => {
    const token = await sesi(ctx.sekretaris);
    const res = await postJson(token, URL_A(), badanSantri({
      id: uuidV4(),
      registration_no: 'TULIS-A-0002',
      full_name: 'Bilal Rahman',
      nickname: 'bilal',
      gender: 'L',
      birth_date: '2025-01-02',
      notes: ''
    }));

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.data.created, true);
    const student = await db.prepare(
      `SELECT * FROM students WHERE organization_id = ? AND unit_id = ? AND id = ?`
    ).bind(ctx.org, ctx.unitA, res.data.student.id).first();
    assert.ok(student, 'baris harus ada di DB');
  });

  /* ============================================================ uji 3: KETUA -> 403 */
  it('KETUA -> 403, tidak ada baris, tidak ada audit', async () => {
    const token = await sesi(ctx.ketua);
    const idSantri = uuidV4();
    const res = await postJson(token, URL_A(), badanSantri({
      id: idSantri,
      registration_no: 'TULIS-A-0003',
      full_name: 'Cak Lontong',
      nickname: 'lontong',
      gender: 'L',
      birth_date: '2025-01-03',
      notes: ''
    }));

    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.success, false);
    const student = await db.prepare(`SELECT * FROM students WHERE id = ?`).bind(idSantri).first();
    assert.strictEqual(student, null, 'tidak ada baris');
    const audit = await db.prepare(
      `SELECT * FROM audit_logs WHERE target_type = 'STUDENT' AND target_id = ?`
    ).bind(idSantri).first();
    assert.strictEqual(audit, null, 'tidak ada audit');
  });

  /* ============================================================ uji 4a: GURU -> 403 (dipecah dari uji 4 lama) */
  it('GURU_USTAZ -> 403, tidak ada baris, tidak ada audit', async () => {
    const token = await sesi(ctx.guru);
    const idSantri = uuidV4();
    const res = await postJson(token, URL_A(), badanSantri({
      id: idSantri,
      registration_no: 'TULIS-A-0004',
      full_name: 'Cak Roni',
      nickname: 'roni',
      gender: 'L',
      birth_date: '2025-01-04',
      notes: ''
    }));

    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.success, false);
    const student = await db.prepare(`SELECT * FROM students WHERE id = ?`).bind(idSantri).first();
    assert.strictEqual(student, null, 'tidak ada baris');
    const audit = await db.prepare(
      `SELECT * FROM audit_logs WHERE target_type = 'STUDENT' AND target_id = ?`
    ).bind(idSantri).first();
    assert.strictEqual(audit, null, 'tidak ada audit');
  });

  /* ============================================================ uji 4b: WALI -> 403 (dipecah dari uji 4 lama) */
  it('WALI -> 403, tidak ada baris, tidak ada audit', async () => {
    const token = await sesi(ctx.wali);
    const idSantri = uuidV4();
    const res = await postJson(token, URL_A(), badanSantri({
      id: idSantri,
      registration_no: 'TULIS-A-0005',
      full_name: 'Cak Rani',
      nickname: 'rani',
      gender: 'P',
      birth_date: '2025-01-05',
      notes: ''
    }));

    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.success, false);
    const student = await db.prepare(`SELECT * FROM students WHERE id = ?`).bind(idSantri).first();
    assert.strictEqual(student, null, 'tidak ada baris');
    const audit = await db.prepare(
      `SELECT * FROM audit_logs WHERE target_type = 'STUDENT' AND target_id = ?`
    ).bind(idSantri).first();
    assert.strictEqual(audit, null, 'tidak ada audit');
  });

  /* ============================================================ uji 5: body datar -> 400 */
  it('Badan datar (tanpa kunci student) -> 400', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Test User',
        nickname: 'test',
        gender: 'L',
        birth_date: '2025-01-05',
        notes: ''
      })
    });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Body permintaan harus memuat objek "student"');
  });

  /* ============================================================ uji 6: kunci konteks tingkat atas -> 400 */
  it('Kunci konteks tingkat atas (organizationId/organization_id/unitId/unit_id/actorUserId/actor_user_id) -> 400', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organizationId: 'org_x',
        organization_id: 'org_x',
        unitId: 'unit_x',
        unit_id: 'unit_x',
        actorUserId: 'actor_user_id',
        actor_user_id: 'actor_user_id',
        student: { id: uuidV4(), full_name: 'Test User', gender: 'L' }
      })
    });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.success, false);
  });

  /* ============================================================ uji 7: student bukan objek -> 400 */
  it('student bukan objek -> 400', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        student: 'not-an-object',
        full_name: 'Test User',
        nickname: 'test',
        gender: 'L'
      })
    });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Data santri wajib dikirim sebagai objek');
  });

  /* ============================================================ uji 8: body kosong / JSON rusak -> 400 */
  it('Badan kosong / JSON rusak -> 400, BUKAN 500', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Body permintaan harus memuat objek "student"');
  });

  /* ============================================================ uji 9: full_name kosong -> 400 */
  it('full_name kosong -> 400', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), badanSantri({
      id: uuidV4(),
      registration_no: 'TULIS-A-0006',
      full_name: '   ',
      nickname: 'test',
      gender: 'L',
      birth_date: '2025-01-08',
      notes: ''
    }));

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Nama lengkap santri wajib diisi');
  });

  /* ============================================================ uji 10: gender selain L/P -> 400 */
  it("gender selain 'L'/'P' -> 400", async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), badanSantri({
      id: uuidV4(),
      registration_no: 'TULIS-A-0007',
      full_name: 'Test User',
      nickname: 'test',
      gender: 'X',
      birth_date: '2025-01-09',
      notes: ''
    }));

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Jenis kelamin hanya boleh "L" atau "P"');
  });

  /* ============================================================ uji 11: id tidak sah -> 400 (dua subtes bernama) */
  it('id tidak sah -> 400', async () => {
    const token = await sesi(ctx.owner);

    // Subtes 1: 'id bukan UUID -> 400'
    const res1 = await postJson(token, URL_A(), badanSantri({
      id: 'bukan-uuid',
      registration_no: 'TULIS-A-0011',
      full_name: 'Test User',
      nickname: 'test',
      gender: 'L',
      birth_date: '2025-01-10',
      notes: ''
    }));
    assert.strictEqual(res1.status, 400, 'id bukan UUID -> 400');
    assert.strictEqual(res1.success, false);

    // Subtes 2: 'id berbentuk keluaran generateId() -> 400'
    const res2 = await postJson(token, URL_A(), badanSantri({
      id: generateId('stu'),
      registration_no: 'TULIS-A-0012',
      full_name: 'Test User',
      nickname: 'test',
      gender: 'L',
      birth_date: '2025-01-10',
      notes: ''
    }));
    assert.strictEqual(res2.status, 400, 'id berbentuk keluaran generateId() -> 400');
    assert.strictEqual(res2.success, false);
  });

  /* ============================================================ uji 12: idempoten dalam unit sama -> 200 */
  it('id sama + organization_id sama + unit sama -> 200, created:false, baris TIDAK berubah, audit bertambah TEPAT SATU', async () => {
    const token = await sesi(ctx.owner);
    const idSantri = uuidV4();
    const badan = badanSantri({
      id: idSantri,
      registration_no: 'TULIS-A-0001',
      full_name: 'Ahmad Fauzi',
      nickname: 'ahmad',
      gender: 'L',
      birth_date: '2025-01-01',
      notes: ''
    });

    // D0: fixture siapkanUnit() TIDAK boleh menulis satu baris audit pun.
    // Tanpa bukti ini, `n1 === 1` mustahil dan yang salah adalah fixturenya,
    // bukan asersinya — jadi angkanya dibuktikan, bukan diasumsikan.
    const n0 = (
      await db.prepare(`SELECT COUNT(*) AS n FROM audit_logs`).first()
    ).n;
    assert.strictEqual(n0, 0, `fixture sudah menulis ${n0} baris audit; n1 === 1 mustahil`);

    const s0 = (
      await db
        .prepare(
          `SELECT COUNT(*) AS n FROM audit_logs WHERE target_type = 'STUDENT' AND target_id = ?`
        )
        .bind(idSantri)
        .first()
    ).n;

    const res1 = await postJson(token, URL_A(), badan);
    assert.strictEqual(res1.status, 201);
    assert.strictEqual(res1.data.created, true);

    const res2 = await postJson(token, URL_A(), badan);
    assert.strictEqual(res2.status, 200);
    assert.strictEqual(res2.success, true);
    assert.strictEqual(res2.data.created, false);

    const student = await db.prepare(
      `SELECT * FROM students WHERE organization_id = ? AND unit_id = ? AND id = ?`
    ).bind(ctx.org, ctx.unitA, idSantri).first();
    assert.ok(student, 'baris harus ada di DB');
    assert.strictEqual(student.registration_no, 'TULIS-A-0001');
    assert.strictEqual(student.full_name, 'Ahmad Fauzi');

    // A5: dua cakupan, dua tujuan.
    const n1 = (
      await db.prepare(`SELECT COUNT(*) AS n FROM audit_logs`).first()
    ).n;
    const s1 = (
      await db
        .prepare(
          `SELECT COUNT(*) AS n FROM audit_logs WHERE target_type = 'STUDENT' AND target_id = ?`
        )
        .bind(idSantri)
        .first()
    ).n;

    assert.strictEqual(n1, n0 + 1, 'jalur idempoten menulis audit tambahan');
    assert.strictEqual(n1, 1, 'jumlah audit tidak tepat 1');
    assert.strictEqual(s1, s0 + 1, 'audit santri ini tidak bertambah tepat satu');
  });

  /* ============================================================ uji 13: Opsi A — dua 409, pesan identik, tanpa bocoran */
  it('id sama, mismatch organisasi ATAU unit -> 409 dengan error+code identik, tanpa bocoran (Opsi A)', async () => {
    const token = await sesi(ctx.owner);
    const X = uuidV4();

    // --- Kasus 1: organisasi berbeda ('ORG-LAIN' / 'LAIN-1', tanpa keanggotaan).
    const orgLain = await mkOrganization('org_lain', 'ORG-LAIN', ctx.owner);
    const unitLain = await mkUnit('unit_lain_1', orgLain, 'LAIN-1');
    await mkStudent(X, orgLain, unitLain, '1337/2024', 'Santri Lain Beneran');

    const resA = await postJson(token, URL_A(), badanSantri({
      id: X,
      registration_no: '1234/2024',
      full_name: 'Test User',
      nickname: 'test',
      gender: 'L',
      birth_date: '2025-01-01',
      notes: ''
    }));

    // --- HAPUS semaian kasus 1; penghapusan WAJIB diasersi (K3).
    const hapus = await db.prepare(`DELETE FROM students WHERE id = ?`).bind(X).run();
    assert.strictEqual(
      hapus.meta.changes, 1,
      'baris semaian pertama tidak terhapus — kasus kedua akan menguji keadaan yang salah'
    );

    // --- Kasus 2: unit berbeda, organisasi SAMA (TULIS-B di ORG-UJI).
    await mkStudent(X, ctx.org, ctx.unitB, '1337/2024', 'Santri Lain Beneran');

    const resB = await postJson(token, URL_A(), badanSantri({
      id: X,
      registration_no: '1234/2024',
      full_name: 'Test User',
      nickname: 'test',
      gender: 'L',
      birth_date: '2025-01-01',
      notes: ''
    }));

    // --- T5/P2: status dan kode DULU, pesan dibandingkan ANTAR-KASUS.
    // Tanpa status/kode lebih dulu, dua respons 400 yang kebetulan berpesan
    // sama akan lolos. Tanpa asersi panjang, dua pesan KOSONG ('', '') juga
    // lolos. Tidak ada string pesan harfiah di sini: Q34 mengunci KESAMAAN
    // antar-kasus, bukan kalimatnya.
    assert.strictEqual(resA.status, 409);
    assert.strictEqual(resB.status, 409);
    assert.strictEqual(resA.code, 'STUDENT_ID_TAKEN');
    assert.strictEqual(resB.code, 'STUDENT_ID_TAKEN');
    assert.strictEqual(typeof resA.error, 'string');
    assert.strictEqual(resA.error.length > 0, true);
    assert.strictEqual(resA.error, resB.error);

    // --- T6: tidak ada bocoran nama, nomor induk, atau unit santri bentrok.
    const bocoran = ['Santri Lain Beneran', '1337/2024', 'LAIN-1', 'TULIS-B', orgLain, unitLain];
    const badanA = JSON.stringify(resA);
    const badanB = JSON.stringify(resB);
    for (const terlarang of bocoran) {
      assert.ok(!badanA.includes(String(terlarang)), `respons kasus (a) membocorkan "${terlarang}"`);
      assert.ok(!badanB.includes(String(terlarang)), `respons kasus (b) membocorkan "${terlarang}"`);
    }
  });

  /* ============================================================ uji 14: data.student dibaca ulang dari DB */
  it('data.student DIBACA ULANG dari DB: kirim nickname, buktikan nilai di respons sama dengan yang tersimpan', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), badanSantri({
      id: uuidV4(),
      registration_no: 'TULIS-A-0008',
      full_name: 'Dedi Kurnia',
      nickname: 'dedi',
      gender: 'L',
      birth_date: '2025-01-11',
      notes: 'test'
    }));

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.created, true);

    const student = await db.prepare(
      `SELECT * FROM students WHERE organization_id = ? AND unit_id = ? AND id = ?`
    ).bind(ctx.org, ctx.unitA, res.data.student.id).first();

    assert.ok(student, 'baris harus ada di DB');
    assert.strictEqual(student.nickname, 'dedi');
    assert.strictEqual(res.data.student.nickname, 'dedi', 'nickname di respons harus sama dengan yang tersimpan');
  });

  /* ============================================================ uji 15: registration_no VERBATIM */
  it('registration_no kiriman klien "1234/2024" tersimpan VERBATIM', async () => {
    const token = await sesi(ctx.owner);
    const res = await postJson(token, URL_A(), badanSantri({
      id: uuidV4(),
      registration_no: '1234/2024',
      full_name: 'Test User',
      nickname: 'test',
      gender: 'L',
      birth_date: '2025-01-12',
      notes: ''
    }));

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.student.registration_no, '1234/2024', 'harus tersimpan VERBATIM');
  });

  /* ============================================================ uji 16: idempotens hanya dalam unit sama */
  it('idempotens hanya dalam unit yang sama; unit berbeda tetap 409', async () => {
    const token = await sesi(ctx.owner);
    const idSantri = uuidV4();
    const isi = {
      id: idSantri,
      registration_no: 'TULIS-A-0010',
      full_name: 'Idempotensi A',
      nickname: 'idem',
      gender: 'L',
      birth_date: '2025-01-13',
      notes: ''
    };

    const res1 = await postJson(token, URL_A(), badanSantri(isi));
    assert.strictEqual(res1.status, 201, 'harus 201 pertama');

    // Unit B: pengguna KHUSUS uji ini yang benar-benar anggota A DAN B.
    // Tanpa keanggotaan B, POST ke unit B berhenti di resolveContext (403)
    // dan pemeriksaan idempotensi unit tidak pernah tercapai.
    const ganda = await mkUser('usr_ganda', 'ganda@contoh.test');
    await mkMembership(ganda, ctx.unitA, 'OWNER', ctx.org);
    await mkMembership(ganda, ctx.unitB, 'OWNER', ctx.org);
    const tokenGanda = await mkSession(ganda);

    const res2 = await postJson(
      tokenGanda,
      `http://localhost/api/education/students?unit_id=${ctx.unitB}`,
      badanSantri(isi)
    );
    assert.strictEqual(res2.status, 409, 'harus 409 karena unit berbeda meski org sama');
    assert.strictEqual(res2.code, 'STUDENT_ID_TAKEN');
  });

  /* ============================================================ uji 17: POST unit A menarget unit B -> 403 */
  it('Pengguna unit A POST menargetkan unit B -> 403, tidak ada baris, tidak ada audit', async () => {
    const token = await sesi(ctx.owner);
    const idSantri = uuidV4();

    const res = await postJson(
      token,
      `http://localhost/api/education/students?unit_id=${ctx.unitB}`,
      badanSantri({
        id: idSantri,
        registration_no: 'TULIS-A-0009',
        full_name: 'Eko Wijaya',
        nickname: 'eko',
        gender: 'L',
        birth_date: '2025-01-13',
        notes: ''
      })
    );

    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.success, false);
    const student = await db.prepare(`SELECT * FROM students WHERE id = ?`).bind(idSantri).first();
    assert.strictEqual(student, null, 'tidak ada baris');
    const audit = await db.prepare(
      `SELECT * FROM audit_logs WHERE target_type = 'STUDENT' AND target_id = ?`
    ).bind(idSantri).first();
    assert.strictEqual(audit, null, 'tidak ada audit');
  });

  /* ============================================================ uji 18 (A1): matriks izin langsung lewat DB */
  it('Matriks izin (langsung DB): owner & sekretaris PUNYA student:manage; ketua, guru, wali TIDAK', async () => {
    const pemegang = await db.prepare(
      `SELECT r.code AS role_code FROM role_permissions rp
       JOIN roles r ON r.id = rp.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE p.code = 'student:manage'`
    ).all();
    const kode = new Set((pemegang.results || []).map((row) => row.role_code));

    assert.ok(kode.has('OWNER'), 'OWNER harus punya student:manage');
    assert.ok(kode.has('SEKRETARIS'), 'SEKRETARIS harus punya student:manage');
    assert.ok(!kode.has('KETUA'), 'KETUA TIDAK boleh punya student:manage');
    assert.ok(!kode.has('GURU_USTAZ'), 'GURU_USTAZ TIDAK boleh punya student:manage');
    assert.ok(!kode.has('WALI'), 'WALI TIDAK boleh punya student:manage');
  });
});
