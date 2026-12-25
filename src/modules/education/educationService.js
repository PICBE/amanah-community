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
