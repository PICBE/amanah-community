import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { FinanceService, FinanceError } from '../../src/modules/finance/financeService.js';

/**
 * Regresi modul keuangan — berpasangan dengan
 * `docs/security/keuangan-otorisasi.md`.
 *
 * Modul ini belum punya rute HTTP, jadi semua pemeriksaan dijalankan langsung
 * ke lapisan layanan. Aturan yang paling mahal bila salah (siapa boleh membuka
 * kembali buku, apa yang terjadi pada periode tertutup, bagaimana koreksi
 * ditulis) harus punya uji sebelum rutenya lahir.
 */

const ORG = 'org_utama';
const OTHER_ORG = 'org_lain';
const ACCOUNT = 'acc_kas';

let seq = 0;

function mkUser(db, label) {
  const id = `usr_${label}_${++seq}`;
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

function roleId(db, code) {
  const row = db.prepare('SELECT id FROM roles WHERE code = ?').bind(code).first();
  assert.ok(row, `peran ${code} harus tersedia dari migrasi`);
  return row.id;
}

function mkOrgMembership(db, userId, organizationId, roleCode) {
  db.prepare(`
    INSERT INTO organization_memberships (id, user_id, organization_id, role_id, status)
    VALUES (?, ?, ?, ?, 'ACTIVE')
  `).bind(`om_${++seq}`, userId, organizationId, roleId(db, roleCode)).run();
}

function mkAccount(db, id, organizationId) {
  db.prepare(`
    INSERT INTO finance_accounts (id, organization_id, code, name, account_type)
    VALUES (?, ?, ?, ?, 'CASH')
  `).bind(id, organizationId, id.toUpperCase(), `Kas ${id}`).run();
}

function mkTransaction(db, opts) {
  db.prepare(`
    INSERT INTO finance_transactions (
      id, organization_id, account_id, direction, amount, occurred_on, description,
      status, approval_mode, created_by_user_id, approved_by_user_id, approved_at
    ) VALUES (?, ?, ?, 'IN', ?, ?, 'Donasi', ?, ?, ?, ?, ?)
  `).bind(
    opts.id, opts.organizationId, opts.accountId, opts.amount, opts.occurredOn,
    opts.status || 'APPROVED', opts.mode || 'SIMPLE',
    opts.createdBy, opts.approvedBy || null,
    opts.approvedBy ? `${opts.occurredOn}T00:00:00.000Z` : null
  ).run();
}

/** Satu organisasi siap pakai: pemilik, bendahara, akun kas, dan orang luar. */
function world() {
  const db = createTestDatabase();
  const owner = mkUser(db, 'pemilik');
  const treasurer = mkUser(db, 'bendahara');
  const outsider = mkUser(db, 'orangluar');

  mkOrg(db, ORG, 'ORG_UTAMA', owner);
  mkOrg(db, OTHER_ORG, 'ORG_LAIN', outsider);
  mkAccount(db, ACCOUNT, ORG);

  mkOrgMembership(db, owner, ORG, 'ORG_OWNER');
  // Bendahara adalah peran tingkat unit: cukup untuk menutup buku, TIDAK cukup
  // untuk membukanya kembali.
  mkOrgMembership(db, treasurer, ORG, 'BENDAHARA');

  return { db, svc: new FinanceService(db), owner, treasurer, outsider };
}

function closeNovember(svc, db, actorUserId) {
  mkTransaction(db, {
    id: `tx_${++seq}`, organizationId: ORG, accountId: ACCOUNT,
    amount: 5000, occurredOn: '2026-11-10', createdBy: actorUserId
  });
  return svc.closePeriod({
    organizationId: ORG,
    accountId: ACCOUNT,
    periodStart: '2026-11-01',
    periodKind: 'MONTHLY',
    actorUserId,
    now: Date.parse('2026-12-01T00:00:00.000Z')
  });
}

describe('(finance) pembalik: pemisahan tugas dijaga skema', () => {
  it('SIMPLE: pembalik langsung APPROVED tanpa penyetuju palsu', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_asli', organizationId: ORG, accountId: ACCOUNT,
      amount: 5000, occurredOn: '2026-11-10', createdBy: treasurer, approvedBy: owner
    });

    const result = await svc.createReversal({
      organizationId: ORG, transactionId: 'tx_asli',
      occurredOn: '2026-12-05', actorUserId: treasurer
    });

    assert.equal(result.status, 'APPROVED');
    assert.equal(result.affectsBalance, true);
    assert.equal(result.direction, 'OUT');
    // Sebelum diperbaiki, kolom ini diisi id pembuat sendiri sehingga CHECK
    // `approved_by_user_id <> created_by_user_id` menggagalkan SEMUA pembalik.
    assert.equal(result.approvedBy, null);
  });

  it('STRICT: pembalik lahir PENDING dan belum menggeser saldo', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_asli', organizationId: ORG, accountId: ACCOUNT,
      amount: 5000, occurredOn: '2026-11-10', createdBy: treasurer,
      approvedBy: owner, mode: 'STRICT'
    });

    const range = { organizationId: ORG, accountId: ACCOUNT, start: '2026-12-01', end: '2026-12-31' };
    const before = svc.totalsInRange(range);
    const result = await svc.createReversal({
      organizationId: ORG, transactionId: 'tx_asli',
      occurredOn: '2026-12-05', actorUserId: treasurer
    });

    assert.equal(result.status, 'PENDING');
    assert.equal(result.affectsBalance, false);
    assert.deepEqual(svc.totalsInRange(range), before);
  });

  it('baris asal tidak pernah disentuh', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_asli', organizationId: ORG, accountId: ACCOUNT,
      amount: 5000, occurredOn: '2026-11-10', createdBy: treasurer, approvedBy: owner
    });

    await svc.createReversal({
      organizationId: ORG, transactionId: 'tx_asli',
      occurredOn: '2026-12-05', actorUserId: treasurer
    });

    const original = db.prepare(
      'SELECT status, amount, reverses_id, direction FROM finance_transactions WHERE id = ?'
    ).bind('tx_asli').first();
    assert.equal(original.status, 'APPROVED');
    assert.equal(original.amount, 5000);
    assert.equal(original.direction, 'IN');
    assert.equal(original.reverses_id, null);
  });
});

