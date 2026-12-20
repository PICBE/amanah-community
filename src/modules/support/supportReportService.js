import { generateId } from '../../core/crypto.js';

/**
 * Bantuan & Masukan — laporan pengguna dan panel «Laporan Pengguna».
 *
 * Batas yang dikunci di kelas ini (bukan di rute HTTP), supaya setiap pemanggil
 * baru tidak bisa melewatinya:
 *
 *  1. Laporan MILIK SATU AKUN. `getMine()` selalu menyaring `user_id`, jadi
 *     pemegang ID laporan milik orang lain mendapat 404 (bukan 403: tidak
 *     membocorkan bahwa laporan itu ada).
 *  2. Panel developer butuh izin `platform:reports` yang diperiksa di server.
 *     Staf platform tanpa izin itu tidak bisa membaca apa pun.
 *  3. Catatan internal (`visibility = 'INTERNAL'`) TIDAK PERNAH ikut di jalur
 *     pengguna. Filter itu ada di SQL setiap query milik pelapor, bukan di
 *     tampilan frontend.
 *  4. Idempoten: `client_key` unik per akun, sehingga tekan «Coba lagi»
 *     mengembalikan laporan yang sama alih-alih membuat tiket kedua.
 *  5. Isi laporan adalah TEKS BIASA. Tidak ada HTML yang disimpan ulang,
 *     dieksekusi, atau dirender sebagai markup; klien meng-escape saat tampil.
 *  6. Tidak ada lampiran: unggahan gambar ditunda sampai aturan privasi dan
 *     penyimpanannya disetujui (lihat docs/BANTUAN-DAN-LAPORAN.md).
 */

/** Jenis laporan yang diterima. Kode kanonis, tidak diterjemahkan. */
export const REPORT_KINDS = ['MASALAH', 'SARAN', 'LAINNYA'];

/** Status laporan. `DITERIMA` adalah status awal setiap laporan baru. */
export const REPORT_STATUSES = ['DITERIMA', 'DIPERIKSA', 'PERLU_INFO', 'SELESAI', 'DITUTUP'];

/**
 * Perpindahan status yang dibolehkan.
 *
 * Aturan yang dipilih:
 *  - `SELESAI`/`DITUTUP` adalah akhir; laporan yang perlu dibuka lagi tidak
 *    dibuat menjadi status baru, cukup developer mengirim balasan.
 *  - `PERLU_INFO` bisa balik ke `DIPERIKSA` setelah pelapor menjawab.
 *  - Tidak ada perpindahan ke `DITERIMA`: itu hanya status awal (mencegah
 *    «menyembunyikan» laporan yang sudah ditangani dengan mengembalikannya ke
 *    antrean baru).
 */
export const STATUS_TRANSITIONS = {
  DITERIMA: ['DIPERIKSA', 'PERLU_INFO', 'SELESAI', 'DITUTUP'],
  DIPERIKSA: ['PERLU_INFO', 'SELESAI', 'DITUTUP'],
  PERLU_INFO: ['DIPERIKSA', 'SELESAI', 'DITUTUP'],
  SELESAI: [],
  DITUTUP: []
};

/** Status yang dianggap «belum ditangani» untuk indikator jumlah laporan baru. */
export const NEW_STATUSES = ['DITERIMA'];

/** Kode izin wajib untuk panel laporan pengguna. */
export const REPORTS_PERMISSION = 'platform:reports';

/**
 * Peran platform yang boleh menangani laporan BILA perannya juga memegang
 * `platform:reports` di tabel role_permissions. Keduanya wajib: peran sah +
 * izin sah. Mencabut izin cukup dengan DELETE di role_permissions.
 */
const REPORT_STAFF_ROLES = {
  PLATFORM_OWNER: 'role_platform_owner',
  PLATFORM_SUPPORT: 'role_platform_support'
};

/* --------------------------------------------------------------- batas input */

