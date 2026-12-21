import { generateId } from '../../core/crypto.js';

/**
 * Keuangan — BUKU KAS, PERIODE, DAN TUTUP BUKU (Bagian A).
 *
 * Prinsip yang dikunci di sini:
 *
 *   1. **Saldo tidak disimpan.** Satu-satunya sumber kebenaran adalah baris
 *      `finance_transactions` berstatus APPROVED. Kolom saldo yang bisa diedit
 *      adalah cara paling mudah membuat buku kas berbohong pada dirinya sendiri.
 *   2. **Tutup buku atomik.** Hitung saldo dan kunci periode dalam SATU
 *      transaksi database. Kalau penulisan `locked_period_id` gagal di tengah,
 *      ROLLBACK — tidak boleh ada periode yang tercatat CLOSED sementara
 *      transaksinya belum terkunci.
 *   3. **Koreksi hanya lewat pembalik.** Transaksi yang tanggalnya jatuh di
 *      periode CLOSED tidak bisa diedit, dihapus, atau diubah statusnya. Yang
 *      boleh hanyalah menulis baris baru berlawanan arah di periode OPEN yang
 *      menunjuk baris asal lewat `reverses_id`. Baris asal tetap utuh selamanya.
 *   4. **Reopen hanya ORG_OWNER.** Wewenangnya dibaca dari
 *      `organization_memberships` (tingkat organisasi), bukan dari peran unit,
 *      dan alasannya wajib serta dicatat.
 *   5. **Isolasi tenant.** Setiap kueri menyaring `organization_id`. Mencari
 *      periode milik organisasi lain menghasilkan "tidak ditemukan", bukan 403,
 *      supaya keberadaannya tidak terbocorkan.
 *
 * Kode galat memakai kelas `FinanceError` dengan `status` HTTP supaya rute hanya
 * menerjemahkannya ke respons, tanpa menduplikasi aturan.
 */

export const PERIOD_STATUSES = Object.freeze({ OPEN: 'OPEN', CLOSED: 'CLOSED' });
export const PERIOD_KINDS = Object.freeze(['MONTHLY', 'YEARLY', 'CUSTOM']);

/** Peran tingkat organisasi yang boleh membuka kembali periode tertutup. */
const ORG_ROLE_REOPEN = 'ORG_OWNER';

/** Batas baris per halaman daftar; bukan pagination penuh, hanya pengaman. */
const MAX_ROWS = 500;

export class FinanceError extends Error {
  constructor(message, status = 400, code = 'FINANCE_ERROR') {
    super(message);
    this.name = 'FinanceError';
    this.status = status;
    this.code = code;
  }
}

/* ============================================================ util tanggal */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validasi tanggal ISO `YYYY-MM-DD` dan kembalikan apa adanya.
 *
 * Memakai `Date.parse` saja tidak cukup: `2026-02-31` lolos parse sebagai 3
 * Maret, sehingga periode yang "berakhir 31 Februari" akan diam-diam menutup
 * hari yang salah. Di sini komponennya dibandingkan balik.
 */
export function assertDate(value, label) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new FinanceError(`${label} harus berformat YYYY-MM-DD`, 400, 'INVALID_DATE');
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new FinanceError(`${label} bukan tanggal yang sah`, 400, 'INVALID_DATE');
  }
  return value;
}