describe('(finance) periode: kunci, buka ulang, dan isolasi tenant', () => {
  it('bendahara boleh menutup buku', async () => {
    const { db, svc, treasurer } = world();
    const period = await closeNovember(svc, db, treasurer);
    assert.equal(period.status, 'CLOSED');
    assert.equal(period.closingBalance, 5000);
  });

  it('bendahara TIDAK boleh membuka kembali (403)', async () => {
    const { db, svc, treasurer } = world();
    const period = await closeNovember(svc, db, treasurer);

    await assert.rejects(
      () => svc.reopenPeriod({
        organizationId: ORG, periodId: period.id, actorUserId: treasurer,
        reason: 'Salah hitung total penerimaan bulan lalu'
      }),
      (err) => {
        assert.ok(err instanceof FinanceError);
        assert.equal(err.status, 403);
        assert.equal(err.code, 'REOPEN_FORBIDDEN');
        return true;
      }
    );

    const after = db.prepare('SELECT status, reopen_count FROM finance_periods WHERE id = ?')
      .bind(period.id).first();
    assert.equal(after.status, 'CLOSED');
    assert.equal(after.reopen_count, 0);
  });

  it('ORG_OWNER boleh, dan alasannya tercatat di baris + audit', async () => {
    const { db, svc, owner, treasurer } = world();
    const period = await closeNovember(svc, db, treasurer);

    const result = await svc.reopenPeriod({
      organizationId: ORG, periodId: period.id, actorUserId: owner,
      reason: '  Bukti kas keluar November baru ditemukan  '
    });

    assert.equal(result.status, 'OPEN');
    assert.equal(result.reopenCount, 1);
    assert.equal(result.reopenReason, 'Bukti kas keluar November baru ditemukan');

    const audit = db.prepare(`
      SELECT actor_user_id, reason FROM finance_audit_events
      WHERE entity_id = ? AND action = 'REOPEN'
    `).bind(period.id).first();
    assert.ok(audit, 'audit REOPEN wajib ada');
    assert.equal(audit.actor_user_id, owner);
    assert.equal(audit.reason, 'Bukti kas keluar November baru ditemukan');

    const stillLocked = db.prepare(
      'SELECT COUNT(*) AS n FROM finance_transactions WHERE locked_period_id IS NOT NULL'
    ).first();
    assert.equal(stillLocked.n, 0, 'kunci harus dilepas saat periode dibuka');
  });

  it('periode organisasi lain menjawab 404, bukan 403', async () => {
    const { db, svc, owner, treasurer, outsider } = world();
    mkAccount(db, 'acc_lain', OTHER_ORG);
    const period = await closeNovember(svc, db, treasurer);

    // `outsider` adalah ORG_OWNER di organisasinya sendiri, jadi 403 akan
    // memberi tahu bahwa periode tersebut memang ada.
    await assert.rejects(
      () => svc.reopenPeriod({
        organizationId: OTHER_ORG, periodId: period.id, actorUserId: outsider,
        reason: 'Mencoba membuka periode milik organisasi lain'
      }),
      (err) => {
        assert.equal(err.status, 404);
        assert.equal(err.code, 'PERIOD_NOT_FOUND');
        return true;
      }
    );
  });

  it('alasan kurang dari 10 karakter ditolak', async () => {
    const { db, svc, owner, treasurer } = world();
    const period = await closeNovember(svc, db, treasurer);

    await assert.rejects(
      () => svc.reopenPeriod({
        organizationId: ORG, periodId: period.id, actorUserId: owner, reason: 'salah'
      }),
      (err) => {
        assert.equal(err.status, 400);
        assert.equal(err.code, 'REASON_REQUIRED');
        return true;
      }
    );
  });

  it('periode tertutup menolak transaksi bertanggal di dalamnya', async () => {
    const { db, svc, treasurer } = world();
    await closeNovember(svc, db, treasurer);

    assert.throws(
      () => svc.assertNotLocked({ organizationId: ORG, accountId: ACCOUNT, occurredOn: '2026-11-15' }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'PERIOD_LOCKED');
        assert.match(err.message, /2026-11/);
        return true;
      }
    );

    assert.equal(
      svc.assertNotLocked({ organizationId: ORG, accountId: ACCOUNT, occurredOn: '2026-12-05' }),
      true
    );
  });

  it('menutup periode yang sama dua kali ditolak', async () => {
    const { db, svc, owner, treasurer } = world();
    await closeNovember(svc, db, treasurer);

    await assert.rejects(
      () => svc.closePeriod({
        organizationId: ORG, accountId: ACCOUNT, periodStart: '2026-11-01',
        periodKind: 'MONTHLY', actorUserId: owner
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'PERIOD_ALREADY_CLOSED');
        return true;
      }
    );
  });
});

/**
 * PENDING tidak dikunci saat tutup buku (ia belum masuk hitungan), jadi
 * pemeriksaan periode harus diulang ketika transaksi itu berubah status.
 * Tanpa itu, angka yang sudah dilaporkan ke donatur bisa berubah belakangan.
 */
function novemberRange() {
  return { organizationId: ORG, accountId: ACCOUNT, start: '2026-11-01', end: '2026-11-30' };
}

