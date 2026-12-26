/**
 * Pendidikan — baca daftar santri/kelas, dan SATU jalur tulis: `createStudent`.
 *
 * Putaran 1A membuka tepat satu pintu tulis: pendaftaran santri baru. Jalur
 * lain (pindah kelas, ubah data induk, wali) TETAP tertutup — modul pendidikan
 * (migrasi 0030/0038) punya aturan riwayat yang belum punya jalur tulis
 * disetujui: pindah kelas menutup baris lama alih-alih menimpanya, penghapusan
 * induk ditahan RESTRICT. Menambah pintu kedua di sini sebelum aturannya
 * dibahas akan membuat pintu belakang bagi skema yang dijaga tes regresi.
 *
 * Tiga hal yang dikunci di berkas ini:
 *
 *   1. **Isolasi tenant ada di SQL, bukan di JavaScript.** Setiap kueri membawa
 *      `organization_id = ? AND unit_id = ?` di klausa WHERE. Menyaring hasil
 *      setelah baris terambil berarti seluruh data satu yayasan sempat dibaca
 *      ke dalam memori proses; satu galat di tengah jalan akan membocorkannya.
 *   2. **Kolom seminimal mungkin.** Daftar santri TIDAK mengembalikan `notes`,
 *      `guardian_consent_*`, atau apa pun tentang wali. Alamat dan telepon wali
 *      bahkan tidak berada di tabel `students` (lihat 0030). Yang tidak dipakai
 *      layar daftar tidak perlu menyeberangi jaringan.
 *   3. **Batas baris ditegakkan di service.** `limit` dijepit ke 1..100 dan
 *      `offset` tidak pernah negatif, sehingga pemanggil tidak bisa meminta
 *      seluruh isi unit dalam satu permintaan.
 *
 * Service ini TIDAK memeriksa izin. Izin ditegakkan di rute
 * (`workers/index.js`), sama seperti `FinanceService` dan `InventoryService`,
 * karena izin adalah urusan permintaan HTTP (siapa yang meminta), sedangkan
 * service adalah urusan data (apa yang diambil).
 */

import { generateId } from '../../core/crypto.js';

/** Batas atas baris per halaman. Bukan pagination penuh, hanya pengaman. */
export const MAX_ROWS = 100;

/** Jumlah baris bawaan bila pemanggil tidak menyebut `limit`. */
const DEFAULT_LIMIT = 50;

/* ------------------------------------------------------- absensi: tetap */

/** Nilai sah kolom `attendance_records.status` (0038). */
const STATUS_ABSENSI_SAH = ['HADIR', 'SAKIT', 'IZIN', 'ALPA', 'TERLAMBAT'];

/** Peran unit dengan cakupan penuh: tidak perlu cek `class_teachers`. */
const PERAN_STAF_UNIT = new Set(['OWNER', 'KETUA', 'SEKRETARIS', 'AUDITOR']);

/** Aksi audit bila cakupan absensi aktor tidak sah (opsi C: hanya saat ditolak). */
const AUDIT_SCOPE_DENIED = 'EDUCATION_ATTENDANCE_SCOPE_DENIED';
/** Aksi audit untuk absensi yang disimpan (satu baris per santri). */
const AUDIT_ATTENDANCE_SAVED = 'EDUCATION_ATTENDANCE_SAVED';

/**
 * Galat layanan pendidikan dengan status HTTP, supaya rute cukup
 * menerjemahkannya menjadi respons tanpa menduplikasi aturan.
 */
export class EducationError extends Error {
  constructor(message, status = 400, code = null) {
    super(message);
    this.name = 'EducationError';
    this.status = status;
    if (code) this.code = code;
  }
}

/**
 * Jepit `limit`/`offset` ke rentang yang sah.
 *
 * `Number(null)` bernilai 0 dan `Number('')` juga 0, jadi nilai kosong harus
 * diperiksa lebih dulu; tanpa itu `?limit=` akan diam-diam meminta nol baris
 * dan tampak seperti "tidak ada data" di layar.
 */
function jepitBatas({ limit, offset } = {}) {
  const kosong = (value) => value === undefined || value === null || value === '';

  const limitDiminta = kosong(limit) ? DEFAULT_LIMIT : Number(limit);
  const batas = Number.isFinite(limitDiminta) ? Math.trunc(limitDiminta) : DEFAULT_LIMIT;
  const limitAkhir = Math.min(Math.max(batas, 1), MAX_ROWS);

  const offsetDiminta = kosong(offset) ? 0 : Number(offset);
  const geser = Number.isFinite(offsetDiminta) ? Math.trunc(offsetDiminta) : 0;
  const offsetAkhir = Math.max(geser, 0);

  return { limit: limitAkhir, offset: offsetAkhir };
}

/**
 * Pastikan konteks tenant lengkap sebelum menyentuh database.
 *
 * Rute sudah menolak konteks tanpa unit, tetapi service tetap memeriksa
 * sendiri: satu pemanggil baru yang lupa memeriksa tidak boleh berakhir dengan
 * kueri tanpa `unit_id` yang mengembalikan data seluruh organisasi.
 */
function pastikanKonteks({ organizationId, unitId } = {}) {
  if (typeof organizationId !== 'string' || organizationId.trim() === '') {
    throw new EducationError('Konteks organisasi wajib ada untuk membaca data pendidikan', 400);
  }
  if (typeof unitId !== 'string' || unitId.trim() === '') {
    throw new EducationError('Konteks unit wajib ada: data pendidikan disaring per unit', 400);
  }
  return { organizationId: organizationId.trim(), unitId: unitId.trim() };
}

/**
 * Pola UUID v4 yang sah: versi '4' pada posisi 13, varian '89ab' pada posisi 17.
 *
 * Id santri dibuat di KLIEN (keputusan Q24) supaya satu pendaftaran bisa
 * diulang setelah jaringan putus tanpa menghasilkan dua santri. Karena itu id
 * tidak boleh dipercaya begitu saja: id yang bukan UUID v4 ditolak 400, bukan
 * disimpan — id berbasis waktu atau `Math.random` akan bertabrakan antar
 * perangkat offline dan bentrokan itu baru ketahuan berbulan-bulan kemudian.
 */
const POLA_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Batas percobaan pengambilan nomor induk saat nomor sudah terpakai. */
export const MAX_REGISTRATION_ATTEMPTS = 20;

/** Panjang angka pada nomor induk: `<code>-0001`. */
const LEBAR_NOMOR = 4;

/**
 * Kunci yang HANYA boleh datang dari konteks tepercaya (sesi + unit yang
 * diverifikasi `educationGuard`), bukan dari payload klien.
 *
 * Sengaja tidak diabaikan diam-diam: percobaan menimpa konteks harus terlihat
 * sebagai 400, bukan "dibersihkan lalu dilanjutkan" — kalau tidak, satu baris
 * bisa masuk ke organisasi lain tanpa siapa pun tahu permintaannya salah.
 */
const KUNCI_KONTEKS_TERLARANG = ['organization_id', 'unit_id'];

