import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { hashPassword, generateToken, hashToken, generateId } from '../../src/core/crypto.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi rute BACA pendidikan: `/api/education/students` dan
 * `/api/education/classes`.
 *
 * Yang dijaga berkas ini adalah batas OTORISASI, bukan isi data:
 *
 *   1. `EducationService` sengaja tidak memeriksa izin. Kalau penjaga di
 *      `workers/index.js` dilepas, semua tes di sini gagal.
 *   2. Izin dua rute itu BERBEDA — `student:view` dan `class:view` — sehingga
 *      seorang guru yang boleh melihat santri tidak otomatis boleh
 *      mengenumerasi seluruh kelas unit (skenario g, h).
 *   3. Unit dan organisasi TIDAK PERNAH ditebak. Bila pengguna terhubung ke
 *      lebih dari satu, jawabannya 400 "pilih dulu", bukan "unit pertama"
 *      (skenario d, i, l). Ini yang membedakan rute ini dari
 *      `financeGuard`/`inventoryGuard`, yang mengisi unit pertama secara
 *      otomatis.
 *
 * CATATAN FIXTURE (keputusan controller, opsi B)
 * Seluruh persiapan ditulis sebagai SQL langsung lewat adapter D1 yang dipakai
 * worker. Nol permintaan HTTP untuk menyiapkan data: `POST /api/auth/register`,
 * `/api/orgs`, dan `/api/units` tidak dipanggil sama sekali. Satu-satunya jalur
 * HTTP di berkas ini adalah permintaan yang SEDANG diuji.
 *
 * Sesi juga dibuat langsung: `authService.validateSession()` hanya membandingkan
 * `hashToken(token)` dengan kolom `user_sessions.token_hash`, jadi baris sesi
 * yang disisipkan sendiri sudah cukup untuk melewati gerbang autentikasi tanpa
 * menempuh `POST /api/auth/login`.
 */

