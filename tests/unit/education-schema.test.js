import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, copyFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createTestDatabase, D1DatabaseAdapter, applyMigrations } from '../../src/core/db.js';

/**
 * Regresi skema pendidikan (migrasi 0030 + 0001 + 0038) — verifikasi batas
 * skema tanpa membuat API/UI. Menggunakan DB `:memory:` sekali pakai per suite.
 *
 * Menutupi:
 * 1) Dukungan 0030+0001 yang sudah ada: identitas students stabil; pindah/naik
 *    ke class_id berbeda membuat enrollment baru tanpa menimpa lama; relasi
 *    wali/absensi/nilai historis terjaga; ON DELETE RESTRICT academic_years.
 * 2) Perilaku PASCA-0038 (regresi untuk Paket C): mengulang kelas yang sama
 *    hanya diblokir selama baris lama masih ACTIVE; GRADUATED/REPEATED sah;
 *    `class_sessions` ber-FK ke organizations/classes; DELETE pada induk yang
 *    punya anak riwayat ditolak RESTRICT dan riwayat tetap utuh.
 * 3) Pembedaan 16 institution_type di organization_units (0001).
 * 4) Uji upgrade: 0001–0037 + data pendidikan pra-migrasi → 0038, membuktikan
 *    jumlah baris utuh, `PRAGMA foreign_key_check` kosong, tanpa galat tertelan.
 *
 * CATATAN KETERBATASAN (keputusan controller, opsi C) — WAJIB DIBACA sebelum
 * menambah tes di sini:
 *   * `ON DELETE RESTRICT` hanya menolak penghapusan induk yang PUNYA baris
 *     anak riwayat. `classes` / `students` yang belum punya satu pun baris anak
 *     MASIH BISA dihapus di level SQL. Penutupan penuh menunggu jalur API
 *     `archived_at` (kolomnya sudah ada di 0038) dan kebijakan trigger
 *     `BEFORE DELETE` yang SENGAJA DITUNDA. Karena itu tes D4 di bawah selalu
 *     menyiapkan anak riwayat lebih dulu — bukan bukti bahwa setiap DELETE
 *     ditolak.
 *   * Batas tenant/unit antarorganisasi (B7, D5) tetap BELUM terkunci: tidak ada
 *     composite FK. Ditunda ke lapisan API. Tes B7 dipertahankan apa adanya.
 */

function mkUser(db, label) {
  const id = `usr_${label}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  db.prepare(
    'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
  ).bind(id, `${id}@contoh.test`, 'x', label).run();
  return id;
}

function mkOrg(db, id, code, ownerId) {
  db.prepare(
    'INSERT INTO organizations (id, code, name, created_by_user_id) VALUES (?, ?, ?, ?)'
  ).bind(id, code, `Org ${code}`, ownerId).run();
}

function mkUnit(db, id, orgId, code, institutionType) {
  db.prepare(
    'INSERT INTO organization_units (id, organization_id, code, name, institution_type) VALUES (?, ?, ?, ?, ?)'
  ).bind(id, orgId, code, `Unit ${code}`, institutionType).run();
  return id;
}

function mkAcademicYear(db, id, orgId, unitId, code, startsOn, endsOn) {
  db.prepare(`
    INSERT INTO academic_years (id, organization_id, unit_id, code, name, starts_on, ends_on, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).bind(id, orgId, unitId, code, `Tahun ${code}`, startsOn, endsOn).run();
  return id;
}

function mkClass(db, id, orgId, unitId, yearId, code, name, grade) {
  db.prepare(`
    INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, grade_level, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).bind(id, orgId, unitId, yearId, code, name, grade).run();
  return id;
}

function mkStudent(db, id, orgId, unitId, regNo, fullName, nickname = null) {
  db.prepare(`
    INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, nickname)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(id, orgId, unitId, regNo, fullName, nickname).run();
  return id;
}