function kosong(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/**
 * Apakah galat berasal dari bentrokan PRIMARY KEY `students.id`?
 *
 * Pola sengaja menyebut tabel dan kolomnya, mengikuti cara repo ini mengenali
 * galat UNIQUE (`supportReportService.js`). Pola lebar seperti `/UNIQUE/` akan
 * ikut menelan bentrokan nomor induk DAN galat lain, lalu mengubahnya menjadi
 * "sudah pernah dibuat" — itulah yang dilarang R2.
 */
function bentrokIdSantri(err) {
  return /UNIQUE constraint failed: students\.id\b/i.test(String(err && err.message ? err.message : ''));
}

/** Bentrokan `UNIQUE(organization_id, registration_no)` — satu-satunya yang diulang. */
function bentrokNomorInduk(err) {
  return /UNIQUE constraint failed: students\.organization_id, students\.registration_no/i.test(
    String(err && err.message ? err.message : '')
  );
}

/**
 * Nomor induk berikutnya untuk satu unit: `<code>-<NNNN>`.
 *
 * Dihitung di JS, bukan di SQL: `MAX(CAST(...))` atas potongan string bergantung
 * pada dialek (D1/SQLite) dan tidak bisa memverifikasi prefiks. Jadi SEMUA
 * baris yang cocok prefiks dibaca (kueri kecil: satu unit, satu prefiks), lalu
 * yang dianggap nomor hanya baris yang benar-benar diawali `<code>-` DAN
 * sisanya angka. `ORDER BY ... DESC` sengaja tidak dipakai: urutan abjad
 * membuat `-9999` berada setelah `-10000`.
 */
async function nomorIndukBerikutnya(db, organizationId, codeUnit) {
  const awal = `${codeUnit}-`;
  const rows = await db
    .prepare(
      `SELECT registration_no
       FROM students
       WHERE organization_id = ? AND registration_no LIKE ?
       ORDER BY registration_no ASC`
    )
    .bind(organizationId, `${awal}%`)
    .all();

  let maks = 0;
  for (const row of rows.results || []) {
    const nomor = row.registration_no;
    if (typeof nomor !== 'string' || !nomor.startsWith(awal)) continue;
    const sisa = nomor.slice(awal.length);
    if (!/^\d+$/.test(sisa)) continue;
    const nilai = Number(sisa);
    if (Number.isFinite(nilai) && nilai > maks) maks = nilai;
  }
  return { berikutnya: maks + 1, awal };
}

/**
 * Bentuk nomor induk dari angka: `ABCD-0001`. Angka di atas 9999 tetap utuh
 * (`-10000`), tidak dipotong.
 */
function bentukNomorInduk(awal, angka) {
  return `${awal}${String(angka).padStart(LEBAR_NOMOR, '0')}`;
}

export class EducationService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Daftar santri satu unit.
   *
   * Kolom: id, registration_no, full_name, nickname, gender, status.
   * Urutan tetap (nomor induk lalu id) supaya `limit`/`offset` tidak melompati
   * atau menggandakan baris antarhalaman.
   *
   * @returns {Promise<{students: object[], limit: number, offset: number}>}
   */
  async listStudents({ organizationId, unitId, limit, offset } = {}) {
    const konteks = pastikanKonteks({ organizationId, unitId });
    const batas = jepitBatas({ limit, offset });

    const rows = await this.db
      .prepare(
        `SELECT id, registration_no, full_name, nickname, gender, status
         FROM students
         WHERE organization_id = ? AND unit_id = ?
         ORDER BY registration_no ASC, id ASC
         LIMIT ? OFFSET ?`
      )
      .bind(konteks.organizationId, konteks.unitId, batas.limit, batas.offset)
      .all();

    return { students: rows.results || [], limit: batas.limit, offset: batas.offset };
  }

  /**
   * Satu santri di dalam konteks tenant.
   *
   * `organization_id`/`unit_id` ada di WHERE, bukan di JavaScript: santri milik
   * unit lain tidak pernah terambil ke memori proses, dan pemanggil menerima
   * `null` — bukan baris milik orang lain.
   *
   * Kolom minimum, sama dengan daftar: tanpa `notes`, `guardian_consent_*`,
   * `photo_ref`. Data kontak wali memang tidak ada di tabel ini (0030).
   *
   * @returns {Promise<object|null>}
   */
  async getStudentById({ organizationId, unitId, studentId } = {}) {
    const konteks = pastikanKonteks({ organizationId, unitId });
    if (typeof studentId !== 'string' || studentId.trim() === '') {
      throw new EducationError('Id santri wajib ada untuk membaca data santri', 400);
    }

    const row = await this.db
      .prepare(
        `SELECT id, registration_no, full_name, nickname, gender, status
         FROM students
         WHERE organization_id = ? AND unit_id = ? AND id = ?
         LIMIT 1`
      )
      .bind(konteks.organizationId, konteks.unitId, studentId.trim())
      .first();

    return row || null;
  }

  /**
   * Apakah `userId` adalah wali sah (status ACTIVE) dari `studentId`?
   *
   * Hanya `ACTIVE` yang dihitung: hubungan yang sudah dicabut (`REVOKED`)
   * tidak boleh lagi membuka data anak. `organization_id` sengaja tidak ikut
   * disaring karena kolom itu ada di baris hubungan, bukan penentu hak akses;
   * isolasi tenant sudah ditegakkan oleh `getStudentById()` sebelum fungsi ini
   * dipanggil di rute.
   *
   * @returns {Promise<boolean>}
   */
  async isGuardianOf({ userId, studentId } = {}) {
    if (typeof userId !== 'string' || userId.trim() === '') return false;
    if (typeof studentId !== 'string' || studentId.trim() === '') return false;

    const row = await this.db
      .prepare(
        `SELECT 1 AS ok
         FROM student_guardians
         WHERE guardian_user_id = ? AND student_id = ? AND status = 'ACTIVE'
         LIMIT 1`
      )
      .bind(userId.trim(), studentId.trim())
      .first();

    return Boolean(row);
  }

  /**
   * Kelas aktif satu santri, atau `null` bila belum/tidak lagi terdaftar.
   *
   * `class_enrollments.status` sah: ACTIVE/MOVED/LEFT (0030). Hanya ACTIVE
   * yang berarti "kelas saat ini"; baris MOVED/LEFT adalah riwayat. Santri
   * boleh berada di lebih dari satu kelas aktif berbeda (mis. kelas reguler
   * dan kelas tahfiz), jadi urutan dibuat tetap dan baris pertama diambil.
   *
   * @returns {Promise<object|null>}
   */
  async getActiveClass({ studentId } = {}) {
    if (typeof studentId !== 'string' || studentId.trim() === '') {
      throw new EducationError('Id santri wajib ada untuk membaca kelas aktif', 400);
    }

    const row = await this.db
      .prepare(
        `SELECT c.id, c.code, c.name, c.grade_level, c.academic_year_id
         FROM class_enrollments e
         JOIN classes c ON c.id = e.class_id
         WHERE e.student_id = ? AND e.status = 'ACTIVE'
         ORDER BY c.academic_year_id ASC, c.code ASC, c.id ASC
         LIMIT 1`
      )
      .bind(studentId.trim())
      .first();

    return row || null;
  }

  /**
   * Daftar kelas satu unit.
   *
   * Kolom: id, code, name, grade_level, academic_year_id, is_active.
   * `academic_year_id` disertakan karena tanpa tahun ajaran sebuah nama kelas
   * ("Kelas 1") tidak bisa dibedakan dari kelas bernama sama di tahun lain.
   *
   * @returns {Promise<{classes: object[], limit: number, offset: number}>}
   */
  async listClasses({ organizationId, unitId, limit, offset } = {}) {
    const konteks = pastikanKonteks({ organizationId, unitId });
    const batas = jepitBatas({ limit, offset });

    const rows = await this.db
      .prepare(
        `SELECT id, code, name, grade_level, academic_year_id, is_active
         FROM classes
         WHERE organization_id = ? AND unit_id = ?
         ORDER BY academic_year_id ASC, code ASC, id ASC
         LIMIT ? OFFSET ?`
      )
      .bind(konteks.organizationId, konteks.unitId, batas.limit, batas.offset)
      .all();

    return { classes: rows.results || [], limit: batas.limit, offset: batas.offset };
  }

  /* ------------------------------------------------------------- tulis */

  /**
   * Daftarkan satu santri baru.
   *
   * Tanda tangan sengaja memisahkan KONTEKS TEPERCAYA dari PAYLOAD KLIEN:
   * `organizationId`, `unitId`, dan `actorUserId` berasal dari sesi dan unit
   * yang sudah diverifikasi `educationGuard`; `student` berasal dari badan
   * permintaan. Mencampur keduanya di satu tingkat objek membuat satu salah
   * ketik (`unit_id` di payload) cukup untuk menulis ke unit lain.
   *
   * Tiga janji yang dijaga fungsi ini:
   *
   *   1. **Nomor induk milik server, kecuali klien punya NIS resmi.** Nomor
   *      kiriman klien disimpan APA ADANYA setelah trim (R2/R3): NIS madrasah
   *      seperti `1234/2024` atau `MI-ALH-042` tidak berawalan kode unit kita
   *      dan tidak boleh ditolak. Hanya bila field kosong, server membangkitkan
   *      `<code>-<NNNN>`.
   *   2. **Santri dan jejak auditnya masuk bersama atau tidak sama sekali.**
   *      Keduanya dijalankan dalam satu `db.batch`, dan pernyataan audit
   *      DIBANGUN ULANG setiap percobaan karena `diff_json` memuat nomor induk
   *      yang bisa berubah antar percobaan.
   *   3. **Id santri dibuat klien, jadi pengulangan harus aman.** Id yang sama
   *      dengan organisasi yang sama menjawab "sudah ada" tanpa menimpa dan
   *      tanpa jejak audit baru; organisasi lain ditolak 409 tanpa satu pun
   *      kolom baris itu ikut keluar.
   *
   * @returns {Promise<{created: boolean, student: object}>}
   */
  async createStudent({ organizationId, unitId, actorUserId, student } = {}) {
    const konteks = pastikanKonteks({ organizationId, unitId });

    if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
      throw new EducationError(
        'Sesi pengguna wajib ada untuk mencatat pendaftaran santri',
        400,
        'ACTOR_REQUIRED'
      );
    }

    if (student === null || typeof student !== 'object' || Array.isArray(student)) {
      throw new EducationError('Data santri wajib dikirim sebagai objek', 400, 'STUDENT_PAYLOAD_INVALID');
    }

    // S2a: percobaan menimpa konteks harus TERLIHAT, bukan dibersihkan diam-diam.
    for (const kunci of KUNCI_KONTEKS_TERLARANG) {
      if (Object.prototype.hasOwnProperty.call(student, kunci)) {
        throw new EducationError(
          `Konteks "${kunci}" tidak boleh dikirim di data santri; konteks hanya diambil dari sesi dan unit`,
          400,
          'CONTEXT_IN_PAYLOAD'
        );
      }
    }

    const studentId = typeof student.id === 'string' ? student.id.trim() : '';
    if (!POLA_UUID_V4.test(studentId)) {
      throw new EducationError(
        'Id santri wajib berupa UUID v4 yang dibuat aplikasi',
        400,
        'INVALID_STUDENT_ID'
      );
    }

    const namaLengkap = typeof student.full_name === 'string' ? student.full_name.trim() : '';
    if (namaLengkap === '') {
      throw new EducationError('Nama lengkap santri wajib diisi', 400, 'FULL_NAME_REQUIRED');
    }

    const gender = kosong(student.gender) ? null : String(student.gender).trim().toUpperCase();
    if (gender !== null && gender !== 'L' && gender !== 'P') {
      throw new EducationError('Jenis kelamin hanya boleh "L" atau "P"', 400, 'GENDER_INVALID');
    }

    const birthDate = kosong(student.birth_date) ? null : String(student.birth_date).trim();
    if (birthDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      throw new EducationError('Tanggal lahir harus berbentuk YYYY-MM-DD', 400, 'BIRTH_DATE_INVALID');
    }

    const status = kosong(student.status) ? 'ACTIVE' : String(student.status).trim().toUpperCase();
    if (!STATUS_SANTRI_SAH.includes(status)) {
      throw new EducationError(
        `Status santri harus salah satu dari ${STATUS_SANTRI_SAH.join(', ')}`,
        400,
        'STATUS_INVALID'
      );
    }

    const nickname = kosong(student.nickname) ? null : String(student.nickname).trim();
    const notes = kosong(student.notes) ? null : String(student.notes).trim();

    // R1: kosong / tidak ada / hanya spasi berarti server membangkitkan nomor.
    // R2-R4: nilai kiriman klien dipakai verbatim setelah trim — hanya panjang
    // dan karakter kontrol yang diperiksa, polanya TIDAK dipaksakan.
    let nomorKlien = null;
    if (!kosong(student.registration_no)) {
      if (typeof student.registration_no !== 'string') {
        throw new EducationError('Nomor induk harus berupa teks', 400, 'REGISTRATION_NO_INVALID');
      }
      const nomor = student.registration_no.trim();
      if (nomor.length > 64) {
        throw new EducationError('Nomor induk paling panjang 64 karakter', 400, 'REGISTRATION_NO_TOO_LONG');
      }
      if (/[\u0000-\u001f\u007f]/.test(nomor)) {
        throw new EducationError(
          'Nomor induk tidak boleh memuat baris baru, tab, atau karakter kontrol',
          400,
          'REGISTRATION_NO_INVALID_CHARACTERS'
        );
      }
      nomorKlien = nomor;
    }

    // S2c + U2 + U4: satu kueri unit, SEKALI per pemanggilan. Hasilnya dipakai
    // untuk memverifikasi organisasi DAN sebagai prefiks nomor induk. Prefiks
    // sengaja tidak dibaca ulang di dalam loop: bila kode unit berubah di
    // tengah jalan, satu santri bisa mendapat prefiks berbeda dari yang
    // diverifikasi, dan tes urutan nomor akan lulus sambil menyembunyikannya.
    const unit = await this.db
      .prepare('SELECT id, organization_id, code FROM organization_units WHERE id = ? LIMIT 1')
      .bind(konteks.unitId)
      .first();

    if (!unit) {
      throw new EducationError('Unit tidak ditemukan', 404, 'UNIT_NOT_FOUND');
    }
    if (unit.organization_id !== konteks.organizationId) {
      throw new EducationError(
        'Unit ini bukan milik organisasi yang sedang dipakai',
        403,
        'UNIT_ORG_MISMATCH'
      );
    }
    if (typeof unit.code !== 'string' || unit.code.trim() === '') {
      throw new EducationError(
        'Kode unit kosong sehingga nomor induk tidak bisa dibentuk',
        409,
        'UNIT_CODE_MISSING'
      );
    }
    const kodeUnit = unit.code;

    /**
     * Putuskan hasil bentrokan PRIMARY KEY `students.id`.
     *
     * Dipakai dua kali: pada pemeriksaan awal dan setelah `db.batch` kalah
     * balapan dengan permintaan bersamaan. Permintaan yang kalah balapan TIDAK
     * masuk loop nomor induk — kegagalannya bukan soal nomor.
     */
    const putuskanBentrokId = async (err) => {
      const baris = await bacaSantriById(this.db, studentId);
      if (!baris) throw err;
      // Kunci idempotensi adalah (id, organization_id, unit_id) — KETIGANYA.
      // Memakai (id, organization_id) saja membuat endpoint ini menjadi oracle:
      // pemanggil bisa menebak sebuah id lalu menyimpulkan keberadaan santri di
      // unit yang tidak boleh ia lihat, karena barisnya dikembalikan sebagai
      // `created: false`. Data antarunit tidak otomatis terbuka.
      if (
        baris.organization_id !== konteks.organizationId ||
        baris.unit_id !== konteks.unitId
      ) {
        // Satu pesan untuk SEMUA kasus tidak cocok, sengaja identik: pesan yang
        // berbeda antara "organisasi lain" dan "unit lain" juga menjadi oracle.
        // Tidak memuat kolom apa pun milik baris itu — bukan nama, bukan nomor,
        // bukan unitnya.
        throw new EducationError('Id santri ini sudah dipakai', 409, 'STUDENT_ID_TAKEN');
      }
      return { created: false, student: ringkasSantri(baris) };
    };

    const sudahAda = await bacaSantriById(this.db, studentId);
    if (sudahAda) return await putuskanBentrokId(
      new EducationError('Id santri ini sudah dipakai', 409, 'STUDENT_ID_TAKEN')
    );

    const bangunInsert = (nomorInduk) =>
      this.db
        .prepare(
          `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, nickname, gender, birth_date, notes, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          studentId,
          konteks.organizationId,
          konteks.unitId,
          nomorInduk,
          namaLengkap,
          nickname,
          gender,
          birthDate,
          notes,
          status
        );

    // Kolom audit mengikuti bentuk yang sudah dipakai `recordAudit`, tetapi
    // pernyataan ini disusun sendiri supaya bisa ikut SATU transaksi bersama
    // baris santri. `ip_address` sengaja tidak diisi: mengumpulkan alamat IP
    // pengguna adalah data pribadi baru yang belum ada telaahnya.
    const bangunAudit = (nomorInduk) =>
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
           VALUES (?, ?, ?, 'STUDENT_CREATE', 'STUDENT', ?, ?, ?)`
        )
        .bind(
          generateId('adt'),
          konteks.unitId,
          actorUserId,
          studentId,
          JSON.stringify({ registration_no: nomorInduk, unit_id: konteks.unitId }),
          konteks.organizationId
        );

    /** Satu transaksi: santri dan jejaknya masuk bersama atau tidak sama sekali. */
    const simpan = (nomorInduk) => this.db.batch([bangunInsert(nomorInduk), bangunAudit(nomorInduk)]);

    const hasilBaru = (nomorInduk) => ({
      created: true,
      student: {
        id: studentId,
        registration_no: nomorInduk,
        full_name: namaLengkap,
        nickname,
        gender,
        status
      }
    });

    // R5: nomor kiriman klien TIDAK diulang. Kalau bentrok, pengguna harus
    // melihat nomor yang bentrok itu — bukan nomor lain yang ia tidak pilih.
    if (nomorKlien !== null) {
      try {
        simpan(nomorKlien);
      } catch (err) {
        if (bentrokIdSantri(err)) return await putuskanBentrokId(err);
        if (bentrokNomorInduk(err)) {
          throw new EducationError(
            `Nomor induk "${nomorKlien}" sudah dipakai di organisasi ini`,
            409,
            'REGISTRATION_NO_TAKEN'
          );
        }
        throw err;
      }
      return hasilBaru(nomorKlien);
    }

    const { berikutnya, awal } = await nomorIndukBerikutnya(this.db, konteks.organizationId, kodeUnit);

    for (let percobaan = 0; percobaan < MAX_REGISTRATION_ATTEMPTS; percobaan += 1) {
      const nomorInduk = bentukNomorInduk(awal, berikutnya + percobaan);
      try {
        simpan(nomorInduk);
        return hasilBaru(nomorInduk);
      } catch (err) {
        if (bentrokIdSantri(err)) return await putuskanBentrokId(err);
        // Hanya bentrokan nomor induk yang diulang. Galat lain (R2) diteruskan
        // apa adanya: mengubahnya menjadi 409 akan menyembunyikan kerusakan
        // yang sebenarnya.
        if (bentrokNomorInduk(err)) continue;
        throw err;
      }
    }

    throw new EducationError(
      `Nomor induk otomatis tidak bisa dibuat setelah ${MAX_REGISTRATION_ATTEMPTS} percobaan`,
      409,
      'REGISTRATION_EXHAUSTED'
    );
  }
  /* ------------------------------------------------------------- absensi */

  /**
   * Apakah aktor boleh mencetak/menulis absensi untuk kelas ini?
 *
 * Mode dictat: hasil dicatat ke audit (bila ditolak) atau dibawa dalam
 * respons `recordAttendance`, TETAP BELUM memblokir pemanggilan. Rute
 * tetap pemutus keputusan akhir — service hanya melaporkan.
 *
 * Peran aktor dibaca dari database (memberships.role_id → roles.code),
 * bukan dipercayakan dari parameter pemanggil.
 *
 * @returns {Promise<{boleh: boolean, alasan: string, role?: string}>}
 */
  async bolehAbsenKelas({
    organizationId,
    actorUserId,
    classId,
    subject
  } = {}) {
  if (typeof organizationId !== 'string' || organizationId.trim() === '') {
    throw new EducationError('Konteks organisasi wajib ada', 400);
  }
  if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
    throw new EducationError('Id pengguna aktor wajib ada', 400);
  }
  if (typeof classId !== 'string' || classId.trim() === '') {
    throw new EducationError('Id kelas wajib ada', 400);
  }

  const aktor = await this.db
    .prepare(`
      SELECT r.code AS role_code
      FROM memberships m
      JOIN roles r ON r.id = m.role_id
      JOIN classes c ON c.unit_id = m.unit_id
      WHERE c.id = ? AND c.organization_id = ?
        AND m.user_id = ? AND m.status = 'ACTIVE'
      LIMIT 1
    `)
    .bind(classId.trim(), organizationId.trim(), actorUserId.trim())
    .first();

  // Tidak ada anggota aktif di unit ini sama sekali.
  if (!aktor) {
    return { boleh: false, alasan: 'Pengguna tidak terdaftar sebagai anggota unit aktif' };
  }

  const roleCode = aktor.role_code;

  // Staf unit: cakupan penuh, tidak perlu cek class_teachers.
  if (PERAN_STAF_UNIT.has(roleCode)) {
    return { boleh: true, alasan: 'staf unit — cakupan penuh', role: roleCode };
  }

  // Wali: tidak boleh mengisi absensi, tidak ada pengecualian.
  if (roleCode === 'WALI') {
    return { boleh: false, alasan: 'wali tidak bisa mengisi absensi', role: roleCode };
  }

  // Guru: cek class_teachers (is_active=1, subject cocok atau NULL).
  if (roleCode === 'GURU_USTAZ') {
    const pengampu = await this.db
      .prepare(`
        SELECT ct.subject
        FROM class_teachers ct
        WHERE ct.teacher_user_id = ?
          AND ct.class_id = ?
          AND ct.is_active = 1
        LIMIT 1
      `)
      .bind(actorUserId.trim(), classId.trim())
      .first();

    if (!pengampu) {
      return { boleh: false, alasan: 'kelas belum punya pengampu terdaftar', role: roleCode };
    }

    // Subject cocok, atau pengampu mengajar semua mapel (subject NULL).
    if (pengampu.subject === null || pengampu.subject === subject || subject === null) {
      return { boleh: true, alasan: 'guru mengampu kelas ini', role: roleCode };
    }

    return {
      boleh: false,
      alasan: `guru tidak mengampu "${subject}" di kelas ini`,
      role: roleCode
    };
  }

  // Role lain di unit: tidak ada otorisasi absensi.
  return { boleh: false, alasan: `peran "${roleCode}" tidak berhak mengisi absensi`, role: roleCode };
}