describe('(finance) transaksi di periode CLOSED tidak bisa berubah status', () => {
  it('menyetujui PENDING bertanggal periode tertutup ditolak 409', async () => {
    const { db, svc, owner, treasurer } = world();
    db.prepare(`
      INSERT INTO finance_transactions (
        id, organization_id, account_id, direction, amount, occurred_on, description,
        status, approval_mode, created_by_user_id
      ) VALUES ('tx_pending', ?, ?, 'IN', 750000, '2026-11-15', 'Donasi besar', 'PENDING', 'STRICT', ?)
    `).bind(ORG, ACCOUNT, treasurer).run();

    await closeNovember(svc, db, treasurer);
    const before = svc.totalsInRange(novemberRange());

    await assert.rejects(
      () => svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner }),
      (err) => {
        assert.ok(err instanceof FinanceError);
        assert.equal(err.status, 409);
        assert.equal(err.code, 'PERIOD_LOCKED');
        assert.match(err.message, /2026-11/);
        return true;
      }
    );

    const row = db.prepare('SELECT status FROM finance_transactions WHERE id = ?')
      .bind('tx_pending').first();
    assert.equal(row.status, 'PENDING', 'status tidak boleh berubah saat ditolak');
    assert.deepEqual(svc.totalsInRange(novemberRange()), before, 'saldo periode beku tidak bergeser');
  });

  it('membatalkan (VOID) transaksi di periode tertutup ditolak 409', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_approved', organizationId: ORG, accountId: ACCOUNT,
      amount: 400000, occurredOn: '2026-11-20', createdBy: treasurer, approvedBy: owner
    });

    const period = await closeNovember(svc, db, treasurer);

    await assert.rejects(
      () => svc.voidTransaction({
        organizationId: ORG, transactionId: 'tx_approved',
        actorUserId: owner, reason: 'salah input nominal'
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'PERIOD_LOCKED');
        return true;
      }
    );

    const row = db.prepare('SELECT status, voided_at FROM finance_transactions WHERE id = ?')
      .bind('tx_approved').first();
    assert.equal(row.status, 'APPROVED');
    assert.equal(row.voided_at, null);

    // Saldo yang dibekukan saat tutup buku harus tetap sama dengan hitungan
    // ulang dari ledger: itulah bukti angka periode tidak bisa diubah diam-diam.
    const now = svc.totalsInRange(novemberRange());
    assert.equal(period.closingBalance, now.totalIn - now.totalOut);
  });

  it('koreksi yang sah tetap lewat pembalik di periode terbuka', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_approved', organizationId: ORG, accountId: ACCOUNT,
      amount: 400000, occurredOn: '2026-11-20', createdBy: treasurer, approvedBy: owner
    });
    const period = await closeNovember(svc, db, treasurer);

    const reversal = await svc.createReversal({
      organizationId: ORG, transactionId: 'tx_approved',
      occurredOn: '2026-12-05', actorUserId: treasurer
    });

    assert.equal(reversal.status, 'APPROVED');
    assert.equal(reversal.direction, 'OUT');
    assert.equal(reversal.amount, 400000);

    // Baris asal dan angka periode tertutup tetap utuh.
    const origin = db.prepare('SELECT status, amount FROM finance_transactions WHERE id = ?')
      .bind('tx_approved').first();
    assert.equal(origin.status, 'APPROVED');
    const frozen = svc.totalsInRange(novemberRange());
    assert.equal(period.closingBalance, frozen.totalIn - frozen.totalOut);
  });

  it('menolak (REJECT) transaksi PENDING di periode tertutup tetap boleh: saldo tidak berubah', async () => {
    const { db, svc, owner, treasurer } = world();
    db.prepare(`
      INSERT INTO finance_transactions (
        id, organization_id, account_id, direction, amount, occurred_on, description,
        status, approval_mode, created_by_user_id
      ) VALUES ('tx_pending', ?, ?, 'IN', 750000, '2026-11-15', 'Donasi besar', 'PENDING', 'STRICT', ?)
    `).bind(ORG, ACCOUNT, treasurer).run();

    await closeNovember(svc, db, treasurer);

    const result = await svc.rejectTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
      reason: 'Bukti transfer tidak ada'
    });
    assert.equal(result.status, 'REJECTED');
  });

  it('di periode yang masih terbuka, setujui dan batalkan tetap jalan', async () => {
    const { db, svc, owner, treasurer } = world();
    db.prepare(`
      INSERT INTO finance_transactions (
        id, organization_id, account_id, direction, amount, occurred_on, description,
        status, approval_mode, created_by_user_id
      ) VALUES ('tx_pending', ?, ?, 'IN', 50000, '2026-12-10', 'Infaq', 'PENDING', 'STRICT', ?)
    `).bind(ORG, ACCOUNT, treasurer).run();

    const approved = await svc.approveTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner
    });
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.affectsBalance, true);

    const voided = await svc.voidTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
      reason: 'dobel catat'
    });
    assert.equal(voided.status, 'VOID');
  });
});

/**
 * Tutup buku menyentuh dua tabel (finance_periods + finance_transactions) dan
 * menulis audit. Kalau salah satu langkah gagal di tengah, tidak boleh ada
 * periode CLOSED yang tertinggal — buku akan tampak terkunci padahal angka
 * penutupannya tidak lengkap. Uji ini menyuntikkan kegagalan tepat pada
 * langkah terakhir (audit) dan memastikan semuanya di-ROLLBACK.
 */
describe('(finance) tutup buku atomik: gagal di tengah tidak meninggalkan apa pun', () => {
  it('kegagalan saat menulis audit membatalkan periode dan kunci baris', async () => {
    const { db, svc, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_nov_atomik', organizationId: ORG, accountId: ACCOUNT,
      amount: 5000, occurredOn: '2026-11-10', createdBy: treasurer
    });

    // Hanya INSERT ke finance_audit_events yang dirusak; sisanya asli.
    const asli = db.prepare.bind(db);
    db.prepare = (query, params) => {
      if (/INSERT INTO finance_audit_events/i.test(query)) {
        throw new Error('gagal disk saat menulis audit');
      }
      return asli(query, params);
    };

    let error = null;
    try {
      await svc.closePeriod({
        organizationId: ORG, accountId: ACCOUNT,
        periodStart: '2026-11-01', periodKind: 'MONTHLY', actorUserId: treasurer
      });
    } catch (e) {
      error = e;
    } finally {
      db.prepare = asli;
    }

    assert.ok(error, 'closePeriod harus melempar, bukan menelan galat');
    assert.match(error.message, /gagal disk/);

    // Tidak ada periode yang tercatat, dan transaksi APPROVED tetap tidak terkunci.
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM finance_periods').first().n, 0);
    assert.equal(
      db.prepare('SELECT locked_period_id FROM finance_transactions WHERE id = ?')
        .bind('tx_nov_atomik').first().locked_period_id,
      null
    );

    // Bukti tambahan: setelah galat hilang, penutupan yang sama berhasil —
    // artinya percobaan gagal itu tidak memblokir apa pun.
    const period = await svc.closePeriod({
      organizationId: ORG, accountId: ACCOUNT,
      periodStart: '2026-11-01', periodKind: 'MONTHLY', actorUserId: treasurer
    });
    assert.equal(period.status, 'CLOSED');
    assert.equal(period.closingBalance, 5000);
  });
});

