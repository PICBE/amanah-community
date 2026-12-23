import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { hashPassword, generateToken, hashToken, generateId } from '../../src/core/crypto.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi rute SANTRI PER-ANAK: `GET /api/education/students/:id`.
 *
 * Yang dijaga berkas ini adalah batas OTORISASI, bukan isi data:
 *
 *   1. Rute daftar memakai `student:view_all` (enumerasi satu unit) sedangkan
 *      rute per-anak memakai `student:view`. Wali memegang yang kedua saja,
 *      jadi wali bisa membuka anaknya sendiri tetapi TIDAK bisa membuka daftar
 *      (skenario a5).
 *   2. Staf dibatasi oleh konteks tenant: santri di unit lain tidak ditemukan
 *      (a2). Wali dibatasi dua kali: tenant (a4) dan `student_guardians`.
 *   3. SEMUA penolakan memakai 404, bukan 403, supaya keberadaan santri di unit
 *      lain tidak bocor — termasuk pada kasus "id itu ada, tapi bukan milik
 *      Anda". Tes memeriksa isi body, bukan hanya statusnya.
 *
 * CATATAN FIXTURE (pola Paket X)
 * Seluruh persiapan ditulis sebagai SQL langsung lewat adapter D1 yang dipakai
 * worker. Nol permintaan HTTP untuk menyiapkan data. Sesi juga dibuat langsung:
 * `validateSession()` hanya membandingkan `hashToken(token)` dengan kolom
 * `user_sessions.token_hash`, jadi baris sesi yang disisipkan sendiri sudah
 * cukup tanpa menempuh `POST /api/auth/login`.
 */

