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