/* ==========================================================================
 * getSettings — pengaturan per organisasi
 * ========================================================================== */

describe('(finance) getSettings: nilai bawaan dan isolasi tenant', () => {
  it('organisasi tanpa baris pengaturan memakai nilai bawaan yang sama dengan migrasi', () => {
    const { db, svc } = world();
    const settings = svc.getSettings({ organizationId: ORG });

    // Nilai bawaan HARUS sama dengan DEFAULT di migrasi 0019 (mode SIMPLE,
    // ambang 1.000.000, penyetuju terpisah wajib). Kalau berbeda, organisasi
    // baru berperilaku lain sebelum dan sesudah barisnya dibuat.
    assert.deepEqual(settings, {
      approvalMode: 'SIMPLE',
      strictThreshold: 1000000,
      requireSeparateApprover: true
    });

    // Baris tetap tidak dibuat: hanya dibaca.
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM finance_settings').first().n, 0);
  });

  it('mengembalikan nilai milik organisasi itu sendiri, bukan milik tetangga', () => {
    const { db, svc } = world();
    db.prepare(`
      INSERT INTO finance_settings
        (organization_id, approval_mode, strict_threshold, require_separate_approver)
      VALUES (?, 'STRICT', 250000, 0)
    `).bind(OTHER_ORG).run();

    const other = svc.getSettings({ organizationId: OTHER_ORG });
    assert.deepEqual(other, {
      approvalMode: 'STRICT',
      strictThreshold: 250000,
      requireSeparateApprover: false
    });

    // Organisasi lain tidak terpengaruh baris tetangganya: tetap bawaan.
    const mine = svc.getSettings({ organizationId: ORG });
    assert.equal(mine.approvalMode, 'SIMPLE');
    assert.equal(mine.strictThreshold, 1000000);
    assert.equal(mine.requireSeparateApprover, true);
  });

  it('strict_threshold angka teks dari kolom dibaca sebagai Number, bukan string', async () => {
    const { db, svc } = world();
    db.prepare(`
      INSERT INTO finance_settings (organization_id, approval_mode, strict_threshold)
      VALUES (?, 'SIMPLE', '500000')
    `).bind(ORG).run();

    const settings = svc.getSettings({ organizationId: ORG });
    assert.equal(typeof settings.strictThreshold, 'number');
    assert.equal(settings.strictThreshold, 500000);
    // Ambang dari pengaturan benar-benar dipakai saat mencatat: 600.000 >= 500.000.
    const tx = await svc.recordTransaction({
      organizationId: ORG, accountId: ACCOUNT, direction: 'IN', amount: 600000,
      occurredOn: '2026-12-02', description: 'Infaq besar', actorUserId: 'usr_x'
    });
    assert.equal(tx.status, 'PENDING');
  });
});

/* ==========================================================================
 * recordTransaction — pencatatan dan penolakannya
 * ========================================================================== */

/** Akun dana terikat: alamat terkunci untuk satu tujuan penggunaan. */
function mkRestrictedAccount(db, id, purpose) {
  db.prepare(`
    INSERT INTO finance_accounts
      (id, organization_id, code, name, account_type, fund_restriction, fund_purpose)
    VALUES (?, ?, ?, ?, 'BANK', 'RESTRICTED', ?)
  `).bind(id, ORG, id.toUpperCase(), `Dana ${id}`, purpose).run();
}