export const KIND_MAX = 20;
export const BODY_MIN = 10;
export const BODY_MAX = 4000;
export const EXPECTED_MAX = 2000;
export const REPLY_MAX = 2000;
export const PAGE_MAX = 50;
export const PAGE_DEFAULT = 20;
export const EMAIL_MAX = 254;

/**
 * Batas kiriman per jam per akun. Sengaja rendah: laporan dukungan adalah jalur
 * manusia, bukan API. Tidak ada tiket otomatis dari error peramban, jadi angka
 * ini hanya bisa tercapai oleh kiriman sungguhan.
 */
export const REPORT_RATE_LIMIT_PER_HOUR = 10;

/** Metadata teknis yang diizinkan, dengan batas panjangnya. */
export const TECH_FIELDS = {
  appVersion: 40,
  page: 200,
  lang: 10,
  eventId: 60
};

/**
 * Berapa kali penyimpanan laporan boleh diulang saat nomornya bertabrakan.
 *
 * Nomor diambil dari nomor terbesar tahun ini lalu naik satu, jadi tabrakan
 * hanya mungkin terjadi bila dua kiriman mengambil nomor pada saat yang sama.
 * Batas ini SENGAJA kecil dan tegas: 5 percobaan, tidak ada pengulangan tanpa
 * akhir. Bila semua percobaan habis, pelapor menerima 409 dengan pesan jujur
 * («sedang ramai, coba lagi»), bukan 500 «kesalahan tak terduga».
 */
export const REPORT_NO_ATTEMPTS = 5;

const ALLOWED_LANGS = ['id', 'en', 'ar', 'zh-Hans'];

/* ------------------------------------------------------------------ bantuan */

/** Galat dengan status HTTP, ditangkap penangan galat Worker. */
function fail(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Buang karakter kendali, rapikan baris, dan potong pada batas panjang. */
function bersihkanTeks(value, maks) {
  if (value === null || value === undefined) return '';
  const teks = String(value)
    .replace(/\r\n?/g, '\n')
    // Karakter kendali selain baris baru dan tab dibuang: tidak ada gunanya di
    // laporan dan bisa mengacaukan tampilan terminal/log.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  return teks.slice(0, maks);
}

/* ------------------------------------------------------- kontak pelapor */

/**
 * Nomor telepon E.164, format internasional.
 *
 *   `+` diikuti 7–15 digit, tanpa spasi/tanda hubung.
 *   Contoh sah: +6281234567890, +60123456789, +966501234567
 *   Ditolak:   081234567890 (tanpa kode negara), +62 812 3456 7890 (berspasi
 *              sebelum dinormalkan), +0123456 (kode negara tidak diawali 0).
 *
 * Yang SENGAJA tidak dilakukan: menebak kode negara dari nomor lokal. `0812...`
 * bisa berarti Indonesia, tetapi juga nomor lain di negara lain; mengubahnya
 * otomatis berarti mengarang data kontak yang tidak pernah diketik pelapor.
 * Klien yang ingin menolong boleh menyarankan awalan, tetapi keputusan tetap
 * pada pelapor — server hanya menerima atau menolak.
 */
export const E164_RE = /^\+[1-9]\d{6,14}$/;

/**
 * Normalkan nomor telepon ke E.164, atau null bila kosong.
 * Spasi, tanda hubung, titik, dan kurung dibuang (manusia menulis nomor dengan
 * pemisah); `00` di awal diubah menjadi `+` karena itu bentuk internasional
 * lain yang sama artinya. Selain itu TIDAK ada perubahan lain.
 *
 * @throws galat 400 bila nomor ada tetapi bukan E.164 yang sah.
 */
export function normalizePhoneE164(raw) {
  if (raw === null || raw === undefined) return null;
  const asli = String(raw).trim();
  if (!asli) return null;

  // `00` di awal adalah bentuk lain dari `+` (mis. 0062... -> +62...).
  let kandidat = asli.startsWith('00') ? `+${asli.slice(2)}` : asli;
  // Buang pemisah yang biasa diketik orang, bukan digit.
  kandidat = kandidat.replace(/[\s\-.()]/g, '');

  if (!E164_RE.test(kandidat)) {
    throw fail(
      'Nomor telepon harus memakai format internasional dengan kode negara, ' +
        'contoh: +62 812 3456 7890. Nomor lokal seperti 0812… belum menyebut negaranya.'
    );
  }
  return kandidat;
}

/**
 * Email kontak pelapor. OPSIONAL; bila diisi hanya dirapikan (huruf kecil) dan
 * diperiksa bentuknya secara longgar — sengaja tidak ada validasi RFC penuh,
 * karena tujuan kolom ini adalah «bisa dibalas», bukan menjadi gerbang keras
 * bagi pelapor yang sedang kesulitan.
 */
export function normalizeContactEmail(raw) {
  if (raw === null || raw === undefined) return null;
  const teks = String(raw).trim();
  if (!teks) return null;
  if (teks.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(teks)) {
    throw fail('Format email tidak valid, contoh: nama@contoh.com');
  }
  return teks;
}

/**
 * Tautan WhatsApp dari nomor E.164 (tanpa tanda `+`).
 * `null` bila laporannya tidak punya nomor yang sah — jadi panel staf tidak
 * pernah menampilkan tombol yang tautannya salah.
 */
export function whatsappLink(phone) {
  if (!phone || !E164_RE.test(String(phone).trim())) return null;
  return `https://wa.me/${String(phone).trim().slice(1)}`;
}

/**
 * Kode halaman tanpa query dan hash.
 * `/settings?tab=1#x` -> `/settings`. Tidak menyimpan parameter apa pun, karena
 * query bisa memuat ID, token reset, atau isi pencarian.
 */
export function cleanPagePath(raw) {
  if (typeof raw !== 'string') return null;
  const tanpaFragmen = raw.split('#')[0].split('?')[0].trim();
  if (!tanpaFragmen) return null;
  const jalur = tanpaFragmen.startsWith('/') ? tanpaFragmen : `/${tanpaFragmen}`;
  // eslint-disable-next-line no-control-regex
  const aman = jalur.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, TECH_FIELDS.page);
  return aman || null;
}

