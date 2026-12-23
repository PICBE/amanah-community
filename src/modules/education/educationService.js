/**
 * Pendidikan — BACA SAJA: daftar santri dan daftar kelas.
 *
 * Berkas ini sengaja tidak memuat satu pun fungsi tulis. Modul pendidikan
 * (migrasi 0030/0038) punya banyak aturan riwayat — pindah kelas menutup baris
 * lama alih-alih menimpanya, penghapusan induk ditahan RESTRICT — dan aturan
 * itu belum punya jalur tulis yang disetujui. Menambahkan fungsi tulis di sini
 * sebelum aturannya dibahas akan membuat pintu belakang bagi skema yang sedang
 * dijaga tes regresi.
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
}