describe('(finance) recordTransaction: pencatatan sah dan penolakan', () => {
  it('transaksi valid tersimpan lengkap beserta audit CREATE', async () => {
    const { db, svc, treasurer } = world();
    const tx = await svc.recordTransaction({
      organizationId: ORG,
      accountId: ACCOUNT,
      direction: 'IN',
      amount: 150000,
      occurredOn: '2026-12-02',
      description: 'Infaq Jumat',
      counterparty: 'Jamaah',
      actorUserId: treasurer
    });

    assert.equal(tx.status, 'APPROVED', 'mode SIMPLE di bawah ambang lahir langsung APPROVED');
    assert.equal(tx.affectsBalance, true);
    assert.equal(tx.approvedBy, null, 'SIMPLE tidak mengisi penyetuju (CHECK melarang pembuat = penyetuju)');

    const row = db.prepare(`
      SELECT organization_id, account_id, direction, amount, occurred_on, description,
             counterparty, status, approval_mode, created_by_user_id, approved_by_user_id
      FROM finance_transactions WHERE id = ?
    `).bind(tx.id).first();
    // Fila D1 llega con prototipo null: se copia antes de comparar.
    assert.deepEqual({ ...row }, {
      organization_id: ORG,
      account_id: ACCOUNT,
      direction: 'IN',
      amount: 150000,
      occurred_on: '2026-12-02',
      description: 'Infaq Jumat',
      counterparty: 'Jamaah',
      status: 'APPROVED',
      approval_mode: 'SIMPLE',
      created_by_user_id: treasurer,
      approved_by_user_id: null
    });

    const audit = db.prepare(`
      SELECT entity_table, action, actor_user_id, reason FROM finance_audit_events
      WHERE entity_id = ?
    `).bind(tx.id).all().results;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].entity_table, 'finance_transactions');
    assert.equal(audit[0].action, 'CREATE');
    assert.equal(audit[0].actor_user_id, treasurer);
    assert.equal(audit[0].reason, 'Infaq Jumat');
  });

  it('tanggal di periode CLOSED ditolak sebelum baris apa pun ditulis', async () => {
    const { db, svc, treasurer } = world();
    await closeNovember(svc, db, treasurer);
    const before = db.prepare('SELECT COUNT(*) AS n FROM finance_transactions').first().n;

    await assert.rejects(
      () => svc.recordTransaction({
        organizationId: ORG, accountId: ACCOUNT, direction: 'OUT', amount: 20000,
        occurredOn: '2026-11-20', description: 'Beli ATK', actorUserId: treasurer
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'PERIOD_LOCKED');
        return true;
      }
    );

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM finance_transactions').first().n, before,
      'penolakan tidak boleh menyisakan baris transaksi'
    );
    // Tanggal di periode yang masih terbuka tetap boleh.
    const ok = await svc.recordTransaction({
      organizationId: ORG, accountId: ACCOUNT, direction: 'OUT', amount: 20000,
      occurredOn: '2026-12-20', description: 'Beli ATK', actorUserId: treasurer
    });
    assert.equal(ok.status, 'APPROVED');
  });

  it('akun RESTRICTED wajib menyebut tujuan penggunaan', async () => {
    const { db, svc, treasurer } = world();
    mkRestrictedAccount(db, 'acc_wakaf', 'Pembangunan masjid');

    for (const kosong of [undefined, null, '', '   ']) {
      await assert.rejects(
        () => svc.recordTransaction({
          organizationId: ORG, accountId: 'acc_wakaf', direction: 'IN', amount: 100000,
          occurredOn: '2026-12-03', description: 'Wakaf', actorUserId: treasurer,
          restrictionPurpose: kosong
        }),
        (err) => {
          assert.equal(err.status, 400);
          assert.equal(err.code, 'RESTRICTION_PURPOSE_REQUIRED');
          return true;
        },
        `tujuan kosong ${JSON.stringify(kosong)} harus ditolak`
      );
    }

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM finance_transactions').first().n, 0,
      'tidak ada baris yang lolos tanpa tujuan'
    );

    const ok = await svc.recordTransaction({
      organizationId: ORG, accountId: 'acc_wakaf', direction: 'IN', amount: 100000,
      occurredOn: '2026-12-03', description: 'Wakaf', actorUserId: treasurer,
      restrictionPurpose: 'Pembangunan masjid'
    });
    assert.equal(
      db.prepare('SELECT restriction_purpose FROM finance_transactions WHERE id = ?')
        .bind(ok.id).first().restriction_purpose,
      'Pembangunan masjid'
    );

    // Akun biasa tidak menuntut tujuan.
    const biasa = await svc.recordTransaction({
      organizationId: ORG, accountId: ACCOUNT, direction: 'IN', amount: 1000,
      occurredOn: '2026-12-03', description: 'Infaq', actorUserId: treasurer
    });
    assert.equal(biasa.status, 'APPROVED');
  });

  it('SIMPLE: di bawah ambang APPROVED, tepat di ambang dan di atasnya PENDING', async () => {
    const { db, svc, treasurer } = world();
    const base = {
      organizationId: ORG, accountId: ACCOUNT, direction: 'IN',
      occurredOn: '2026-12-04', description: 'Donasi', actorUserId: treasurer
    };

    const bawah = await svc.recordTransaction({ ...base, amount: 999999 });
    assert.equal(bawah.status, 'APPROVED');
    assert.equal(bawah.approvalMode, 'SIMPLE');

    // Ambang adalah >=, bukan >: 1.000.000 persis sudah butuh persetujuan.
    const tepat = await svc.recordTransaction({ ...base, amount: 1000000 });
    assert.equal(tepat.status, 'PENDING', 'tepat di ambang sudah PENDING');

    const atas = await svc.recordTransaction({ ...base, amount: 1500000 });
    assert.equal(atas.status, 'PENDING');
    assert.equal(atas.affectsBalance, false);
    assert.equal(atas.approvedBy, null);
  });

  it('STRICT: nominal sekecil apa pun lahir PENDING dan approval_mode tercatat STRICT', async () => {
    const { db, svc, treasurer } = world();
    db.prepare(`
      INSERT INTO finance_settings (organization_id, approval_mode) VALUES (?, 'STRICT')
    `).bind(ORG).run();

    const tx = await svc.recordTransaction({
      organizationId: ORG, accountId: ACCOUNT, direction: 'OUT', amount: 1,
      occurredOn: '2026-12-05', description: 'Materai', actorUserId: treasurer
    });
    assert.equal(tx.status, 'PENDING');
    assert.equal(tx.approvalMode, 'STRICT');
    assert.equal(tx.affectsBalance, false);
    assert.equal(
      db.prepare('SELECT approval_mode FROM finance_transactions WHERE id = ?')
        .bind(tx.id).first().approval_mode,
      'STRICT'
    );
  });

  it('akun atau nominal organisasi lain ditolak 404 tanpa membocorkan keberadaannya', async () => {
    const { db, svc, treasurer, outsider } = world();
    mkAccount(db, 'acc_lain', OTHER_ORG);

    // Akun milik organisasi lain → 404 ACCOUNT_NOT_FOUND, bukan 403.
    await assert.rejects(
      () => svc.recordTransaction({
        organizationId: ORG, accountId: 'acc_lain', direction: 'IN', amount: 5000,
        occurredOn: '2026-12-06', description: 'Salah akun', actorUserId: treasurer
      }),
      (err) => {
        assert.equal(err.status, 404);
        assert.equal(err.code, 'ACCOUNT_NOT_FOUND');
        return true;
      }
    );

    // Akun nonaktif diperlakukan sama: tidak bisa dipakai.
    db.prepare('UPDATE finance_accounts SET is_active = 0 WHERE id = ?').bind(ACCOUNT).run();
    await assert.rejects(
      () => svc.recordTransaction({
        organizationId: ORG, accountId: ACCOUNT, direction: 'IN', amount: 5000,
        occurredOn: '2026-12-06', description: 'Akun mati', actorUserId: treasurer
      }),
      (err) => {
        assert.equal(err.status, 404);
        assert.equal(err.code, 'ACCOUNT_NOT_FOUND');
        return true;
      }
    );

    // Tanpa sesi (actor kosong) ditolak 401.
    await assert.rejects(
      () => svc.recordTransaction({
        organizationId: ORG, accountId: ACCOUNT, direction: 'IN', amount: 5000,
        occurredOn: '2026-12-06', description: 'Tanpa aktor', actorUserId: null
      }),
      (err) => {
        assert.equal(err.status, 401);
        assert.equal(err.code, 'NO_ACTOR');
        return true;
      }
    );

    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM finance_transactions').first().n, 0);
    assert.ok(outsider, 'organisasi tetangga ada dan tidak tersentuh');
  });

  it('arah dan nominal tidak sah ditolak; kunci klien yang sama tidak menduplikasi', async () => {
    const { db, svc, treasurer } = world();
    const base = {
      organizationId: ORG, accountId: ACCOUNT, direction: 'IN', amount: 5000,
      occurredOn: '2026-12-07', description: 'Infaq', actorUserId: treasurer
    };

    await assert.rejects(() => svc.recordTransaction({ ...base, direction: 'SIDEWAYS' }), (err) => {
      assert.equal(err.code, 'INVALID_DIRECTION');
      return true;
    });
    for (const amount of [0, -1, 1.5, '5000']) {
      await assert.rejects(() => svc.recordTransaction({ ...base, amount }), (err) => {
        assert.equal(err.code, 'INVALID_AMOUNT');
        return true;
      }, `nominal ${JSON.stringify(amount)} harus ditolak`);
    }
    await assert.rejects(() => svc.recordTransaction({ ...base, occurredOn: '07-12-2026' }), (err) => {
      assert.match(err.code, /DATE/);
      return true;
    });

    const first = await svc.recordTransaction({ ...base, clientKey: 'klien-1' });
    assert.equal(first.clientKey, 'klien-1');
    await assert.rejects(
      () => svc.recordTransaction({ ...base, clientKey: 'klien-1' }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'DUPLICATE_CLIENT_KEY');
        return true;
      }
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM finance_transactions WHERE client_key = 'klien-1'").first().n,
      1
    );
  });
});