/**
 * Saring metadata teknis dari klien menjadi bentuk yang diketahui saja.
 *
 * Yang MASUK hanya: versi aplikasi, kode halaman (tanpa query/hash), bahasa,
 * status online/offline, dan ID kejadian. Selain itu DIBUANG tanpa diberi tahu
 * klien — jadi bila suatu saat frontend keliru mengirim token atau isi form,
 * nilainya tidak pernah tersimpan.
 */
export function sanitizeTechContext(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};

  if (typeof raw.appVersion === 'string') {
    const v = raw.appVersion.trim().slice(0, TECH_FIELDS.appVersion);
    if (/^[A-Za-z0-9._+-]+$/.test(v)) out.appVersion = v;
  }

  const page = cleanPagePath(raw.page);
  if (page) out.page = page;

  if (typeof raw.lang === 'string' && ALLOWED_LANGS.includes(raw.lang)) {
    out.lang = raw.lang;
  }

  if (typeof raw.online === 'boolean') out.online = raw.online;

  if (typeof raw.eventId === 'string') {
    const id = raw.eventId.trim().slice(0, TECH_FIELDS.eventId);
    if (/^[A-Za-z0-9_-]{4,60}$/.test(id)) out.eventId = id;
  }

  return Object.keys(out).length ? out : null;
}

/** Bulatkan parameter paginasi ke rentang yang aman. */
export function normalizePaging({ page, perPage } = {}) {
  const halaman = Math.max(1, Math.min(10000, Number.parseInt(page, 10) || 1));
  const per = Math.max(1, Math.min(PAGE_MAX, Number.parseInt(perPage, 10) || PAGE_DEFAULT));
  return { page: halaman, perPage: per, offset: (halaman - 1) * per };
}

/* ------------------------------------------------------------------ layanan */

export class SupportReportService {
  constructor(db, options = {}) {
    this.db = db;
    this.env = options.env || {};
    this.rateLimitPerHour = options.rateLimitPerHour || REPORT_RATE_LIMIT_PER_HOUR;
    this.now = options.now || (() => new Date());
  }