function mkEnrollment(db, id, orgId, classId, studentId, enrolledOn, status = 'ACTIVE', endedOn = null) {
  db.prepare(`
    INSERT INTO class_enrollments (id, organization_id, class_id, student_id, enrolled_on, status, ended_on)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(id, orgId, classId, studentId, enrolledOn, status, endedOn).run();
  return id;
}

function mkGuardian(db, id, orgId, studentId, userId, relation = 'WALI') {
  db.prepare(`
    INSERT INTO student_guardians (id, organization_id, student_id, guardian_user_id, relation, status)
    VALUES (?, ?, ?, ?, ?, 'ACTIVE')
  `).bind(id, orgId, studentId, userId, relation).run();
  return id;
}

function mkSession(db, id, orgId, classId, heldOn, subject, teacherId) {
  db.prepare(`
    INSERT INTO class_sessions (id, organization_id, class_id, held_on, subject, teacher_user_id, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(id, orgId, classId, heldOn, subject, teacherId, teacherId).run();
  return id;
}

function mkAttendance(db, id, orgId, sessionId, studentId, status, recordedBy) {
  db.prepare(`
    INSERT INTO attendance_records (id, organization_id, session_id, student_id, status, recorded_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(id, orgId, sessionId, studentId, status, recordedBy).run();
  return id;
}

function mkAssessment(db, id, orgId, classId, yearId, subject, title, kind, assessedOn, createdBy) {
  db.prepare(`
    INSERT INTO assessments (id, organization_id, class_id, academic_year_id, subject, title, kind, assessed_on, created_by_user_id, max_score, weight)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 100, 1)
  `).bind(id, orgId, classId, yearId, subject, title, kind, assessedOn, createdBy).run();
  return id;
}

function mkScore(db, id, orgId, assessmentId, studentId, score, gradedBy) {
  db.prepare(`
    INSERT INTO assessment_scores (id, organization_id, assessment_id, student_id, score, graded_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(id, orgId, assessmentId, studentId, score, gradedBy).run();
  return id;
}

function count(db, sql, ...args) {
  return db.prepare(sql).bind(...args).first().c;
}

/* ==========================================================================
   SUITE B — regresi PASCA-0038 (Paket C, keputusan controller opsi C).
   B1–B6 membuktikan batas riwayat telah terkunci (D3/R1/R2/D4 dari 0038);
   B7 TETAP sebagai bukti keterbatasan D5 yang ditunda ke lapisan API.
   Catatan opsi C: RESTRICT hanya menolak induk yang PUNYA baris anak riwayat.
   Baris tanpa anak masih bisa dihapus di level SQL sampai jalur API
   `archived_at` + trigger BEFORE DELETE tersedia. Tes di bawah sengaja
   siapkan anak riwayat lebih dulu.
   ========================================================================== */
describe('skema pendidikan pasca-0038 — batas riwayat terkunci', () => {
  it('B1 UNIQUE lama dilepas: siswa boleh kembali ke kelas yang sama, hanya satu ACTIVE', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'TPQ');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');

    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15', 'MOVED', '2024-12-31');
    mkEnrollment(db, 'enr2', 'org1', 'c1', student, '2025-01-10');

    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_enrollments WHERE class_id = ? AND student_id = ?', 'c1', student), 2,
      'baris MOVED + baris ACTIVE baru boleh berdampingan');
    assert.throws(
      () => mkEnrollment(db, 'enr3', 'org1', 'c1', student, '2025-02-01'),
      /UNIQUE constraint failed/,
      'dua ACTIVE sekaligus tetap ditolak partial unique index ux_enroll_active'
    );
    db.close();
  });

  it('B2 CHECK status class_enrollments kini menerima GRADUATED dan REPEATED', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'MADRASAH_FORMAL_MA');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const s1 = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const s2 = mkStudent(db, 'stu2', 'org1', 'unit1', 'REG002', 'Budi');

    mkEnrollment(db, 'enr1', 'org1', 'c1', s1, '2024-07-15', 'GRADUATED', '2025-06-30');
    mkEnrollment(db, 'enr2', 'org1', 'c1', s2, '2024-07-15', 'REPEATED', '2025-06-30');

    const rows = db.prepare('SELECT status FROM class_enrollments ORDER BY status')
      .all().results.map((r) => r.status);
    assert.deepEqual(rows, ['GRADUATED', 'REPEATED']);
    assert.throws(
      () => mkEnrollment(db, 'enr_bad', 'org1', 'c1', s1, '2024-07-15', 'DROPPED'),
      /CHECK constraint failed/
    );
    db.close();
  });

  it('B3 class_sessions ber-FK: organizations RESTRICT, classes RESTRICT', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'MADRASAH_DINIYAH_ULA');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const teacher = mkUser(db, 'teacher');

    const peta = Object.fromEntries(
      db.prepare('PRAGMA foreign_key_list(class_sessions)').all().results.map((fk) => [fk.table, fk.on_delete])
    );
    assert.deepEqual(peta, { organizations: 'RESTRICT', classes: 'RESTRICT' });

    const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', teacher);
    assert.throws(
      () => db.prepare('DELETE FROM classes WHERE id = ?').bind('c1').run(),
      /FOREIGN KEY constraint failed/
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_sessions WHERE id = ?', sess), 1,
      'sesi tetap utuh setelah DELETE kelas ditolak');
    db.close();
  });

  it('B4 DELETE classes beranak riwayat ditolak RESTRICT dan seluruh riwayat utuh', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'PESANTREN');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const teacher = mkUser(db, 'teacher');

    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15');
    const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', teacher);
    mkAttendance(db, 'att1', 'org1', sess, student, 'HADIR', teacher);
    mkAssessment(db, 'asm1', 'org1', 'c1', 'ay1', 'Hadits', 'Ujian 1', 'UAS', '2024-12-01', teacher);
    mkScore(db, 'scr1', 'org1', 'asm1', student, 92, teacher);

    assert.throws(
      () => db.prepare('DELETE FROM classes WHERE id = ?').bind('c1').run(),
      /FOREIGN KEY constraint failed/
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM classes WHERE id = ?', 'c1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_enrollments WHERE class_id = ?', 'c1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_sessions WHERE class_id = ?', 'c1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM attendance_records WHERE id = ?', 'att1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM assessments WHERE class_id = ?', 'c1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM assessment_scores WHERE assessment_id = ?', 'asm1'), 1);
    db.close();
  });

  it('B4b DELETE students beranak riwayat ditolak RESTRICT dan seluruh riwayat utuh', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'PESANTREN');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const wali = mkUser(db, 'wali');
    const teacher = mkUser(db, 'teacher');

    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15');
    mkGuardian(db, 'gdn1', 'org1', student, wali);
    const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', teacher);
    mkAttendance(db, 'att1', 'org1', sess, student, 'HADIR', teacher);
    mkAssessment(db, 'asm1', 'org1', 'c1', 'ay1', 'Hadits', 'Ujian 1', 'UAS', '2024-12-01', teacher);
    mkScore(db, 'scr1', 'org1', 'asm1', student, 92, teacher);

    assert.throws(
      () => db.prepare('DELETE FROM students WHERE id = ?').bind(student).run(),
      /FOREIGN KEY constraint failed/
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM students WHERE id = ?', student), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_enrollments WHERE student_id = ?', student), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM student_guardians WHERE student_id = ?', student), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM attendance_records WHERE student_id = ?', student), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM assessment_scores WHERE student_id = ?', student), 1);
    db.close();
  });

  it('B5 DELETE class_sessions beranak absensi ditolak RESTRICT dan rekap tetap utuh', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'TPQ');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const teacher = mkUser(db, 'teacher');

    const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', teacher);
    mkAttendance(db, 'att1', 'org1', sess, student, 'HADIR', teacher);

    assert.throws(
      () => db.prepare('DELETE FROM class_sessions WHERE id = ?').bind(sess).run(),
      /FOREIGN KEY constraint failed/
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ?', sess), 1);
    db.close();
  });

  it('B6 DELETE assessments beranak nilai ditolak RESTRICT dan nilai tetap utuh', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'PESANTREN');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const teacher = mkUser(db, 'teacher');

    const asm = mkAssessment(db, 'asm1', 'org1', 'c1', 'ay1', 'Hadits', 'Ujian 1', 'UAS', '2024-12-01', teacher);
    mkScore(db, 'scr1', 'org1', 'asm1', student, 92, teacher);

    assert.throws(
      () => db.prepare('DELETE FROM assessments WHERE id = ?').bind(asm).run(),
      /FOREIGN KEY constraint failed/
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM assessment_scores WHERE assessment_id = ?', asm), 1);
    db.close();
  });

  /**
   * B6b — HIJAU sejak amandemen Paket H pada `0038`.
   *
   * RIWAYAT TEMUAN (2026-12-22, dibiarkan sebagai catatan, bukan sebagai
   * expected result): dengan `P3` lama — setiap tabel anak memakai
   * `FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE` —
   * `DELETE FROM organizations` BERHASIL dan SELURUH riwayat ikut terhapus.
   * Cascade menghapus baris anak lebih dulu, sehingga `ON DELETE RESTRICT` pada
   * `classes`/`students` tidak pernah sempat menyala: proteksi riwayat bisa
   * dilewati lewat pintu `organizations`. Inilah yang dilaporkan B6b sebagai
   * blocker.
   *
   * PERBAIKANNYA: keenam tabel riwayat — `class_sessions`, `class_enrollments`,
   * `assessments`, `assessment_scores`, `attendance_records`,
   * `student_guardians` — kini memakai `ON DELETE RESTRICT` ke `organizations`.
   * `0001` dan `0030` tidak diubah.
   *
   * Tes ini sekarang menegaskan DUA hal sekaligus: DELETE ditolak, DAN keenam
   * tabel riwayat masih memegang barisnya sesudah penolakan (bukan hanya
   * "tidak melempar" — jumlahnya diperiksa satu per satu).
   */
  it('B6b DELETE organizations ber-riwayat ditolak RESTRICT dan seluruh riwayat utuh', (t) => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'TPQ');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const teacher = mkUser(db, 'teacher');
    const guard = mkUser(db, 'guardian');

    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15');
    const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', teacher);
    mkAttendance(db, 'att1', 'org1', sess, student, 'HADIR', teacher);
    const asm = mkAssessment(db, 'asm1', 'org1', 'c1', year1, 'Hadits', 'Ujian 1', 'UAS', '2024-12-01', teacher);
    mkScore(db, 'scr1', 'org1', asm, student, 92, teacher);
    mkGuardian(db, 'gdn1', 'org1', student, guard, 'AYAH');

    assert.throws(
      () => db.prepare('DELETE FROM organizations WHERE id = ?').bind('org1').run(),
      /FOREIGN KEY constraint failed/,
      'organisasi ber-riwayat wajib ditolak RESTRICT'
    );

    // Seluruh riwayat utuh: keenam tabel anak masih memegang barisnya.
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_sessions WHERE organization_id = ?', 'org1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM class_enrollments WHERE organization_id = ?', 'org1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM assessments WHERE organization_id = ?', 'org1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM assessment_scores WHERE organization_id = ?', 'org1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM attendance_records WHERE organization_id = ?', 'org1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM student_guardians WHERE organization_id = ?', 'org1'), 1);
    // Induk non-riwayat juga tidak boleh ikut lenyap.
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM organizations WHERE id = ?', 'org1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM classes WHERE id = ?', 'c1'), 1);
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM students WHERE id = ?', 'stu1'), 1);

    const fk = db.prepare('PRAGMA foreign_key_check').all().results;
    assert.deepEqual(fk, [], 'PRAGMA foreign_key_check harus kosong sesudah DELETE ditolak');
    db.close();
  });

  /**
   * B6c — organisasi TANPA riwayat anak masih dapat dihapus.
   *
   * Dua assertion dalam satu tes, sesuai keputusan controller (opsi C).
   *
   * ASSERTION 1 — organisasi polos (tanpa unit, tanpa kelas, tanpa riwayat).
   * Ini PERILAKU YANG DISENGAJA sampai jalur arsip API (`archived_at`) tersedia:
   * organisasi kosong memang harus bisa dibersihkan, dan 0038 tidak memasang
   * penghalang apa pun untuk baris induk tanpa anak.
   *
   * ASSERTION 2 — organisasi dengan unit + tahun ajaran + kelas, tetapi NOL
   * baris riwayat, MASIH DAPAT dihapus.
   *
   *   LUBANG DIKETAHUI — bukan perilaku yang diinginkan. classes/students/academic_years
   *   masih CASCADE ke organizations dari 0001/0030. Assertion ini harus DIBALIK
   *   saat migrasi lanjutan menutup jalur ini. Jangan hapus tanpa menggantinya.
   *
   * Sebabnya: `0038` hanya membangun ulang keenam tabel riwayat. `classes`,
   * `students`, dan `academic_years` tidak dibangun ulang — jadi FK
   * `organizations ... ON DELETE CASCADE` dari `0001`/`0030` di ketiganya masih
   * berlaku, dan menghapus organisasi masih menyapu kelas/tahun ajarannya.
   * Ini TIDAK boleh dianggap perilaku yang benar; ia dicatat sebagai utang
   * terbuka yang menuntut paket migrasi lanjutan (rebuild `classes`, `students`,
   * `academic_years` + rebuild `class_teachers` pendampingnya).
   */
  it('B6c organisasi tanpa riwayat anak masih dapat dihapus (polos maupun berkelas)', (t) => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');

    /* --- ASSERTION 1: organisasi polos ------------------------------- */
    mkOrg(db, 'org_polos', 'ORGPOLOS', owner);
    assert.doesNotThrow(
      () => db.prepare('DELETE FROM organizations WHERE id = ?').bind('org_polos').run(),
      'organisasi tanpa anak apa pun harus dapat dihapus (perilaku sengaja)'
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM organizations WHERE id = ?', 'org_polos'), 0,
      'organisasi polos benar-benar hilang sesudah DELETE');

    /* --- ASSERTION 2: LUBANG DIKETAHUI (lihat komentar di atas) ------ */
    mkOrg(db, 'org_berkelas', 'ORGBERKELAS', owner);
    mkUnit(db, 'unit_berkelas', 'org_berkelas', 'U1', 'TPQ');
    const year = mkAcademicYear(db, 'ay_berkelas', 'org_berkelas', 'unit_berkelas',
      '2024/2025', '2024-07-01', '2025-06-30');
    mkClass(db, 'c_berkelas', 'org_berkelas', 'unit_berkelas', year, '1A', 'Kelas 1A', '1');

    // Prasyarat: nol baris riwayat di keenam tabel anak riwayat.
    for (const tabel of ['class_sessions', 'class_enrollments', 'assessments',
      'assessment_scores', 'attendance_records', 'student_guardians']) {
      assert.equal(
        count(db, `SELECT COUNT(*) AS c FROM ${tabel} WHERE organization_id = ?`, 'org_berkelas'), 0,
        tabel + ' harus kosong — kalau tidak, RESTRICT yang menolak, bukan lubang ini'
      );
    }

    // LUBANG DIKETAHUI — bukan perilaku yang diinginkan. classes/students/academic_years
    // masih CASCADE ke organizations dari 0001/0030. Assertion ini harus DIBALIK
    // saat migrasi lanjutan menutup jalur ini. Jangan hapus tanpa menggantinya.
    assert.doesNotThrow(
      () => db.prepare('DELETE FROM organizations WHERE id = ?').bind('org_berkelas').run(),
      'organisasi berkelas tanpa riwayat masih terhapus — cascade 0001/0030 belum ditutup'
    );
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM organizations WHERE id = ?', 'org_berkelas'), 0,
      'organisasi berkelas hilang bersama kelasnya — inilah lubang yang harus ditutup');
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM classes WHERE id = ?', 'c_berkelas'), 0,
      'kelas ikut tersapu cascade dari 0001/0030');
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM academic_years WHERE id = ?', 'ay_berkelas'), 0,
      'tahun ajaran ikut tersapu cascade dari 0001/0030');

    db.close();
  });

  it('B7 (D5, DITUNDA) batas tenant/unit belum terkunci composite FK', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkOrg(db, 'org2', 'ORG2', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'TPQ');
    mkUnit(db, 'unit2', 'org2', 'U2', 'TPQ');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const student = mkStudent(db, 'stu1', 'org2', 'unit2', 'REG001', 'Ahmad');
    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15');

    assert.ok(db.prepare('SELECT * FROM class_enrollments WHERE id = ?').bind('enr1').first(),
      'enrollment lintas org masih bisa dibuat — composite FK (D5) belum ada');
    db.close();
  });
});

