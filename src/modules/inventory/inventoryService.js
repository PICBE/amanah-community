import { generateId } from '../../core/crypto.js';

/**
 * Inventaris — STOK OPNAME (Bagian B).
 *
 * Aturan yang dikunci:
 *
 *   1. **Riwayat tidak pernah dihapus.** Stok opname tidak menghapus atau
 *      menimpa `inventory_movements` lama. Selisih dicatat sebagai gerakan
 *      BARU bertipe ADJUSTMENT yang menunjuk stok opname asalnya.
 *   2. **Selisih nol tidak membuat apa pun.** Baris dengan
 *      `physical_qty = recorded_qty` tetap disimpan sebagai bukti barang sudah
 *      dihitung, tetapi tidak menghasilkan movement. Membuat adjustment 0 akan
 *      mengotori kartu stok dengan baris tak bermakna.
 *   3. **Alasan wajib bila ada selisih.** Ditegakkan dua kali: CHECK di
 *      database (baris tanpa alasan tidak bisa ada) dan pemeriksaan di sini
 *      supaya pesannya bisa dibaca manusia.
 *   4. **COMPLETED terkunci.** Setelah selesai, kepala dan barisnya tidak bisa
 *      diubah — trigger di database menolaknya walaupun ada jalur tulis lain.
 *   5. **Stok setelah opname = fisik.** Karena ADJUSTMENT dihitung dari selisih
 *      terhadap catatan pada saat itu, total saldo akhir sama dengan angka
 *      yang dihitung petugas.
 */

const MAX_ROWS = 500;

/** Tipe movement yang mengurangi stok (kuantitas negatif). */
const OUTBOUND_TYPES = new Set(['TRANSFER_OUT', 'DISTRIBUTION', 'ADJUST_DAMAGED', 'ADJUST_LOST']);

export class InventoryError extends Error {
  constructor(message, status = 400, code = 'INVENTORY_ERROR') {
    super(message);
    this.name = 'InventoryError';
    this.status = status;
    this.code = code;
  }
}

function assertDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new InventoryError(`${label} harus berformat YYYY-MM-DD`, 400, 'INVALID_DATE');
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new InventoryError(`${label} bukan tanggal yang sah`, 400, 'INVALID_DATE');
  }
  return value;
}

function assertInteger(value, label, { min = null, allowNegative = true } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n)) {
    throw new InventoryError(`${label} harus bilangan bulat`, 400, 'INVALID_QUANTITY');
  }
  if (!allowNegative && n < 0) {
    throw new InventoryError(`${label} tidak boleh negatif`, 400, 'INVALID_QUANTITY');
  }
  if (min !== null && n < min) {
    throw new InventoryError(`${label} minimal ${min}`, 400, 'INVALID_QUANTITY');
  }
  return n;
}

export class InventoryService {
  constructor(db) {
    this.db = db;
  }

  /* --------------------------------------------------------------- stok */

  /**
   * Stok tercatat sebuah barang pada organisasi tertentu.
   *
   * Hanya movement APPROVED yang dihitung — draft dan void bukan stok nyata.
   * Tanda kuantitas ditentukan oleh TIPE, bukan oleh nilai di kolom: nilai
   * negatif yang tersimpan karena salah input tidak boleh diam-diam
   * membalik arah gerakan.
   *
   * Pengecualiannya ADJUSTMENT (hasil stok opname): di situlah tanda memang
   * bermakna, karena satu tipe menampung dua arah — kelebihan hitung (fisik
   * lebih banyak dari catatan, positif) dan kekurangan (negatif). Kalau
   * ADJUSTMENT dihitung ABS seperti tipe lain, opname yang menemukan barang
   * HILANG justru menambah stok, dan aturan "stok setelah opname = fisik"
   * tidak lagi berlaku.
   */
  currentStock({ organizationId, itemId }) {
    const row = this.db.prepare(`
      SELECT
        COALESCE(SUM(CASE
          WHEN movement_type = 'ADJUSTMENT' THEN quantity
          WHEN movement_type IN ('TRANSFER_OUT','DISTRIBUTION','ADJUST_DAMAGED','ADJUST_LOST')
            THEN -ABS(quantity)
          ELSE ABS(quantity) END), 0) AS qty
      FROM inventory_movements
      WHERE organization_id = ? AND item_id = ? AND status = 'APPROVED'
    `).bind(organizationId, itemId).first();
    return Number((row && row.qty) || 0);
  }