  /* ------------------------------------------------------- izin developer */

  /** Staf platform (peran apa pun) atau null. */
  getStaff(userId) {
    if (!userId) return null;
    return (
      this.db
        .prepare('SELECT user_id, role_code FROM platform_staff WHERE user_id = ?')
        .bind(userId)
        .first() || null
    );
  }

  /**
   * Apakah akun ini boleh membuka panel laporan pengguna?
   * Syarat: (a) staf platform dengan peran yang dikenal kelas ini, dan
   * (b) peran tersebut memegang izin `platform:reports`.
   * Memegang `platform:notify` atau `platform:maintenance` TIDAK cukup.
   */
  hasReportsPermission(userId) {
    if (!userId) return false;
    const staff = this.getStaff(userId);
    if (!staff) return false;
    const roleId = REPORT_STAFF_ROLES[staff.role_code];
    if (!roleId) return false;

    return Boolean(
      this.db
        .prepare(
          `SELECT 1 AS ok
           FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id
           WHERE rp.role_id = ? AND p.code = ?
           LIMIT 1`
        )
        .bind(roleId, REPORTS_PERMISSION)
        .first()
    );
  }

  /** Lempar 403 bila izin tidak ada. Dipakai setiap endpoint panel laporan. */
  assertReports(userId) {
    const staff = this.getStaff(userId);
    if (!staff) {
      throw fail('Hanya developer/pengelola platform yang dapat membuka laporan pengguna', 403);
    }
    if (!REPORT_STAFF_ROLES[staff.role_code]) {
      throw fail('Peran platform Anda tidak berwenang membuka laporan pengguna', 403);
    }
    if (!this.hasReportsPermission(userId)) {
      throw fail(`Izin "${REPORTS_PERMISSION}" tidak dimiliki akun ini`, 403);
    }
    return staff;
  }

  /* ---------------------------------------------------- bagian pelapor */

  /**
   * Kirim laporan baru.
   *
   * @returns {Promise<{report: object, duplicate: boolean}>} `duplicate: true`
   *          berarti laporan dengan `client_key` yang sama sudah ada dan yang
   *          dikembalikan adalah laporan LAMA (tidak ada tiket baru).
   */
  async create(userId, input = {}) {
    if (!userId) throw fail('Unauthorized', 401);

    const kind = String(input.kind || '').trim().toUpperCase();
    if (!REPORT_KINDS.includes(kind)) {
      throw fail('Jenis laporan tidak dikenal');
    }

    const body = bersihkanTeks(input.body, BODY_MAX);
    if (body.length < BODY_MIN) {
      throw fail(`Deskripsi wajib diisi (minimal ${BODY_MIN} karakter)`);
    }

    const expected = bersihkanTeks(input.expected, EXPECTED_MAX) || null;

    // Kontak pelapor: keduanya OPSIONAL. Divalidasi di sini (bukan di rute),
    // jadi setiap pemanggil baru ikut aturan yang sama. Nomor lokal tanpa kode
    // negara ditolak dengan pesan yang menyebut contohnya, bukan dikonversi
    // diam-diam.
    const contactPhone = normalizePhoneE164(input.contactPhone);
    const contactEmail = normalizeContactEmail(input.contactEmail);

    // Idempotensi: kunci dari klien (UUID). Tidak wajib, tetapi bila dikirim
    // harus berformat aman dan dianggap unik per akun.
    let clientKey = null;
    if (input.clientKey !== null && input.clientKey !== undefined && input.clientKey !== '') {
      const kunci = String(input.clientKey).trim();
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(kunci)) {
        throw fail('Kunci idempotensi tidak valid');
      }
      clientKey = kunci;
      const lama = this.db
        .prepare('SELECT * FROM support_reports WHERE user_id = ? AND client_key = ?')
        .bind(userId, clientKey)
        .first();
      if (lama) return { report: this.toPublic(lama), duplicate: true };
    }