/* ==========================================================================
 * approve / reject / void — aturan yang belum dijaga uji sampai 2026-12-26
 *
 * Bagian ini menutup tiga lubang: (1) hanya PENDING yang boleh disetujui atau
 * ditolak dan hanya APPROVED yang boleh dibatalkan, (2) pembuat tidak boleh
 * menyetujui transaksinya sendiri, (3) perubahan status dan audit harus satu
 * paket — kalau audit gagal, status tidak boleh berubah. Baris transaksi TIDAK
 * PERNAH dihapus oleh ketiga fungsi ini; penolakan dan pembatalan adalah
 * status, bukan penghapusan.
 * ========================================================================== */

function decemberRange() {
  return { organizationId: ORG, accountId: ACCOUNT, start: '2026-12-01', end: '2026-12-31' };
}

/** Satu transaksi PENDING di periode terbuka, dibuat oleh `createdBy`. */
function mkPending(db, opts = {}) {
  mkTransaction(db, {
    id: opts.id || 'tx_pending',
    organizationId: ORG,
    accountId: ACCOUNT,
    amount: opts.amount ?? 250000,
    occurredOn: opts.occurredOn || '2026-12-10',
    status: 'PENDING',
    mode: 'STRICT',
    createdBy: opts.createdBy
  });
}

function auditRows(db, transactionId) {
  return db.prepare(`
    SELECT action, actor_user_id, reason, before_json, after_json
    FROM finance_audit_events WHERE entity_id = ? ORDER BY rowid
  `).bind(transactionId).all().results;
}

function rowOf(db, id) {
  return db.prepare('SELECT * FROM finance_transactions WHERE id = ?').bind(id).first();
}

describe('(finance) approveTransaction: hanya PENDING, bukan pembuatnya, satu paket dengan audit', () => {
  it('transaksi APPROVED tidak bisa disetujui dua kali', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_ok', organizationId: ORG, accountId: ACCOUNT,
      amount: 100000, occurredOn: '2026-12-10', createdBy: treasurer, approvedBy: owner
    });

    await assert.rejects(
      () => svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_ok', actorUserId: owner }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TRANSACTION_NOT_PENDING');
        return true;
      }
    );
    assert.equal(auditRows(db, 'tx_ok').length, 0, 'penolakan tidak boleh menulis audit');
  });

  it('transaksi REJECTED tidak bisa disetujui belakangan', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });
    await svc.rejectTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
      reason: 'bukti tidak lengkap'
    });

    await assert.rejects(
      () => svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner }),
      (err) => {
        assert.equal(err.code, 'TRANSACTION_NOT_PENDING');
        return true;
      }
    );
    assert.equal(rowOf(db, 'tx_pending').status, 'REJECTED');
  });

  it('pembuat tidak boleh menyetujui transaksinya sendiri (403)', async () => {
    const { db, svc, owner } = world();
    mkPending(db, { createdBy: owner });

    await assert.rejects(
      () => svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner }),
      (err) => {
        assert.equal(err.status, 403);
        assert.equal(err.code, 'SELF_APPROVAL_FORBIDDEN');
        return true;
      }
    );

    const row = rowOf(db, 'tx_pending');
    assert.equal(row.status, 'PENDING');
    assert.equal(row.approved_by_user_id, null);
    assert.equal(auditRows(db, 'tx_pending').length, 0);
  });

  it('yang menyetujui tercatat di baris dan di audit, saldo ikut bergeser', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer, amount: 250000 });

    const before = svc.totalsInRange(decemberRange());
    const result = await svc.approveTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
      now: Date.parse('2026-12-12T03:00:00.000Z')
    });
    assert.equal(result.status, 'APPROVED');
    assert.equal(result.approvedBy, owner);
    assert.equal(result.affectsBalance, true);

    const row = rowOf(db, 'tx_pending');
    assert.equal(row.approved_by_user_id, owner);
    assert.equal(row.approved_at, '2026-12-12T03:00:00.000Z');

    const audit = auditRows(db, 'tx_pending');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, 'APPROVE');
    assert.equal(audit[0].actor_user_id, owner);
    assert.equal(JSON.parse(audit[0].before_json).status, 'PENDING');
    assert.equal(JSON.parse(audit[0].after_json).status, 'APPROVED');

    const after = svc.totalsInRange(decemberRange());
    assert.equal(after.totalIn - before.totalIn, 250000);
  });

  it('kegagalan menulis audit membatalkan approval: baris tetap PENDING', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });

    const asli = db.prepare.bind(db);
    db.prepare = (query, params) => {
      if (/INSERT INTO finance_audit_events/i.test(query)) {
        throw new Error('gagal disk saat menulis audit');
      }
      return asli(query, params);
    };

    let error = null;
    try {
      await svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner });
    } catch (e) {
      error = e;
    } finally {
      db.prepare = asli;
    }

    assert.ok(error, 'approveTransaction harus melempar, bukan menelan galat');
    assert.match(error.message, /gagal disk/);
    const row = rowOf(db, 'tx_pending');
    assert.equal(row.status, 'PENDING', 'status tidak boleh tertinggal APPROVED tanpa audit');
    assert.equal(row.approved_by_user_id, null);
    assert.equal(row.approved_at, null);
    assert.equal(auditRows(db, 'tx_pending').length, 0);
  });
});

