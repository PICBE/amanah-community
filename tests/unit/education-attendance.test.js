import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { EducationService, EducationError } from '../../src/modules/education/educationService.js';

/**
 * Tes absensi pendidikan — `EducationService` (putaran 2A).
 *
 * Berkas ini menguji LAYANAN, bukan rute: nol permintaan HTTP.
 * Fixture ditulis sebagai SQL langsung, konsisten dengan tes pendidikan lain.
 */
describe('EducationService.absensi — putaran 2A', () => {
  let db;
  let service;

  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const ORG = 'org_att';
  const UNIT = 'unit_att';
  const UNIT_CODE = 'TPQ-01';
  const STAF = 'usr_staf';       // OWNER
  const GURU_A = 'usr_guru_a';   // GURU_USTAZ, pengampu kelas A
  const GURU_B = 'usr_guru_b';   // GURU_USTAZ, bukan pengampu kelas A
  const WALI = 'usr_wali';       // WALI, wali anak A
  const ANAK_A = uuid(510);
  const ANAK_LAIN = uuid(511);

  const kelasA = uuid(100);
  const kelasB = uuid(101);
  const sesiA = uuid(200);
  const sesiA2 = uuid(201);

  beforeEach(() => {
    db = createTestDatabase();
    service = new EducationService(db);

    const now = new Date().toISOString();

    // Users
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(STAF, 'staf@contoh.test', 'x', 'Staf Unit', now).run();
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(GURU_A, 'guru_a@contoh.test', 'x', 'Guru A', now).run();
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(GURU_B, 'guru_b@contoh.test', 'x', 'Guru B', now).run();
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(WALI, 'wali@contoh.test', 'x', 'Wali Anak A', now).run();

    // Organization + unit
    db.prepare(
      `INSERT INTO organizations (id, code, name, created_by_user_id)
       VALUES (?, 'ORG_ATT', 'Organisasi Absensi', ?)`
    ).bind(ORG, STAF).run();
    db.prepare(
      `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
       VALUES (?, ?, ?, 'Unit Absensi', 'TPQ', 1)`
    ).bind(UNIT, ORG, UNIT_CODE).run();

    // Roles — SUDAH di-seed migrasi 0001/0010; JANGAN disisipkan lagi
    // (`roles.code` UNIQUE). Yang dibutuhkan hanya id-nya.
    const roleId = (code) =>
      db.prepare('SELECT id FROM roles WHERE code = ?').bind(code).first().id;

    const roleOwner = roleId('OWNER');
    const roleGuru = roleId('GURU_USTAZ');
    const roleWali = roleId('WALI');

    // Memberships (ACTIVE)
    db.prepare(`INSERT INTO memberships (id, user_id, unit_id, role_id, status)
     VALUES (?, ?, ?, ?, 'ACTIVE')`).bind(uuid(400), STAF, UNIT, roleOwner).run();
    db.prepare(`INSERT INTO memberships (id, user_id, unit_id, role_id, status)
     VALUES (?, ?, ?, ?, 'ACTIVE')`).bind(uuid(401), GURU_A, UNIT, roleGuru).run();
    db.prepare(`INSERT INTO memberships (id, user_id, unit_id, role_id, status)
     VALUES (?, ?, ?, ?, 'ACTIVE')`).bind(uuid(402), GURU_B, UNIT, roleGuru).run();
    db.prepare(`INSERT INTO memberships (id, user_id, unit_id, role_id, status)
     VALUES (?, ?, ?, ?, 'ACTIVE')`).bind(uuid(403), WALI, UNIT, roleWali).run();

    // Tahun ajaran — FK wajib dari `classes.academic_year_id`.
    db.prepare(
      `INSERT INTO academic_years (id, organization_id, unit_id, code, name, starts_on, ends_on, is_active)
       VALUES (?, ?, ?, '2025/2026', 'Tahun 2025/2026', '2025-07-01', '2026-06-30', 1)`
    ).bind(uuid(500), ORG, UNIT).run();

    // Classes
    db.prepare(
      `INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, is_active)
       VALUES (?, ?, ?, ?, 'KLS-A', 'Kelas A', 1)`
    ).bind(kelasA, ORG, UNIT, uuid(500)).run();
    db.prepare(
      `INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, is_active)
       VALUES (?, ?, ?, ?, 'KLS-B', 'Kelas B', 1)`
    ).bind(kelasB, ORG, UNIT, uuid(500)).run();

    // Class teachers: Guru A mengampu kelas A semua mapel (subject NULL);
    // Guru B mengampu kelas B mata Pelajaran Agama saja.
    db.prepare(
      `INSERT INTO class_teachers (id, organization_id, class_id, teacher_user_id, role_in_class, subject, is_active)
       VALUES (?, ?, ?, ?, 'GURU', NULL, 1)`
    ).bind(uuid(600), ORG, kelasA, GURU_A).run();
    db.prepare(
      `INSERT INTO class_teachers (id, organization_id, class_id, teacher_user_id, role_in_class, subject, is_active)
       VALUES (?, ?, ?, ?, 'GURU', 'Pelajaran Agama', 1)`
    ).bind(uuid(601), ORG, kelasB, GURU_B).run();

    // Students
    db.prepare(
      `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, gender, status)
       VALUES (?, ?, ?, 'TPQ-01-0001', 'Anak A', 'L', 'ACTIVE')`
    ).bind(ANAK_A, ORG, UNIT).run();
    db.prepare(
      `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, gender, status)
       VALUES (?, ?, ?, 'TPQ-01-0002', 'Anak B', 'P', 'ACTIVE')`
    ).bind(ANAK_LAIN, ORG, UNIT).run();

    // Enrollments ACTIVE
    db.prepare(
      `INSERT INTO class_enrollments (id, organization_id, class_id, student_id, enrolled_on, status)
       VALUES (?, ?, ?, ?, '2026-01-01', 'ACTIVE')`
    ).bind(uuid(700), ORG, kelasA, ANAK_A).run();
    db.prepare(
      `INSERT INTO class_enrollments (id, organization_id, class_id, student_id, enrolled_on, status)
       VALUES (?, ?, ?, ?, '2026-01-01', 'ACTIVE')`
    ).bind(uuid(701), ORG, kelasA, ANAK_LAIN).run();

    // Guardian: Wali adalah wali aktif Anak A.
    db.prepare(
      `INSERT INTO student_guardians (id, organization_id, student_id, guardian_user_id, relation, status)
       VALUES (?, ?, ?, ?, 'AYAH', 'ACTIVE')`
    ).bind(uuid(800), ORG, ANAK_A, WALI).run();

    // Sessions
    db.prepare(
      `INSERT INTO class_sessions (id, organization_id, class_id, held_on, subject, teacher_user_id, created_by_user_id)
       VALUES (?, ?, ?, '2026-03-01', NULL, ?, ?)`
    ).bind(sesiA, ORG, kelasA, GURU_A, STAF).run();
    db.prepare(
      `INSERT INTO class_sessions (id, organization_id, class_id, held_on, subject, teacher_user_id, created_by_user_id)
       VALUES (?, ?, ?, '2026-03-02', 'Matematika', ?, ?)`
    ).bind(sesiA2, ORG, kelasA, GURU_A, STAF).run();
  });

  /* ================================================================ helpers */

  function hitungAudit() {
    return db.prepare('SELECT COUNT(*) AS n FROM audit_logs').first().n;
  }

  /** Hitung audit untuk SATU aksi saja (mis. hanya SCOPE_DENIED). */
  function hitungAuditAksi(action) {
    return db.prepare('SELECT COUNT(*) AS n FROM audit_logs WHERE action = ?')
      .bind(action).first().n;
  }

  function auditTerakhir(action) {
    const rows = db.prepare(
      'SELECT * FROM audit_logs WHERE action = ? ORDER BY created_at ASC, rowid ASC'
    ).bind(action).all().results;
    return rows[rows.length - 1] || null;
  }

  /** Masukkan satu santri yang tidak terdaftar di kelas apa pun. */
  function siswaDiLuarKelas() {
    const id = uuid(900);
    db.prepare(
      `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, gender, status)
       VALUES (?, ?, ?, 'TPQ-01-0999', 'Orang Liar', 'L', 'ACTIVE')`
    ).bind(id, ORG, UNIT).run();
    return id;
  }

  /* ================================================================ A. bolehAbsenKelas */

  describe('bolehAbsenKelas', () => {
    it('staf unit (OWNER) → boleh: true, alasan cakupan penuh', async () => {
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: STAF, classId: kelasA, subject: null
      });
      assert.equal(hasil.boleh, true);
      assert.equal(hasil.alasan, 'staf unit — cakupan penuh');
    });

    it('staf unit (SEKRETARIS) → boleh: true', async () => {
      const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind('SEKRETARIS').first().id;
      db.prepare(`INSERT INTO memberships (id, user_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`).bind(uuid(410), STAF, UNIT, role).run();
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: STAF, classId: kelasA, subject: null
      });
      assert.equal(hasil.boleh, true);
    });

    it('guru yang mengampu kelas (subject NULL) → boleh: true', async () => {
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: GURU_A, classId: kelasA, subject: null
      });
      assert.equal(hasil.boleh, true);
      assert.equal(hasil.alasan, 'guru mengampu kelas ini');
    });

    it('guru yang mengampu mapel yang cocok → boleh: true', async () => {
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: GURU_A, classId: kelasA, subject: 'Matematika'
      });
      assert.equal(hasil.boleh, true);
    });

    it('guru yang mengampu mapel yang tidak cocok → boleh: false + alasan', async () => {
      // Supaya cabang "tidak mengampu" (baris 696-700 service) tercapai,
      // GURU_B harus PUNYA baris class_teachers di kelas A — dengan mapel
      // lain. Disisipkan di dalam tes ini saja: tes 216 memakai fixture
      // global tanpa baris ini dan menguji cabang "belum punya pengampu".
      db.prepare(
        `INSERT INTO class_teachers (id, organization_id, class_id, teacher_user_id, role_in_class, subject, is_active)
         VALUES (?, ?, ?, ?, 'GURU', 'Pelajaran Agama', 1)`
      ).bind(uuid(602), ORG, kelasA, GURU_B).run();
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: GURU_B, classId: kelasA, subject: 'Matematika'
      });
      assert.equal(hasil.boleh, false);
      assert.ok(hasil.alasan.includes('tidak mengampu'));
    });

    it('guru bukan pengampu kelas sama sekali → boleh: false', async () => {
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: GURU_B, classId: kelasA, subject: null
      });
      assert.equal(hasil.boleh, false);
      assert.equal(hasil.alasan, 'kelas belum punya pengampu terdaftar');
    });

    it('wali → boleh: false, alasan wali tidak bisa mengisi absensi', async () => {
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: WALI, classId: kelasA, subject: null
      });
      assert.equal(hasil.boleh, false);
      assert.equal(hasil.alasan, 'wali tidak bisa mengisi absensi');
    });

    it('class_teachers kosong untuk kelas → boleh: false + alasan', async () => {
      const kelasKosong = uuid(102);
      db.prepare(
        `INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, is_active)
         VALUES (?, ?, ?, ?, 'KLS-X', 'Kelas Tanpa Pengampu', 1)`
      ).bind(kelasKosong, ORG, UNIT, uuid(500)).run();
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: GURU_A, classId: kelasKosong, subject: null
      });
      assert.equal(hasil.boleh, false);
      assert.equal(hasil.alasan, 'kelas belum punya pengampu terdaftar');
    });

    it('aktor tidak terdaftar di unit → boleh: false', async () => {
      const hasil = await service.bolehAbsenKelas({
        organizationId: ORG, actorUserId: uuid(999), classId: kelasA, subject: null
      });
      assert.equal(hasil.boleh, false);
    });

    it('organizationId kosong → 400', async () => {
      await assert.rejects(
        () => service.bolehAbsenKelas({ organizationId: '', actorUserId: STAF, classId: kelasA }),
        (err) => err instanceof EducationError && err.status === 400
      );
    });
  });

  /* ================================================================ B. createSession */

  describe('createSession', () => {
    it('membuat sesi tanpa mapel (subject NULL)', async () => {
      const hasil = await service.createSession({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF,
        session: { id: uuid(210), class_id: kelasA, held_on: '2026-03-03', subject: null, topic: 'Upacara' }
      });
      assert.equal(hasil.created, true);
      assert.equal(hasil.session.subject, null);
      assert.equal(hasil.session.topic, 'Upacara');
    });

    it('membuat sesi dengan mapel', async () => {
      const hasil = await service.createSession({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF,
        session: { id: uuid(211), class_id: kelasA, held_on: '2026-03-04', subject: 'IPA', topic: 'Hewan' }
      });
      assert.equal(hasil.created, true);
      assert.equal(hasil.session.subject, 'IPA');
    });

    it('duplikat subject sama + hari sama → 409', async () => {
      await assert.rejects(
        () => service.createSession({
          organizationId: ORG, unitId: UNIT, actorUserId: STAF,
          session: { id: uuid(212), class_id: kelasA, held_on: '2026-03-02', subject: 'Matematika' }
        }),
        (err) => err instanceof EducationError && err.status === 409
      );
    });

    it('duplikat subject NULL + hari sama → 409 (opsi A)', async () => {
      await assert.rejects(
        () => service.createSession({
          organizationId: ORG, unitId: UNIT, actorUserId: STAF,
          session: { id: uuid(213), class_id: kelasA, held_on: '2026-03-01', subject: null }
        }),
        (err) => err instanceof EducationError && err.status === 409
      );
    });

    it('subject berbeda + hari sama → boleh', async () => {
      const hasil = await service.createSession({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF,
        session: { id: uuid(214), class_id: kelasA, held_on: '2026-03-02', subject: 'Bahasa Arab' }
      });
      assert.equal(hasil.created, true);
    });

    it('hari berbeda → boleh', async () => {
      const hasil = await service.createSession({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF,
        session: { id: uuid(215), class_id: kelasA, held_on: '2026-03-05', subject: null }
      });
      assert.equal(hasil.created, true);
    });

    it('kelas berbeda → boleh', async () => {
      const hasil = await service.createSession({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF,
        session: { id: uuid(216), class_id: kelasB, held_on: '2026-03-01', subject: null }
      });
      assert.equal(hasil.created, true);
    });

    it('kelas bukan milik unit → 404', async () => {
      // Unit LAIN di organisasi yang sama — bukan organisasi lain.
      // Disisipkan di dalam tes ini saja supaya fixture bersama tidak
      // bertambah dan hitungan unit di tes lain tidak tergeser.
      const unitLain = uuid(504);
      db.prepare(
        `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
         VALUES (?, ?, 'UNIT_LAIN', 'Unit Lain', 'TPQ', 1)`
      ).bind(unitLain, ORG).run();

      const kelasLainOrg = uuid(103);
      db.prepare(
        `INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, is_active)
         VALUES (?, ?, ?, ?, 'KLS-L', 'Kelas Lain', 1)`
      ).bind(kelasLainOrg, ORG, unitLain, uuid(500)).run();
      await assert.rejects(
        () => service.createSession({
          organizationId: ORG, unitId: UNIT, actorUserId: STAF,
          session: { id: uuid(217), class_id: kelasLainOrg, held_on: '2026-03-01' }
        }),
        (err) => err instanceof EducationError && err.status === 404
      );
    });

    it('held_on tidak valid → 400', async () => {
      await assert.rejects(
        () => service.createSession({
          organizationId: ORG, unitId: UNIT, actorUserId: STAF,
          session: { id: uuid(218), class_id: kelasA, held_on: '03-01-2026' }
        }),
        (err) => err instanceof EducationError && err.status === 400
      );
    });
  });

  /* ================================================================ C. recordAttendance */

  describe('recordAttendance', () => {
    const recordsDasar = [
      { student_id: ANAK_A, status: 'HADIR' },
      { student_id: ANAK_LAIN, status: 'ALPA' }
    ];

    it('upsert menyimpan semua absensi + scope boleh: true', async () => {
      const hasil = await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA, records: recordsDasar
      });
      assert.equal(hasil.saved, 2);
      assert.equal(hasil.scope.boleh, true);
      assert.equal(hasil.scope.alasan, 'guru mengampu kelas ini');
      assert.equal(hasil.records.length, 2);
    });

    it('tidak menulis audit scope_denied bila boleh: true', async () => {
      const sebelum = hitungAuditAksi('EDUCATION_ATTENDANCE_SCOPE_DENIED');
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA, records: recordsDasar
      });
      assert.equal(hitungAuditAksi('EDUCATION_ATTENDANCE_SCOPE_DENIED'), sebelum);
      assert.equal(auditTerakhir('EDUCATION_ATTENDANCE_SCOPE_DENIED'), null);
    });

    it('upsert: simpan ulang sesi yang sama menimpa, tidak menambahkan baris', async () => {
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [{ student_id: ANAK_A, status: 'HADIR' }]
      });
      const hasil = await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [{ student_id: ANAK_A, status: 'SAKIT' }]
      });
      assert.equal(hasil.saved, 1);
      const baris = db.prepare('SELECT status FROM attendance_records WHERE student_id = ? AND session_id = ?')
        .bind(ANAK_A, sesiA).first();
      assert.equal(baris.status, 'SAKIT');
    });

    it('CHECK minutes_late: TERLAMBAT tanpa menit diterima', async () => {
      const hasil = await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [{ student_id: ANAK_A, status: 'TERLAMBAT', minutes_late: null }]
      });
      assert.equal(hasil.saved, 1);
    });

    it('CHECK minutes_late: TERLAMBAT + menit diterima', async () => {
      const hasil = await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [{ student_id: ANAK_A, status: 'TERLAMBAT', minutes_late: 12 }]
      });
      assert.equal(hasil.saved, 1);
      const baris = db.prepare('SELECT minutes_late FROM attendance_records WHERE student_id = ?')
        .bind(ANAK_A).first();
      assert.equal(baris.minutes_late, 12);
    });

    it('HADIR + minutes_late → 400', async () => {
      await assert.rejects(
        () => service.recordAttendance({
          organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
          records: [{ student_id: ANAK_A, status: 'HADIR', minutes_late: 5 }]
        }),
        (err) => err instanceof EducationError && err.status === 400 && err.code === 'MINUTES_LATE_ONLY_FOR_LATE'
      );
    });

    it('santri di luar kelas → 400', async () => {
      const liar = siswaDiLuarKelas();
      await assert.rejects(
        () => service.recordAttendance({
          organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
          records: [{ student_id: liar, status: 'HADIR' }]
        }),
        (err) => err instanceof EducationError && err.status === 400 && err.code === 'STUDENT_NOT_IN_CLASS'
      );
    });

    it('guru bukan pengampu → scope boleh: false + audit scope_denied HANYA bila ditolak', async () => {
      // Wajib sesiA2 (subject 'Matematika'): recordAttendance meneruskan
      // session.subject ke bolehAbsenKelas, dan `subject === null` berarti
      // "mengampu semua mapel" — dengan sesiA (subject NULL) cabang
      // "tidak mengampu" tak mungkin tercapai. GURU_B diberi baris
      // class_teachers dengan mapel LAIN khusus di tes ini.
      db.prepare(
        `INSERT INTO class_teachers (id, organization_id, class_id, teacher_user_id, role_in_class, subject, is_active)
         VALUES (?, ?, ?, ?, 'GURU', 'Pelajaran Agama', 1)`
      ).bind(uuid(603), ORG, kelasA, GURU_B).run();
      const sebelum = hitungAudit();
      const hasil = await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_B, sessionId: sesiA2,
        records: recordsDasar
      });
      assert.equal(hasil.scope.boleh, false);
      assert.ok(hasil.scope.alasan.includes('tidak mengampu'));
      assert.equal(hitungAudit(), sebelum + 1);
      const audit = auditTerakhir('EDUCATION_ATTENDANCE_SCOPE_DENIED');
      assert.ok(audit);
      const detail = JSON.parse(audit.diff_json);
      assert.equal(detail.actor_user_id, GURU_B);
      assert.equal(detail.session_id, sesiA2);
      assert.equal(detail.class_id, kelasA);
      assert.equal(detail.subject, 'Matematika');
      assert.ok(detail.alasan.includes('tidak mengampu'));
    });

    it('wali mencatat absensi → scope boleh: false + audit scope_denied', async () => {
      const sebelum = hitungAudit();
      const hasil = await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: WALI, sessionId: sesiA,
        records: recordsDasar
      });
      assert.equal(hasil.scope.boleh, false);
      assert.equal(hasil.scope.alasan, 'wali tidak bisa mengisi absensi');
      assert.equal(hitungAudit(), sebelum + 1);
      assert.ok(auditTerakhir('EDUCATION_ATTENDANCE_SCOPE_DENIED'));
    });

    it('records kosong → 400', async () => {
      await assert.rejects(
        () => service.recordAttendance({
          organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA, records: []
        }),
        (err) => err instanceof EducationError && err.status === 400 && err.code === 'RECORDS_REQUIRED'
      );
    });

    it('status tidak sah → 400', async () => {
      await assert.rejects(
        () => service.recordAttendance({
          organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
          records: [{ student_id: ANAK_A, status: 'MENINGGAL' }]
        }),
        (err) => err instanceof EducationError && err.status === 400 && err.code === 'ATTENDANCE_STATUS_INVALID'
      );
    });
  });

  /* ================================================================ D. listAttendanceByStudent */

  describe('listAttendanceByStudent', () => {
    beforeEach(async () => {
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [
          { student_id: ANAK_A, status: 'HADIR' },
          { student_id: ANAK_LAIN, status: 'ALPA' }
        ]
      });
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA2,
        records: [
          { student_id: ANAK_A, status: 'SAKIT' }
        ]
      });
    });

    it('mengembalikan absensi anak dengan filter tanggal', async () => {
      const hasil = await service.listAttendanceByStudent({
        organizationId: ORG, actorUserId: WALI, studentId: ANAK_A,
        from: '2026-03-01', to: '2026-03-02'
      });
      assert.equal(hasil.absensi.length, 2);
      assert.ok(hasil.absensi.some((a) => a.status === 'HADIR' && a.session_id === sesiA));
      assert.ok(hasil.absensi.some((a) => a.status === 'SAKIT' && a.session_id === sesiA2));
    });

    it('wali mendapat absensi anaknya sendiri (isGuardianOf)', async () => {
      const hasil = await service.listAttendanceByStudent({
        organizationId: ORG, actorUserId: WALI, studentId: ANAK_A
      });
      assert.equal(hasil.absensi.length, 2);
    });

    it('wali tidak melihat absensi anak orang lain → kosong', async () => {
      const hasil = await service.listAttendanceByStudent({
        organizationId: ORG, actorUserId: WALI, studentId: ANAK_LAIN
      });
      assert.equal(hasil.absensi.length, 0);
    });

    it('bukan wali → tidak difilter isGuardianOf, lihat semua', async () => {
      const hasil = await service.listAttendanceByStudent({
        organizationId: ORG, actorUserId: STAF, studentId: ANAK_LAIN
      });
      // STAF berperan OWNER → lolos PERAN_STAF_UNIT, bukan wali siapa pun,
      // jadi data dikembalikan apa adanya tanpa filter wali.
      assert.equal(hasil.absensi.length, 1);
    });
  });

  /* ================================================================ E. attendanceSummary */

  describe('attendanceSummary', () => {
    beforeEach(async () => {
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [
          { student_id: ANAK_A, status: 'HADIR' },
          { student_id: ANAK_LAIN, status: 'ALPA' }
        ]
      });
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA2,
        records: [
          { student_id: ANAK_A, status: 'SAKIT' },
          { student_id: ANAK_LAIN, status: 'IZIN' }
        ]
      });
    });

    it('rekap per status benar', async () => {
      const hasil = await service.attendanceSummary({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF, classId: kelasA,
        from: '2026-03-01', to: '2026-03-02'
      });
      assert.equal(hasil.summary.HADIR, 1);
      assert.equal(hasil.summary.SAKIT, 1);
      assert.equal(hasil.summary.IZIN, 1);
      assert.equal(hasil.summary.ALPA, 1);
      assert.equal(hasil.summary.TERLAMBAT, 0);
      assert.equal(hasil.total, 4);
    });

    it('tanpa rentang tanggal → semua absensi kelas', async () => {
      const hasil = await service.attendanceSummary({
        organizationId: ORG, unitId: UNIT, actorUserId: STAF, classId: kelasA
      });
      assert.equal(hasil.total, 4);
    });

    it('guru pengampu kelas → rekap terbaca (cakupan sama dengan mengisi)', async () => {
      // GURU_A pengampu kelasA di fixture global: kalau ia boleh MENGISI
      // absensi kelas ini, ia harus boleh MEMBACA rekapnya.
      const hasil = await service.attendanceSummary({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, classId: kelasA
      });
      assert.equal(hasil.total, 4);
    });

    it('guru BUKAN pengampu kelas → rekap nol, bukan 403', async () => {
      // GURU_B hanya terdaftar di kelasB (fixture global); kelasA bukan
      // cakupannya. Rekap nol: bentuk respons tidak boleh memberi tahu bahwa
      // kelas itu ada beserta angka kehadirannya.
      const hasil = await service.attendanceSummary({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_B, classId: kelasA
      });
      assert.deepEqual(hasil.summary, { HADIR: 0, SAKIT: 0, IZIN: 0, ALPA: 0, TERLAMBAT: 0 });
      assert.equal(hasil.total, 0);
    });

    it('wali → rekap nol (wali membaca lewat jalur per-anak)', async () => {
      const hasil = await service.attendanceSummary({
        organizationId: ORG, unitId: UNIT, actorUserId: WALI, classId: kelasA
      });
      assert.equal(hasil.total, 0);
    });

    it('peran tak dikenal → rekap nol', async () => {
      const hasil = await service.attendanceSummary({
        organizationId: ORG, unitId: UNIT, actorUserId: 'tidak_dikenal', classId: kelasA
      });
      assert.equal(hasil.total, 0);
    });

    it('actorUserId kosong → 400 ACTOR_REQUIRED', async () => {
      await assert.rejects(
        () => service.attendanceSummary({ organizationId: ORG, unitId: UNIT, classId: kelasA }),
        (err) => err instanceof EducationError && err.status === 400 && err.code === 'ACTOR_REQUIRED'
      );
    });
  });

  /* ================================================================ F. getSessionById + listSessions + listAttendanceBySession */

  describe('getSessionById / listSessions / listAttendanceBySession', () => {
    beforeEach(async () => {
      await service.recordAttendance({
        organizationId: ORG, unitId: UNIT, actorUserId: GURU_A, sessionId: sesiA,
        records: [{ student_id: ANAK_A, status: 'HADIR' }]
      });
    });

    it('getSessionById mengembalikan sesi + daftar santri aktif', async () => {
      const hasil = await service.getSessionById({ organizationId: ORG, sessionId: sesiA });
      assert.ok(hasil.session);
      assert.equal(hasil.session.class_id, kelasA);
      assert.equal(hasil.santri.length, 2);
      assert.equal(hasil.santri[0].registration_no, 'TPQ-01-0001');
    });

    it('getSessionById organisasi lain → null', async () => {
      const hasil = await service.getSessionById({ organizationId: 'org_salah', sessionId: sesiA });
      assert.equal(hasil.session, null);
    });

    it('listSessions dengan filter unit', async () => {
      const hasil = await service.listSessions({ organizationId: ORG, unitId: UNIT });
      assert.equal(hasil.sessions.length, 2);
    });

    it('listSessions filter classId', async () => {
      const hasil = await service.listSessions({ organizationId: ORG, unitId: UNIT, classId: kelasB });
      assert.equal(hasil.sessions.length, 0);
    });

    it('listSessions filter from/to', async () => {
      const hasil = await service.listSessions({
        organizationId: ORG, unitId: UNIT, from: '2026-03-02', to: '2026-03-02'
      });
      assert.equal(hasil.sessions.length, 1);
      assert.equal(hasil.sessions[0].held_on, '2026-03-02');
    });

    it('listAttendanceBySession mengembalikan absensi satu sesi', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: GURU_A, sessionId: sesiA
      });
      assert.ok(hasil.session);
      assert.equal(hasil.absensi.length, 1);
      assert.equal(hasil.absensi[0].status, 'HADIR');
    });

    it('listAttendanceBySession staf unit → semua sesi di unitnya', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: STAF, sessionId: sesiA
      });
      assert.ok(hasil.session);
      assert.equal(hasil.absensi.length, 1);
    });

    it('listAttendanceBySession guru BUKAN pengampu → kosong', async () => {
      // GURU_B bukan pengampu kelasA: satu sesi memuat absensi SELURUH kelas,
      // jadi guru luar harus kosong, bukan sekadar tanpa nama.
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: GURU_B, sessionId: sesiA
      });
      assert.equal(hasil.session, null);
      assert.equal(hasil.absensi.length, 0);
    });

    it('listAttendanceBySession wali → kosong', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: WALI, sessionId: sesiA
      });
      assert.equal(hasil.session, null);
      assert.equal(hasil.absensi.length, 0);
    });

    it('listAttendanceBySession peran tak dikenal → kosong', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: 'tidak_dikenal', sessionId: sesiA
      });
      assert.equal(hasil.session, null);
      assert.equal(hasil.absensi.length, 0);
    });

    it('listAttendanceBySession actorUserId kosong → 400 ACTOR_REQUIRED', async () => {
      await assert.rejects(
        () => service.listAttendanceBySession({ organizationId: ORG, sessionId: sesiA }),
        (err) => err instanceof EducationError && err.status === 400 && err.code === 'ACTOR_REQUIRED'
      );
    });

    it('listAttendanceBySession sesi tidak ada → kosong', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: GURU_A, sessionId: uuid(999)
      });
      assert.equal(hasil.session, null);
      assert.equal(hasil.absensi.length, 0);
    });

    it('listAttendanceBySession organisasi lain → sesi tidak terbaca (isolasi tenant)', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: 'org_lain_absensi', actorUserId: GURU_A, sessionId: sesiA
      });
      assert.equal(hasil.session, null);
      assert.equal(hasil.absensi.length, 0);
    });

    it('listAttendanceBySession organisasi sendiri → terbaca normal', async () => {
      const hasil = await service.listAttendanceBySession({
        organizationId: ORG, actorUserId: GURU_A, sessionId: sesiA
      });
      assert.ok(hasil.session);
      assert.equal(hasil.session.id, sesiA);
      assert.equal(hasil.session.organization_id, ORG);
      assert.equal(hasil.absensi.length, 1);
      assert.equal(hasil.absensi[0].status, 'HADIR');
    });
  });
});