    this.assertRateLimit(userId);

    const tech = sanitizeTechContext(input.techContext);

    const id = generateId('rpt');
    // Nomor tampilan: AC-<tahun>-<urut 4 digit>.
    //
    // Urutan dihitung GLOBAL per tahun, bukan per akun: `report_no` UNIQUE di
    // seluruh tabel. Dengan hitungan per akun, akun kedua di database yang sama
    // selalu meminta AC-<tahun>-0001 yang sudah dipakai akun pertama, lima
    // percobaan bertabrakan semua, dan setiap kiriman berakhir 500. Nomor
    // diambil dari nomor terbesar tahun ini, lalu naik bila masih bentrok
    // (dua kiriman bersamaan).
    const awalanTahun = `AC-${this.now().getUTCFullYear()}-`;
    const terakhir = this.db
      .prepare(
        `SELECT report_no FROM support_reports
         WHERE report_no LIKE ?
         ORDER BY report_no DESC
         LIMIT 1`
      )
      .bind(`${awalanTahun}%`)
      .first();
    const urutBerikut = terakhir
      ? Number(String(terakhir.report_no).slice(awalanTahun.length)) + 1
      : 1;

    for (let percobaan = 0; percobaan < REPORT_NO_ATTEMPTS; percobaan += 1) {
      const nomor = this.nextReportNo(urutBerikut + percobaan);
      try {
        this.db
          .prepare(
            `INSERT INTO support_reports
               (id, user_id, kind, body, expected, tech_context, client_key, status, report_no,
                contact_email, contact_phone)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'DITERIMA', ?, ?, ?)`
          )
          .bind(
            id,
            userId,
            kind,
            body,
            expected,
            tech ? JSON.stringify(tech) : null,
            clientKey,
            nomor,
            contactEmail,
            contactPhone
          )
          .run();
        this.recordAudit({ reportId: id, actorId: userId, action: 'CREATED', toStatus: 'DITERIMA' });
        const row = this.db.prepare('SELECT * FROM support_reports WHERE id = ?').bind(id).first();
        return { report: this.toPublic(row), duplicate: false };
      } catch (err) {
        // Kunci idempotensi balapan: kiriman paralel dengan kunci sama.
        if (/UNIQUE constraint failed: support_reports\.user_id, support_reports\.client_key/i.test(err.message || '')) {
          const lama = this.db
            .prepare('SELECT * FROM support_reports WHERE user_id = ? AND client_key = ?')
            .bind(userId, clientKey)
            .first();
          if (lama) return { report: this.toPublic(lama), duplicate: true };
        }
        // Nomor bentrok: coba nomor berikutnya.
        if (!/UNIQUE constraint failed: support_reports\.report_no/i.test(err.message || '')) throw err;
      }
    }