describe('Security: rute baca pendidikan disaring per unit dan organisasi', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
  });

  /* ============================================================ fixture */

  /**
   * ID deterministik supaya bisa dirujuk di dalam assert dan terbaca saat
   * tes gagal. Tidak ada `generateId()` acak untuk entitas yang diuji.
   */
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
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, is_active)
       VALUES (?, ?, ?, ?, 1)`
    ).bind(id, email, hash, `Pengguna ${id}`).run();
    return id;
  }

  /**
   * Sesi langsung: `validateSession()` mencari `hash_token`, bukan tokennya.
   * Token mentah hanya hidup di variabel tes ini dan tidak pernah dicetak.
   */
  async function mkSession(userId) {
    const token = generateToken();
    const digest = await hashToken(token);
    db.prepare(
      `INSERT INTO user_sessions (id, user_id, token_hash, device_name, expires_at)
       VALUES (?, ?, ?, 'Tes', ?)`
    ).bind(generateId('ses'), userId, digest, new Date(Date.now() + 3600_000).toISOString()).run();
    return token;
  }

  /** Kolom wajib `organizations`: code, name, created_by_user_id. */
  function mkOrganization(id, code, createdByUserId) {
    db.prepare(
      `INSERT INTO organizations (id, code, name, legal_type, created_by_user_id, is_active)
       VALUES (?, ?, ?, 'YAYASAN', ?, 1)`
    ).bind(id, code, `Organisasi ${code}`, createdByUserId).run();
    return id;
  }

  /** Kolom wajib `organization_units`: organization_id, code, name, institution_type. */
  function mkUnit(id, organizationId, code) {
    db.prepare(
      `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
       VALUES (?, ?, ?, ?, 'MASJID', 1)`
    ).bind(id, organizationId, code, `Unit ${code}`).run();
    return id;
  }

  /**
   * `role_id` SELALU dibaca dari tabel `roles`; tidak pernah ditulis harfiah.
   * Bila kode peran berubah di seed, tes ikut gagal alih-alih diam-diam
   * memberikan peran yang salah.
   */
  function roleId(code) {
    const row = db.prepare('SELECT id FROM roles WHERE code = ?').bind(code).first();
    assert.ok(row, `peran ${code} harus ada di seed roles`);
    return row.id;
  }

  function mkMembership(userId, unitId, roleCode, organizationId = null) {
    const id = `mbr_${userId}_${unitId}_${roleCode}`;
    db.prepare(
      `INSERT INTO memberships (id, user_id, organization_id, unit_id, role_id, status)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE')`
    ).bind(id, userId, organizationId, unitId, roleId(roleCode)).run();
    return id;
  }

  /** Kolom wajib `academic_years`: organization_id, code, starts_on, ends_on. */
  function mkAcademicYear(id, organizationId, unitId, code) {
    db.prepare(
      `INSERT INTO academic_years (id, organization_id, unit_id, code, name, starts_on, ends_on, is_active)
       VALUES (?, ?, ?, ?, ?, '2025-07-01', '2026-06-30', 1)`
    ).bind(id, organizationId, unitId, code, `Tahun ${code}`).run();
    return id;
  }

  /** Kolom wajib `classes`: organization_id, unit_id, academic_year_id, code, name. */
  function mkClass(id, organizationId, unitId, academicYearId, code) {
    db.prepare(
      `INSERT INTO classes (id, organization_id, unit_id, academic_year_id, code, name, grade_level, is_active)
       VALUES (?, ?, ?, ?, ?, ?, '1', 1)`
    ).bind(id, organizationId, unitId, academicYearId, code, `Kelas ${code}`).run();
    return id;
  }

  /** Kolom wajib `students`: organization_id, unit_id, registration_no, full_name. */
  function mkStudent(id, organizationId, unitId, registrationNo, fullName) {
    db.prepare(
      `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, nickname, gender, status)
       VALUES (?, ?, ?, ?, ?, ?, 'L', 'ACTIVE')`
    ).bind(id, organizationId, unitId, registrationNo, fullName, fullName.split(' ')[0]).run();
    return id;
  }

  function mkEnrollment(id, organizationId, classId, studentId) {
    db.prepare(
      `INSERT INTO class_enrollments (id, organization_id, class_id, student_id, enrolled_on, status)
       VALUES (?, ?, ?, ?, '2025-07-15', 'ACTIVE')`
    ).bind(id, organizationId, classId, studentId).run();
    return id;
  }

  /**
   * Satu organisasi lengkap: dua unit (A dan B), satu tahun ajaran per unit,
   * satu kelas per unit, dan tiga santri di masing-masing unit. Inilah yang
   * dipakai hampir semua skenario.
   */
  async function duniaDasar() {
    const pemilik = await mkUser('usr_pemilik', 'pemilik@contoh.test');
    const guru = await mkUser('usr_guru', 'guru@contoh.test');
    const wali = await mkUser('usr_wali', 'wali@contoh.test');
    const anggota = await mkUser('usr_anggota', 'anggota@contoh.test');

    mkOrganization(ID.orgA, 'ORG_A', pemilik);
    mkUnit(ID.unitA, ID.orgA, 'UNIT-A');
    mkUnit(ID.unitB, ID.orgA, 'UNIT-B');

    mkAcademicYear(ID.tahunA, ID.orgA, ID.unitA, '2025/2026-A');
    mkAcademicYear(ID.tahunB, ID.orgA, ID.unitB, '2025/2026-B');
    mkClass('cls_a1', ID.orgA, ID.unitA, ID.tahunA, 'A-1');
    mkClass('cls_b1', ID.orgA, ID.unitB, ID.tahunB, 'B-1');

    mkStudent('stu_a1', ID.orgA, ID.unitA, 'REG-A-001', 'Ahmad Fauzi');
    mkStudent('stu_a2', ID.orgA, ID.unitA, 'REG-A-002', 'Bilal Rahman');
    mkStudent('stu_a3', ID.orgA, ID.unitA, 'REG-A-003', 'Cahya Putra');
    mkStudent('stu_b1', ID.orgA, ID.unitB, 'REG-B-001', 'Dedi Kurnia');
    mkStudent('stu_b2', ID.orgA, ID.unitB, 'REG-B-002', 'Eko Prasetyo');
    mkStudent('stu_b3', ID.orgA, ID.unitB, 'REG-B-003', 'Fajar Nugroho');

    mkEnrollment('enr_a1', ID.orgA, 'cls_a1', 'stu_a1');

    mkMembership(pemilik, ID.unitA, 'OWNER');
    mkMembership(guru, ID.unitA, 'GURU_USTAZ');
    mkMembership(wali, ID.unitA, 'WALI');
    mkMembership(anggota, ID.unitA, 'ANGGOTA');

    return {
      // Pengguna + token.
      pemilik,
      guru,
      wali,
      anggota,
      tokenPemilik: await mkSession(pemilik),
      tokenGuru: await mkSession(guru),
      tokenWali: await mkSession(wali),
      tokenAnggota: await mkSession(anggota),

      // Seluruh id yang dibuat di sini, supaya tes lain tidak menebak id dan
      // tidak ada id yang tertulis ulang di dua tempat.
      orgId: ID.orgA,
      unitA: ID.unitA,
      unitB: ID.unitB,
      tahunA: ID.tahunA,
      tahunB: ID.tahunB,
      kelasA: 'cls_a1',
      kelasB: 'cls_b1',
      santriA: ['stu_a1', 'stu_a2', 'stu_a3'],
      santriB: ['stu_b1', 'stu_b2', 'stu_b3']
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

  const ids = (rows, key) => (rows || []).map((row) => row[key]);

  /* ======================================================== (a)-(e) santri */

  it('(a) user unit A melihat santri unit A: 200 dan jumlahnya sesuai fixture', async () => {
    const { tokenPemilik } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenPemilik });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.data.students.length, 3, 'unit A punya tepat tiga santri');
    assert.deepEqual(ids(res.data.data.students, 'id').sort(), ['stu_a1', 'stu_a2', 'stu_a3']);
  });

  it('(b) user unit A TIDAK melihat santri unit B: id unit B tidak muncul', async () => {
    const { tokenPemilik } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenPemilik });

    assert.equal(res.status, 200);
    const terlihat = ids(res.data.data.students, 'id');
    for (const asing of ['stu_b1', 'stu_b2', 'stu_b3']) {
      assert.ok(!terlihat.includes(asing), `santri unit B (${asing}) tidak boleh muncul`);
    }
    // Kolom sensitif tidak ikut menyeberang jaringan.
    for (const santri of res.data.data.students) {
      assert.ok(!('notes' in santri), 'notes tidak boleh dikirim');
      assert.ok(!('guardian_consent_at' in santri), 'persetujuan wali tidak boleh dikirim');
    }
  });

  it('(c) user tanpa `student:view` ditolak 403 pada /students', async () => {
    const { tokenAnggota } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenAnggota });

    assert.equal(res.status, 403);
    assert.equal(res.data.success, false);
    assert.ok(!res.data.data, 'tidak ada data yang boleh ikut dalam penolakan');
  });

  it('(d) konteks tanpa unit tidak pernah menjadi daftar seluruh organisasi', async () => {
    // Pemilik terhubung ke DUA unit di organisasi yang sama, lalu memanggil
    // tanpa `unit_id`: jawabannya harus 400 (pilih unit), bukan daftar gabungan.
    const pemilik = await mkUser('usr_dua_unit', 'duaunit@contoh.test');
    mkOrganization(ID.orgA, 'ORG_A', pemilik);
    mkUnit(ID.unitA, ID.orgA, 'UNIT-A');
    mkUnit(ID.unitA2, ID.orgA, 'UNIT-A2');
    mkStudent('stu_a1', ID.orgA, ID.unitA, 'REG-A-001', 'Ahmad Fauzi');
    mkStudent('stu_a2', ID.orgA, ID.unitA2, 'REG-A2-001', 'Bilal Rahman');
    mkMembership(pemilik, ID.unitA, 'OWNER');
    mkMembership(pemilik, ID.unitA2, 'OWNER');
    const token = await mkSession(pemilik);

    const res = await apiCall('/api/education/students', { token });

    assert.equal(res.status, 400);
    assert.ok(!res.data.data, 'tidak boleh ada daftar santri dalam penolakan');
    assert.match(res.data.error, /unit_id/);
  });

  it('(e) limit/offset bekerja dan limit di atas 100 dijepit', async () => {
    const pemilik = await mkUser('usr_banyak', 'banyak@contoh.test');
    mkOrganization(ID.orgA, 'ORG_A', pemilik);
    mkUnit(ID.unitA, ID.orgA, 'UNIT-A');
    mkMembership(pemilik, ID.unitA, 'OWNER');
    const token = await mkSession(pemilik);
    for (let i = 1; i <= 120; i += 1) {
      const nomor = String(i).padStart(3, '0');
      mkStudent(`stu_${nomor}`, ID.orgA, ID.unitA, `REG-${nomor}`, `Santri ${nomor}`);
    }

    const halaman1 = await apiCall(`/api/education/students?unit_id=${ID.unitA}&limit=10`, { token });
    assert.equal(halaman1.status, 200);
    assert.equal(halaman1.data.data.students.length, 10);
    assert.equal(halaman1.data.data.limit, 10);
    assert.equal(halaman1.data.data.students[0].id, 'stu_001', 'urutan tetap menurut nomor induk');

    const halaman2 = await apiCall(`/api/education/students?unit_id=${ID.unitA}&limit=10&offset=10`, { token });
    assert.equal(halaman2.status, 200);
    assert.equal(halaman2.data.data.students[0].id, 'stu_011');
    assert.notEqual(halaman2.data.data.students[0].id, halaman1.data.data.students[0].id);

    const ekor = await apiCall(`/api/education/students?unit_id=${ID.unitA}&limit=10&offset=115`, { token });
    assert.equal(ekor.status, 200);
    assert.equal(ekor.data.data.students.length, 5, 'sisa lima baris terakhir');

    const jepit = await apiCall(`/api/education/students?unit_id=${ID.unitA}&limit=1000`, { token });
    assert.equal(jepit.status, 200);
    assert.equal(jepit.data.data.limit, 100, 'limit dilaporkan sebagai nilai hasil jepitan');
    assert.equal(jepit.data.data.students.length, 100, 'tidak lebih dari 100 baris per permintaan');

    const negatif = await apiCall(`/api/education/students?unit_id=${ID.unitA}&limit=-5&offset=-9`, { token });
    assert.equal(negatif.status, 200);
    assert.equal(negatif.data.data.offset, 0, 'offset negatif dijadikan 0');
    assert.ok(negatif.data.data.students.length >= 1, 'limit negatif tidak menghasilkan nol baris');
  });

  /* ========================================================= (f) kelas */

  it('(f) kelas: isolasi unit, izin, dan konteks tanpa unit berlaku sama', async () => {
    // SATU panggilan fixture untuk seluruh sub-langkah. Memanggilnya dua kali
    // dalam satu tes menabrak UNIQUE(email) pada `users`.
    const warga = await duniaDasar();

    // f.1 — (a) untuk kelas.
    const unitA = await apiCall(`/api/education/classes?unit_id=${warga.unitA}`, { token: warga.tokenGuru });
    assert.equal(unitA.status, 200);
    assert.deepEqual(ids(unitA.data.data.classes, 'id'), [warga.kelasA]);
    const kelas = unitA.data.data.classes[0];
    for (const kolom of ['id', 'code', 'name', 'grade_level', 'academic_year_id', 'is_active']) {
      assert.ok(kolom in kelas, `kolom ${kolom} harus ada`);
    }

    // f.2 — (b) untuk kelas: kelas unit B tidak ikut.
    assert.ok(!ids(unitA.data.data.classes, 'id').includes(warga.kelasB));

    // f.3 — (c) untuk kelas: anggota biasa tidak punya `class:view`.
    const tolak = await apiCall(`/api/education/classes?unit_id=${warga.unitA}`, { token: warga.tokenAnggota });
    assert.equal(tolak.status, 403);
    assert.ok(!tolak.data.data);

    // f.4 — (d) untuk kelas: pemilik diberi unit KEDUA di organisasi yang sama,
    // lalu memanggil tanpa `unit_id`. Jawabannya harus 400 (pilih unit) dan
    // tidak boleh berisi daftar kelas gabungan kedua unit.
    mkMembership(warga.pemilik, warga.unitB, 'OWNER');
    const dua = await apiCall('/api/education/classes', { token: warga.tokenPemilik });
    assert.ok([400, 403].includes(dua.status), `status ${dua.status} harus 400 atau 403`);
    assert.ok(!dua.data.data, 'tidak ada daftar kelas dalam penolakan');
  });

  /* ==================================== (g)-(h) pemisahan student/class */

  it('(g) izin enumerasi santri dan izin baca kelas INDEPENDEN: 200 di /students, 403 di /classes', async () => {
    // Seed memberi `student:view_all` (0040) dan `class:view` (0039) kepada
    // lima peran staf yang SAMA, jadi tidak ada aktor bawaan yang memegang satu
    // izin saja. Keadaan itu dibuat di sini, bukan di seed.
    const { tokenPemilik } = await duniaDasar();

    // Mutasi izin disengaja: seed memberi class:view dan student:view_all bersama-sama;
    // DELETE hanya di DB :memory: tes ini untuk menguji independensi izin.
    const dicabut = db.prepare(
      `DELETE FROM role_permissions
       WHERE role_id = ? AND permission_id = 'p_class_view'`
    ).bind(roleId('OWNER')).run();
    assert.equal(dicabut.meta.changes, 1, 'prasyarat: OWNER memang memegang class:view sebelum dicabut');

    // `hasPermission()` membaca `role_permissions` pada setiap permintaan (tidak
    // ada cache di memori), jadi penghapusan di atas langsung berlaku.
    const santri = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenPemilik });
    assert.equal(santri.status, 200, 'OWNER masih memegang student:view_all');
    assert.equal(santri.data.data.students.length, 3);

    const kelas = await apiCall(`/api/education/classes?unit_id=${ID.unitA}`, { token: tokenPemilik });
    assert.equal(kelas.status, 403, 'class:view sudah dicabut: rute kelas harus menolak');
    assert.ok(!kelas.data.data, 'tidak ada daftar kelas dalam penolakan');
  });

  it('(h) allowlist peran: role_unit_guardian ditolak 403 pada /classes', async () => {
    const waliLain = await mkUser('usr_wali2', 'wali2@contoh.test');
    mkOrganization(ID.orgA, 'ORG_A', waliLain);
    mkUnit(ID.unitA, ID.orgA, 'UNIT-A');
    mkMembership(waliLain, ID.unitA, 'WALI');
    const token = await mkSession(waliLain);

    // 0039 sengaja TIDAK memetakan `class:view` ke WALI: izin itu berarti
    // mengenumerasi seluruh kelas unit, yang bukan wewenang wali.
    const izinWali = db.prepare(
      `SELECT p.code FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = ? AND p.code = 'class:view'`
    ).bind(roleId('WALI')).all().results;
    assert.equal(izinWali.length, 0, 'WALI tidak boleh memegang class:view di seed 0039');

    const kelas = await apiCall(`/api/education/classes?unit_id=${ID.unitA}`, { token });
    assert.equal(kelas.status, 403);

    // Sejak 0040, rute daftar memakai `student:view_all` yang TIDAK dipetakan
    // ke WALI: daftar santri satu unit adalah enumerasi, bukan hak wali.
    const santri = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token });
    assert.equal(santri.status, 403);
    assert.ok(!santri.data.data, 'tidak ada daftar santri dalam penolakan');
  });

  it('(h-b) wali memanggil daftar /api/education/students: 403', async () => {
    // Wali memegang `student:view` (jalur per-anak), tetapi bukan
    // `student:view_all`. Daftar santri harus tertutup baginya.
    const { tokenWali } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenWali });

    assert.equal(res.status, 403);
    assert.equal(res.data.success, false);
    assert.ok(!res.data.data, 'tidak ada daftar santri dalam penolakan');
  });

  /* ============================ (i)-(k) penurunan unit */

  it('(i) multi-unit tanpa `unit_id`: 400 dan tidak ada daftar santri', async () => {
    const { tokenPemilik } = await duniaDasar();
    mkMembership('usr_pemilik', ID.unitB, 'OWNER');
    // Sekarang pemilik punya dua unit di organisasi yang sama.
    const duaUnit = db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?').bind('usr_pemilik').first();
    assert.equal(Number(duaUnit.n), 2, 'prasyarat: dua keanggotaan unit');

    const res = await apiCall('/api/education/students', { token: tokenPemilik });

    assert.equal(res.status, 400);
    assert.match(res.data.error, /unit_id wajib dipilih/);
    assert.ok(!res.data.data, 'auto-fill unit pertama tidak boleh terjadi');
  });

  it('(j) single-unit tanpa `unit_id`: 200 dan hanya data unit itu', async () => {
    const { tokenPemilik } = await duniaDasar();

    const res = await apiCall('/api/education/students', { token: tokenPemilik });

    assert.equal(res.status, 200, 'satu unit boleh diturunkan tanpa ditanya');
    assert.deepEqual(ids(res.data.data.students, 'id').sort(), ['stu_a1', 'stu_a2', 'stu_a3']);
    assert.ok(!ids(res.data.data.students, 'id').includes('stu_b1'));
  });

  it('(k) `unit_id` milik unit lain: 403 dan tidak ada data unit itu', async () => {
    const { tokenPemilik } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitB}`, { token: tokenPemilik });

    assert.equal(res.status, 403);
    assert.ok(!res.data.data, 'isi unit B tidak boleh muncul dalam penolakan');
    const body = JSON.stringify(res.data);
    for (const asing of ['stu_b1', 'stu_b2', 'stu_b3']) {
      assert.ok(!body.includes(asing), `${asing} bocor ke respons penolakan`);
    }
  });

  /* ============================ (l)-(n) penurunan organisasi */

  it('(l) multi-organisasi tanpa `organization_id`: 400 dan tanpa daftar santri', async () => {
    const { tokenPemilik } = await duniaDasar();
    mkOrganization(ID.orgB, 'ORG_B', 'usr_pemilik');
    mkUnit(ID.unitC, ID.orgB, 'UNIT-C');
    mkMembership('usr_pemilik', ID.unitC, 'OWNER');
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?').bind('usr_pemilik').first().n,
      2,
      'prasyarat: keanggotaan di dua organisasi berbeda'
    );

    const res = await apiCall('/api/education/students', { token: tokenPemilik });

    assert.equal(res.status, 400);
    assert.match(res.data.error, /organization_id wajib dipilih/);
    assert.ok(!res.data.data, 'organisasi pertama tidak boleh ditebak');
  });

  it('(l-b) multi-organisasi tanpa `organization_id` pada /classes: 400', async () => {
    const { tokenPemilik } = await duniaDasar();
    mkOrganization(ID.orgB, 'ORG_B', 'usr_pemilik');
    mkUnit(ID.unitC, ID.orgB, 'UNIT-C');
    mkMembership('usr_pemilik', ID.unitC, 'OWNER');

    const res = await apiCall('/api/education/classes', { token: tokenPemilik });

    assert.equal(res.status, 400);
    assert.match(res.data.error, /organization_id wajib dipilih/);
    assert.ok(!res.data.data);
  });

  it('(m) single-organisasi tanpa `organization_id`: 200 dan hanya data organisasi itu', async () => {
    const { tokenPemilik } = await duniaDasar();

    const res = await apiCall(`/api/education/students?unit_id=${ID.unitA}`, { token: tokenPemilik });

    assert.equal(res.status, 200);
    assert.deepEqual(ids(res.data.data.students, 'id').sort(), ['stu_a1', 'stu_a2', 'stu_a3']);

    const kelas = await apiCall(`/api/education/classes?unit_id=${ID.unitA}`, { token: tokenPemilik });
    assert.equal(kelas.status, 200);
    assert.deepEqual(ids(kelas.data.data.classes, 'id'), ['cls_a1']);
  });

  it('(n) `organization_id` bukan keanggotaan: 403 tanpa data apa pun', async () => {
    const { tokenPemilik } = await duniaDasar();
    // Organisasi milik orang lain, lengkap dengan unit dan santrinya.
    mkOrganization(ID.orgB, 'ORG_B', 'usr_pemilik');
    mkUnit(ID.unitC, ID.orgB, 'UNIT-C');
    mkStudent('stu_c1', ID.orgB, ID.unitC, 'REG-C-001', 'Gita Lestari');

    const res = await apiCall(
      `/api/education/students?organization_id=${ID.orgB}&unit_id=${ID.unitC}`,
      { token: tokenPemilik }
    );

    assert.equal(res.status, 403);
    assert.ok(!res.data.data);
    assert.ok(!JSON.stringify(res.data).includes('Gita Lestari'));
  });

  it('(n-b) `organization_id` bukan keanggotaan pada /classes: 403 tanpa data', async () => {
    const { tokenPemilik } = await duniaDasar();
    mkOrganization(ID.orgB, 'ORG_B', 'usr_pemilik');
    mkUnit(ID.unitC, ID.orgB, 'UNIT-C');
    mkAcademicYear('ay_nb_2025', ID.orgB, ID.unitC, '2025/2026-C');
    mkClass('cls_c1', ID.orgB, ID.unitC, 'ay_nb_2025', 'C-1');

    const res = await apiCall(
      `/api/education/classes?organization_id=${ID.orgB}&unit_id=${ID.unitC}`,
      { token: tokenPemilik }
    );

    assert.equal(res.status, 403);
    assert.ok(!res.data.data);
    assert.ok(!JSON.stringify(res.data).includes('cls_c1'));
  });

  /* ===================================================== tanpa sesi */

  it('tanpa sesi: kedua rute menjawab 401', async () => {
    await duniaDasar();
    for (const path of ['/api/education/students', '/api/education/classes']) {
      const res = await apiCall(`${path}?unit_id=${ID.unitA}`);
      assert.equal(res.status, 401, `${path} harus 401 tanpa sesi`);
    }
  });
});
