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

/**
 * Ambang mode ketat bila organisasi belum punya baris `finance_settings`.
 * Angkanya HARUS sama dengan `DEFAULT 1000000` di migrasi 0019: kalau berbeda,
 * organisasi baru akan berperilaku lain sebelum dan sesudah setelannya dibuat.
 */
const DEFAULT_STRICT_THRESHOLD = 1000000;

/** Panjang minimal teks yang diminta sebagai alasan penolakan. */
const MIN_REASON = 3;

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

  /**
   * Daftar transaksi satu organisasi, terbaru dulu.
   *
   * Sengaja hanya membaca, bukan menghitung ulang saldo: angka saldo lahir dari
   * `totalsInRange` / `openingBalance` supaya keduanya bisa dibandingkan.
   *
   * `status` menerima satu nilai atau array. Nilai tak dikenal ditolak, bukan
   * diabaikan — filter yang diam-diam salah lebih berbahaya daripada galat.
   */
  listTransactions({
    organizationId,
    accountId = null,
    categoryId = null,
    unitId = null,
    status = null,
    direction = null,
    start = null,
    end = null,
    limit = MAX_ROWS,
    offset = 0
  }) {
    // `direction` menyaring jenis mutasi: IN, OUT, atau TRANSFER. TRANSFER
    // bukan arah kelima — ia nilai `direction` yang sah di skema, dipakai untuk
    // perpindahan antar pos yang tidak mengubah total kas.
    if (direction !== null && direction !== undefined) {
      if (!['IN', 'OUT', 'TRANSFER'].includes(direction)) {
        throw new FinanceError('Jenis transaksi harus IN, OUT, atau TRANSFER', 400, 'INVALID_DIRECTION');
      }
    }
    const statuses = status === null || status === undefined
      ? null
      : (Array.isArray(status) ? status : [status]);
    if (statuses) {
      const known = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'VOID'];
      for (const s of statuses) {
        if (!known.includes(s)) {
          throw new FinanceError(`Status transaksi tidak dikenal: ${s}`, 400, 'INVALID_STATUS');
        }
      }
    }
    const from = start ? assertDate(start, 'start') : null;
    const to = end ? assertDate(end, 'end') : null;
    if (from && to && to < from) {
      throw new FinanceError('Tanggal akhir tidak boleh lebih awal dari tanggal mulai', 400, 'INVALID_RANGE');
    }

    // Status disusun menjadi satu klausa `IN (?, ?, …)` dengan jumlah tanda tanya
    // sesuai panjangnya. Daftar status kosong berarti "tanpa filter status" agar
    // pemanggil tidak menerima hasil kosong hanya karena mengirim array kosong.
    const statusPlaceholders = statuses && statuses.length > 0
      ? statuses.map(() => '?').join(', ')
      : null;

    const sql = `
      SELECT t.id, t.unit_id, t.account_id, t.category_id, t.direction, t.amount,
             t.occurred_on, t.description, t.counterparty, t.status, t.approval_mode,
             t.reverses_id, t.created_by_user_id, t.approved_by_user_id, t.approved_at,
             t.voided_at, t.void_reason, t.created_at,
             a.name AS account_name,
             c.name AS category_name
      FROM finance_transactions t
      LEFT JOIN finance_accounts a ON a.id = t.account_id
      LEFT JOIN finance_categories c ON c.id = t.category_id
      WHERE t.organization_id = ?
        AND (? IS NULL OR t.account_id = ?)
        AND (? IS NULL OR t.category_id = ?)
        AND (? IS NULL OR t.direction = ?)
        AND (? IS NULL OR t.unit_id = ?)
        AND (? IS NULL OR t.occurred_on >= ?)
        AND (? IS NULL OR t.occurred_on <= ?)
        ${statusPlaceholders ? `AND t.status IN (${statusPlaceholders})` : ''}
      ORDER BY t.occurred_on DESC, t.created_at DESC
      LIMIT ? OFFSET ?
    `;

    const params = [
      organizationId,
      accountId, accountId,
      categoryId, categoryId,
      direction ?? null, direction ?? null,
      unitId, unitId,
      from, from,
      to, to,
      ...(statusPlaceholders ? statuses : []),
      Math.min(Math.max(Number(limit) || MAX_ROWS, 1), MAX_ROWS),
      // `offset` dijepit ke 0: D1 menerima angka negatif tetapi OFFSET negatif
      // berarti "tanpa offset" di SQLite, dan diam-diam mengembalikan halaman
      // pertama saat pemanggil mengharapkan halaman lain.
      Math.max(Number(offset) || 0, 0)
    ];

    const rows = this.db.prepare(sql).bind(...params).all().results || [];
    return rows.map((r) => ({
      id: r.id,
      unitId: r.unit_id,
      accountId: r.account_id,
      accountName: r.account_name || null,
      categoryId: r.category_id,
      categoryName: r.category_name || null,
      direction: r.direction,
      amount: Number(r.amount),
      occurredOn: r.occurred_on,
      description: r.description,
      counterparty: r.counterparty,
      status: r.status,
      approvalMode: r.approval_mode,
      reversesId: r.reverses_id,
      createdBy: r.created_by_user_id,
      approvedBy: r.approved_by_user_id,
      approvedAt: r.approved_at,
      voidedAt: r.voided_at,
      voidReason: r.void_reason,
      createdAt: r.created_at
    }));
  }

  /**
   * Daftar akun kas beserta saldo terkini.
   *
   * Saldo TIDAK dibaca dari kolom tersimpan — tidak ada kolom seperti itu, dan
   * sengaja tidak dibuat: saldo adalah turunan. Ia dihitung dari
   * `opening_balance` + seluruh transaksi `APPROVED` (IN menambah, OUT
   * mengurangi). `DRAFT`, `PENDING`, `REJECTED`, dan `VOID` tidak pernah ikut:
   * mengabaikan status adalah cara paling mudah membuat uang yang belum
   * disetujui tampak sudah ada di kas.
   *
   * TRANSFER juga tidak dijumlahkan. Skema menyimpannya sebagai mutasi pada
   * dua akun, sehingga menghitungnya per akun akan mengurangi satu pos tanpa
   * menambah pos lain; saldo per akun karena itu dihitung dari IN/OUT saja dan
   * rekonsiliasi transfer dilakukan di laporan, bukan di sini.
   */
  listAccounts({ organizationId, unitId = null, includeInactive = false, limit = MAX_ROWS }) {
    const rows = this.db.prepare(`
      SELECT a.id, a.unit_id, a.code, a.name, a.account_type, a.fund_restriction,
             a.fund_purpose, a.bank_name, a.account_number, a.opening_balance,
             a.is_active, a.created_at, a.updated_at,
             COALESCE(mut.net, 0) AS movement
      FROM finance_accounts a
      LEFT JOIN (
        SELECT account_id,
               SUM(CASE WHEN direction = 'IN'  THEN amount
                        WHEN direction = 'OUT' THEN -amount
                        ELSE 0 END) AS net
        FROM finance_transactions
        WHERE organization_id = ?
          AND status = 'APPROVED'
          AND direction IN ('IN', 'OUT')
        GROUP BY account_id
      ) mut ON mut.account_id = a.id
      WHERE a.organization_id = ?
        AND (? IS NULL OR a.unit_id = ?)
        AND (? = 1 OR a.is_active = 1)
      ORDER BY a.code ASC
      LIMIT ?
    `).bind(
      organizationId,
      organizationId,
      unitId, unitId,
      includeInactive ? 1 : 0,
      Math.min(Math.max(Number(limit) || MAX_ROWS, 1), MAX_ROWS)
    ).all().results || [];

    return rows.map((r) => {
      const opening = Number(r.opening_balance || 0);
      return {
        id: r.id,
        unitId: r.unit_id,
        code: r.code,
        name: r.name,
        accountType: r.account_type,
        fundRestriction: r.fund_restriction,
        fundPurpose: r.fund_purpose,
        bankName: r.bank_name,
        accountNumber: r.account_number,
        openingBalance: opening,
        // Saldo terkini = saldo awal + mutasi APPROVED.
        balance: opening + Number(r.movement || 0),
        isActive: Number(r.is_active) === 1,
        createdAt: r.created_at,
        updatedAt: r.updated_at
      };
    });
  }

  /**
   * Daftar kategori transaksi, dikelompokkan menurut arah (`direction`).
   *
   * Kategori hidup di TINGKAT ORGANISASI: tabel `finance_categories` (migrasi
   * 0019) tidak punya kolom `unit_id`, jadi tidak ada `unitId` di sini dan
   * sengaja tidak ditambahkan lewat subkueri. Semua unit dalam satu organisasi
   * memakai daftar yang sama; kalau suatu saat kategori perlu dibatasi per
   * unit, itu perubahan skema, bukan perubahan kueri.
   */
  listCategories({ organizationId, direction = null, includeInactive = false, limit = MAX_ROWS }) {
    if (direction !== null && direction !== undefined && direction !== 'IN' && direction !== 'OUT') {
      throw new FinanceError('Arah kategori harus IN atau OUT', 400, 'INVALID_DIRECTION');
    }
    const rows = this.db.prepare(`
      SELECT id, code, name, direction, parent_id, is_active
      FROM finance_categories
      WHERE organization_id = ?
        AND (? IS NULL OR direction = ?)
        AND (? = 1 OR is_active = 1)
      ORDER BY direction ASC, code ASC
      LIMIT ?
    `).bind(
      organizationId,
      direction ?? null, direction ?? null,
      includeInactive ? 1 : 0,
      Math.min(Math.max(Number(limit) || MAX_ROWS, 1), MAX_ROWS)
    ).all().results || [];

    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      direction: r.direction,
      parentId: r.parent_id,
      isActive: Number(r.is_active) === 1
    }));
  }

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

  /* ------------------------------------------------------------ pengaturan */

  /** Mode persetujuan organisasi, atau default jika belum ada baris settings. */
  getSettings({ organizationId }) {
    const row = this.db.prepare(`
      SELECT approval_mode, strict_threshold, require_separate_approver
      FROM finance_settings WHERE organization_id = ?
    `).bind(organizationId).first();
    if (!row) {
      return {
        approvalMode: 'SIMPLE',
        strictThreshold: DEFAULT_STRICT_THRESHOLD,
        requireSeparateApprover: true
      };
    }
    return {
      approvalMode: row.approval_mode,
      strictThreshold: Number(row.strict_threshold),
      requireSeparateApprover: Number(row.require_separate_approver) === 1
    };
  }

  /**
   * Ubah pengaturan keuangan organisasi.
   *
   * Hanya kolom yang dikirim yang berubah; sisanya tetap. `approval_mode` dan
   * `period_close_mode` divalidasi di sini karena SQLite tidak bisa menambah
   * CHECK lewat ALTER TABLE (lihat migrasi 0032).
   *
   * `strict_threshold` wajib bilangan bulat ≥ 0: ambang 0 berarti SETIAP
   * transaksi butuh persetujuan, yang sah-sah saja, sedangkan negatif tidak
   * punya arti.
   */
  async updateSettings({
    organizationId,
    actorUserId,
    approvalMode = null,
    strictThreshold = null,
    requireSeparateApprover = null,
    periodCloseMode = null,
    now = Date.now()
  }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }

    const current = this.getSettings({ organizationId });

    let mode = current.approvalMode;
    if (approvalMode !== null && approvalMode !== undefined) {
      if (approvalMode !== 'SIMPLE' && approvalMode !== 'STRICT') {
        throw new FinanceError('Mode persetujuan harus SIMPLE atau STRICT', 400, 'INVALID_APPROVAL_MODE');
      }
      mode = approvalMode;
    }

    let threshold = current.strictThreshold;
    if (strictThreshold !== null && strictThreshold !== undefined) {
      if (!Number.isInteger(strictThreshold) || strictThreshold < 0) {
        throw new FinanceError(
          'Ambang mode ketat harus bilangan bulat nol atau lebih',
          400,
          'INVALID_THRESHOLD'
        );
      }
      threshold = strictThreshold;
    }

    let separate = current.requireSeparateApprover;
    if (requireSeparateApprover !== null && requireSeparateApprover !== undefined) {
      if (typeof requireSeparateApprover !== 'boolean') {
        throw new FinanceError(
          'requireSeparateApprover harus true atau false',
          400,
          'INVALID_SEPARATE_APPROVER'
        );
      }
      separate = requireSeparateApprover;
    }

    // `period_close_mode` belum dibaca `getSettings()` (tidak dipakai pemeriksaan
    // apa pun hari ini), jadi nilai lamanya diambil langsung dari baris tabel.
    const row = this.db.prepare(
      'SELECT period_close_mode FROM finance_settings WHERE organization_id = ?'
    ).bind(organizationId).first();
    let closeMode = (row && row.period_close_mode) || 'OFF';
    if (periodCloseMode !== null && periodCloseMode !== undefined) {
      if (!['OFF', 'MONTHLY', 'YEARLY'].includes(periodCloseMode)) {
        throw new FinanceError('Mode tutup buku harus OFF, MONTHLY, atau YEARLY', 400, 'INVALID_CLOSE_MODE');
      }
      closeMode = periodCloseMode;
    }

    const updatedAt = new Date(now).toISOString();

    this.db.prepare(`
      INSERT INTO finance_settings (
        organization_id, approval_mode, strict_threshold, require_separate_approver,
        period_close_mode, updated_by_user_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(organization_id) DO UPDATE SET
        approval_mode = excluded.approval_mode,
        strict_threshold = excluded.strict_threshold,
        require_separate_approver = excluded.require_separate_approver,
        period_close_mode = excluded.period_close_mode,
        updated_by_user_id = excluded.updated_by_user_id,
        updated_at = excluded.updated_at
    `).bind(
      organizationId, mode, threshold, separate ? 1 : 0, closeMode, actorUserId, updatedAt
    ).run();

    // Jejak audit pengaturan sengaja ditulis ke `audit_logs` (migrasi 0001),
    // bukan `finance_audit_events`: kolom `entity_table` di tabel keuangan
    // dibatasi CHECK pada tiga tabel dan `action` pada tujuh aksi, sehingga
    // "pengaturan diubah" tidak muat di sana tanpa membongkar tabel yang
    // immutable. `audit_logs` tidak punya batasan itu.
    this.db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, NULL, ?, 'FINANCE_SETTINGS_UPDATE', 'finance_settings', ?, ?, ?)
    `).bind(
      generateId('adt'),
      actorUserId,
      organizationId,
      JSON.stringify({
        before: { ...current, periodCloseMode: (row && row.period_close_mode) || 'OFF' },
        after: { approvalMode: mode, strictThreshold: threshold, requireSeparateApprover: separate, periodCloseMode: closeMode }
      }),
      organizationId
    ).run();

    return {
      ...this.getSettings({ organizationId }),
      periodCloseMode: closeMode,
      updatedBy: actorUserId,
      updatedAt
    };
  }

  /* ----------------------------------------------------- data induk akun */

  /** Jenis akun yang diterima skema `finance_accounts`. */
  static ACCOUNT_TYPES = Object.freeze(['CASH', 'BANK', 'EWALLET', 'OTHER']);

  /**
   * Buat akun kas baru.
   *
   * `unitId` datang dari konteks server (bukan dari body) supaya akun tidak bisa
   * dititipkan ke unit lain. `openingBalance` boleh negatif — kas bisa saja
   * sudah minus saat migrasi data lama — tetapi harus bilangan bulat.
   */
  async createAccount({
    organizationId,
    unitId = null,
    code,
    name,
    accountType = 'CASH',
    fundRestriction = 'UNRESTRICTED',
    fundPurpose = null,
    bankName = null,
    accountNumber = null,
    openingBalance = 0,
    actorUserId,
    now = Date.now()
  }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }

    const trimmedCode = typeof code === 'string' ? code.trim() : '';
    if (trimmedCode.length < 1 || trimmedCode.length > 20) {
      throw new FinanceError('Kode akun wajib diisi (1–20 karakter)', 400, 'INVALID_ACCOUNT_CODE');
    }
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      throw new FinanceError('Nama akun wajib diisi (2–120 karakter)', 400, 'INVALID_ACCOUNT_NAME');
    }
    if (!FinanceService.ACCOUNT_TYPES.includes(accountType)) {
      throw new FinanceError(
        `Jenis akun harus salah satu dari ${FinanceService.ACCOUNT_TYPES.join(', ')}`,
        400,
        'INVALID_ACCOUNT_TYPE'
      );
    }
    if (!['UNRESTRICTED', 'RESTRICTED'].includes(fundRestriction)) {
      throw new FinanceError('Sifat dana harus UNRESTRICTED atau RESTRICTED', 400, 'INVALID_FUND_RESTRICTION');
    }
    // Skema menuntut `fund_purpose` terisi untuk dana RESTRICTED; diperiksa di
    // sini supaya galatnya 400 yang terbaca, bukan pelanggaran CHECK.
    if (fundRestriction === 'RESTRICTED' && (!fundPurpose || String(fundPurpose).trim().length < 3)) {
      throw new FinanceError('Dana terbatas wajib menyebutkan peruntukannya', 400, 'FUND_PURPOSE_REQUIRED');
    }
    if (!Number.isInteger(openingBalance)) {
      throw new FinanceError('Saldo awal harus bilangan bulat', 400, 'INVALID_OPENING_BALANCE');
    }

    const duplicate = this.db.prepare(
      'SELECT id FROM finance_accounts WHERE organization_id = ? AND code = ?'
    ).bind(organizationId, trimmedCode).first();
    if (duplicate) {
      throw new FinanceError('Kode akun sudah dipakai di organisasi ini', 409, 'ACCOUNT_CODE_TAKEN');
    }

    const id = generateId('fac');
    const timestamp = new Date(now).toISOString();

    this.db.prepare(`
      INSERT INTO finance_accounts (
        id, organization_id, unit_id, code, name, account_type, fund_restriction,
        fund_purpose, bank_name, account_number, opening_balance, is_active,
        created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).bind(
      id, organizationId, unitId, trimmedCode, trimmedName, accountType, fundRestriction,
      fundPurpose ? String(fundPurpose).trim() : null,
      bankName ? String(bankName).trim() : null,
      accountNumber ? String(accountNumber).trim() : null,
      openingBalance, actorUserId, timestamp, timestamp
    ).run();

    this.db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, ?, ?, 'FINANCE_ACCOUNT_CREATE', 'finance_accounts', ?, ?, ?)
    `).bind(
      generateId('adt'), unitId, actorUserId, id,
      JSON.stringify({ code: trimmedCode, name: trimmedName, accountType, fundRestriction, openingBalance }),
      organizationId
    ).run();

    return this.getAccount({ organizationId, accountId: id });
  }

  /**
   * Satu akun kas (dipakai jawaban create/update dan rute detail).
   *
   * Saldonya dihitung dengan aturan yang sama seperti `listAccounts()`: saldo
   * awal + mutasi APPROVED arah IN/OUT. Dua tempat yang menghitung saldo dengan
   * aturan berbeda adalah sumber selisih yang paling sulit dilacak, jadi
   * keduanya sengaja memakai bentuk kueri yang identik.
   */
  getAccount({ organizationId, accountId }) {
    const r = this.db.prepare(`
      SELECT a.id, a.unit_id, a.code, a.name, a.account_type, a.fund_restriction,
             a.fund_purpose, a.bank_name, a.account_number, a.opening_balance,
             a.is_active, a.created_at, a.updated_at,
             COALESCE((
               SELECT SUM(CASE WHEN t.direction = 'IN'  THEN t.amount
                               WHEN t.direction = 'OUT' THEN -t.amount
                               ELSE 0 END)
               FROM finance_transactions t
               WHERE t.account_id = a.id
                 AND t.organization_id = a.organization_id
                 AND t.status = 'APPROVED'
                 AND t.direction IN ('IN', 'OUT')
             ), 0) AS movement
      FROM finance_accounts a
      WHERE a.organization_id = ? AND a.id = ?
    `).bind(organizationId, accountId).first();

    // Akun organisasi lain dijawab "tidak ditemukan", bukan 403: keberadaannya
    // tidak boleh terbocorkan (aturan yang sama seperti periode).
    if (!r) throw new FinanceError('Akun tidak ditemukan', 404, 'ACCOUNT_NOT_FOUND');

    const opening = Number(r.opening_balance || 0);
    return {
      id: r.id,
      unitId: r.unit_id,
      code: r.code,
      name: r.name,
      accountType: r.account_type,
      fundRestriction: r.fund_restriction,
      fundPurpose: r.fund_purpose,
      bankName: r.bank_name,
      accountNumber: r.account_number,
      openingBalance: opening,
      balance: opening + Number(r.movement || 0),
      isActive: Number(r.is_active) === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  /* ------------------------------------------------- data induk kategori */

  /**
   * Buat kategori transaksi.
   *
   * `direction` wajib IN atau OUT karena skema memisahkannya, dan pasangan
   * (organisasi, arah, kode) unik.
   */
  async createCategory({
    organizationId,
    code,
    name,
    direction,
    parentId = null,
    actorUserId,
    now = Date.now()
  }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    if (direction !== 'IN' && direction !== 'OUT') {
      throw new FinanceError('Arah kategori harus IN atau OUT', 400, 'INVALID_DIRECTION');
    }

    const trimmedCode = typeof code === 'string' ? code.trim() : '';
    if (trimmedCode.length < 1 || trimmedCode.length > 20) {
      throw new FinanceError('Kode kategori wajib diisi (1–20 karakter)', 400, 'INVALID_CATEGORY_CODE');
    }
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      throw new FinanceError('Nama kategori wajib diisi (2–120 karakter)', 400, 'INVALID_CATEGORY_NAME');
    }

    if (parentId) {
      // Induk harus berada di organisasi dan arah yang sama; kalau tidak,
      // pohon kategori akan bercabang lintas tenant.
      const parent = this.db.prepare(
        'SELECT id, direction FROM finance_categories WHERE organization_id = ? AND id = ?'
      ).bind(organizationId, parentId).first();
      if (!parent) throw new FinanceError('Kategori induk tidak ditemukan', 404, 'CATEGORY_PARENT_NOT_FOUND');
      if (parent.direction !== direction) {
        throw new FinanceError('Kategori induk harus searah dengan kategori baru', 400, 'CATEGORY_PARENT_DIRECTION');
      }
    }

    const duplicate = this.db.prepare(
      'SELECT id FROM finance_categories WHERE organization_id = ? AND direction = ? AND code = ?'
    ).bind(organizationId, direction, trimmedCode).first();
    if (duplicate) {
      throw new FinanceError('Kode kategori sudah dipakai untuk arah ini', 409, 'CATEGORY_CODE_TAKEN');
    }

    const id = generateId('fct');
    const timestamp = new Date(now).toISOString();

    this.db.prepare(`
      INSERT INTO finance_categories (id, organization_id, code, name, direction, parent_id, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).bind(id, organizationId, trimmedCode, trimmedName, direction, parentId, timestamp).run();

    this.db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, NULL, ?, 'FINANCE_CATEGORY_CREATE', 'finance_categories', ?, ?, ?)
    `).bind(
      generateId('adt'), actorUserId, id,
      JSON.stringify({ code: trimmedCode, name: trimmedName, direction, parentId }),
      organizationId
    ).run();

    return {
      id,
      code: trimmedCode,
      name: trimmedName,
      direction,
      parentId,
      isActive: true
    };
  }

  /**
   * Ubah status aktif sebuah kategori (nonaktif = tidak muncul di pemilih,
   * tetapi transaksi lama yang memakainya tetap terbaca).
   */
  async setCategoryActive({ organizationId, categoryId, isActive, actorUserId }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    if (typeof isActive !== 'boolean') {
      throw new FinanceError('isActive harus true atau false', 400, 'INVALID_ACTIVE_FLAG');
    }

    const existing = this.db.prepare(
      'SELECT id, is_active FROM finance_categories WHERE organization_id = ? AND id = ?'
    ).bind(organizationId, categoryId).first();
    if (!existing) throw new FinanceError('Kategori tidak ditemukan', 404, 'CATEGORY_NOT_FOUND');

    this.db.prepare('UPDATE finance_categories SET is_active = ? WHERE organization_id = ? AND id = ?')
      .bind(isActive ? 1 : 0, organizationId, categoryId).run();

    this.db.prepare(`
      INSERT INTO audit_logs (id, unit_id, actor_user_id, action, target_type, target_id, diff_json, organization_id)
      VALUES (?, NULL, ?, 'FINANCE_CATEGORY_UPDATE', 'finance_categories', ?, ?, ?)
    `).bind(
      generateId('adt'), actorUserId, categoryId,
      JSON.stringify({ before: { isActive: Number(existing.is_active) === 1 }, after: { isActive } }),
      organizationId
    ).run();

    return { id: categoryId, isActive };
  }

  /* ------------------------------------------- ajukan transaksi (DRAFT) */

  /**
   * Ajukan transaksi berstatus DRAFT supaya masuk antrean persetujuan.
   *
   * Hanya DRAFT → PENDING. Transaksi yang ditolak (REJECTED) sengaja TIDAK
   * bisa diajukan ulang: jejak penolakan harus tetap terbaca, dan pencatat
   * membuat baris baru bila memang mau memperbaiki. Pembuat transaksi boleh
   * mengajukannya sendiri — larangan yang berlaku hanya pada PERSETUJUAN.
   */
  async submitTransaction({ organizationId, transactionId, actorUserId, now = Date.now() }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }

    const tx = this.db.prepare(
      'SELECT id, status FROM finance_transactions WHERE organization_id = ? AND id = ?'
    ).bind(organizationId, transactionId).first();
    if (!tx) throw new FinanceError('Transaksi tidak ditemukan', 404, 'TRANSACTION_NOT_FOUND');
    if (tx.status !== 'DRAFT') {
      throw new FinanceError('Hanya transaksi DRAFT yang bisa diajukan', 409, 'TRANSACTION_NOT_DRAFT');
    }

    const timestamp = new Date(now).toISOString();

    this.db.exec('BEGIN');
    try {
      const changed = this.db.prepare(`
        UPDATE finance_transactions
        SET status = 'PENDING', updated_at = ?
        WHERE id = ? AND organization_id = ? AND status = 'DRAFT'
      `).bind(timestamp, transactionId, organizationId).run();

      // `changes === 0` berarti balapan: baris sudah berubah status sejak
      // dibaca di atas. Menjawab PENDING tanpa mengubah apa pun akan berbohong.
      if (!changed.meta || changed.meta.changes === 0) {
        throw new FinanceError('Transaksi sudah berubah status, muat ulang daftar', 409, 'TRANSACTION_STATE_CHANGED');
      }

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_transactions', ?, 'SUBMIT', ?, ?, ?, NULL)
      `).bind(
        generateId('fae'), organizationId, transactionId, actorUserId,
        JSON.stringify({ status: 'DRAFT' }),
        JSON.stringify({ status: 'PENDING', submittedBy: actorUserId, submittedAt: timestamp })
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return { id: transactionId, status: 'PENDING', submittedBy: actorUserId, submittedAt: timestamp, affectsBalance: false };
  }

  /* -------------------------------------------------------- catat transaksi */

  /**
   * Catat transaksi baru (IN / OUT).
   *
   * - Tanggal tidak boleh jatuh di periode CLOSED (`assertNotLocked`).
   * - Nominal ≥ ambang mode ketat → lahir PENDING meski organisasi SIMPLE.
   * - Transaksi akun RESTRICTED butuh `restriction_purpose` yang sama persis.
   * - Pembuat tidak boleh menyetujui sendiri: STRICT → PENDING, SIMPLE → APPROVED.
   */
  async recordTransaction({
    organizationId,
    accountId,
    direction,
    amount,
    occurredOn,
    description,
    categoryId = null,
    counterparty = null,
    unitId = null,
    restrictionPurpose = null,
    clientKey = null,
    actorUserId,
    now = Date.now()
  }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    if (direction !== 'IN' && direction !== 'OUT' && direction !== 'TRANSFER') {
      throw new FinanceError('Arah transaksi tidak dikenal', 400, 'INVALID_DIRECTION');
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new FinanceError('Nominal harus bilangan bulat lebih besar dari nol', 400, 'INVALID_AMOUNT');
    }
    const date = assertDate(occurredOn, 'occurredOn');

    const account = this.db.prepare(`
      SELECT id, fund_restriction FROM finance_accounts
      WHERE id = ? AND organization_id = ? AND is_active = 1
    `).bind(accountId, organizationId).first();
    if (!account) {
      throw new FinanceError('Akun kas tidak ditemukan pada organisasi ini', 404, 'ACCOUNT_NOT_FOUND');
    }

    if (account.fund_restriction === 'RESTRICTED') {
      if (!restrictionPurpose || restrictionPurpose.trim().length === 0) {
        throw new FinanceError('Akun dana terikat butuh tujuan penggunaan', 400, 'RESTRICTION_PURPOSE_REQUIRED');
      }
    }

    // Idempotensi: client_key yang sama tidak membuat duplikat.
    if (clientKey) {
      const existing = this.db.prepare(
        'SELECT id FROM finance_transactions WHERE organization_id = ? AND client_key = ? LIMIT 1'
      ).bind(organizationId, clientKey).first();
      if (existing) {
        throw new FinanceError('Transaksi dengan kunci klien itu sudah ada', 409, 'DUPLICATE_CLIENT_KEY');
      }
    }

    this.assertNotLocked({ organizationId, accountId, occurredOn: date });

    const settings = this.getSettings({ organizationId });
    const thresholdHit = amount >= settings.strictThreshold;
    const needsApproval = settings.approvalMode === 'STRICT' || thresholdHit;

    const status = needsApproval ? 'PENDING' : 'APPROVED';
    const approverId = null;
    const approvedAt = null;

    const id = generateId('ftx');
    const createdAt = new Date(now).toISOString();

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO finance_transactions (
          id, organization_id, unit_id, account_id, category_id, direction, amount,
          occurred_on, description, counterparty, restriction_purpose, status,
          approval_mode, created_by_user_id, approved_by_user_id, approved_at,
          client_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, organizationId, unitId, accountId, categoryId, direction, amount,
        date, description, counterparty, restrictionPurpose || null,
        status, settings.approvalMode, actorUserId, approverId, approvedAt,
        clientKey || null, createdAt, createdAt
      ).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_transactions', ?, 'CREATE', ?, ?, ?, ?)
      `).bind(
        generateId('fae'), organizationId, id, actorUserId,
        JSON.stringify({ direction, amount, occurredOn: date }),
        JSON.stringify({ status, approvalMode: settings.approvalMode }),
        description
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id,
      organizationId,
      accountId,
      direction,
      amount: Number(amount),
      occurredOn: date,
      status,
      approvalMode: settings.approvalMode,
      affectsBalance: status === 'APPROVED',
      createdBy: actorUserId,
      approvedBy: approverId,
      clientKey: clientKey || null
    };
  }

  /* ------------------------------------------------------------- setujui */

  /**
   * Setujui transaksi PENDING (hanya bukan pembuatnya).
   *
   * Pemisahan tugas: orang yang mencatat tidak boleh menyetujui transaksinya
   * sendiri (`CHECK approved_by_user_id <> created_by_user_id` di tabel).
   */
  async approveTransaction({ organizationId, transactionId, actorUserId, now = Date.now() }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }

    const tx = this.db.prepare(`
      SELECT * FROM finance_transactions WHERE id = ? AND organization_id = ?
    `).bind(transactionId, organizationId).first();
    if (!tx) {
      throw new FinanceError('Transaksi tidak ditemukan', 404, 'TRANSACTION_NOT_FOUND');
    }
    if (tx.status !== 'PENDING') {
      throw new FinanceError('Hanya transaksi PENDING yang bisa disetujui', 409, 'TRANSACTION_NOT_PENDING');
    }
    if (tx.created_by_user_id === actorUserId) {
      throw new FinanceError('Pembuat transaksi tidak boleh menyetujui transaksinya sendiri', 403, 'SELF_APPROVAL_FORBIDDEN');
    }

    // Periode CLOSED membekukan angka. Saat tutup buku hanya baris APPROVED yang
    // dikunci, jadi transaksi PENDING bertanggal di periode tertutup masih
    // "menunggu" di luar hitungan — dan menyetujuinya belakangan akan mengubah
    // saldo yang sudah dilaporkan ke donatur. Karena itu pemeriksaan yang sama
    // dengan `recordTransaction` diulang DI SINI, bukan hanya saat pencatatan.
    this.assertNotLocked({
      organizationId,
      accountId: tx.account_id,
      occurredOn: tx.occurred_on
    });

    const approvedAt = new Date(now).toISOString();

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        UPDATE finance_transactions
        SET status = 'APPROVED', approved_by_user_id = ?, approved_at = ?, updated_at = ?
        WHERE id = ? AND status = 'PENDING'
      `).bind(actorUserId, approvedAt, approvedAt, transactionId).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_transactions', ?, 'APPROVE', ?, ?, ?, ?)
      `).bind(
        generateId('fae'), organizationId, transactionId, actorUserId,
        JSON.stringify({ status: 'PENDING' }),
        JSON.stringify({ status: 'APPROVED', approvedBy: actorUserId, approvedAt }),
        null
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id: transactionId,
      status: 'APPROVED',
      approvedBy: actorUserId,
      approvedAt,
      affectsBalance: true
    };
  }

  /* ------------------------------------------------------------- tolak */

  /**
   * Tolak transaksi PENDING + alasan.
   *
   * Alasan wajib minimal 3 karakter dan disimpan di audit (status REJECTED).
   * Baris asli tidak dihapus — ia tetap ada sebagai catatan permintaan yang
   * ditolak.
   */
  async rejectTransaction({ organizationId, transactionId, actorUserId, reason, now = Date.now() }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length < MIN_REASON) {
      throw new FinanceError('Alasan penolakan wajib diisi (minimal 3 karakter)', 400, 'REASON_REQUIRED');
    }

    const tx = this.db.prepare(`
      SELECT * FROM finance_transactions WHERE id = ? AND organization_id = ?
    `).bind(transactionId, organizationId).first();
    if (!tx) {
      throw new FinanceError('Transaksi tidak ditemukan', 404, 'TRANSACTION_NOT_FOUND');
    }
    if (tx.status !== 'PENDING') {
      throw new FinanceError('Hanya transaksi PENDING yang bisa ditolak', 409, 'TRANSACTION_NOT_PENDING');
    }

    const rejectedAt = new Date(now).toISOString();

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        UPDATE finance_transactions
        SET status = 'REJECTED', updated_at = ?
        WHERE id = ? AND status = 'PENDING'
      `).bind(rejectedAt, transactionId).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_transactions', ?, 'REJECT', ?, ?, ?, ?)
      `).bind(
        generateId('fae'), organizationId, transactionId, actorUserId,
        JSON.stringify({ status: 'PENDING' }),
        JSON.stringify({ status: 'REJECTED', rejectedBy: actorUserId, rejectedAt }),
        trimmed
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id: transactionId,
      status: 'REJECTED',
      rejectedBy: actorUserId,
      rejectedAt,
      reason: trimmed
    };
  }

  /* ------------------------------------------------------------- batalkan */

  /**
   * Batalkan transaksi APPROVED + alasan.
   *
   * `VOID` tidak menghapus baris dan tidak mengubah saldo: efek aslinya tetap
   * tercatat di ledger. Jejak audit ditulis (`action = 'VOID'`). Transaksi
   * yang sudah `VOID` tidak bisa di-void lagi.
   */
  async voidTransaction({ organizationId, transactionId, actorUserId, reason, now = Date.now() }) {
    if (!organizationId || !actorUserId) {
      throw new FinanceError('Sesi tidak sah', 401, 'NO_ACTOR');
    }
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length < MIN_REASON) {
      throw new FinanceError('Alasan pembatalan wajib diisi (minimal 3 karakter)', 400, 'REASON_REQUIRED');
    }

    const tx = this.db.prepare(`
      SELECT * FROM finance_transactions WHERE id = ? AND organization_id = ?
    `).bind(transactionId, organizationId).first();
    if (!tx) {
      throw new FinanceError('Transaksi tidak ditemukan', 404, 'TRANSACTION_NOT_FOUND');
    }
    if (tx.status !== 'APPROVED') {
      throw new FinanceError('Hanya transaksi APPROVED yang bisa dibatalkan', 409, 'TRANSACTION_NOT_APPROVED');
    }

    // VOID mengeluarkan baris dari saldo (hanya APPROVED yang dihitung), jadi ia
    // mengubah angka periode. Untuk transaksi di periode CLOSED satu-satunya
    // jalan yang sah adalah `createReversal` di periode yang masih terbuka.
    this.assertNotLocked({
      organizationId,
      accountId: tx.account_id,
      occurredOn: tx.occurred_on
    });

    const voidedAt = new Date(now).toISOString();

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        UPDATE finance_transactions
        SET status = 'VOID', voided_by_user_id = ?, voided_at = ?, void_reason = ?, updated_at = ?
        WHERE id = ? AND status = 'APPROVED'
      `).bind(actorUserId, voidedAt, trimmed, voidedAt, transactionId).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, entity_table, entity_id, action, actor_user_id, before_json, after_json, reason)
        VALUES (?, ?, 'finance_transactions', ?, 'VOID', ?, ?, ?, ?)
      `).bind(
        generateId('fae'), organizationId, transactionId, actorUserId,
        JSON.stringify({ status: 'APPROVED' }),
        JSON.stringify({ status: 'VOID', voidedBy: actorUserId, voidedAt }),
        trimmed
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      id: transactionId,
      status: 'VOID',
      voidedBy: actorUserId,
      voidedAt,
      reason: trimmed,
      affectsBalance: false
    };
  }
}