    // Semua percobaan habis: nomor terus bertabrakan karena banyak kiriman
    // masuk pada detik yang sama. Ini bukan kerusakan server, jadi jangan
    // beri 500: 409 dengan pesan yang bisa ditindaklanjuti pelapor. Laporan
    // yang sudah sempat masuk tidak hilang; ia tetap di «Laporan saya».
    throw fail(
      'Laporan sedang ramai dikirim bersamaan sehingga nomornya bentrok. ' +
        'Isian Anda aman — tekan Kirim Lagi sebentar lagi.',
      409
    );
  }

  /** Nomor laporan `AC-YYYY-NNNN` yang enak disebut pelapor. */
  nextReportNo(urut) {
    const tahun = this.now().getUTCFullYear();
    return `AC-${tahun}-${String(Math.max(1, urut)).padStart(4, '0')}`;
  }

  /** Batas kiriman per jam per akun (bukan per IP: IP dipakai bersama di kantor). */
  assertRateLimit(userId) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM support_reports
         WHERE user_id = ? AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')`
      )
      .bind(userId)
      .first();
    if (Number(row?.n || 0) >= this.rateLimitPerHour) {
      throw fail(
        `Batas kiriman tercapai: maksimal ${this.rateLimitPerHour} laporan per jam. ` +
          'Simpan isian Anda dan coba lagi nanti.',
        429
      );
    }
  }

  /**
   * Daftar laporan MILIK satu akun.
   * Balasan yang dikirim hanya yang `PUBLIK`; catatan internal tidak pernah
   * melewati query ini.
   */
  listMine(userId, paging = {}) {
    if (!userId) throw fail('Unauthorized', 401);
    const { page, perPage, offset } = normalizePaging(paging);

    const totalRow = this.db
      .prepare('SELECT COUNT(*) AS n FROM support_reports WHERE user_id = ?')
      .bind(userId)
      .first();

    const rows = this.db
      .prepare(
        `SELECT * FROM support_reports
         WHERE user_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`
      )
      .bind(userId, perPage, offset)
      .all().results;

    return {
      items: rows.map((row) => this.toPublic(row)),
      page,
      perPage,
      total: Number(totalRow?.n || 0)
    };
  }

  /** Satu laporan milik pengguna; 404 bila bukan miliknya (tidak bocorkan keberadaan). */
  getMine(userId, reportId) {
    if (!userId) throw fail('Unauthorized', 401);
    const row = this.db
      .prepare('SELECT * FROM support_reports WHERE id = ? AND user_id = ?')
      .bind(String(reportId || ''), userId)
      .first();
    if (!row) throw fail('Laporan tidak ditemukan', 404);
    return this.toPublic(row);
  }

  /**
   * Balasan publik sebuah laporan. Fungsi ini SATU-SATUNYA sumber balasan untuk
   * jalur pengguna, dan selalu menyaring `visibility = 'PUBLIK'`.
   */
  publicReplies(reportId) {
    const rows = this.db
      .prepare(
        `SELECT id, body, created_at FROM support_report_replies
         WHERE report_id = ? AND visibility = 'PUBLIK'
         ORDER BY created_at ASC, id ASC`
      )
      .bind(reportId)
      .all().results;
    return rows.map((r) => ({ id: r.id, body: r.body, createdAt: r.created_at }));
  }

  /** Bentuk JSON yang aman untuk pelapor (tanpa catatan internal, tanpa user_id). */
  toPublic(row) {
    if (!row) return null;
    let tech = null;
    if (row.tech_context) {
      try {
        // Disaring lagi saat dibaca: database lama atau baris yang disisipkan
        // manual tetap tidak bisa menyelundupkan kolom di luar daftar izin.
        tech = sanitizeTechContext(JSON.parse(row.tech_context));
      } catch {
        tech = null;
      }
    }
    return {
      id: row.id,
      reportNo: row.report_no,
      kind: row.kind,
      body: row.body,
      expected: row.expected || null,
      techContext: tech,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      replies: this.publicReplies(row.id)
    };
  }

  /* ---------------------------------------------------- panel developer */

  /** Daftar laporan untuk developer, dengan filter dan paginasi. */
  listForStaff(filters = {}) {
    const { page, perPage, offset } = normalizePaging(filters);
    const where = [];
    const params = [];

    const status = String(filters.status || '').trim().toUpperCase();
    if (status) {
      if (!REPORT_STATUSES.includes(status)) throw fail('Status laporan tidak dikenal');
      where.push('r.status = ?');
      params.push(status);
    }

    const kind = String(filters.kind || '').trim().toUpperCase();
    if (kind) {
      if (!REPORT_KINDS.includes(kind)) throw fail('Jenis laporan tidak dikenal');
      where.push('r.kind = ?');
      params.push(kind);
    }

    const klausa = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS n FROM support_reports r ${klausa}`)
      .bind(...params)
      .first();

    const rows = this.db
      .prepare(
        `SELECT r.id, r.report_no, r.kind, r.status, r.created_at, r.updated_at,
                (SELECT COUNT(*) FROM support_report_replies p
                  WHERE p.report_id = r.id AND p.visibility = 'PUBLIK') AS reply_count,
                (SELECT COUNT(*) FROM support_report_replies i
                  WHERE i.report_id = r.id AND i.visibility = 'INTERNAL') AS internal_count
         FROM support_reports r
         ${klausa}
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT ? OFFSET ?`
      )
      .bind(...params, perPage, offset)
      .all().results;

    return {
      items: rows.map((r) => ({
        id: r.id,
        reportNo: r.report_no,
        kind: r.kind,
        status: r.status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        replyCount: Number(r.reply_count || 0),
        internalNoteCount: Number(r.internal_count || 0)
      })),
      page,
      perPage,
      total: Number(totalRow?.n || 0),
      newCount: this.newCount()
    };
  }

  /** Indikator jumlah laporan baru (belum ditangani). */
  newCount() {
    const placeholders = NEW_STATUSES.map(() => '?').join(', ');
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM support_reports WHERE status IN (${placeholders})`)
      .bind(...NEW_STATUSES)
      .first();
    return Number(row?.n || 0);
  }

  /** Ringkasan untuk tab panel developer (dipanggil sekali saat panel dibuka). */
  summary() {
    const perStatus = {};
    for (const s of REPORT_STATUSES) perStatus[s] = 0;
    const rows = this.db
      .prepare('SELECT status, COUNT(*) AS n FROM support_reports GROUP BY status')
      .all().results;
    for (const r of rows) {
      if (r.status in perStatus) perStatus[r.status] = Number(r.n || 0);
    }
    return { perStatus, newCount: this.newCount(), permission: REPORTS_PERMISSION };
  }

  /**
   * Detail satu laporan untuk developer: isi lengkap, SEMUA balasan (termasuk
   * catatan internal — ini satu-satunya jalur yang boleh melihatnya), dan
   * jejak tindakan.
   *
   * Identitas pelapor disertakan karena developer perlu membalas/menindaklanjuti;
   * yang TIDAK disertakan: token sesi, hash password, langganan push, atau data
   * organisasi mana pun.
   */
  getForStaff(reportId) {
    const row = this.db
      .prepare('SELECT * FROM support_reports WHERE id = ?')
      .bind(String(reportId || ''))
      .first();
    if (!row) throw fail('Laporan tidak ditemukan', 404);

    const pelapor = this.db
      .prepare('SELECT id, email, full_name FROM users WHERE id = ?')
      .bind(row.user_id)
      .first();

    const balasan = this.db
      .prepare(
        `SELECT id, visibility, body, author_id, created_at
         FROM support_report_replies
         WHERE report_id = ?
         ORDER BY created_at ASC, id ASC`
      )
      .bind(row.id)
      .all().results;

    const jejak = this.db
      .prepare(
        `SELECT action, from_status, to_status, actor_id, created_at
         FROM support_report_audit
         WHERE report_id = ?
         ORDER BY created_at ASC, id ASC`
      )
      .bind(row.id)
      .all().results;

    let tech = null;
    if (row.tech_context) {
      try {
        tech = sanitizeTechContext(JSON.parse(row.tech_context));
      } catch {
        tech = null;
      }
    }

    return {
      report: {
        id: row.id,
        reportNo: row.report_no,
        kind: row.kind,
        body: row.body,
        expected: row.expected || null,
        techContext: tech,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        firstReplyAt: row.first_reply_at || null,
        closedAt: row.closed_at || null,
        reporter: pelapor
          ? { email: pelapor.email || null, fullName: pelapor.full_name || null }
          : null,
        // Kontak yang diketik pelapor sendiri untuk dihubungi. Hanya jalur staf
        // ini yang membacanya; toPublic() tidak pernah memilih kedua kolom.
        contact: {
          email: row.contact_email || null,
          phone: row.contact_phone || null,
          whatsappUrl: whatsappLink(row.contact_phone)
        }
      },
      replies: balasan.map((r) => ({
        id: r.id,
        visibility: r.visibility,
        body: r.body,
        authorId: r.author_id || null,
        createdAt: r.created_at
      })),
      audit: jejak.map((a) => ({
        action: a.action,
        fromStatus: a.from_status || null,
        toStatus: a.to_status || null,
        actorId: a.actor_id || null,
        createdAt: a.created_at
      })),
      allowedNextStatuses: STATUS_TRANSITIONS[row.status] || []
    };
  }

  /**
   * Ubah status laporan.
   * Perpindahan yang tidak ada di STATUS_TRANSITIONS ditolak (400) supaya
   * laporan yang sudah selesai tidak bisa «dibuka ulang» diam-diam.
   */
  changeStatus(reportId, status, actorId) {
    const baru = String(status || '').trim().toUpperCase();
    if (!REPORT_STATUSES.includes(baru)) throw fail('Status laporan tidak dikenal');

    const row = this.db
      .prepare('SELECT id, status FROM support_reports WHERE id = ?')
      .bind(String(reportId || ''))
      .first();
    if (!row) throw fail('Laporan tidak ditemukan', 404);

    const boleh = STATUS_TRANSITIONS[row.status] || [];
    if (!boleh.includes(baru)) {
      throw fail(`Status tidak dapat diubah dari ${row.status} ke ${baru}`);
    }

    const tutup = baru === 'SELESAI' || baru === 'DITUTUP' ? 1 : 0;
    this.db
      .prepare(
        `UPDATE support_reports
            SET status = ?,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                closed_at = CASE WHEN ? = 1 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END
          WHERE id = ?`
      )
      .bind(baru, tutup, row.id)
      .run();

    this.recordAudit({
      reportId: row.id,
      actorId,
      action: 'STATUS_CHANGED',
      fromStatus: row.status,
      toStatus: baru
    });

    return this.getForStaff(row.id);
  }

  /**
   * Tambah balasan publik atau catatan internal.
   * `visibility` default PUBLIK; nilai lain harus INTERNAL — dan INTERNAL hanya
   * bisa dibuat lewat jalur staf ini, tidak ada endpoint pengguna yang
   * menerimanya.
   */
  addReply(reportId, body, visibility, actorId) {
    const teks = bersihkanTeks(body, REPLY_MAX);
    if (teks.length < 2) throw fail('Balasan tidak boleh kosong');

    const vis = String(visibility || 'PUBLIK').trim().toUpperCase();
    if (vis !== 'PUBLIK' && vis !== 'INTERNAL') throw fail('Jenis balasan tidak dikenal');

    const row = this.db
      .prepare('SELECT id, status FROM support_reports WHERE id = ?')
      .bind(String(reportId || ''))
      .first();
    if (!row) throw fail('Laporan tidak ditemukan', 404);

    const id = generateId('rpl');
    this.db
      .prepare(
        `INSERT INTO support_report_replies (id, report_id, author_id, visibility, body)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(id, row.id, actorId || null, vis, teks)
      .run();

    // Balasan publik pertama menandai laporan sudah dijawab; catatan internal
    // TIDAK menghitung (pelapor belum menerima apa pun).
    if (vis === 'PUBLIK') {
      this.db
        .prepare(
          `UPDATE support_reports
              SET first_reply_at = COALESCE(first_reply_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE id = ?`
        )
        .bind(row.id)
        .run();
    }

    this.recordAudit({
      reportId: row.id,
      actorId,
      action: vis === 'PUBLIK' ? 'PUBLIC_REPLY' : 'INTERNAL_NOTE'
    });

    return this.getForStaff(row.id);
  }

  /**
   * Jejak tindakan developer. Tidak menyimpan isi laporan, email/boleh nama
   * pelapor, token, atau body permintaan — hanya siapa mengubah apa menjadi apa.
   */
  recordAudit({ reportId, actorId, action, fromStatus, toStatus }) {
    try {
      this.db
        .prepare(
          `INSERT INTO support_report_audit
             (id, report_id, actor_id, action, from_status, to_status)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          generateId('aud'),
          reportId,
          actorId || null,
          action,
          fromStatus || null,
          toStatus || null
        )
        .run();
    } catch {
      // Jejak audit tidak boleh menggagalkan tindakan utama yang sudah sah.
    }
  }
}
