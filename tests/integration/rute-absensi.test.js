import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { hashPassword, generateToken, hashToken, generateId } from '../../src/core/crypto.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi matriks peran rute absensi: POST /attendance, GET /attendance
 * (?studentId= dan ?sessionId=), dan GET /attendance/summary.
 *
 * Fixture SQL langsung (nol permintaan HTTP untuk menyiapkan data) — satu-satunya
 * jalur HTTP di berkas ini adalah permintaan yang sedang diuji.
 *
 * Id santri adalah UUID v4 asli karena `recordAttendance` dan
 * `listAttendanceByStudent` memvalidasi `POLA_UUID_V4`; id fasilitas lain
 * (kelas, sesi) tetap terbaca karena service tidak menuntut UUID untuk mereka.
 *
 * Berkas ini ditulis menurut matriks yang diminta controller, TIDAK menyesuaikan
 * asersi dengan kode yang sudah ada: bila perilaku beda, itu TEMUAN yang
 * dilaporkan, bukan alasan untuk mengubah tes.
 */
describe('Tes integrasi matriks peran rute absensi', () => {
  let env;
  let db;
  let ctx;

  /* ---------- id santri UUID v4 (satu sumber di satu berkas) ---------- */
  const SISWA = {
    wali: '00000000-0000-4000-8000-000000000510',
    lain: '00000000-0000-4000-8000-000000000511',
    unitB: '00000000-0000-4000-8000-000000000512',
    tidakDiketahui: '00000000-0000-4000-8000-000000009999'
  };

  beforeEach(async () => {
    db = createTestDatabase();
    env = { DB: db };
    ctx = await siapkanDuaUnit();
  });

  /* ============================================================ helper */

  function uuidV4() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function mkUser(id, email) {
    const hash = await hashPassword('passwordRahasia123');
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, full_name, is_active)
         VALUES (?, ?, ?, ?, 1)`
      )
      .bind(id, email, `Pengguna ${id}`, hash)
      .run();
    return id;
  }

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

  /** Kolom wajib classes: organization_id, unit_id, academic_year_id, code, name. */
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

  /** Kolom wajib students: organization_id, unit_id, registration_no, full_name. */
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

  /** `student_guardians` — status REVOKED wajib membawa revoked_at (CHECK skema). */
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

  /** class_teachers — role_in_class WAJib (WALI_KELAS/GURU/PENDAMPING). */
  async function mkClassTeacher(id, organizationId, classId, teacherUserId, subject = null) {
    await db
      .prepare(
        `INSERT INTO class_teachers
           (id, organization_id, class_id, teacher_user_id, role_in_class, subject, is_active)
         VALUES (?, ?, ?, ?, 'GURU', ?, 1)`
      )
      .bind(id, organizationId, classId, teacherUserId, subject)
      .run();
    return id;
  }

  /** class_sessions — held_on 'YYYY-MM-DD'; unique (class_id, held_on, subject). */
  async function mkSessionRecord(id, organizationId, classId, heldOn, subject = null) {
    await db
      .prepare(
        `INSERT INTO class_sessions
           (id, organization_id, class_id, held_on, subject, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(id, organizationId, classId, heldOn, subject, 'usr_owner')
      .run();
    return id;
  }

  async function attendanceRecord(id, sessionId, studentId, status, minutesLate = null, note = null) {
    await db
      .prepare(
        `INSERT INTO attendance_records
           (id, organization_id, session_id, student_id, status, minutes_late, note, recorded_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, ctx.orgA, sessionId, studentId, status, minutesLate, note, 'usr_owner')
      .run();
    return id;
  }

  /**
   * Fixture: dua unit, satu organisasi. Setiap peran anggota unit A; unit B untuk
   * isolasi tenant. KELAS DI TAHAP SIAP:
   *   - cls_mengampu — GURU_USTAZ terdaftar sebagai pengampu (subject NULL).
   *   - cls_bukan  — GURU_USTAZ di unit A tapi BUKAN pengampu kelas ini.
   * Sesi: s_mengampu / s_bukan (unit A), s_unitb (unit B, isolasi).
   * Wali: WALI dipasangi dengan murid_milik_wali di unit A.
   */
  async function siapkanDuaUnit() {
    const owner = await mkUser('usr_owner', 'owner@contoh.test');
    const sekretaris = await mkUser('usr_sekretaris', 'sekretaris@contoh.test');
    const ketua = await mkUser('usr_ketua', 'ketua@contoh.test');
    const guru = await mkUser('usr_guru', 'guru@contoh.test');
    const wali = await mkUser('usr_wali', 'wali@contoh.test');

    const orgA = await mkOrganization('org_uji', 'ORG-UJI', owner);
    const unitA = await mkUnit('unit_tulis_a', orgA, 'TULIS-A');
    const unitB = await mkUnit('unit_tulis_b', orgA, 'TULIS-B');

    await mkMembership(owner, unitA, 'OWNER', orgA);
    await mkMembership(sekretaris, unitA, 'SEKRETARIS', orgA);
    await mkMembership(ketua, unitA, 'KETUA', orgA);
    await mkMembership(guru, unitA, 'GURU_USTAZ', orgA);
    await mkMembership(wali, unitA, 'WALI', orgA);

    await mkAcademicYear('ay_a', orgA, unitA, '2025/2026-A');
    await mkAcademicYear('ay_b', orgA, unitB, '2025/2026-B');

    await mkClass('cls_mengampu', orgA, unitA, 'ay_a', 'MNG-A');
    await mkClass('cls_bukan', orgA, unitA, 'ay_a', 'BKN-A');
    await mkClass('cls_unitb', orgA, unitB, 'ay_b', 'B-US');

    // HANYA cls_mengampu yang punya pengampu. cls_bukan SENGAJA tanpa baris
    // class_teachers supaya "guru tidak mengampu" benar-benar diuji.
    await mkClassTeacher('ct_mengampu', orgA, 'cls_mengampu', guru);

    await mkStudent(SISWA.wali, orgA, unitA, 'WKS-001', 'Murid Milik Wali');
    await mkStudent(SISWA.lain, orgA, unitA, 'WKS-002', 'Murid Lain');
    await mkStudent(SISWA.unitB, orgA, unitB, 'WKS-B1', 'Murid Unit B');

    await mkGuardian('grdw_1', orgA, SISWA.wali, wali);

    // Santri yang sama terdaftar di kedua kelas: tanpa ini kasus (a2) berhenti
    // di 400 STUDENT_NOT_IN_CLASS sebelum cek scope.boleh.
    await mkEnrollment('enr_wali', orgA, 'cls_mengampu', SISWA.wali);
    await mkEnrollment('enr_lain', orgA, 'cls_mengampu', SISWA.lain);
    await mkEnrollment('enr_bukan', orgA, 'cls_bukan', SISWA.wali);
    await mkEnrollment('enr_unitb', orgA, 'cls_unitb', SISWA.unitB);

    await mkSessionRecord('s_mengampu', orgA, 'cls_mengampu', '2025-09-01');
    // Sesi kedua di kelas yang sama: `attendance_records` punya UNIQUE
    // (session_id, student_id), jadi dua catatan untuk seorang santri MUSTAHIL
    // berada di satu sesi. Kasus (b1) memakai dua sesi berbeda.
    await mkSessionRecord('s_mengampu2', orgA, 'cls_mengampu', '2025-09-08');
    await mkSessionRecord('s_bukan', orgA, 'cls_bukan', '2025-09-01');
    await mkSessionRecord('s_unitb', orgA, 'cls_unitb', '2025-09-01');

    return { owner, sekretaris, ketua, guru, wali, orgA, unitA, unitB };
  }

  /** Sesi untuk pengguna fixture; token dikembalikan, tidak disimpan di tingkat modul. */
  async function sesi(userId) {
    return await mkSession(userId);
  }

  /** Pembantu POST: `worker.fetch` seperti pola berkas GET. */
  async function postJson(token, url, init = {}) {
    if (typeof token !== 'string' || token === '') {
      throw new Error('postJson(token, url, init): token wajib diberikan eksplisit');
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const res = await worker.fetch(new Request(url, { ...init, headers }), env);
    const data = await res.json();
    return { status: res.status, ...data };
  }

  /** Pembantu GET: `worker.fetch`. */
  async function getJson(token, path) {
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${token}`);
    const res = await worker.fetch(new Request(`http://localhost${path}`, { method: 'GET', headers }), env);
    const data = await res.json();
    return { status: res.status, ...data };
  }

  const baseBody = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  };

  const badanAbsen = (sessionId, records) =>
    JSON.stringify({ sessionId, records });

  /* ============================================================ (a) POST */

  describe('(a) POST /api/education/attendance — catat absensi satu sesi', () => {
    it('(a1) GURU mengampu — 201, scope.boleh true, absensi tersimpan, audit ATTENDANCE_SAVE', async () => {
      const token = await sesi(ctx.guru);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('s_mengampu', [
          { student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 201);
      assert.equal(res.success, true);
      assert.equal(res.data.saved, 1);
      assert.equal(res.data.scope.boleh, true);

      const ada = await db
        .prepare(`SELECT count(*) AS cnt FROM attendance_records WHERE session_id = ? AND student_id = ?`)
        .bind('s_mengampu', SISWA.wali)
        .first();
      assert.equal(ada.cnt, 1, 'baris absensi tersimpan di DB');

      const audit = await db
        .prepare(`SELECT count(*) AS cnt FROM audit_logs WHERE action = 'ATTENDANCE_SAVE' AND target_id = ?`)
        .bind(SISWA.wali)
        .first();
      assert.equal(audit.cnt, 1, 'audit ATTENDANCE_SAVE tertulis');
    });

    it('(a2) GURU tidak mengampu — 201, scope.boleh false, absensi TIDAK tersimpan, audit SCOPE_DENIED', async () => {
      const token = await sesi(ctx.guru);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('s_bukan', [
          { student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 201);
      assert.equal(res.success, true);
      assert.equal(res.data.saved, 0);
      assert.equal(res.data.scope.boleh, false);

      const ada = await db
        .prepare(`SELECT count(*) AS cnt FROM attendance_records WHERE session_id = ?`)
        .bind('s_bukan')
        .first();
      assert.equal(ada.cnt, 0, 'tidak ada baris absensi yang tersimpan');

      const audit = await db
        .prepare(`SELECT count(*) AS cnt FROM audit_logs WHERE action = 'EDUCATION_ATTENDANCE_SCOPE_DENIED'`)
        .first();
      assert.equal(audit.cnt, 1, 'audit EDUCATION_ATTENDANCE_SCOPE_DENIED tertulis');
    });

    it('(a3) OWNER — 201', async () => {
      const token = await sesi(ctx.owner);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('s_mengampu', [
          { student_id: SISWA.wali, status: 'IZIN', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 201);
      assert.equal(res.success, true);
    });

    it('(a4) WALI — 403', async () => {
      const token = await sesi(ctx.wali);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('s_mengampu', [
          { student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 403);
      assert.equal(res.success, false);
    });

    it('(a5) KETUA — 403 (hanya attendance:view)', async () => {
      const token = await sesi(ctx.ketua);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('s_mengampu', [
          { student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 403);
      assert.equal(res.success, false);
    });

    it('(a6) SEKRETARIS (view_all-only) — 403', async () => {
      const token = await sesi(ctx.sekretaris);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('s_mengampu', [
          { student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 403);
      assert.equal(res.success, false);
    });

    it('(a7) 400 — CONTEXT_IN_PAYLOAD (kunci konteks di body)', async () => {
      const token = await sesi(ctx.guru);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: JSON.stringify({
          organizationId: ctx.orgA,
          sessionId: 's_mengampu',
          records: [{ student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }]
        })
      });
      assert.equal(res.status, 400);
      assert.equal(res.code, 'CONTEXT_IN_PAYLOAD');
    });

    it('(a8) 400 — sessionId hilang / invalid', async () => {
      const token = await sesi(ctx.guru);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: JSON.stringify({
          records: [{ student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }]
        })
      });
      assert.equal(res.status, 400);
      assert.equal(res.code, 'SESSION_ID_MISSING');
    });

    it('(a9) 404 — sesi tidak ada di organisasi', async () => {
      const token = await sesi(ctx.guru);
      const res = await postJson(token, `http://localhost/api/education/attendance`, {
        ...baseBody,
        body: badanAbsen('sesi_tidak_ada', [
          { student_id: SISWA.wali, status: 'HADIR', minutes_late: null, note: null }
        ])
      });
      assert.equal(res.status, 404);
      assert.equal(res.success, false);
    });
  });

  /* ============================================================ (b) GET ?studentId= */

  describe('(b) GET /api/education/attendance?studentId= — absensi per santri', () => {
    it('(b1) WALI anak sendiri — 200, terbaca', async () => {
      await attendanceRecord('atd_wali_1', 's_mengampu', SISWA.wali, 'HADIR');
      await attendanceRecord('atd_wali_2', 's_mengampu2', SISWA.wali, 'SAKIT');
      const token = await sesi(ctx.wali);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&studentId=${SISWA.wali}`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 2, 'dua catatan terbaca');
    });

    it('(b2) WALI anak orang lain — 200, kosong', async () => {
      await attendanceRecord('atd_wali_3', 's_mengampu', SISWA.lain, 'HADIR');
      const token = await sesi(ctx.wali);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&studentId=${SISWA.lain}`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 0, 'anak orang lain tidak terbaca');
    });

    it('(b3) GURU — 200, kosong (bukan wali)', async () => {
      await attendanceRecord('atd_guru_1', 's_mengampu', SISWA.wali, 'HADIR');
      const token = await sesi(ctx.guru);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&studentId=${SISWA.wali}`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 0, 'guru tidak bisa lewat jalur per-anak');
    });

    it('(b4) STAF — 200, semua absensi santri di unit', async () => {
      // Jalur `?studentId=` selalu tersaring ke satu santri, termasuk untuk staf:
      // dua catatan di sini adalah dua SESI untuk santri yang sama, bukan dua santri.
      await attendanceRecord('atd_staf_1', 's_mengampu', SISWA.wali, 'HADIR');
      await attendanceRecord('atd_staf_2', 's_mengampu2', SISWA.wali, 'SAKIT');
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&studentId=${SISWA.wali}`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 2, 'staf membaca absensi murid di unit sendiri');
    });

    it('(b5) studentId tidak ada — 200, kosong (tidak ada 404)', async () => {
      // Tidak ada baris absensi yang disisipkan: `SISWA.tidakDiketahui` sengaja
      // tidak ada di tabel `students`, jadi menyisipkan absensi untuknya akan
      // melanggar FOREIGN KEY dan menguji hal yang salah.
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&studentId=${SISWA.tidakDiketahui}`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 0, 'santri tidak dikenal → daftar kosong');
    });
  });

  /* ============================================================ (c) GET ?sessionId= */

  describe('(c) GET /api/education/attendance?sessionId= — absensi per sesi', () => {
    beforeEach(async () => {
      await attendanceRecord('atd_sesi_1', 's_mengampu', SISWA.wali, 'HADIR');
      await attendanceRecord('atd_sesi_2', 's_mengampu', SISWA.lain, 'ALPA');
      await attendanceRecord('atd_sesi_3', 's_unitb', SISWA.unitB, 'HADIR');
    });

    it('(c1) WALI — 403', async () => {
      const token = await sesi(ctx.wali);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&sessionId=s_mengampu`);
      assert.equal(res.status, 403);
      assert.equal(res.success, false);
    });

    it('(c2) GURU mengampu — 200, terbaca', async () => {
      const token = await sesi(ctx.guru);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&sessionId=s_mengampu`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 2, 'guru mengampu membaca dua absensi');
    });

    it('(c3) GURU tidak mengampu — 200, kosong', async () => {
      const token = await sesi(ctx.guru);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&sessionId=s_bukan`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 0, 'guru bukan pengampu → daftar kosong');
    });

    it('(c4) STAF — 200, terbaca', async () => {
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&sessionId=s_mengampu`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.absensi.length, 2, 'staf membaca absensi sesi di unit sendiri');
    });

    it('(c5) sesi unit lain — 404, isolasi tenant', async () => {
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&sessionId=s_unitb`);
      assert.equal(res.status, 404);
      assert.equal(res.success, false);
    });

    it('(c6) sesi tidak ada — 404', async () => {
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}&sessionId=sesi_tidak_ada`);
      assert.equal(res.status, 404);
      assert.equal(res.success, false);
    });
  });

  /* ============================================================ (d) GET tanpa filter */

  describe('(d) GET /api/education/attendance — tanpa filter', () => {
    it('(d1) 400 — ATTENDANCE_FILTER_REQUIRED', async () => {
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance?unit_id=${ctx.unitA}`);
      assert.equal(res.status, 400);
      assert.equal(res.code, 'ATTENDANCE_FILTER_REQUIRED');
      assert.equal(res.success, false);
    });
  });

  /* ============================================================ (e) GET summary */

  describe('(e) GET /api/education/attendance/summary — rekap per kelas', () => {
    beforeEach(async () => {
      await attendanceRecord('atd_sum_1', 's_mengampu', SISWA.wali, 'HADIR');
      await attendanceRecord('atd_sum_2', 's_mengampu', SISWA.lain, 'ALPA');
      await attendanceRecord('atd_sum_3', 's_unitb', SISWA.unitB, 'HADIR');
    });

    it('(e1) 400 — CLASS_ID_REQUIRED, pesan menyebut classId', async () => {
      const token = await sesi(ctx.guru);
      const res = await getJson(token, `/api/education/attendance/summary?unit_id=${ctx.unitA}`);
      assert.equal(res.status, 400);
      assert.equal(res.code, 'CLASS_ID_REQUIRED');
      assert.ok(String(res.error).toLowerCase().includes('classid'), 'pesan menyebut classId');
    });

    it('(e2) GURU mengampu — 200, rekap benar', async () => {
      const token = await sesi(ctx.guru);
      const res = await getJson(token, `/api/education/attendance/summary?unit_id=${ctx.unitA}&classId=cls_mengampu`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.summary.HADIR, 1);
      assert.equal(res.data.summary.ALPA, 1);
      assert.equal(res.data.summary.SAKIT, 0);
      assert.equal(res.data.summary.IZIN, 0);
      assert.equal(res.data.summary.TERLAMBAT, 0);
      assert.equal(res.data.total, 2);
    });

    it('(e3) GURU tidak mengampu — 200, rekap nol', async () => {
      const token = await sesi(ctx.guru);
      const res = await getJson(token, `/api/education/attendance/summary?unit_id=${ctx.unitA}&classId=cls_bukan`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.summary.HADIR, 0);
      assert.equal(res.data.summary.ALPA, 0);
      assert.equal(res.data.summary.SAKIT, 0);
      assert.equal(res.data.summary.IZIN, 0);
      assert.equal(res.data.summary.TERLAMBAT, 0);
      assert.equal(res.data.total, 0);
    });

    it('(e4) STAF — 200, rekap benar', async () => {
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance/summary?unit_id=${ctx.unitA}&classId=cls_mengampu`);
      assert.equal(res.status, 200);
      assert.equal(res.success, true);
      assert.equal(res.data.summary.HADIR, 1);
      assert.equal(res.data.total, 2);
    });

    it('(e5) WALI — 403', async () => {
      const token = await sesi(ctx.wali);
      const res = await getJson(token, `/api/education/attendance/summary?unit_id=${ctx.unitA}&classId=cls_mengampu`);
      assert.equal(res.status, 403);
      assert.equal(res.success, false);
    });

    it('(e6) 404 — CLASS_NOT_FOUND_IN_UNIT (kelas di unit lain)', async () => {
      const token = await sesi(ctx.owner);
      const res = await getJson(token, `/api/education/attendance/summary?unit_id=${ctx.unitA}&classId=cls_unitb`);
      assert.equal(res.status, 404);
      assert.equal(res.success, false);
    });
  });
});