describe('(finance) rejectTransaction: hanya PENDING, alasan wajib, baris tidak dihapus', () => {
  it('transaksi APPROVED tidak bisa ditolak', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_ok', organizationId: ORG, accountId: ACCOUNT,
      amount: 100000, occurredOn: '2026-12-10', createdBy: treasurer, approvedBy: owner
    });

    await assert.rejects(
      () => svc.rejectTransaction({
        organizationId: ORG, transactionId: 'tx_ok', actorUserId: owner, reason: 'telat'
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TRANSACTION_NOT_PENDING');
        return true;
      }
    );
    assert.equal(rowOf(db, 'tx_ok').status, 'APPROVED');
    assert.equal(auditRows(db, 'tx_ok').length, 0);
  });

  it('alasan kosong, hanya spasi, atau kurang dari 3 karakter ditolak sebelum apa pun berubah', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });

    for (const reason of [undefined, null, '', '   ', 'no', 123]) {
      await assert.rejects(
        () => svc.rejectTransaction({
          organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason
        }),
        (err) => {
          assert.equal(err.status, 400);
          assert.equal(err.code, 'REASON_REQUIRED');
          return true;
        },
        `alasan ${JSON.stringify(reason)} harus ditolak`
      );
    }

    assert.equal(rowOf(db, 'tx_pending').status, 'PENDING');
    assert.equal(auditRows(db, 'tx_pending').length, 0);
  });

  it('baris tetap tersimpan sesudah ditolak, dan audit menyimpan alasannya', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer, amount: 250000 });

    const result = await svc.rejectTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
      reason: '  bukti transfer tidak ada  '
    });
    assert.equal(result.status, 'REJECTED');

    const row = rowOf(db, 'tx_pending');
    assert.ok(row, 'baris transaksi tidak boleh dihapus');
    assert.equal(row.status, 'REJECTED');
    assert.equal(row.amount, 250000, 'nominal asli tidak boleh disentuh');
    assert.equal(row.approved_by_user_id, null);

    const audit = auditRows(db, 'tx_pending');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, 'REJECT');
    assert.equal(audit[0].actor_user_id, owner);
    assert.equal(audit[0].reason, 'bukti transfer tidak ada', 'alasan disimpan setelah di-trim');
    assert.equal(JSON.parse(audit[0].after_json).status, 'REJECTED');
  });

  it('transaksi yang ditolak tidak pernah masuk hitungan saldo', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer, amount: 900000 });
    const before = svc.totalsInRange(decemberRange());

    await svc.rejectTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason: 'dobel'
    });

    assert.deepEqual(svc.totalsInRange(decemberRange()), before);
  });
});

describe('(finance) voidTransaction: hanya APPROVED, alasan wajib, baris tetap ada', () => {
  it('transaksi PENDING tidak bisa dibatalkan (harus ditolak, bukan di-void)', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });

    await assert.rejects(
      () => svc.voidTransaction({
        organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason: 'salah'
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TRANSACTION_NOT_APPROVED');
        return true;
      }
    );
    assert.equal(rowOf(db, 'tx_pending').status, 'PENDING');
    assert.equal(auditRows(db, 'tx_pending').length, 0);
  });

  it('VOID tidak bisa diulang dua kali', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });
    await svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner });
    await svc.voidTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason: 'dobel catat'
    });

    await assert.rejects(
      () => svc.voidTransaction({
        organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason: 'dobel catat'
      }),
      (err) => {
        assert.equal(err.code, 'TRANSACTION_NOT_APPROVED');
        return true;
      }
    );
    assert.equal(auditRows(db, 'tx_pending').filter((r) => r.action === 'VOID').length, 1);
  });

  it('alasan kosong ditolak sebelum status berubah', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_ok', organizationId: ORG, accountId: ACCOUNT,
      amount: 100000, occurredOn: '2026-12-10', createdBy: treasurer, approvedBy: owner
    });

    await assert.rejects(
      () => svc.voidTransaction({
        organizationId: ORG, transactionId: 'tx_ok', actorUserId: owner, reason: '  '
      }),
      (err) => {
        assert.equal(err.status, 400);
        assert.equal(err.code, 'REASON_REQUIRED');
        return true;
      }
    );

    const row = rowOf(db, 'tx_ok');
    assert.equal(row.status, 'APPROVED');
    assert.equal(row.voided_at, null);
    assert.equal(row.void_reason, null);
  });

  it('void menyimpan alasan + pelaku, menulis audit, dan mengeluarkan baris dari saldo', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_ok', organizationId: ORG, accountId: ACCOUNT,
      amount: 400000, occurredOn: '2026-12-10', createdBy: treasurer, approvedBy: owner
    });
    const before = svc.totalsInRange(decemberRange());

    const result = await svc.voidTransaction({
      organizationId: ORG, transactionId: 'tx_ok', actorUserId: owner,
      reason: '  salah input nominal  ', now: Date.parse('2026-12-15T02:00:00.000Z')
    });
    assert.equal(result.status, 'VOID');
    assert.equal(result.voidedBy, owner);
    assert.equal(result.reason, 'salah input nominal');

    const row = rowOf(db, 'tx_ok');
    assert.ok(row, 'baris transaksi tetap tersimpan setelah di-VOID');
    assert.equal(row.status, 'VOID');
    assert.equal(row.amount, 400000);
    assert.equal(row.voided_by_user_id, owner);
    assert.equal(row.voided_at, '2026-12-15T02:00:00.000Z');
    assert.equal(row.void_reason, 'salah input nominal');

    const audit = auditRows(db, 'tx_ok');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, 'VOID');
    assert.equal(audit[0].actor_user_id, owner);
    assert.equal(audit[0].reason, 'salah input nominal');

    // APPROVED dihitung, VOID tidak: saldo masuk turun tepat sebesar nominal.
    assert.equal(before.totalIn - svc.totalsInRange(decemberRange()).totalIn, 400000);
  });
});