/** Awal dan akhir bulan dari sebuah tanggal `YYYY-MM-DD`. */
export function monthRange(anyDate) {
  assertDate(anyDate, 'Tanggal');
  const [y, m] = anyDate.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${anyDate.slice(0, 7)}-01`,
    end: `${anyDate.slice(0, 7)}-${String(last).padStart(2, '0')}`
  };
}

/** Awal dan akhir tahun kalender dari sebuah tanggal `YYYY-MM-DD`. */
export function yearRange(anyDate) {
  assertDate(anyDate, 'Tanggal');
  const year = anyDate.slice(0, 4);
  return { start: `${year}-01-01`, end: `${year}-12-31` };
}

/* ================================================================= service */

export class FinanceService {
  constructor(db) {
    this.db = db;
  }

  /* ------------------------------------------------------------- baca */

  /** Semua transaksi APPROVED pada rentang tanggal (dan akun) tertentu. */
  approvedInRange({ organizationId, accountId = null, start, end }) {
    const rows = this.db.prepare(`
      SELECT t.id, t.account_id, t.direction, t.amount, t.occurred_on, t.reverses_id
      FROM finance_transactions t
      WHERE t.organization_id = ?
        AND (? IS NULL OR t.account_id = ?)
        AND t.status = 'APPROVED'
        AND t.occurred_on >= ? AND t.occurred_on <= ?
    `).bind(organizationId, accountId, accountId, start, end).all().results;
    return rows || [];
  }

  /**
   * Saldo dari transaksi APPROVED sebelum `start`.
   *
   * `opening_balance` akun ikut dihitung: ia saldo awal yang dimasukkan saat
   * akun dibuat, bukan transaksi. Tanpa menyertakannya, periode pertama akan
   * selalu mulai dari nol dan selisihnya muncul sebagai "dana tak diketahui
   * asalnya" di laporan.
   */
  openingBalance({ organizationId, accountId = null, start }) {
    const prior = this.db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN t.direction = 'IN' THEN t.amount
                          WHEN t.direction = 'OUT' THEN -t.amount
                          ELSE 0 END), 0) AS net
      FROM finance_transactions t
      WHERE t.organization_id = ?
        AND (? IS NULL OR t.account_id = ?)
        AND t.status = 'APPROVED'
        AND t.occurred_on < ?
    `).bind(organizationId, accountId, accountId, start).first();

    const opening = this.db.prepare(`
      SELECT COALESCE(SUM(opening_balance), 0) AS total
      FROM finance_accounts
      WHERE organization_id = ?
        AND is_active = 1
        AND (? IS NULL OR id = ?)
    `).bind(organizationId, accountId, accountId).first();

    return Number((prior && prior.net) || 0) + Number((opening && opening.total) || 0);
  }

  /**
   * Mutasi agregat pada rentang: total masuk, total keluar, jumlah baris.
   * TRANSFER sengaja TIDAK dijumlahkan sebagai masuk/keluar — ia perpindahan
   * antar pos, dan menghitungnya dua kali membuat total kas terlihat berlipat.
   */
  totalsInRange({ organizationId, accountId = null, start, end }) {
    const row = this.db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN direction = 'IN'  THEN amount ELSE 0 END), 0) AS total_in,
        COALESCE(SUM(CASE WHEN direction = 'OUT' THEN amount ELSE 0 END), 0) AS total_out,
        COUNT(*) AS counted_rows
      FROM finance_transactions
      WHERE organization_id = ?
        AND (? IS NULL OR account_id = ?)
        AND status = 'APPROVED'
        AND occurred_on >= ? AND occurred_on <= ?
    `).bind(organizationId, accountId, accountId, start, end).first();

    return {
      totalIn: Number((row && row.total_in) || 0),
      totalOut: Number((row && row.total_out) || 0),
      countedRows: Number((row && row.counted_rows) || 0)
    };
  }

  /* -------------------------------------------------------- kunci periode */

  /**
   * Periode CLOSED yang mengunci sebuah transaksi, atau `null`.
   *
   * Periode tingkat akun lebih spesifik daripada periode tingkat organisasi
   * (`account_id IS NULL`), jadi keduanya diperiksa. Periode dengan akun yang
   * cocok diprioritaskan supaya laporan menyebut pos yang benar.
   */
  findLockingPeriod({ organizationId, accountId, occurredOn }) {
    const row = this.db.prepare(`
      SELECT id, period_start, period_end, account_id
      FROM finance_periods
      WHERE organization_id = ?
        AND status = 'CLOSED'
        AND (? IS NULL OR account_id IS NULL OR account_id = ?)
        AND period_start <= ? AND period_end >= ?
      ORDER BY (account_id IS NULL) ASC, period_start DESC
      LIMIT 1
    `).bind(organizationId, accountId, accountId, occurredOn, occurredOn).first();
    return row || null;
  }

  /**
   * Tolak operasi apa pun terhadap transaksi yang terkunci periode.
   *
   * Dipanggil oleh rute tulis/edit/hapus/ubah-status. Melempar
   * `FinanceError` 409 dengan menyebut rentang periode yang mengunci, karena
   * pengguna butuh tahu APA yang harus dibuka — bukan sekadar "ditolak".
   */
  assertNotLocked({ organizationId, accountId, occurredOn }) {
    const period = this.findLockingPeriod({ organizationId, accountId, occurredOn });
    if (period) {
      throw new FinanceError(
        `Transaksi bertanggal ${occurredOn} berada di periode yang sudah ditutup ` +
          `(${period.period_start} s/d ${period.period_end}). ` +
          'Koreksi hanya boleh lewat transaksi pembalik di periode yang masih terbuka.',
        409,
        'PERIOD_LOCKED'
      );
    }
    return true;
  }

  /* --------------------------------------------------------- tutup buku */

  /**
   * Tutup buku satu periode.
   *
   * Atomik: seluruh langkah berada dalam `BEGIN … COMMIT`. Bila ada langkah
   * yang gagal (periode tumpang tindih, penulisan kunci gagal), ROLLBACK
   * mengembalikan database ke keadaan sebelum tutup buku — tidak pernah ada
   * periode CLOSED yang transaksinya masih bisa diedit.
   *
   * `periodKind` menentukan rentang bila `periodStart`/`periodEnd` tidak
   * dikirim eksplisit: MONTHLY memakai bulan dari `periodStart`, YEARLY
   * memakai tahun kalender.
   */
  async closePeriod({
    organizationId,
    accountId = null,
    periodStart,
    periodEnd = null,
    periodKind = 'MONTHLY',
    actorUserId,
    now = Date.now()
  }) {
    if (!organizationId) {
      throw new FinanceError('Organisasi tidak diketahui', 403, 'NO_ORGANIZATION');
    }
    if (!actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    if (!PERIOD_KINDS.includes(periodKind)) {
      throw new FinanceError(`Jenis periode tidak dikenal: ${periodKind}`, 400, 'INVALID_PERIOD_KIND');
    }

    const first = assertDate(periodStart, 'periodStart');
    let start = first;
    let end;

    if (periodEnd) {
      end = assertDate(periodEnd, 'periodEnd');
    } else if (periodKind === 'MONTHLY') {
      const range = monthRange(first);
      start = range.start;
      end = range.end;
    } else if (periodKind === 'YEARLY') {
      const range = yearRange(first);
      start = range.start;
      end = range.end;
    } else {
      throw new FinanceError('periodEnd wajib diisi untuk periode CUSTOM', 400, 'MISSING_PERIOD_END');
    }

    if (end < start) {
      throw new FinanceError('periodEnd tidak boleh lebih awal dari periodStart', 400, 'INVALID_RANGE');
    }

    if (accountId) {
      const account = this.db
        .prepare('SELECT id FROM finance_accounts WHERE id = ? AND organization_id = ? AND is_active = 1')
        .bind(accountId, organizationId)
        .first();
      if (!account) {
        throw new FinanceError('Akun kas tidak ditemukan pada organisasi ini', 404, 'ACCOUNT_NOT_FOUND');
      }
    }

    // Periode CLOSED yang tumpang tindih untuk cakupan yang sama. Ini juga yang
    // menolak "tutup buku dua kali pada periode yang sama": percobaan kedua
    // bertabrakan dengan baris CLOSED yang dibuat percobaan pertama.
    const overlap = this.db.prepare(`
      SELECT id, period_start, period_end
      FROM finance_periods
      WHERE organization_id = ?
        AND status = 'CLOSED'
        AND IFNULL(account_id, '*') = IFNULL(?, '*')
        AND period_start <= ? AND period_end >= ?
      LIMIT 1
    `).bind(organizationId, accountId, end, start).first();

    if (overlap) {
      throw new FinanceError(
        `Periode ${start} s/d ${end} tumpang tindih dengan periode yang sudah ditutup ` +
          `(${overlap.period_start} s/d ${overlap.period_end}). Buka dulu periode itu bila memang perlu dihitung ulang.`,
        409,
        'PERIOD_ALREADY_CLOSED'
      );
    }

    const opening = this.openingBalance({ organizationId, accountId, start });
    const totals = this.totalsInRange({ organizationId, accountId, start, end });
    const closing = opening + totals.totalIn - totals.totalOut;
    const closedAt = new Date(now).toISOString();
    const periodId = generateId('fpr');

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO finance_periods (
          id, organization_id, account_id, period_start, period_end, period_kind,
          status, currency, opening_balance, total_in, total_out, closing_balance,
          counted_rows, closed_by, closed_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, 'CLOSED', 'IDR', ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        periodId, organizationId, accountId, start, end, periodKind,
        opening, totals.totalIn, totals.totalOut, closing,
        totals.countedRows, actorUserId, closedAt, actorUserId
      ).run();

      // Kunci baris yang masuk hitungan. Hanya APPROVED: transaksi DRAFT/PENDING
      // sengaja tidak dikunci karena ia belum menjadi bagian dari saldo yang
      // dibekukan — tetapi tanggalnya tetap diperiksa saat akan disetujui
      // (`assertNotLocked`), jadi tidak bisa menyelinap masuk belakangan.
      this.db.prepare(`
        UPDATE finance_transactions
        SET locked_period_id = ?, updated_at = ?
        WHERE organization_id = ?
          AND (? IS NULL OR account_id = ?)
          AND status = 'APPROVED'
          AND occurred_on >= ? AND occurred_on <= ?
      `).bind(periodId, closedAt, organizationId, accountId, accountId, start, end).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, after_json)
        VALUES (?, ?, 'finance_periods', ?, 'CLOSE', ?, ?)
      `).bind(
        generateId('fae'), organizationId, periodId, actorUserId,
        JSON.stringify({ periodStart: start, periodEnd: end, accountId, opening, closing, countedRows: totals.countedRows })
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id: periodId,
      organizationId,
      accountId,
      periodStart: start,
      periodEnd: end,
      periodKind,
      status: PERIOD_STATUSES.CLOSED,
      openingBalance: opening,
      totalIn: totals.totalIn,
      totalOut: totals.totalOut,
      closingBalance: closing,
      countedRows: totals.countedRows,
      closedBy: actorUserId,
      closedAt
    };
  }

  /* ---------------------------------------------------------- buka ulang */

  /**
   * Buka kembali periode CLOSED. Wajib ORG_OWNER + alasan.
   *
   * Pemeriksaan peran dilakukan di sini, bukan di rute, karena aturannya adalah
   * aturan domain: kewenangan tingkat organisasi dibaca dari
   * `organization_memberships` berstatus ACTIVE. Peran unit (termasuk OWNER
   * unit) TIDAK cukup — seorang bendahara bisa menutup buku, tetapi tidak bisa
   * membukanya kembali.
   */
  async reopenPeriod({ organizationId, periodId, actorUserId, reason, now = Date.now() }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length < 10) {
      throw new FinanceError(
        'Alasan membuka kembali periode wajib diisi (minimal 10 karakter)',
        400,
        'REASON_REQUIRED'
      );
    }

    const period = this.db.prepare(`
      SELECT * FROM finance_periods WHERE id = ? AND organization_id = ?
    `).bind(periodId, organizationId).first();

    // Tidak ditemukan dan milik organisasi lain sengaja dijawab sama (404).
    if (!period) {
      throw new FinanceError('Periode tidak ditemukan', 404, 'PERIOD_NOT_FOUND');
    }
    if (period.status !== PERIOD_STATUSES.CLOSED) {
      throw new FinanceError('Periode ini masih terbuka', 409, 'PERIOD_NOT_CLOSED');
    }

    const isOrgOwner = this.db.prepare(`
      SELECT 1 AS ok
      FROM organization_memberships om
      JOIN roles r ON r.id = om.role_id
      WHERE om.user_id = ? AND om.organization_id = ?
        AND om.status = 'ACTIVE' AND r.code = ?
      LIMIT 1
    `).bind(actorUserId, organizationId, ORG_ROLE_REOPEN).first();

    if (!isOrgOwner) {
      throw new FinanceError(
        'Hanya pengelola organisasi (ORG_OWNER) yang boleh membuka kembali periode yang sudah ditutup',
        403,
        'REOPEN_FORBIDDEN'
      );
    }

    const reopenedAt = new Date(now).toISOString();

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        UPDATE finance_periods
        SET status = 'OPEN', reopened_by = ?, reopened_at = ?, reopen_reason = ?,
            reopen_count = reopen_count + 1
        WHERE id = ? AND organization_id = ? AND status = 'CLOSED'
      `).bind(actorUserId, reopenedAt, trimmed, periodId, organizationId).run();

      // Lepas kunci hanya dari baris yang dikunci periode INI. Periode lain
      // yang mungkin mengunci akun berbeda tidak boleh ikut terbuka.
      this.db.prepare(`
        UPDATE finance_transactions
        SET locked_period_id = NULL, updated_at = ?
        WHERE organization_id = ? AND locked_period_id = ?
      `).bind(reopenedAt, organizationId, periodId).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_periods', ?, 'REOPEN', ?, ?, ?, ?)
      `).bind(
        generateId('fae'), organizationId, periodId, actorUserId,
        JSON.stringify({ status: 'CLOSED', closedBy: period.closed_by, closedAt: period.closed_at }),
        JSON.stringify({ status: 'OPEN', reopenCount: Number(period.reopen_count || 0) + 1 }),
        trimmed
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id: periodId,
      status: PERIOD_STATUSES.OPEN,
      reopenedBy: actorUserId,
      reopenedAt,
      reopenReason: trimmed,
      reopenCount: Number(period.reopen_count || 0) + 1
    };
  }

  /* -------------------------------------------------------------- daftar */

  /** Daftar periode organisasi, terbaru dulu. */
  listPeriods({ organizationId, accountId = null, status = null, limit = MAX_ROWS }) {
    const rows = this.db.prepare(`
      SELECT p.*, a.name AS account_name
      FROM finance_periods p
      LEFT JOIN finance_accounts a ON a.id = p.account_id
      WHERE p.organization_id = ?
        AND (? IS NULL OR p.account_id = ?)
        AND (? IS NULL OR p.status = ?)
      ORDER BY p.period_start DESC
      LIMIT ?
    `).bind(
      organizationId, accountId, accountId, status, status,
      Math.min(Math.max(Number(limit) || MAX_ROWS, 1), MAX_ROWS)
    ).all().results;

    return (rows || []).map((r) => ({
      id: r.id,
      accountId: r.account_id,
      accountName: r.account_name || null,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      periodKind: r.period_kind,
      status: r.status,
      openingBalance: Number(r.opening_balance || 0),
      totalIn: Number(r.total_in || 0),
      totalOut: Number(r.total_out || 0),
      closingBalance: Number(r.closing_balance || 0),
      countedRows: Number(r.counted_rows || 0),
      closedBy: r.closed_by,
      closedAt: r.closed_at,
      reopenedBy: r.reopened_by,
      reopenedAt: r.reopened_at,
      reopenReason: r.reopen_reason,
      reopenCount: Number(r.reopen_count || 0)
    }));
  }

  /* ------------------------------------------------------------ pembalik */

  /**
   * Catat transaksi pembalik untuk sebuah transaksi.
   *
   * Ini satu-satunya jalan koreksi untuk baris di periode tertutup. Yang
   * dibuat adalah baris BARU berlawanan arah pada tanggal yang masih terbuka;
   * baris asal tidak disentuh sama sekali (tidak diedit, tidak dihapus, status
   * tidak diubah). Bila akun atau tanggal tujuan ternyata masih terkunci,
   * `assertNotLocked` menolak sebelum apa pun ditulis.
   */
  async createReversal({
    organizationId,
    transactionId,
    occurredOn,
    actorUserId,
    description = null,
    now = Date.now()
  }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    const original = this.db.prepare(`
      SELECT * FROM finance_transactions WHERE id = ? AND organization_id = ?
    `).bind(transactionId, organizationId).first();

    if (!original) {
      throw new FinanceError('Transaksi tidak ditemukan', 404, 'TRANSACTION_NOT_FOUND');
    }
    if (original.status !== 'APPROVED') {
      throw new FinanceError(
        'Hanya transaksi APPROVED yang punya saldo; yang belum disetujui cukup ditolak atau diubah',
        409,
        'TRANSACTION_NOT_APPROVED'
      );
    }
    if (original.direction === 'TRANSFER') {
      throw new FinanceError(
        'Transaksi transfer dibatalkan per pasangan, bukan lewat pembalik tunggal',
        409,
        'REVERSAL_TRANSFER_UNSUPPORTED'
      );
    }

    const existing = this.db.prepare(
      'SELECT id FROM finance_transactions WHERE reverses_id = ? AND status <> \'VOID\' LIMIT 1'
    ).bind(transactionId).first();
    if (existing) {
      throw new FinanceError('Transaksi ini sudah punya pembalik', 409, 'ALREADY_REVERSED');
    }

    const date = assertDate(occurredOn || new Date(now).toISOString().slice(0, 10), 'occurredOn');

    // Periode tujuan harus terbuka. Sama seperti transaksi baru.
    this.assertNotLocked({ organizationId, accountId: original.account_id, occurredOn: date });

    const id = generateId('ftx');
    const createdAt = new Date(now).toISOString();
    const direction = original.direction === 'IN' ? 'OUT' : 'IN';
    const text =
      description ||
      `Pembalik untuk transaksi ${original.id} (${original.description})`;

    // Aturan pemisahan tugas dipertahankan pada baris pembalik.
    //
    // `finance_transactions` punya CHECK yang melarang
    // `approved_by_user_id = created_by_user_id`. Menulis pembalik sebagai
    // "dibuat dan disetujui oleh orang yang sama" melanggar CHECK itu dan
    // membuat SELURUH pembalik gagal dengan galat SQLite mentah (500), bukan
    // FinanceError. Karena itu:
    //
    //   - mode STRICT: pembalik masuk sebagai PENDING. Ia baru menjadi saldo
    //     setelah disetujui orang lain; orang yang mengoreksi tidak boleh
    //     membereskan salahnya sendiri tanpa saksi.
    //   - mode SIMPLE: pembalik langsung APPROVED. Kolom penyetuju dibiarkan
    //     NULL dengan sengaja — menyalin nama penyetuju transaksi ASAL ke
    //     pembalik akan mencatat orang yang tidak pernah menyetujui baris ini.
    //     Siapa yang menulis koreksi tetap terekam di `created_by_user_id` dan
    //     di audit CREATE.
    const needsApproval = original.approval_mode === 'STRICT';
    const reversalStatus = needsApproval ? 'PENDING' : 'APPROVED';
    const approverId = null;
    const approvedAt = null;

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO finance_transactions (
          id, organization_id, unit_id, account_id, category_id, direction, amount,
          occurred_on, description, counterparty, restriction_purpose, reverses_id,
          status, approval_mode, created_by_user_id, approved_by_user_id, approved_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, organizationId, original.unit_id, original.account_id, original.category_id,
        direction, original.amount, date, text, original.counterparty,
        original.restriction_purpose, original.id,
        reversalStatus, original.approval_mode, actorUserId, approverId, approvedAt,
        createdAt, createdAt
      ).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_transactions', ?, 'CREATE', ?, ?, ?, ?)
      `).bind(
        generateId('fae'), organizationId, id, actorUserId,
        JSON.stringify({ reverses: original.id, originalStatus: original.status }),
        JSON.stringify({ direction, amount: original.amount, occurredOn: date, status: reversalStatus }),
        text
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id,
      reversesId: original.id,
      accountId: original.account_id,
      direction,
      amount: Number(original.amount),
      occurredOn: date,
      status: reversalStatus,
      // Benar hanya bila pembalik sudah menambah/mengurangi saldo. Pada mode
      // STRICT ia masih PENDING dan belum mengubah saldo sampai disetujui.
      affectsBalance: reversalStatus === 'APPROVED',
      approvedBy: approverId,
      description: text
    };
  }
}