  /* ------------------------------------------------------------ daftar */

  listStocktakes({ organizationId, unitId = null, status = null, limit = MAX_ROWS }) {
    const rows = this.db.prepare(`
      SELECT s.*, u.name AS unit_name
      FROM inventory_stocktakes s
      LEFT JOIN organization_units u ON u.id = s.unit_id
      WHERE s.organization_id = ?
        AND (? IS NULL OR s.unit_id = ?)
        AND (? IS NULL OR s.status = ?)
      ORDER BY s.started_at DESC
      LIMIT ?
    `).bind(
      organizationId, unitId, unitId, status, status,
      Math.min(Math.max(Number(limit) || MAX_ROWS, 1), MAX_ROWS)
    ).all().results;

    return (rows || []).map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      unitId: r.unit_id,
      unitName: r.unit_name || null,
      locationId: r.location_id,
      stocktakeNo: r.stocktake_no,
      periodLabel: r.period_label,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      status: r.status,
      performedBy: r.performed_by,
      approvedBy: r.approved_by,
      totalItems: Number(r.total_items || 0),
      totalDifference: Number(r.total_difference || 0),
      notes: r.notes
    }));
  }

  getStocktake({ organizationId, stocktakeId }) {
    const head = this.db.prepare(`
      SELECT s.*, u.name AS unit_name
      FROM inventory_stocktakes s
      LEFT JOIN organization_units u ON u.id = s.unit_id
      WHERE s.id = ? AND s.organization_id = ?
    `).bind(stocktakeId, organizationId).first();

    if (!head) {
      throw new InventoryError('Stok opname tidak ditemukan', 404, 'STOCKTAKE_NOT_FOUND');
    }

    const lines = this.db.prepare(`
      SELECT l.*, i.name AS item_name, i.sku, i.uom
      FROM inventory_stocktake_lines l
      JOIN inventory_items i ON i.id = l.item_id
      WHERE l.stocktake_id = ?
      ORDER BY i.name ASC
    `).bind(stocktakeId).all().results || [];

    return {
      id: head.id,
      organizationId: head.organization_id,
      unitId: head.unit_id,
      unitName: head.unit_name || null,
      locationId: head.location_id,
      stocktakeNo: head.stocktake_no,
      periodLabel: head.period_label,
      startedAt: head.started_at,
      completedAt: head.completed_at,
      status: head.status,
      performedBy: head.performed_by,
      approvedBy: head.approved_by,
      totalItems: Number(head.total_items || 0),
      totalDifference: Number(head.total_difference || 0),
      notes: head.notes,
      lines: lines.map((l) => ({
        id: l.id,
        itemId: l.item_id,
        itemName: l.item_name,
        sku: l.sku,
        uom: l.uom,
        recordedQty: Number(l.recorded_qty),
        physicalQty: Number(l.physical_qty),
        difference: Number(l.difference),
        reason: l.reason
      }))
    };
  }

  /* ------------------------------------------------------------- buat */

  /** Nomor berita acara: SO-YYYYMMDD-<urut harian>. */
  nextStocktakeNo(organizationId, dateIso) {
    const prefix = `SO-${dateIso.replace(/-/g, '')}`;
    const row = this.db.prepare(`
      SELECT stocktake_no FROM inventory_stocktakes
      WHERE organization_id = ? AND stocktake_no LIKE ?
      ORDER BY stocktake_no DESC LIMIT 1
    `).bind(organizationId, `${prefix}-%`).first();
    const lastNo = row ? Number(String(row.stocktake_no).split('-').pop()) : 0;
    return `${prefix}-${String((Number.isFinite(lastNo) ? lastNo : 0) + 1).padStart(3, '0')}`;
  }

  async createStocktake({
    organizationId,
    unitId = null,
    locationId = null,
    periodLabel = null,
    notes = null,
    performedBy,
    now = Date.now()
  }) {
    if (!organizationId || !performedBy) {
      throw new InventoryError('Sesi tidak sah', 401, 'NO_ACTOR');
    }

    if (unitId) {
      const unit = this.db
        .prepare('SELECT id FROM organization_units WHERE id = ? AND organization_id = ?')
        .bind(unitId, organizationId).first();
      if (!unit) {
        throw new InventoryError('Unit tidak ditemukan pada organisasi ini', 404, 'UNIT_NOT_FOUND');
      }
    }

    // Nomor mengikuti tanggal berjalan; kalau bentrok (dua petugas bersamaan),
    // UNIQUE menolak dan pemanggil boleh mengulang — lebih baik gagal jelas
    // daripada dua berita acara bernomor sama.
    const today = new Date(now).toISOString().slice(0, 10);
    const id = generateId('sot');
    const stocktakeNo = this.nextStocktakeNo(organizationId, today);

    this.db.prepare(`
      INSERT INTO inventory_stocktakes (
        id, organization_id, unit_id, location_id, stocktake_no, period_label,
        status, performed_by, notes
      ) VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)
    `).bind(id, organizationId, unitId, locationId, stocktakeNo, periodLabel, performedBy, notes).run();

    return this.getStocktake({ organizationId, stocktakeId: id });
  }

  /* ---------------------------------------------------- baris hitung fisik */

  /**
   * Tambah/perbarui satu baris hitung fisik.
   *
   * `recordedQty` sengaja TIDAK diterima dari klien: angka catatan diambil dari
   * database saat baris dibuat. Kalau klien boleh mengirimnya, selisih bisa
   * dibuat tampak nol dengan mengarang angka catatan.
   */
  async addLine({ organizationId, stocktakeId, itemId, physicalQty, reason = null }) {
    const head = this.db.prepare(`
      SELECT id, status FROM inventory_stocktakes WHERE id = ? AND organization_id = ?
    `).bind(stocktakeId, organizationId).first();

    if (!head) {
      throw new InventoryError('Stok opname tidak ditemukan', 404, 'STOCKTAKE_NOT_FOUND');
    }
    if (head.status === 'COMPLETED') {
      throw new InventoryError(
        'Stok opname yang sudah COMPLETED tidak bisa diubah',
        409,
        'STOCKTAKE_COMPLETED'
      );
    }

    const item = this.db.prepare(`
      SELECT id, name, uom FROM inventory_items WHERE id = ? AND organization_id = ?
    `).bind(itemId, organizationId).first();
    if (!item) {
      throw new InventoryError('Barang tidak ditemukan', 404, 'ITEM_NOT_FOUND');
    }

    const physical = assertInteger(physicalQty, 'physicalQty', { min: 0, allowNegative: false });
    const recorded = this.currentStock({ organizationId, itemId });
    const difference = physical - recorded;

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (difference !== 0 && trimmedReason.length < 3) {
      throw new InventoryError(
        `Selisih ${difference} pada "${item.name}" wajib disertai alasan`,
        400,
        'REASON_REQUIRED'
      );
    }

    const existing = this.db.prepare(
      'SELECT id FROM inventory_stocktake_lines WHERE stocktake_id = ? AND item_id = ?'
    ).bind(stocktakeId, itemId).first();

    if (existing) {
      // Hitung ulang barang yang sama boleh (petugas salah hitung), tetapi
      // angka catatannya tetap angka sekarang, bukan yang lama.
      this.db.prepare(`
        UPDATE inventory_stocktake_lines
        SET recorded_qty = ?, physical_qty = ?, difference = ?, reason = ?
        WHERE id = ?
      `).bind(recorded, physical, difference, difference !== 0 ? trimmedReason : null, existing.id).run();
    } else {
      this.db.prepare(`
        INSERT INTO inventory_stocktake_lines
          (id, stocktake_id, organization_id, item_id, recorded_qty, physical_qty, difference, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        generateId('stl'), stocktakeId, organizationId, itemId,
        recorded, physical, difference, difference !== 0 ? trimmedReason : null
      ).run();
    }

    return this.getStocktake({ organizationId, stocktakeId });
  }

  /* ------------------------------------------------------------- selesai */

  /**
   * Selesaikan stok opname: tulis ADJUSTMENT untuk SETIAP selisih bukan nol,
   * lalu kunci kepala dan barisnya.
   *
   * Atomik. Bila satu baris gagal, tidak ada adjustment setengah jadi yang
   * tertinggal — kalau tidak, stok dan berita acara akan bercerita beda.
   */
  async completeStocktake({ organizationId, stocktakeId, approvedBy, now = Date.now() }) {
    const head = this.db.prepare(`
      SELECT * FROM inventory_stocktakes WHERE id = ? AND organization_id = ?
    `).bind(stocktakeId, organizationId).first();

    if (!head) {
      throw new InventoryError('Stok opname tidak ditemukan', 404, 'STOCKTAKE_NOT_FOUND');
    }
    if (head.status === 'COMPLETED') {
      throw new InventoryError('Stok opname ini sudah selesai', 409, 'STOCKTAKE_COMPLETED');
    }

    const lines = this.db.prepare(
      'SELECT * FROM inventory_stocktake_lines WHERE stocktake_id = ? ORDER BY item_id'
    ).bind(stocktakeId).all().results || [];

    if (lines.length === 0) {
      throw new InventoryError(
        'Stok opname tanpa satu pun baris tidak bisa diselesaikan',
        400,
        'NO_LINES'
      );
    }

    // Alasan wajib diperiksa ulang di sini: baris bisa saja masuk lewat jalur
    // lain, dan trigger database hanya menjaga bentuk, bukan keberadaan alasan
    // untuk selisih yang dihitung ulang.
    for (const line of lines) {
      if (Number(line.difference) !== 0 && !(line.reason && String(line.reason).trim().length >= 3)) {
        throw new InventoryError(
          `Baris ${line.item_id} punya selisih tanpa alasan; lengkapi dulu`,
          400,
          'REASON_REQUIRED'
        );
      }
    }

    const completedAt = new Date(now).toISOString();
    const occurredOn = completedAt.slice(0, 10);
    let adjustCount = 0;

    this.db.exec('BEGIN');
    try {
      for (const line of lines) {
        const difference = Number(line.difference);
        // Selisih nol: dicatat sebagai sudah dihitung, TIDAK menghasilkan
        // movement. Inilah bedanya "sudah dicek dan cocok" dengan "belum dicek".
        if (difference === 0) continue;

        this.db.prepare(`
          INSERT INTO inventory_movements (
            id, organization_id, item_id, unit_id, location_id, movement_type,
            quantity, occurred_on, note, stocktake_id, status, approval_mode,
            created_by_user_id, approved_by_user_id, approved_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'ADJUSTMENT', ?, ?, ?, ?, 'APPROVED', 'SIMPLE', ?, ?, ?, ?, ?)
        `).bind(
          generateId('imv'), organizationId, line.item_id, head.unit_id, head.location_id,
          difference, occurredOn, line.reason, stocktakeId,
          head.performed_by, approvedBy || null, completedAt, completedAt, completedAt
        ).run();
        adjustCount += 1;
      }

      const totalDifference = lines.reduce((sum, l) => sum + Number(l.difference), 0);

      this.db.prepare(`
        UPDATE inventory_stocktakes
        SET status = 'COMPLETED', completed_at = ?, approved_by = ?,
            total_items = ?, total_difference = ?, updated_at = ?
        WHERE id = ? AND organization_id = ?
      `).bind(
        completedAt, approvedBy || null, lines.length, totalDifference, completedAt,
        stocktakeId, organizationId
      ).run();

      this.db.prepare(`
        INSERT INTO finance_audit_events
          (id, organization_id, unit_id, entity_table, entity_id, action, actor_user_id, after_json)
        VALUES (?, ?, ?, 'inventory_movements', ?, 'APPROVE', ?, ?)
      `).bind(
        generateId('fae'), organizationId, head.unit_id, stocktakeId, approvedBy || head.performed_by,
        JSON.stringify({ stocktakeId, lines: lines.length, adjustments: adjustCount, totalDifference })
      ).run();

      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    return {
      ...this.getStocktake({ organizationId, stocktakeId }),
      adjustments: adjustCount
    };
  }
}