/**
 * Buat satu sesi absensi.
 *
 * Sesi hanya boleh dibuat untuk kelas yang milik unit yang sama
 * (isolasi tenant di SQL, lewat `classes`). Held_on wajib berupa
 * `YYYY-MM-DD`; subject wajib ada (NULL diizinkan sebagai "tanpa
 * mapel", tetapi UNIQUE di tegakkan di service karena SQLite
 * menganggap NULL berbeda-beda — tanpa ini dua sesi tanpa mapel di
 * hari yang sama bisa lolos tanpa terdeteksi).
 *
 * @returns {Promise<{created: boolean, session: object}>}
 */
  async createSession({
  organizationId,
  unitId,
  actorUserId,
  session
} = {}) {
  const konteks = pastikanKonteks({ organizationId, unitId });

  if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
    throw new EducationError('Sesi pengguna wajib ada untuk membuat sesi', 400, 'ACTOR_REQUIRED');
  }

  if (session === null || typeof session !== 'object' || Array.isArray(session)) {
    throw new EducationError('Data sesi wajib dikirim sebagai objek', 400, 'SESSION_PAYLOAD_INVALID');
  }

  const sessionId = typeof session.id === 'string' ? session.id.trim() : '';
  if (!POLA_UUID_V4.test(sessionId)) {
    throw new EducationError(
      'Id sesi wajib berupa UUID v4 yang dibuat aplikasi',
      400,
      'INVALID_SESSION_ID'
    );
  }

  const classId = typeof session.class_id === 'string' ? session.class_id.trim() : '';
  if (!POLA_UUID_V4.test(classId)) {
    throw new EducationError('Id kelas wajib berupa UUID v4', 400, 'INVALID_CLASS_ID');
  }

  const heldOn = typeof session.held_on === 'string' ? session.held_on.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(heldOn)) {
    throw new EducationError('Tanggal pelaksanaan wajib berbentuk YYYY-MM-DD', 400, 'HELD_ON_INVALID');
  }

  const subject = kosong(session.subject) ? null : String(session.subject).trim();
  const topic = kosong(session.topic) ? null : String(session.topic).trim();
  const startsAt = kosong(session.starts_at) ? null : String(session.starts_at).trim();
  const endsAt = kosong(session.ends_at) ? null : String(session.ends_at).trim();
  const teacherUserId = typeof session.teacher_user_id === 'string' ? session.teacher_user_id.trim() : null;

  // Kelas harus milik unit dan organisasi yang aktif dipakai.
  const kelas = await this.db
    .prepare(`
      SELECT c.id, c.code, c.name, c.unit_id, c.organization_id
      FROM classes c
      WHERE c.id = ? AND c.unit_id = ? AND c.organization_id = ?
      LIMIT 1
    `)
    .bind(classId, konteks.unitId, konteks.organizationId)
    .first();

  if (!kelas) {
    throw new EducationError('Kelas tidak ditemukan di unit ini', 404, 'CLASS_NOT_FOUND_IN_UNIT');
  }

  // Opsi A: UNIQUE (class_id, held_on, subject) ditapkan di service,
  // termasuk subject NULL, karena SQLite tidak menolak duplikat NULL.
  const bentrok = await this.db
    .prepare(`
      SELECT id
      FROM class_sessions
      WHERE organization_id = ? AND class_id = ? AND held_on = ?
        AND (subject = ? OR (subject IS NULL AND ? IS NULL))
      LIMIT 1
    `)
    .bind(kelas.organization_id, classId, heldOn, subject, subject)
    .first();

  if (bentrok) {
    throw new EducationError(
      `Sesi untuk kelas "${kelas.code}" pada ${heldOn} dengan mapel "${subject ?? '-'}"`
        + ' sudah ada (UNIQUE class_id + held_on + subject)',
      409,
      'SESSION_DUPLICATE'
    );
  }

  const baris = await this.db
    .prepare(`
      INSERT INTO class_sessions
        (id, organization_id, class_id, held_on, subject, topic, starts_at, ends_at,
         teacher_user_id, created_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      sessionId,
      kelas.organization_id,
      classId,
      heldOn,
      subject,
      topic,
      startsAt,
      endsAt,
      teacherUserId,
      actorUserId.trim()
    )
    .run();

  if (!baris.success || baris.meta.changes !== 1) {
    throw new EducationError('Gagal membuat sesi absensi', 500, 'SESSION_CREATE_FAILED');
  }

  const audit = this.db
    .prepare(`
      INSERT INTO audit_logs
        (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, 'SESSION_CREATE', 'SESSION', ?, ?, ?)
    `)
    .bind(
      generateId('adt'),
      konteks.unitId,
      actorUserId.trim(),
      sessionId,
      JSON.stringify({ class_id: classId, held_on: heldOn, subject }),
      konteks.organizationId
    )
    .run();

  if (!audit.success || audit.meta.changes !== 1) {
    throw new EducationError('Sesi dibuat tetapi jejak audit gagal', 500, 'SESSION_AUDIT_FAILED');
  }

  return {
    created: true,
    session: {
      id: sessionId,
      organization_id: kelas.organization_id,
      class_id: classId,
      held_on: heldOn,
      subject,
      topic,
      starts_at: startsAt,
      ends_at: endsAt,
      teacher_user_id: teacherUserId
    }
  };
}

/**
 * Daftar sesi absensi satu unit, dengan filter kelas dan rentang tanggal.
 *
 * @returns {Promise<{sessions: object[], limit: number, offset: number}>}
 */
  async listSessions({
  organizationId,
  unitId,
  classId,
  from,
  to,
  limit,
  offset
} = {}) {
  const konteks = pastikanKonteks({ organizationId, unitId });
  const batas = jepitBatas({ limit, offset });

  let sql = `
    SELECT s.id, s.class_id, c.code AS class_code, c.name AS class_name,
           s.held_on, s.subject, s.topic, s.starts_at, s.ends_at,
           s.teacher_user_id, s.created_at
    FROM class_sessions s
    JOIN classes c ON c.id = s.class_id
    WHERE s.organization_id = ? AND c.unit_id = ?
  `;
  const params = [konteks.organizationId, konteks.unitId];

  if (typeof classId === 'string' && classId.trim() !== '') {
    sql += ` AND s.class_id = ?`;
    params.push(classId.trim());
  }
  if (typeof from === 'string' && from.trim() !== '') {
    sql += ` AND s.held_on >= ?`;
    params.push(from.trim());
  }
  if (typeof to === 'string' && to.trim() !== '') {
    sql += ` AND s.held_on <= ?`;
    params.push(to.trim());
  }

  sql += ` ORDER BY s.held_on DESC, s.created_at DESC LIMIT ? OFFSET ?`;
  params.push(batas.limit, batas.offset);

  const rows = await this.db.prepare(sql).bind(...params).all();

  return {
    sessions: rows.results || [],
    limit: batas.limit,
    offset: batas.offset
  };
}

/**
 * Satu sesi beserta daftar santri yang terdaftar AKTIF di kelasnya.
 *
 * Kolom santri minimum (tanpa data wali). Urutan: registration_no lalu id.
 *
 * @returns {Promise<{session: object|null, santri: object[]}>}
 */
  async getSessionById({ organizationId, sessionId } = {}) {
  if (typeof organizationId !== 'string' || organizationId.trim() === '') {
    throw new EducationError('Konteks organisasi wajib ada', 400);
  }
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new EducationError('Id sesi wajib ada', 400);
  }

  const session = await this.db
    .prepare(`
      SELECT s.id, s.organization_id, s.class_id, c.code AS class_code,
             c.name AS class_name, c.unit_id,
             s.held_on, s.subject, s.topic, s.starts_at, s.ends_at,
             s.teacher_user_id, s.created_at
      FROM class_sessions s
      JOIN classes c ON c.id = s.class_id
      WHERE s.id = ? AND s.organization_id = ?
      LIMIT 1
    `)
    .bind(sessionId.trim(), organizationId.trim())
    .first();

  if (!session) {
    return { session: null, santri: [] };
  }

  const santri = await this.db
    .prepare(`
      SELECT st.id, st.registration_no, st.full_name, st.nickname,
             st.gender, st.status
      FROM class_enrollments e
      JOIN students st ON st.id = e.student_id
      WHERE e.class_id = ? AND e.status = 'ACTIVE'
        AND st.organization_id = ? AND st.unit_id = ?
      ORDER BY st.registration_no ASC, st.id ASC
    `)
    .bind(session.class_id, organizationId.trim(), session.unit_id)
    .all();

  return {
    session,
    santri: santri.results || []
  };
}

/**
 * Catat (atau perbarui) absensi satu sesi.
 *
 * Upsert per (session_id, student_id): baris yang sama diperbarui
 * bukan disisipkan dua kali. CHECK minutes_late dipertahankan: hanya
 * TERLAMBAT yang boleh membawa menit keterlambatan. Santri yang tidak
 * terdaftar di kelas ditolak. `bolehAbsenKelas` selalu dipanggil
 * (mode dictat): bila `boleh: false`, audit scope ditulis dalam
 * `db.batch` yang sama — atomik bersama upsert absensi. Bila `boleh:
 * true`, tidak ada audit scope.
 *
 * @returns {Promise<{saved: number, scope: {boleh, alasan}, records: object[]}>}
 */
  async recordAttendance({
    organizationId,
  unitId,
  actorUserId,
  sessionId,
  records
} = {}) {
  const konteks = pastikanKonteks({ organizationId, unitId });

  if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
    throw new EducationError('Sesi pengguna wajib ada untuk mencatat absensi', 400, 'ACTOR_REQUIRED');
  }
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new EducationError('Id sesi wajib ada', 400, 'SESSION_ID_REQUIRED');
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new EducationError('Daftar absensi wajib diisi minimal satu baris', 400, 'RECORDS_REQUIRED');
  }

  const session = await this.db
    .prepare(`
      SELECT s.id, s.class_id, c.unit_id, c.code AS class_code, s.subject
      FROM class_sessions s
      JOIN classes c ON c.id = s.class_id
      WHERE s.id = ? AND s.organization_id = ?
      LIMIT 1
    `)
    .bind(sessionId.trim(), konteks.organizationId)
    .first();

  if (!session) {
    throw new EducationError('Sesi tidak ditemukan di organisasi ini', 404, 'SESSION_NOT_FOUND');
  }

  // Mode dictat — hasil selalu dibawa ke respons.
  const scope = await this.bolehAbsenKelas({
    organizationId: konteks.organizationId,
    actorUserId: actorUserId.trim(),
    classId: session.class_id,
    subject: session.subject
  });

  const catatAbsensi = [];
  const catatAuditSimpan = [];
  const catatAudit = [];

  for (const record of records) {
    const studentId = typeof record.student_id === 'string' ? record.student_id.trim() : '';
    if (!POLA_UUID_V4.test(studentId)) {
      throw new EducationError('Id santri wajib berupa UUID v4', 400, 'INVALID_STUDENT_ID');
    }

    const status = typeof record.status === 'string' ? record.status.trim().toUpperCase() : '';
    if (!STATUS_ABSENSI_SAH.includes(status)) {
      throw new EducationError(
        `Status absensi "${status}" tidak sah`,
        400,
        'ATTENDANCE_STATUS_INVALID'
      );
    }

    const minutesLate = kosong(record.minutes_late) ? null : Number(record.minutes_late);
    if (minutesLate !== null && (!Number.isFinite(minutesLate) || minutesLate < 0)) {
      throw new EducationError('Menit keterlambatan harus berupa angka nol atau lebih', 400, 'MINUTES_LATE_INVALID');
    }
    if (status !== 'TERLAMBAT' && minutesLate !== null) {
      throw new EducationError(
        'Menit keterlambatan hanya boleh diisi bila status TERLAMBAT',
        400,
        'MINUTES_LATE_ONLY_FOR_LATE'
      );
    }

    const note = kosong(record.note) ? null : String(record.note).trim();

    // Santri harus terdaftar AKTIF di kelas ini (isolasi tenant).
    const anggota = await this.db
      .prepare(`
        SELECT 1 AS ok
        FROM class_enrollments e
        WHERE e.class_id = ? AND e.student_id = ? AND e.status = 'ACTIVE'
        LIMIT 1
      `)
      .bind(session.class_id, studentId)
      .first();

    if (!anggota) {
      throw new EducationError(
        `Santri ${studentId} tidak terdaftar aktif di kelas ${session.class_code}`,
        400,
        'STUDENT_NOT_IN_CLASS'
      );
    }

    // Absensi dan jejak simpan HANYA ditulis bila scope mengizinkan.
    // Penolakan scope tidak boleh menyimpan data apa pun; jejaknya
    // dicatat terpisah sebagai EDUCATION_ATTENDANCE_SCOPE_DENIED di bawah.
    if (scope.boleh !== false) {
      const recordId = generateId('atd');
      catatAbsensi.push(this.db.prepare(`
      INSERT INTO attendance_records
        (id, organization_id, session_id, student_id, status, minutes_late, note,
         recorded_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (session_id, student_id) DO UPDATE SET
        status = excluded.status,
        minutes_late = excluded.minutes_late,
        note = excluded.note,
        recorded_by_user_id = excluded.recorded_by_user_id,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `).bind(
        recordId,
        konteks.organizationId,
        sessionId.trim(),
        studentId,
        status,
        minutesLate,
        note,
        actorUserId.trim()
      ));

      catatAuditSimpan.push(this.db.prepare(`
      INSERT INTO audit_logs
        (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, 'ATTENDANCE_SAVE', 'ATTENDANCE_RECORD', ?, ?, ?)
    `).bind(
        generateId('adt'),
        konteks.unitId,
        actorUserId.trim(),
        studentId,
        JSON.stringify({
          session_id: sessionId.trim(),
          status,
          minutes_late: minutesLate,
          note
        }),
        konteks.organizationId
      ));
    }
  }

  // Opsi C: audit scope HANYA bila boleh: false, dalam batch yang sama
  // dengan upsert absensi (atomik).
  if (scope.boleh === false) {
    catatAudit.push(this.db.prepare(`
      INSERT INTO audit_logs
        (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, ?, 'SESSION', ?, ?, ?)
    `).bind(
      generateId('adt'),
      konteks.unitId,
      actorUserId.trim(),
      AUDIT_SCOPE_DENIED,
      sessionId.trim(),
      JSON.stringify({
        actor_user_id: actorUserId.trim(),
        session_id: sessionId.trim(),
        class_id: session.class_id,
        subject: session.subject,
        alasan: scope.alasan
      }),
      konteks.organizationId
    ));
  }

  const results = this.db.batch([...catatAbsensi, ...catatAuditSimpan, ...catatAudit]);

  // `saved` = jumlah baris absensi yang benar-benar tertulis. Audit
  // (ATTENDANCE_SAVE / SCOPE_DENIED) tidak boleh ikut terhitung: ia
  // bukan absensi, dan pemanggil memakainya untuk tahu berapa santri
  // tersimpan.
  const hasilAbsensi = results.slice(0, catatAbsensi.length);

  return {
    saved: hasilAbsensi.filter((r) => r.meta.changes > 0).length,
    scope: { boleh: scope.boleh, alasan: scope.alasan },
    records: records.map((r) => ({
      student_id: r.student_id,
      status: typeof r.status === 'string' ? r.status.trim().toUpperCase() : r.status,
      minutes_late: kosong(r.minutes_late) ? null : Number(r.minutes_late)
    }))
  };
}

/**
 * Perbarui satu baris absensi (koreksi).
 *
 * @returns {Promise<{updated: boolean, record: object|null}>}
 */
  async updateAttendance({
  organizationId,
  unitId,
  actorUserId,
  sessionId,
  studentId,
  status,
  minutes_late,
  note
} = {}) {
  const konteks = pastikanKonteks({ organizationId, unitId });

  if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
    throw new EducationError('Sesi pengguna wajib ada untuk memperbarui absensi', 400, 'ACTOR_REQUIRED');
  }
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new EducationError('Id sesi wajib ada', 400, 'SESSION_ID_REQUIRED');
  }
  if (typeof studentId !== 'string' || studentId.trim() === '') {
    throw new EducationError('Id santri wajib ada', 400, 'STUDENT_ID_REQUIRED');
  }

  const baris = await this.db
    .prepare(`
      SELECT ar.id, ar.session_id, ar.student_id, ar.status, ar.minutes_late, ar.note,
             s.class_id, c.code AS class_code
      FROM attendance_records ar
      JOIN class_sessions s ON s.id = ar.session_id
      JOIN classes c ON c.id = s.class_id
      WHERE ar.id = ? AND ar.organization_id = ?
      LIMIT 1
    `)
    .bind(studentId.trim(), konteks.organizationId)
    .first();

  if (!baris) {
    return { updated: false, record: null };
  }

  const statusBaru = kosong(status) ? baris.status : String(status).trim().toUpperCase();
  if (!STATUS_ABSENSI_SAH.includes(statusBaru)) {
    throw new EducationError(`Status absensi "${statusBaru}" tidak sah`, 400, 'ATTENDANCE_STATUS_INVALID');
  }

  let minutesBaru = baris.minutes_late;
  if (!kosong(minutes_late)) {
    minutesBaru = Number(minutes_late);
    if (!Number.isFinite(minutesBaru) || minutesBaru < 0) {
      throw new EducationError('Menit keterlambatan harus berupa angka nol atau lebih', 400, 'MINUTES_LATE_INVALID');
    }
  }
  if (statusBaru !== 'TERLAMBAT' && minutesBaru !== null) {
    throw new EducationError('Menit keterlambatan hanya boleh diisi bila status TERLAMBAT', 400, 'MINUTES_LATE_ONLY_FOR_LATE');
  }

  const noteBaru = kosong(note) ? baris.note : String(note).trim();

  const updated = await this.db
    .prepare(`
      UPDATE attendance_records
      SET status = ?, minutes_late = ?, note = ?,
          recorded_by_user_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `)
    .bind(statusBaru, minutesBaru, noteBaru, actorUserId.trim(), baris.id)
    .run();

  const audit = this.db
    .prepare(`
      INSERT INTO audit_logs
        (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, 'ATTENDANCE_UPDATE', 'ATTENDANCE_RECORD', ?, ?, ?)
    `).bind(
      generateId('adt'),
      konteks.unitId,
      actorUserId.trim(),
      baris.id,
      JSON.stringify({
        session_id: baris.session_id,
        student_id: baris.student_id,
        sebelum: { status: baris.status, minutes_late: baris.minutes_late, note: baris.note },
        sesudah: { status: statusBaru, minutes_late: minutesBaru, note: noteBaru }
      }),
      konteks.organizationId
    )
    .run();

  return {
    updated: updated.success && updated.meta.changes === 1,
    record: {
      id: baris.id,
      session_id: baris.session_id,
      student_id: baris.student_id,
      status: statusBaru,
      minutes_late: minutesBaru,
      note: noteBaru
    }
  };
}

/**
 * Daftar absensi satu santri, dengan rentang tanggal opsional.
 *
 * Bila pemanggil adalah wali, data hanya dikembalikan bila ia wali aktif
 * dari santri tersebut (isGuardianOf). Bukan anak → kosong, bukan 404,
 * sehingga wali tidak bisa menebak keberadaan anak lain.
 *
 * @returns {Promise<{absensi: object[], limit: number, offset: number}>}
 */
  async listAttendanceByStudent({
  organizationId,
  studentId,
  actorUserId,
  from,
  to,
  limit,
  offset
} = {}) {
  if (typeof organizationId !== 'string' || organizationId.trim() === '') {
    throw new EducationError('Konteks organisasi wajib ada', 400);
  }
  if (typeof studentId !== 'string' || studentId.trim() === '') {
    throw new EducationError('Id santri wajib ada', 400);
  }
  if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
    throw new EducationError('Sesi pengguna wajib ada untuk membaca absensi', 400, 'ACTOR_REQUIRED');
  }

  const santri = await this.db
    .prepare(`
      SELECT id, unit_id FROM students WHERE id = ? AND organization_id = ? LIMIT 1
    `)
    .bind(studentId.trim(), organizationId.trim())
    .first();

  if (!santri) {
    return { absensi: [], limit: 0, offset: 0 };
  }

  // Gerbang akses. URUTAN PENTING: wali diperiksa lebih dulu.
  // `student_guardians` tidak menyimpan unit, dan wali sah tidak boleh
  // kehilangan akses ke anaknya sendiri hanya karena ia juga berperan
  // lain (mis. guru) — kalau peran dicek dulu, kasus itu jadi kosong.
  const waliDari = await this.isGuardianOf({
    userId: actorUserId.trim(),
    studentId: studentId.trim()
  });

  if (!waliDari) {
    // Bukan wali santri ini → hanya staf unit santri yang berhak.
    // Guru membaca lewat listAttendanceBySession/attendanceSummary;
    // peran lain, dan siapa pun di luar unit santri, tidak berhak.
    const aktor = await this.db
      .prepare(`
        SELECT r.code AS role_code
        FROM memberships m
        JOIN roles r ON r.id = m.role_id
        WHERE m.user_id = ? AND m.unit_id = ? AND m.status = 'ACTIVE'
        LIMIT 1
      `)
      .bind(actorUserId.trim(), santri.unit_id)
      .first();

    if (!aktor || !PERAN_STAF_UNIT.has(aktor.role_code)) {
      // Kosong, bukan 404: jangan bocorkan keberadaan santri lain.
      return { absensi: [], limit: 0, offset: 0 };
    }
  }

  const batas = jepitBatas({ limit, offset });

  let sql = `
    SELECT ar.id, ar.session_id, ar.status, ar.minutes_late, ar.note,
           ar.recorded_by_user_id, ar.created_at,
           s.held_on, s.subject, s.class_id, c.code AS class_code
    FROM attendance_records ar
    JOIN class_sessions s ON s.id = ar.session_id
    JOIN classes c ON c.id = s.class_id
    WHERE ar.student_id = ? AND ar.organization_id = ?
  `;
  const params = [studentId.trim(), organizationId.trim()];

  if (typeof from === 'string' && from.trim() !== '') {
    sql += ` AND s.held_on >= ?`;
    params.push(from.trim());
  }
  if (typeof to === 'string' && to.trim() !== '') {
    sql += ` AND s.held_on <= ?`;
    params.push(to.trim());
  }

  sql += ` ORDER BY s.held_on DESC, s.created_at DESC LIMIT ? OFFSET ?`;
  params.push(batas.limit, batas.offset);

  const rows = await this.db.prepare(sql).bind(...params).all();

  return {
    absensi: rows.results || [],
    limit: batas.limit,
    offset: batas.offset
  };
}

/**
 * Daftar semua absensi satu sesi.
 *
 * @returns {Promise<{session: object|null, absensi: object[]}>}
 */
  async listAttendanceBySession({
  organizationId,
  actorUserId,
  sessionId
 } = {}) {
  if (typeof organizationId !== 'string' || organizationId.trim() === '') {
   throw new EducationError('Konteks organisasi wajib ada', 400);
  }
  // Aktor WAJIB. Tanpa ini, penyaringan peran di bawah tidak punya dasar, dan
  // sesi mana pun di organisasi terbaca oleh siapa pun yang memegang satu izin
  // di unitnya — termasuk guru yang tidak mengampu kelas itu.
  if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
   throw new EducationError('Sesi pengguna wajib ada untuk membaca absensi', 400, 'ACTOR_REQUIRED');
  }
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
   throw new EducationError('Id sesi wajib ada', 400);
  }

    const session = await this.db
      .prepare(`
        SELECT s.id, s.organization_id, s.class_id, c.unit_id, c.code AS class_code,
               s.held_on, s.subject
        FROM class_sessions s
        JOIN classes c ON c.id = s.class_id
        WHERE s.id = ? AND s.organization_id = ?
        LIMIT 1
      `)
      .bind(sessionId.trim(), organizationId.trim())
      .first();

    if (!session) {
      return { session: null, absensi: [] };
    }

    // Penyaringan peran — SEBELUM satu baris absensi dibaca.
    //
    // Tanpa ini, setiap pemegang izin di unit yang sama membaca absensi kelas
    // mana pun: guru A melihat absensi kelas yang diampu guru B. Absensi anak
    // adalah data sensitif, jadi penolakan di sini menghasilkan DAFTAR KOSONG,
    // bukan 403: rute di atasnya yang memutuskan status, dan di sana pun
    // `unit_id` diperiksa supaya sesi unit lain berhenti sebagai 404.
    const aktor = await this.db
      .prepare(`
        SELECT r.code AS role_code
        FROM memberships m
        JOIN roles r ON r.id = m.role_id
        JOIN classes c ON c.unit_id = m.unit_id
        WHERE c.id = ? AND c.organization_id = ?
          AND m.user_id = ? AND m.status = 'ACTIVE'
        LIMIT 1
      `)
      .bind(session.class_id, session.organization_id, actorUserId.trim())
      .first();

    // Tidak ada anggota aktif di unit kelas ini → tidak berhak.
    if (!aktor) {
      return { session: null, absensi: [] };
    }

    const roleCode = aktor.role_code;

    // Wali TIDAK membaca absensi per sesi: satu sesi memuat SELURUH santri
    // kelas. Jalurnya `listAttendanceByStudent`, yang menyaring ke anaknya.
    if (roleCode === 'WALI') {
      return { session: null, absensi: [] };
    }

    // Staf unit: cakupan penuh, sama seperti `bolehAbsenKelas`.
    if (!PERAN_STAF_UNIT.has(roleCode)) {
      // Guru: hanya kelas yang benar-benar diampu (is_active = 1).
      if (roleCode === 'GURU_USTAZ') {
        const pengampu = await this.db
          .prepare(`
            SELECT ct.id
            FROM class_teachers ct
            WHERE ct.teacher_user_id = ? AND ct.class_id = ? AND ct.is_active = 1
            LIMIT 1
          `)
          .bind(actorUserId.trim(), session.class_id)
          .first();

        if (!pengampu) {
          return { session: null, absensi: [] };
        }
      } else {
        // Peran lain di unit ini tidak berhak membaca absensi.
        return { session: null, absensi: [] };
      }
    }

    const rows = await this.db
      .prepare(`
        SELECT ar.id, ar.student_id, st.registration_no, st.full_name,
               ar.status, ar.minutes_late, ar.note, ar.recorded_by_user_id,
               ar.created_at
        FROM attendance_records ar
        JOIN students st ON st.id = ar.student_id
        WHERE ar.session_id = ? AND ar.organization_id = ?
        ORDER BY st.registration_no ASC, st.id ASC
      `)
      .bind(sessionId.trim(), session.organization_id)
      .all();

    return {
      session,
      absensi: rows.results || []
    };
  }

/**
 * Rekap absensi per status untuk satu kelas dalam rentang tanggal.
 *
 * @returns {Promise<{summary: {HADIR: number, SAKIT: number, IZIN: number,
 *   ALPA: number, TERLAMBAT: number}, total: number}>}
 */
  async attendanceSummary({
    organizationId,
    unitId,
    actorUserId,
    classId,
    from,
    to
  } = {}) {
    const konteks = pastikanKonteks({ organizationId, unitId });

    // Aktor WAJIB: rekap satu kelas adalah ringkasan kehadiran SELURUH santri
    // kelas itu. Tanpa pemeriksaan aktor di sini, setiap guru di unit membaca
    // rekap kelas yang bukan diampunya.
    if (typeof actorUserId !== 'string' || actorUserId.trim() === '') {
      throw new EducationError('Sesi pengguna wajib ada untuk membaca rekap absensi', 400, 'ACTOR_REQUIRED');
    }

    if (typeof classId !== 'string' || classId.trim() === '') {
      throw new EducationError('Id kelas wajib ada untuk rekap absensi', 400);
    }

    const kelas = await this.db
      .prepare(`SELECT id FROM classes WHERE id = ? AND unit_id = ? AND organization_id = ? LIMIT 1`)
      .bind(classId, konteks.unitId, konteks.organizationId)
      .first();

    if (!kelas) {
      throw new EducationError('Kelas tidak ditemukan di unit ini', 404, 'CLASS_NOT_FOUND_IN_UNIT');
    }

    // Cakupan rekap = cakupan mengisi absensi. Memakai `bolehAbsenKelas` yang
    // SAMA dengan jalur tulis (bukan salinan logikanya) menjamin ketiganya
    // tidak bisa menyimpang: staf unit boleh, GURU_USTAZ hanya kelas yang
    // diampu (class_teachers aktif), WALI dan peran lain tidak boleh.
    // `subject: null` = cakupan tingkat kelas, karena rekap tidak per mapel.
    const izin = await this.bolehAbsenKelas({
      organizationId: konteks.organizationId,
      actorUserId: actorUserId.trim(),
      classId: String(classId).trim(),
      subject: null
    });

    if (!izin.boleh) {
      // Kosong dan nol, bukan 403: pola yang sama dengan listAttendanceByStudent
      // dan listAttendanceBySession — jangan membocorkan bahwa kelas itu ada
      // beserta angka kehadirannya lewat bentuk respons.
      return { summary: { HADIR: 0, SAKIT: 0, IZIN: 0, ALPA: 0, TERLAMBAT: 0 }, total: 0 };
    }

    // attendance_records tidak punya class_id → filter lewat session.
    let sql = `
      SELECT ar.status AS status, COUNT(*) AS jumlah
      FROM attendance_records ar
      JOIN class_sessions s ON s.id = ar.session_id
      WHERE s.class_id = ? AND ar.organization_id = ?
    `;
    const params = [classId, konteks.organizationId];

    if (typeof from === 'string' && from.trim() !== '') {
      sql += ` AND s.held_on >= ?`;
      params.push(from.trim());
    }
    if (typeof to === 'string' && to.trim() !== '') {
      sql += ` AND s.held_on <= ?`;
      params.push(to.trim());
    }

    sql += ` GROUP BY ar.status`;

    const rows = await this.db.prepare(sql).bind(...params).all();

    const rekap = { HADIR: 0, SAKIT: 0, IZIN: 0, ALPA: 0, TERLAMBAT: 0 };
    let total = 0;
    for (const row of rows.results || []) {
      if (Object.prototype.hasOwnProperty.call(rekap, row.status)) {
        rekap[row.status] = row.jumlah;
      }
      total += row.jumlah;
    }

    return { summary: rekap, total };
  }
}

/** Nilai sah kolom `students.status` (0030). */
const STATUS_SANTRI_SAH = ['ACTIVE', 'GRADUATED', 'TRANSFERRED', 'INACTIVE'];

/**
 * Baris santri menurut id, LINTAS organisasi.
 *
 * Sengaja tidak menyaring `organization_id`: pemanggilnya justru perlu tahu
 * baris itu milik organisasi mana untuk memutuskan 200 atau 409. Yang disaring
 * adalah apa yang KELUAR — `ringkasSantri()` hanya memilih kolom daftar.
 */
async function bacaSantriById(db, studentId) {
  return await db
    .prepare(
      `SELECT id, organization_id, unit_id, registration_no, full_name, nickname, gender, status
       FROM students
       WHERE id = ?
       LIMIT 1`
    )
    .bind(studentId)
    .first();
}

/** Kolom yang sama dengan daftar santri: tanpa `notes` dan tanpa data wali. */
function ringkasSantri(row) {
  return {
    id: row.id,
    registration_no: row.registration_no,
    full_name: row.full_name,
    nickname: row.nickname,
    gender: row.gender,
    status: row.status
  };
}