describe('(finance) reject & void: status lain, isolasi tenant, kegagalan audit', () => {
  it('transaksi yang sudah REJECTED tidak bisa ditolak dua kali; auditnya tetap satu', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });
    await svc.rejectTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
      reason: 'bukti transfer tidak ada'
    });

    await assert.rejects(
      () => svc.rejectTransaction({
        organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
        reason: 'ditolak lagi'
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TRANSACTION_NOT_PENDING');
        return true;
      }
    );
    assert.equal(rowOf(db, 'tx_pending').status, 'REJECTED');
    assert.equal(auditRows(db, 'tx_pending').filter((r) => r.action === 'REJECT').length, 1);
  });

  it('transaksi yang sudah VOID tidak bisa ditolak (VOID itu status final)', async () => {
    const { db, svc, owner, treasurer } = world();
    mkPending(db, { createdBy: treasurer });
    await svc.approveTransaction({ organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner });
    await svc.voidTransaction({
      organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason: 'dobel catat'
    });

    await assert.rejects(
      () => svc.rejectTransaction({
        organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner,
        reason: 'mau ditolak saja'
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TRANSACTION_NOT_PENDING');
        return true;
      }
    );
    assert.equal(rowOf(db, 'tx_pending').status, 'VOID');
    assert.equal(auditRows(db, 'tx_pending').filter((r) => r.action === 'REJECT').length, 0);
  });

  it('kegagalan menulis audit membatalkan VOID: baris tetap APPROVED dan tetap dihitung', async () => {
    const { db, svc, owner, treasurer } = world();
    mkTransaction(db, {
      id: 'tx_ok', organizationId: ORG, accountId: ACCOUNT,
      amount: 400000, occurredOn: '2026-12-10', createdBy: treasurer, approvedBy: owner
    });
    const before = svc.totalsInRange(decemberRange());

    const asli = db.prepare.bind(db);
    db.prepare = (query, params) => {
      if (/INSERT INTO finance_audit_events/i.test(query)) {
        throw new Error('gagal disk saat menulis audit');
      }
      return asli(query, params);
    };

    let error = null;
    try {
      await svc.voidTransaction({
        organizationId: ORG, transactionId: 'tx_ok', actorUserId: owner, reason: 'salah input'
      });
    } catch (e) {
      error = e;
    } finally {
      db.prepare = asli;
    }

    assert.ok(error, 'voidTransaction harus melempar, bukan menelan galat');
    assert.match(error.message, /gagal disk/);
    const row = rowOf(db, 'tx_ok');
    assert.equal(row.status, 'APPROVED', 'status tidak boleh tertinggal VOID tanpa audit');
    assert.equal(row.voided_by_user_id, null);
    assert.equal(row.void_reason, null);
    assert.equal(auditRows(db, 'tx_ok').length, 0);
    assert.equal(svc.totalsInRange(decemberRange()).totalIn, before.totalIn, 'saldo tidak boleh bergeser');
  });

  it('transaksi organisasi lain tidak bisa ditolak maupun di-void: 404, tanpa membocorkan keberadaannya', async () => {
    const { db, svc, owner, treasurer } = world();
    mkAccount(db, 'acc_lain', OTHER_ORG);
    mkTransaction(db, {
      id: 'tx_pending', organizationId: OTHER_ORG, accountId: 'acc_lain',
      amount: 100000, occurredOn: '2026-12-10', createdBy: treasurer, status: 'PENDING'
    });
    mkTransaction(db, {
      id: 'tx_ok', organizationId: OTHER_ORG, accountId: 'acc_lain',
      amount: 100000, occurredOn: '2026-12-10', createdBy: treasurer, approvedBy: owner
    });

    await assert.rejects(
      () => svc.rejectTransaction({
        organizationId: ORG, transactionId: 'tx_pending', actorUserId: owner, reason: 'punya orang lain'
      }),
      (err) => {
        assert.equal(err.status, 404);
        assert.equal(err.code, 'TRANSACTION_NOT_FOUND');
        return true;
      }
    );
    await assert.rejects(
      () => svc.voidTransaction({
        organizationId: ORG, transactionId: 'tx_ok', actorUserId: owner, reason: 'punya orang lain'
      }),
      (err) => {
        assert.equal(err.status, 404);
        assert.equal(err.code, 'TRANSACTION_NOT_FOUND');
        return true;
      }
    );

    assert.equal(rowOf(db, 'tx_pending').status, 'PENDING');
    assert.equal(rowOf(db, 'tx_ok').status, 'APPROVED');
    assert.equal(auditRows(db, 'tx_pending').length, 0);
    assert.equal(auditRows(db, 'tx_ok').length, 0);
  });
});