describe('Security: rute santri per-anak dengan kelas aktif dan pembatasan wali', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
  });

  /* ============================================================ fixture */

  const ID = {
    orgA: 'org_a',
    orgB: 'org_b',
    unitA: 'unit_a',
    unitB: 'unit_b',
    unitA2: 'unit_a2',
    unitC: 'unit_c',
    tahunA: 'ay_a_2025',
    tahunB: 'ay_b_2025'
  };

  /** Kolom wajib `users` (0001): password_hash dan full_name NOT NULL. */
  async function mkUser(id, email) {
    const hash = await hashPassword('passwordRahasia123');
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, full_name, is_active)
         VALUES (?, ?, ?, ?, 1)`
      )
      .bind(id, email, hash, `Pengguna ${id}`)
      .run();
    return id;
  }

  /** Sesi langsung: `validateSession()` mencari `hash_token`, bukan tokennya. */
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

  /** Kolom wajib `organizations`: code, name, created_by_user_id. */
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

  /** Kolom wajib `organization_units`: organization_id, code, name, institution_type. */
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

  /** `role_id` selalu dibaca dari tabel `roles`, tidak pernah ditulis harfiah. */
  function roleId(code) {
    const row = db.prepare('SELECT id FROM roles WHERE code = ?').bind(code).first();
    assert.ok(row, `peran ${code} harus ada di seed roles`);
    return row.id;
  }

  async function mkMembership(userId, unitId, roleCode, organizationId = null) {
    const id = `mbr_${userId}_${unitId}_${roleCode}`;
    await db
      .prepare(
        `INSERT INTO memberships (id, user_id, organization_id, unit_id, role_id, status)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE')`
      )
      .bind(id, userId, organizationId, unitId, roleId(roleCode))
      .run();
    return id;
  }

  /** Kolom wajib `academic_years`: organization_id, unit_id, code, starts_on, ends_on. */
  async function mkAcademicYear(id, organizationId, unitId, code) {
    await db
      .prepare(
        `INSERT INTO academic_years (id, organization_id, unit_id, code, name, starts_on, ends_on, is_active)
         VALUES (?, ?, ?, ?, ?, '2025-07-01', '2026-06-30', 1)`
      )
      .bind(id, organizationId, unitId, code, `Tahun ${code}`)
      .run();
    return id;
  }

  /** Kolom wajib `classes`: organization_id, unit_id, academic_year_id, code, name. */
  async function mkClass(id, organizationId, unitId, academicYearId, code) {
    await db
      .prepare(
        `INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, grade_level, is_active)
         VALUES (?, ?, ?, ?, ?, ?, '1', 1)`
      )
      .bind(id, organizationId, unitId, academicYearId, code, `Kelas ${code}`)
      .run();
    return id;
  }

  /** Kolom wajib `students`: organization_id, unit_id, registration_no, full_name. */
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

  async function mkEnrollment(id, organizationId, classId, studentId, status = 'ACTIVE') {
    await db
      .prepare(
        `INSERT INTO class_enrollments (id, organization_id, class_id, student_id, enrolled_on, status)
         VALUES (?, ?, ?, ?, '2025-07-15', ?)`
      )
      .bind(id, organizationId, classId, studentId, status)
      .run();
    return id;
  }

  /**
   * Hubungan wali. `status` sah: ACTIVE/REVOKED (0030). Baris REVOKED wajib
   * membawa `revoked_at` (CHECK di skema), jadi tes yang membuatnya harus
   * menyebut waktu pencabutan.
   */
  async function mkGuardian(id, organizationId, studentId, guardianUserId, status = 'ACTIVE') {
    await db
      .prepare(
        `INSERT INTO student_guardians
           (id, organization_id, student_id, guardian_user_id, relation, is_primary, status, revoked_at)
         VALUES (?, ?, ?, ?, 'WALI', 1, ?, ?)`
      )
      .bind(
        id,
        organizationId,
        studentId,
        guardianUserId,
        status,
        status === 'REVOKED' ? '2025-08-01T00:00:00.000Z' : null
      )
      .run();
    return id;
  }

  /**
   * Satu organisasi dengan dua unit. Staf, wali, dan anggota duduk di unit A;
   * satu santri di unit B menjadi tetangga yang tidak boleh terlihat.
   */
  async function duniaDasar() {
    const pemilik = await mkUser('usr_pemilik', 'pemilik@contoh.test');
    const guru = await mkUser('usr_guru', 'guru@contoh.test');
    const wali = await mkUser('usr_wali', 'wali@contoh.test');
    const waliLain = await mkUser('usr_wali_lain', 'walilain@contoh.test');

    await mkOrganization(ID.orgA, 'ORG_A', pemilik);
    await mkUnit(ID.unitA, ID.orgA, 'UNIT-A');
    await mkUnit(ID.unitB, ID.orgA, 'UNIT-B');

    await mkAcademicYear(ID.tahunA, ID.orgA, ID.unitA, '2025/2026-A');
    await mkAcademicYear(ID.tahunB, ID.orgA, ID.unitB, '2025/2026-B');
    await mkClass('cls_a1', ID.orgA, ID.unitA, ID.tahunA, 'A-1');
    await mkClass('cls_b1', ID.orgA, ID.unitB, ID.tahunB, 'B-1');

    await mkStudent('stu_a1', ID.orgA, ID.unitA, 'REG-A-001', 'Ahmad Fauzi');
    await mkStudent('stu_a2', ID.orgA, ID.unitA, 'REG-A-002', 'Bilal Rahman');
    await mkStudent('stu_b1', ID.orgA, ID.unitB, 'REG-B-001', 'Dedi Kurnia');

    // Hanya stu_a1 punya kelas aktif; stu_a2 sengaja dibiarkan tanpa kelas.
    await mkEnrollment('enr_a1', ID.orgA, 'cls_a1', 'stu_a1');

    await mkMembership(pemilik, ID.unitA, 'OWNER');
    await mkMembership(guru, ID.unitA, 'GURU_USTAZ');
    await mkMembership(wali, ID.unitA, 'WALI');
    await mkMembership(waliLain, ID.unitA, 'WALI');

    // Wali hanya terhubung ke stu_a1.
    await mkGuardian('gd_a1', ID.orgA, 'stu_a1', wali);

    return {
      pemilik,
      guru,
      wali,
      waliLain,
      tokenPemilik: await mkSession(pemilik),
      tokenGuru: await mkSession(guru),
      tokenWali: await mkSession(wali),
      tokenWaliLain: await mkSession(waliLain)
    };
  }

  /* ============================================================= bantuan */

  async function apiCall(path, { token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await worker.fetch(new Request(`http://localhost${path}`, { method: 'GET', headers }), env);
    const data = await res.json();
    return { status: res.status, data };
  }

  /* ====================================================== (a1)-(a8) */

  it('(a1) staf unit A membuka santri unit A: 200 dan memuat kelas aktif', async () => {
    const { tokenGuru } = await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_a1?unit_id=${ID.unitA}`, { token: tokenGuru });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.data.id, 'stu_a1');
    assert.equal(res.data.data.full_name, 'Ahmad Fauzi');
    assert.ok(res.data.data.kelas, 'santri ini punya kelas aktif');
    assert.equal(res.data.data.kelas.id, 'cls_a1');
    assert.equal(res.data.data.kelas.code, 'A-1');
    assert.equal(res.data.data.kelas.academic_year_id, ID.tahunA);

    // Kolom sensitif tidak ikut menyeberang jaringan.
    for (const terlarang of ['notes', 'guardian_consent_at', 'guardian_consent_by', 'photo_ref']) {
      assert.ok(!(terlarang in res.data.data), `${terlarang} tidak boleh dikirim`);
    }
  });

  it('(a2) staf unit A membuka santri unit B: 404 dan body tanpa data santri', async () => {
    const { tokenGuru } = await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_b1?unit_id=${ID.unitA}`, { token: tokenGuru });

    assert.equal(res.status, 404);
    assert.equal(res.data.success, false);
    assert.equal(res.data.data, undefined, 'tidak ada data yang boleh ikut dalam penolakan');
    const body = JSON.stringify(res.data);
    assert.ok(!body.includes('Dedi Kurnia'), 'nama santri unit lain tidak boleh muncul');
    assert.ok(!body.includes('REG-B-001'), 'nomor induk santri unit lain tidak boleh muncul');
  });

  it('(a3) wali membuka anaknya sendiri: 200 dan memuat kelas aktif', async () => {
    const { tokenWali } = await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_a1?unit_id=${ID.unitA}`, { token: tokenWali });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.data.id, 'stu_a1');
    assert.ok(res.data.data.kelas, 'wali berhak melihat kelas aktif anaknya');
    assert.equal(res.data.data.kelas.id, 'cls_a1');
    assert.equal(res.data.data.kelas.name, 'Kelas A-1');
    assert.equal(res.data.data.kelas.grade_level, '1');
  });

  it('(a4) wali membuka santri lain di unit yang sama: 404 dan body tanpa data', async () => {
    const { tokenWali } = await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_a2?unit_id=${ID.unitA}`, { token: tokenWali });

    assert.equal(res.status, 404);
    assert.equal(res.data.success, false);
    assert.equal(res.data.data, undefined);
    assert.ok(!JSON.stringify(res.data).includes('Bilal Rahman'));
  });

  it('(a4-b) wali tanpa hubungan ACTIVE (REVOKED) ditolak 404', async () => {
    const { waliLain, tokenWaliLain } = await duniaDasar();
    await mkGuardian('gd_a2', ID.orgA, 'stu_a1', waliLain, 'REVOKED');

    const res = await apiCall(`/api/education/students/stu_a1?unit_id=${ID.unitA}`, {
      token: tokenWaliLain
    });

    assert.equal(res.status, 404);
    assert.ok(!res.data.data);
  });

  it('(a5) wali memanggil daftar /api/education/students: 403 (enumerasi tertutup)', async () => {
    const { tokenWali } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenWali });

    assert.equal(res.status, 403);
    assert.equal(res.data.success, false);
    assert.ok(!res.data.data, 'daftar santri tidak boleh ikut dalam penolakan');
  });

  it('(a6) staf membuka santri tanpa kelas aktif: 200 dengan kelas = null', async () => {
    const { tokenPemilik } = await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_a2?unit_id=${ID.unitA}`, { token: tokenPemilik });

    assert.equal(res.status, 200);
    assert.equal(res.data.data.id, 'stu_a2');
    assert.equal(res.data.data.kelas, null, 'tanpa keanggotaan ACTIVE, kelas harus null');
  });

  it('(a7) tanpa sesi: 401 pada rute per-anak', async () => {
    await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_a1?unit_id=${ID.unitA}`);

    assert.equal(res.status, 401);
    assert.equal(res.data.success, false);
  });

  it('(a8) multi-unit tanpa `unit_id`: 400, bukan unit pertama', async () => {
    const pemilik = await mkUser('usr_dua_unit', 'duaunit@contoh.test');
    await mkOrganization(ID.orgA, 'ORG_A', pemilik);
    await mkUnit(ID.unitA, ID.orgA, 'UNIT-A');
    await mkUnit(ID.unitA2, ID.orgA, 'UNIT-A2');
    await mkStudent('stu_a1', ID.orgA, ID.unitA, 'REG-A-001', 'Ahmad Fauzi');
    await mkStudent('stu_a2', ID.orgA, ID.unitA2, 'REG-A2-001', 'Bilal Rahman');
    await mkMembership(pemilik, ID.unitA, 'OWNER');
    await mkMembership(pemilik, ID.unitA2, 'OWNER');
    const token = await mkSession(pemilik);

    const res = await apiCall('/api/education/students/stu_a1', { token });

    assert.equal(res.status, 400);
    assert.match(res.data.error, /unit_id/);
    assert.ok(!res.data.data, 'unit pertama tidak boleh ditebak');
  });

  it('(a9) staf membuka id yang tidak ada: 404', async () => {
    const { tokenGuru } = await duniaDasar();

    const res = await apiCall(`/api/education/students/stu_tidak_ada?unit_id=${ID.unitA}`, {
      token: tokenGuru
    });

    assert.equal(res.status, 404);
    assert.ok(!res.data.data);
  });
});