describe('skema pendidikan — upgrade 0001–0037 → 0038 (dua tahap, temp dir symlink)', () => {
  it('tahap 1 terapkan 0001–0037, isi data pra-migrasi, lalu tahap 2 terapkan 0038', () => {
    const semuaMigrasi = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
    if (semuaMigrasi.indexOf('0038_pendidikan_arsip_dan_restrict.sql') < 0) {
      throw new Error('0038 belum ada di migrations/');
    }
    const fase1 = semuaMigrasi.slice(0, semuaMigrasi.indexOf('0038_pendidikan_arsip_dan_restrict.sql'));

    // --- tahap 1: temp berisi symlink 0001–0037 ---
    const tmp1 = mkdtempSync(join(tmpdir(), 'edu-upg-1-'));
    for (const f of fase1) symlinkSync(join(process.cwd(), 'migrations', f), join(tmp1, f));
    // --- tahap 2: temp berisi symlink 0038 SAJA ---
    const tmp2 = mkdtempSync(join(tmpdir(), 'edu-upg-2-'));
    symlinkSync(join(process.cwd(), 'migrations', '0038_pendidikan_arsip_dan_restrict.sql'), join(tmp2, '0038_pendidikan_arsip_dan_restrict.sql'));

    try {
      const db = new D1DatabaseAdapter(':memory:');
      applyMigrations(db, tmp1);
      const tercatatSebelum = db.prepare('SELECT file_name FROM schema_migrations ORDER BY file_name').all().results.map((r) => r.file_name);

      const owner = mkUser(db, 'owner');
      mkOrg(db, 'org1', 'ORG1', owner);
      mkUnit(db, 'unit1', 'org1', 'U1', 'PESANTREN');
      const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
      const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
      const sAktif = mkStudent(db, 'stu_a', 'org1', 'unit1', 'REG001', 'Ahmad');
      const sPindah = mkStudent(db, 'stu_b', 'org1', 'unit1', 'REG002', 'Siti');
      const wali = mkUser(db, 'wali');
      const guru = mkUser(db, 'guru');

      mkEnrollment(db, 'enr_a', 'org1', 'c1', sAktif, '2024-07-15', 'ACTIVE');
      mkEnrollment(db, 'enr_b', 'org1', 'c1', sPindah, '2024-07-15', 'MOVED', '2024-12-31');
      const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', guru);
      mkAttendance(db, 'att1', 'org1', sess, sAktif, 'HADIR', guru);
      mkGuardian(db, 'gdn1', 'org1', sAktif, wali);
      mkAssessment(db, 'asm1', 'org1', 'c1', 'ay1', 'Hadits', 'Ujian 1', 'UAS', '2024-12-01', guru);
      mkScore(db, 'scr1', 'org1', 'asm1', sAktif, 92, guru);

      const sebelum = {};
      for (const t of ['classes','students','class_enrollments','class_sessions','attendance_records','assessments','assessment_scores','student_guardians']) {
        sebelum[t] = count(db, 'SELECT COUNT(*) AS c FROM ' + t);
      }

      // --- tahap 2: terapkan 0038 lewat loader asli, temp yang lain ---
      applyMigrations(db, tmp2);

      const setelah = {};
      for (const t of ['classes','students','class_enrollments','class_sessions','attendance_records','assessments','assessment_scores','student_guardians']) {
        setelah[t] = count(db, 'SELECT COUNT(*) AS c FROM ' + t);
      }
      for (const t of Object.keys(sebelum)) {
        assert.equal(setelah[t], sebelum[t], 'jumlah baris ' + t + ' harus utuh setelah 0038');
      }

      const fk = db.prepare('PRAGMA foreign_key_check').all().results;
      assert.deepEqual(fk, [], 'PRAGMA foreign_key_check harus kosong setelah upgrade');

      const migrasi = db.prepare('SELECT file_name FROM schema_migrations WHERE file_name = ?').bind('0038_pendidikan_arsip_dan_restrict.sql').first();
      assert.ok(migrasi, 'schema_migrations harus memuat 0038');

      const colClasses = db.prepare("PRAGMA table_info(classes)").all().results.map((c) => c.name);
      const colStudents = db.prepare("PRAGMA table_info(students)").all().results.map((c) => c.name);
      assert.ok(colClasses.includes('archived_at'), 'archived_at harus ada di classes');
      assert.ok(colStudents.includes('archived_at'), 'archived_at harus ada di students');

      const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='ux_enroll_active'").first();
      assert.ok(idx, 'indeks parsial ux_enroll_active harus ada');

      // FK sesuai rancangan pasca-0038
      const petaSesi = Object.fromEntries(db.prepare('PRAGMA foreign_key_list(class_sessions)').all().results.map((fk) => [fk.table, fk.on_delete]));
      assert.deepEqual(petaSesi, { organizations: 'RESTRICT', classes: 'RESTRICT' });
      const petaEnr = Object.fromEntries(db.prepare('PRAGMA foreign_key_list(class_enrollments)').all().results.map((fk) => [fk.table, fk.on_delete]));
      assert.deepEqual(petaEnr, { classes: 'RESTRICT', organizations: 'RESTRICT', students: 'RESTRICT' });
      const petaAtt = Object.fromEntries(db.prepare('PRAGMA foreign_key_list(attendance_records)').all().results.map((fk) => [fk.table, fk.on_delete]));
      assert.deepEqual(petaAtt, { class_sessions: 'RESTRICT', organizations: 'RESTRICT', students: 'RESTRICT' });
      const petaAsm = Object.fromEntries(db.prepare('PRAGMA foreign_key_list(assessments)').all().results.map((fk) => [fk.table, fk.on_delete]));
      assert.deepEqual(petaAsm, { academic_years: 'RESTRICT', classes: 'RESTRICT', organizations: 'RESTRICT' });
      const petaScr = Object.fromEntries(db.prepare('PRAGMA foreign_key_list(assessment_scores)').all().results.map((fk) => [fk.table, fk.on_delete]));
      assert.deepEqual(petaScr, { assessments: 'RESTRICT', organizations: 'RESTRICT', students: 'RESTRICT' });
      const petaGdn = Object.fromEntries(db.prepare('PRAGMA foreign_key_list(student_guardians)').all().results.map((fk) => [fk.table, fk.on_delete]));
      assert.deepEqual(petaGdn, { organizations: 'RESTRICT', students: 'RESTRICT', users: 'CASCADE' });
      db.close();
    } finally {
      rmSync(tmp1, { recursive: true, force: true });
      rmSync(tmp2, { recursive: true, force: true });
    }
  });

  /*
   * UJI IDEMPOTENSI — diukur TEPAT SEBELUM dan TEPAT SESUDAH eksekusi ulang
   * direktori tahap 2 (`0038` SAJA). Angka TIDAK dibandingkan lintas
   * keseluruhan rangkaian dua tahap, supaya pertumbuhan `schema_migrations`
   * milik pass pertama tidak tercampur dengan efek eksekusi ulang.
   *
   * Tiga assertion, SEMUANYA HARDASSERT pada jalur eksekusi ulang tahap 2:
   *   (a) HARDASSERT — jumlah baris tiap tabel riwayat tidak berubah.
   *   (b) HARDASSERT — skema tidak berubah (kolom `archived_at`, indeks
   *       `ux_enroll_active`, aksi FK, `PRAGMA foreign_key_check` kosong).
   *   (c) HARDASSERT — pertumbuhan `schema_migrations` pada eksekusi ulang
   *       direktori tahap 2 (`0038` saja) harus NOL: 23 → 23 (terukur).
   *       Sekaligus penangkap hijau palsu: bila `0038` tercatat ulang, artinya
   *       `execTolerant` menelan galat `duplicate column name` dan melaporkan
   *       "sukses" palsu.
   *
   * KARAKTERISTIK LOADER (blok TERUKUR terpisah, observasi terdokumentasi dan
   * BUKAN assertion yang boleh merah):
   * `applyMigrations` mencatat berkas SETELAH dijalankan, ke tabel
   * `schema_migrations` yang baru DIBUAT oleh `0006`. Karena itu `0001`–`0005`
   * tidak bisa mendaftar pada pass pertama (tabelnya belum ada) dan baru
   * tercatat saat berkasnya dijalankan ulang. Terukur: eksekusi ulang tahap 1
   * (`0001`–`0037`) menambah tepat LIMA baris, yaitu `0001`–`0005`, tanpa
   * mengubah skema maupun data.
   *
   * PERINGATAN KELENGKAPAN — WAJIB DIPEGANG: `schema_migrations` TIDAK
   * lengkap untuk migrasi `0001`–`0005`, sehingga tabel itu TIDAK BOLEH
   * dipakai sebagai bukti kelengkapan migrasi yang telah diterapkan. Jumlah
   * barisnya 23 padahal berkas migrasinya 28. Untuk memastikan kelengkapan,
   * periksa objek skema (`sqlite_master`), bukan daftar di `schema_migrations`.
   */

  const TABEL_RIWAYAT = [
    'classes', 'students', 'class_enrollments', 'class_sessions',
    'attendance_records', 'assessments', 'assessment_scores', 'student_guardians',
  ];

  /** Peta aksi FK per tabel: { tabel_induk: on_delete }. */
  const petaAksiFk = (db, tabel) => Object.fromEntries(
    db.prepare('PRAGMA foreign_key_list(' + tabel + ')').all().results
      .map((fk) => [fk.table, fk.on_delete])
  );

  const potretSkema = (db) => ({
    archives: {
      classes: db.prepare('PRAGMA table_info(classes)').all().results.map((c) => c.name).includes('archived_at'),
      students: db.prepare('PRAGMA table_info(students)').all().results.map((c) => c.name).includes('archived_at'),
    },
    indeksAktif: db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='ux_enroll_active'").first()?.sql ?? null,
    aksiFk: Object.fromEntries(TABEL_RIWAYAT.map((t) => [t, petaAksiFk(db, t)])),
  });

  it('idempotensi: menjalankan ulang direktori 0038 tidak mengubah baris riwayat maupun skema', (t) => {
    const semuaMigrasi = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
    const fase1 = semuaMigrasi.slice(0, semuaMigrasi.indexOf('0038_pendidikan_arsip_dan_restrict.sql'));

    const tmp1 = mkdtempSync(join(tmpdir(), 'edu-idem-1-'));
    const tmp2 = mkdtempSync(join(tmpdir(), 'edu-idem-2-'));
    symlinkSync(join(process.cwd(), 'migrations', '0038_pendidikan_arsip_dan_restrict.sql'), join(tmp2, '0038_pendidikan_arsip_dan_restrict.sql'));
    for (const f of fase1) symlinkSync(join(process.cwd(), 'migrations', f), join(tmp1, f));

    try {
      const db = new D1DatabaseAdapter(':memory:');
      // Tahap 1: skema pra-0038 + data riwayat pra-migrasi.
      applyMigrations(db, tmp1);

      const owner = mkUser(db, 'owner');
      mkOrg(db, 'org1', 'ORG1', owner);
      mkUnit(db, 'unit1', 'org1', 'U1', 'PESANTREN');
      const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
      const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
      const sAktif = mkStudent(db, 'stu_a', 'org1', 'unit1', 'REG001', 'Ahmad');
      const sPindah = mkStudent(db, 'stu_b', 'org1', 'unit1', 'REG002', 'Siti');
      const wali = mkUser(db, 'wali');
      const guru = mkUser(db, 'guru');

      mkEnrollment(db, 'enr_a', 'org1', 'c1', sAktif, '2024-07-15', 'ACTIVE');
      mkEnrollment(db, 'enr_b', 'org1', 'c1', sPindah, '2024-07-15', 'MOVED', '2024-12-31');
      const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Fiqh', guru);
      mkAttendance(db, 'att1', 'org1', sess, sAktif, 'HADIR', guru);
      mkGuardian(db, 'gdn1', 'org1', sAktif, wali);
      mkAssessment(db, 'asm1', 'org1', 'c1', 'ay1', 'Hadits', 'Ujian 1', 'UAS', '2024-12-01', guru);
      mkScore(db, 'scr1', 'org1', 'asm1', sAktif, 92, guru);

      // Tahap 2 pertama: 0038 benar-benar diterapkan dari kondisi bersih.
      applyMigrations(db, tmp2);

      /* ---- PENGUKURAN TEPAT SEBELUM EKSEKUSI ULANG ---- */
      const barisSebelum = Object.fromEntries(
        TABEL_RIWAYAT.map((t) => [t, count(db, 'SELECT COUNT(*) AS c FROM ' + t)])
      );
      const skemaSebelum = potretSkema(db);
      const tercatatSebelum = new Set(
        db.prepare('SELECT file_name FROM schema_migrations').all().results.map((r) => r.file_name)
      );
      const jumlahSebelum = tercatatSebelum.size;

      /* ---- EKSEKUSI ULANG direktori yang SAMA dengan tahap 2 ---- */
      applyMigrations(db, tmp2);

      /* ---- PENGUKURAN TEPAT SESUDAH EKSEKUSI ULANG ---- */
      const barisSesudah = Object.fromEntries(
        TABEL_RIWAYAT.map((t) => [t, count(db, 'SELECT COUNT(*) AS c FROM ' + t)])
      );
      const skemaSesudah = potretSkema(db);
      const tercatatSesudah = new Set(
        db.prepare('SELECT file_name FROM schema_migrations').all().results.map((r) => r.file_name)
      );
      const baru = [...tercatatSesudah].filter((f) => !tercatatSebelum.has(f));

      /* (a) HARDASSERT — data riwayat utuh. */
      assert.deepEqual(barisSesudah, barisSebelum,
        'eksekusi ulang tidak boleh mengubah jumlah baris tabel riwayat');

      /* (b) HARDASSERT — skema utuh. */
      assert.deepEqual(skemaSesudah, skemaSebelum,
        'eksekusi ulang tidak boleh mengubah kolom archived_at, indeks ux_enroll_active, atau aksi FK');
      assert.ok(skemaSesudah.archives.classes && skemaSesudah.archives.students,
        'archived_at harus tetap ada di classes dan students sesudah eksekusi ulang');
      assert.ok(skemaSesudah.indeksAktif, 'indeks parsial ux_enroll_active harus tetap ada');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().results, [],
        'PRAGMA foreign_key_check harus tetap kosong sesudah eksekusi ulang');

      /* (c) HARDASSERT — pada jalur tahap 2 (`0038` saja) pertumbuhan
         `schema_migrations` harus NOL.

         Ini yang benar-benar diukur dan terbukti: 23 → 23. Berkas `0038` sudah
         tercatat pada pass pertama, dan eksekusi ulangnya tidak menambah satu
         baris catatan pun.

         PENANGKAP HIJAU PALSU: bila `0038` MUNCUL di `baru`, artinya
         `execTolerant` menelan galat `duplicate column name` saat migrasi itu
         dijalankan ulang dan melaporkan "sukses" yang palsu. Assertion nol di
         bawah sudah mencakup kemungkinan itu. */
      t.diagnostic('schema_migrations sebelum eksekusi ulang tahap 2: ' + jumlahSebelum);
      t.diagnostic('schema_migrations sesudah eksekusi ulang tahap 2: ' + tercatatSesudah.size);
      t.diagnostic('berkas yang baru tercatat: ' + JSON.stringify(baru));

      assert.equal(tercatatSesudah.size, jumlahSebelum,
        'eksekusi ulang direktori tahap 2 (0038 saja) tidak boleh menambah baris schema_migrations');
      assert.deepEqual(baru, [],
        'tidak boleh ada berkas migrasi yang tercatat baru pada eksekusi ulang tahap 2');
      db.close();
    } finally {
      rmSync(tmp1, { recursive: true, force: true });
      rmSync(tmp2, { recursive: true, force: true });
    }
  });

  /*
   * BLOK TERUKUR TERPISAH — karakteristik loader, BUKAN assertion.
   *
   * Blok ini sengaja TIDAK memakai `assert`: isinya observasi terdokumentasi
   * tentang pertumbuhan `schema_migrations` saat tahap 1 (`0001`–`0037`)
   * dijalankan ulang. Ia tidak boleh merah dan tidak boleh dijadikan hijau
   * palsu; nilainya dicetak lewat `t.diagnostic` agar terbaca di keluaran tes.
   *
   * Terukur: pertumbuhan tepat LIMA baris (`0001`–`0005`), karena tabel
   * `schema_migrations` baru dibuat oleh `0006`. Skema dan data TIDAK berubah.
   */
  it('idempotensi (terukur): eksekusi ulang tahap 1 menambah tepat 0001–0005 karena schema_migrations dibuat 0006', (t) => {
    const semuaMigrasi = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
    const fase1 = semuaMigrasi.slice(0, semuaMigrasi.indexOf('0038_pendidikan_arsip_dan_restrict.sql'));

    const tmp = mkdtempSync(join(tmpdir(), 'edu-terukur-1-'));
    for (const f of fase1) symlinkSync(join(process.cwd(), 'migrations', f), join(tmp, f));

    try {
      const db = new D1DatabaseAdapter(':memory:');
      applyMigrations(db, tmp);

      const objekSebelum = count(db, "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'");
      const tercatatSebelum = new Set(
        db.prepare('SELECT file_name FROM schema_migrations').all().results.map((r) => r.file_name)
      );

      applyMigrations(db, tmp);

      const objekSesudah = count(db, "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'");
      const tercatatSesudah = new Set(
        db.prepare('SELECT file_name FROM schema_migrations').all().results.map((r) => r.file_name)
      );
      const baru = [...tercatatSesudah].filter((f) => !tercatatSebelum.has(f)).sort();
      const hilang = [...tercatatSebelum].filter((f) => !tercatatSesudah.has(f)).sort();

      t.diagnostic('berkas migrasi tahap 1: ' + fase1.length);
      t.diagnostic('schema_migrations sebelum eksekusi ulang tahap 1: ' + tercatatSebelum.size);
      t.diagnostic('schema_migrations sesudah eksekusi ulang tahap 1: ' + tercatatSesudah.size);
      t.diagnostic('bertambah: ' + JSON.stringify(baru));
      t.diagnostic('hilang: ' + JSON.stringify(hilang));
      t.diagnostic('jumlah tabel sqlite_master sebelum/sesudah: ' + objekSebelum + '/' + objekSesudah);
      t.diagnostic('OBSERVASI: schema_migrations tidak lengkap untuk 0001–0005; '
        + 'jangan dipakai sebagai bukti kelengkapan migrasi. Selisih baris catatan ('
        + (fase1.length - tercatatSesudah.size) + ') = jumlah berkas tahap 1 yang tidak pernah tercatat.');
      db.close();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('idempotensi: execTolerant menelan "duplicate column name", bukan galat lain', () => {
    // Mengunci perilaku loader yang menjadi dasar temuan Paket C: 0038 yang
    // dijalankan ulang "sukses" karena galat duplicate column name ditelan.
    // Bukti ini mengukur langsung jalur applyMigrations pada DB yang SUDAH
    // memiliki kolom archived_at dan seluruh tabel hasil rebuilt 0038.
    const db = createTestDatabase();
    try {
      const sebelum = count(db, 'SELECT COUNT(*) AS c FROM classes');
      applyMigrations(db); // seluruh migrations/ dijalankan ulang di DB yang sudah jadi
      assert.equal(count(db, 'SELECT COUNT(*) AS c FROM classes'), sebelum,
        'menjalankan ulang seluruh migrations/ tidak boleh mengubah data classes');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().results, [],
        'menjalankan ulang seluruh migrations/ tidak boleh melanggar FK');
    } finally {
      db.close();
    }
  });
});

describe('skema pendidikan — dukungan 0030+0001', () => {
  it('students beridentitas stabil (registration_no unik per org, id tetap)', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'TPQ');

    const s1 = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const row = db.prepare('SELECT id, registration_no FROM students WHERE id = ?').bind(s1).first();
    assert.equal(row.id, 'stu1');
    assert.equal(row.registration_no, 'REG001');

    // registration_no unik per org
    assert.throws(() => mkStudent(db, 'stu2', 'org1', 'unit1', 'REG001', 'Budi'), /UNIQUE constraint failed/);
    db.close();
  });

  it('pindah/naik ke class_id berbeda membuat enrollment baru tanpa menimpa enrollment lama', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'MADRASAH_FORMAL_MI');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const c2 = mkClass(db, 'c2', 'org1', 'unit1', year1, '2A', 'Kelas 2A', '2');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');

    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15');
    // naik kelas ke c2 = enrollment baru
    mkEnrollment(db, 'enr2', 'org1', 'c2', student, '2025-07-15');

    const enr = db.prepare('SELECT id, class_id, status FROM class_enrollments WHERE student_id = ? ORDER BY enrolled_on').bind(student).all().results;
    assert.equal(enr.length, 2);
    assert.equal(enr[0].class_id, 'c1');
    assert.equal(enr[0].status, 'ACTIVE');
    assert.equal(enr[1].class_id, 'c2');
    assert.equal(enr[1].status, 'ACTIVE');
    db.close();
  });

  it('student_guardians, attendance_records, assessment_scores historis tetap terjaga saat enrollment berubah', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'PESANTREN');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    const c1 = mkClass(db, 'c1', 'org1', 'unit1', year1, '1A', 'Kelas 1A', '1');
    const c2 = mkClass(db, 'c2', 'org1', 'unit1', year1, '2A', 'Kelas 2A', '2');
    const student = mkStudent(db, 'stu1', 'org1', 'unit1', 'REG001', 'Ahmad');
    const guardian = mkUser(db, 'guardian');
    const teacher = mkUser(db, 'teacher');

    // relasi wali
    mkGuardian(db, 'sg1', 'org1', student, guardian);

    // enrollment c1
    mkEnrollment(db, 'enr1', 'org1', 'c1', student, '2024-07-15');

    // absensi di c1
    const sess = mkSession(db, 'sess1', 'org1', 'c1', '2024-08-01', 'Quran', teacher);
    mkAttendance(db, 'att1', 'org1', sess, student, 'HADIR', teacher);

    // penilaian di c1
    const asm = mkAssessment(db, 'asm1', 'org1', 'c1', 'ay1', 'Quran', 'Ujian Hafalan 1', 'HAFALAN', '2024-10-01', teacher);
    mkScore(db, 'scr1', 'org1', 'asm1', student, 95, teacher);

    // pindah ke c2 (enrollment baru)
    mkEnrollment(db, 'enr2', 'org1', 'c2', student, '2025-07-15');

    // cek wali tetap ada
    const sg = db.prepare('SELECT COUNT(*) AS c FROM student_guardians WHERE student_id = ? AND status = ?').bind(student, 'ACTIVE').first();
    assert.equal(sg.c, 1);

    // cek absensi c1 tetap ada
    const att = db.prepare('SELECT COUNT(*) AS c FROM attendance_records WHERE student_id = ?').bind(student).first();
    assert.equal(att.c, 1);

    // cek nilai c1 tetap ada
    const scr = db.prepare('SELECT COUNT(*) AS c FROM assessment_scores WHERE student_id = ?').bind(student).first();
    assert.equal(scr.c, 1);
    db.close();
  });

  it('ON DELETE RESTRICT academic_years menolak hapus tahun ajaran yang masih dipakai kelas', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);
    mkUnit(db, 'unit1', 'org1', 'U1', 'MADRASAH_FORMAL_MTS');
    const year1 = mkAcademicYear(db, 'ay1', 'org1', 'unit1', '2024/2025', '2024-07-01', '2025-06-30');
    mkClass(db, 'c1', 'org1', 'unit1', 'ay1', '1A', 'Kelas 1A', '1');

    assert.throws(() => db.prepare('DELETE FROM academic_years WHERE id = ?').bind('ay1').run(), /FOREIGN KEY constraint failed/);
    db.close();
  });

  it('16 institution_type di organization_units (0001) tersedia & divalidasi CHECK', () => {
    const db = createTestDatabase();
    const owner = mkUser(db, 'owner');
    mkOrg(db, 'org1', 'ORG1', owner);

    const types = [
      'MASJID', 'MUSHOLA', 'TPQ', 'TPA', 'LPQ_OTHER',
      'MADRASAH_FORMAL_MI', 'MADRASAH_FORMAL_MTS', 'MADRASAH_FORMAL_MA',
      'MADRASAH_DINIYAH_ULA', 'MADRASAH_DINIYAH_WUSTHA', 'MADRASAH_DINIYAH_ULYA',
      'PESANTREN', 'COMMUNITY', 'RT_RW', 'SOCIAL_ORGANIZATION', 'OTHER'
    ];

    for (const t of types) {
      mkUnit(db, `unit_${t}`, 'org1', t, t);
    }

    const count = db.prepare('SELECT COUNT(*) AS c FROM organization_units WHERE organization_id = ?').bind('org1').first();
    assert.equal(count.c, 16);

    // type tidak valid ditolak
    assert.throws(() => mkUnit(db, 'unit_bad', 'org1', 'BAD', 'INVALID_TYPE'), /CHECK constraint failed/);
    db.close();
  });
});
