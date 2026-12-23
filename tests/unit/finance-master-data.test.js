import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { FinanceService, FinanceError } from '../../src/modules/finance/financeService.js';

/**
 * Regresi data induk keuangan: akun kas, kategori, daftar transaksi, dan
 * pengaturan organisasi.
 *
 * Berkas ini melengkapi `finance-service.test.js`, yang menjaga transaksi dan
 * periode. Yang dijaga di sini adalah hal-hal yang gampang salah tanpa terlihat:
 *
 *   - saldo akun HARUS turunan (saldo awal + mutasi APPROVED), tidak pernah
 *     membaca baris berstatus lain;
 *   - pengaturan keuangan menyimpan hanya kolom yang dikirim, dan setiap
 *     perubahan meninggalkan jejak audit;
 *   - daftar transaksi menyaring dengan benar dan tidak membocorkan organisasi
 *     lain.
 */

const ORG = 'org_utama';
const OTHER_ORG = 'org_lain';
const ACCOUNT = 'acc_kas';
const ACCOUNT_LOCKED = 'acc_bank';

let seq = 0;
/**
 * Penyetuju bawaan untuk baris APPROVED yang dibuat langsung di uji. Skema
 * melarang penyetuju sama dengan pembuat, jadi uji memakai orang ketiga —
 * persis seperti alur sungguhan (bendahara mencatat, ketua menyetujui).
 */
let APPROVER = null;

/* ------------------------------------------------------------- bantuan */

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

function mkAccount(db, id, organizationId, openingBalance = 0) {
  db.prepare(`
    INSERT INTO finance_accounts (id, organization_id, code, name, account_type, opening_balance)
    VALUES (?, ?, ?, ?, 'CASH', ?)
  `).bind(id, organizationId, id.toUpperCase(), `Kas ${id}`, openingBalance).run();
}

/**
 * Satu transaksi dengan status dan arah yang bisa diatur.
 *
 * Dua aturan skema dipatuhi di sini karena keduanya memang harus dipatuhi:
 *   - `approved_by_user_id <> created_by_user_id` (pemisahan tugas): baris
 *     APPROVED tanpa penyetuju eksplisit memakai `APPROVER`, bukan pembuatnya;
 *   - `direction = 'TRANSFER'` wajib membawa `transfer_group_id`.
 * Kalau salah satunya dilonggarkan di sini, uji akan menguji keadaan yang tidak
 * bisa ada di produksi.
 */
function mkTransaction(db, opts) {
  const approved = (opts.status || 'APPROVED') === 'APPROVED';
  db.prepare(`
    INSERT INTO finance_transactions (
      id, organization_id, account_id, category_id, direction, amount, occurred_on,
      description, status, approval_mode, created_by_user_id, approved_by_user_id,
      approved_at, transfer_group_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SIMPLE', ?, ?, ?, ?)
  `).bind(
    opts.id,
    opts.organizationId || ORG,
    opts.accountId || ACCOUNT,
    opts.categoryId || null,
    opts.direction || 'IN',
    opts.amount,
    opts.occurredOn || '2026-11-05',
    opts.description || 'Donasi',
    opts.status || 'APPROVED',
    opts.createdBy,
    opts.approvedBy || (approved ? APPROVER : null),
    approved ? `${opts.occurredOn || '2026-11-05'}T00:00:00.000Z` : null,
    opts.direction === 'TRANSFER' ? (opts.transferGroupId || `tg_${opts.id}`) : null
  ).run();
}

/** Organisasi lengkap: pemilik, bendahara, akun, dan orang luar. */
function world() {
  const db = createTestDatabase();
  const owner = mkUser(db, 'pemilik');
  const treasurer = mkUser(db, 'bendahara');
  const outsider = mkUser(db, 'orangluar');
  APPROVER = mkUser(db, 'penyetuju');

  mkOrg(db, ORG, 'ORG_UTAMA', owner);
  mkOrg(db, OTHER_ORG, 'ORG_LAIN', outsider);
  mkAccount(db, ACCOUNT, ORG, 100000);
  mkAccount(db, ACCOUNT_LOCKED, ORG, 0);
  mkAccount(db, 'acc_lain', OTHER_ORG, 777000);

  mkOrgMembership(db, owner, ORG, 'ORG_OWNER');
  mkOrgMembership(db, treasurer, ORG, 'BENDAHARA');

  return { db, svc: new FinanceService(db), owner, treasurer, outsider };
}

/* ----------------------------------------------------------- pengaturan */

describe('(finance) updateSettings: hanya kolom yang dikirim yang berubah', () => {
  it('nilai bawaan dipakai saat organisasi belum punya baris pengaturan', () => {
    const { svc } = world();
    const settings = svc.getSettings({ organizationId: ORG });
    assert.equal(settings.approvalMode, 'SIMPLE');
    assert.equal(settings.requireSeparateApprover, true);
    assert.equal(typeof settings.strictThreshold, 'number');
  });

  it('mengubah satu kolom tidak mengembalikan kolom lain ke bawaan', async () => {
    const { svc, owner } = world();

    await svc.updateSettings({
      organizationId: ORG,
      actorUserId: owner,
      approvalMode: 'STRICT',
      strictThreshold: 500000,
      requireSeparateApprover: true
    });

    // Permintaan kedua hanya menyentuh ambang: mode dan pemisahan tugas harus
    // bertahan apa adanya, bukan kembali ke SIMPLE/true.
    const after = await svc.updateSettings({
      organizationId: ORG,
      actorUserId: owner,
      strictThreshold: 250000
    });

    assert.equal(after.approvalMode, 'STRICT');
    assert.equal(after.strictThreshold, 250000);
    assert.equal(after.requireSeparateApprover, true);
  });

  it('menolak mode persetujuan asing dengan INVALID_APPROVAL_MODE', async () => {
    const { db, svc, owner } = world();
    await assert.rejects(
      () => svc.updateSettings({ organizationId: ORG, actorUserId: owner, approvalMode: 'SANTAI' }),
      (err) => {
        assert.ok(err instanceof FinanceError);
        assert.equal(err.status, 400);
        assert.equal(err.code, 'INVALID_APPROVAL_MODE');
        return true;
      }
    );
    const rows = db.prepare('SELECT COUNT(*) AS n FROM finance_settings WHERE organization_id = ?')
      .bind(ORG).first();
    assert.equal(rows.n, 0, 'penolakan tidak boleh menyisakan baris pengaturan');
  });

  it('ambang negatif dan bukan bilangan bulat sama-sama ditolak', async () => {
    const { svc, owner } = world();
    for (const bad of [-1, 2.5, '500']) {
      await assert.rejects(
        () => svc.updateSettings({ organizationId: ORG, actorUserId: owner, strictThreshold: bad }),
        (err) => {
          assert.equal(err.code, 'INVALID_THRESHOLD');
          return true;
        },
        `ambang ${bad} seharusnya ditolak`
      );
    }
  });

  it('mode tutup buku hanya menerima OFF, MONTHLY, atau YEARLY', async () => {
    const { svc, owner } = world();
    const ok = await svc.updateSettings({
      organizationId: ORG, actorUserId: owner, periodCloseMode: 'MONTHLY'
    });
    assert.equal(ok.periodCloseMode, 'MONTHLY');

    await assert.rejects(
      () => svc.updateSettings({ organizationId: ORG, actorUserId: owner, periodCloseMode: 'HARIAN' }),
      (err) => {
        assert.equal(err.code, 'INVALID_CLOSE_MODE');
        return true;
      }
    );
  });

  it('setiap perubahan menulis satu baris audit berisi nilai sebelum dan sesudah', async () => {
    const { db, svc, owner } = world();
    await svc.updateSettings({ organizationId: ORG, actorUserId: owner, approvalMode: 'STRICT' });

    const logs = db.prepare(`
      SELECT action, target_type, diff_json, organization_id
      FROM audit_logs WHERE organization_id = ? AND action = 'FINANCE_SETTINGS_UPDATE'
    `).bind(ORG).all().results;

    assert.equal(logs.length, 1);
    assert.equal(logs[0].target_type, 'finance_settings');
    const diff = JSON.parse(logs[0].diff_json);
    assert.equal(diff.before.approvalMode, 'SIMPLE');
    assert.equal(diff.after.approvalMode, 'STRICT');
  });

  it('pengaturan satu organisasi tidak terlihat oleh organisasi lain', async () => {
    const { svc, owner } = world();
    await svc.updateSettings({ organizationId: ORG, actorUserId: owner, approvalMode: 'STRICT' });

    const other = svc.getSettings({ organizationId: OTHER_ORG });
    assert.equal(other.approvalMode, 'SIMPLE', 'organisasi lain tetap memakai bawaan');
  });
});

/* -------------------------------------------------------------- akun kas */

describe('(finance) listAccounts: saldo adalah turunan, bukan kolom', () => {
  it('saldo awal saja bila belum ada transaksi', () => {
    const { svc } = world();
    const accounts = svc.listAccounts({ organizationId: ORG });
    const kas = accounts.find((a) => a.id === ACCOUNT);
    assert.equal(kas.openingBalance, 100000);
    assert.equal(kas.balance, 100000);
  });

  it('hanya transaksi APPROVED yang menggeser saldo', () => {
    const { db, svc, owner } = world();
    mkTransaction(db, { id: 'tx_in', amount: 50000, direction: 'IN', status: 'APPROVED', createdBy: owner });
    mkTransaction(db, { id: 'tx_out', amount: 20000, direction: 'OUT', status: 'APPROVED', createdBy: owner });
    // Tiga baris di bawah ini sengaja ada: kalau salah satunya ikut dihitung,
    // saldo akan terlihat lebih besar dari uang yang benar-benar ada.
    mkTransaction(db, { id: 'tx_draft', amount: 900000, status: 'DRAFT', createdBy: owner });
    mkTransaction(db, { id: 'tx_pending', amount: 800000, status: 'PENDING', createdBy: owner });
    mkTransaction(db, { id: 'tx_void', amount: 700000, status: 'VOID', createdBy: owner });

    const kas = svc.listAccounts({ organizationId: ORG }).find((a) => a.id === ACCOUNT);
    assert.equal(kas.balance, 130000, '100000 + 50000 - 20000');
  });

  it('TRANSFER tidak dijumlahkan sebagai masuk atau keluar', () => {
    const { db, svc, owner } = world();
    mkTransaction(db, { id: 'tx_tf', amount: 40000, direction: 'TRANSFER', status: 'APPROVED', createdBy: owner });
    const kas = svc.listAccounts({ organizationId: ORG }).find((a) => a.id === ACCOUNT);
    assert.equal(kas.balance, 100000, 'perindahan antar pos tidak mengubah total kas');
  });

  it('saldo boleh negatif bila kas memang minus', () => {
    const { db, svc, owner } = world();
    mkTransaction(db, { id: 'tx_besar', amount: 150000, direction: 'OUT', status: 'APPROVED', createdBy: owner });
    const kas = svc.listAccounts({ organizationId: ORG }).find((a) => a.id === ACCOUNT);
    assert.equal(kas.balance, -50000);
  });

  it('akun nonaktif disembunyikan kecuali diminta', () => {
    const { db, svc } = world();
    db.prepare('UPDATE finance_accounts SET is_active = 0 WHERE id = ?').bind(ACCOUNT_LOCKED).run();

    const biasa = svc.listAccounts({ organizationId: ORG }).map((a) => a.id);
    assert.ok(!biasa.includes(ACCOUNT_LOCKED), 'akun nonaktif tidak muncul di daftar biasa');

    const lengkap = svc.listAccounts({ organizationId: ORG, includeInactive: true }).map((a) => a.id);
    assert.ok(lengkap.includes(ACCOUNT_LOCKED));
  });

  it('akun organisasi lain tidak pernah ikut terdaftar', () => {
    const { svc } = world();
    const ids = svc.listAccounts({ organizationId: ORG }).map((a) => a.id);
    assert.ok(!ids.includes('acc_lain'));
  });

  it('getAccount menghitung saldo dengan aturan yang sama seperti listAccounts', () => {
    const { db, svc, owner } = world();
    mkTransaction(db, { id: 'tx_a', amount: 30000, direction: 'IN', status: 'APPROVED', createdBy: owner });
    mkTransaction(db, { id: 'tx_b', amount: 12000, direction: 'OUT', status: 'APPROVED', createdBy: owner });

    const dariDaftar = svc.listAccounts({ organizationId: ORG }).find((a) => a.id === ACCOUNT);
    const dariDetail = svc.getAccount({ organizationId: ORG, accountId: ACCOUNT });
    assert.equal(dariDetail.balance, dariDaftar.balance);
    assert.equal(dariDetail.balance, 118000);
  });

  it('getAccount menolak akun organisasi lain tanpa membocorkan keberadaannya', () => {
    const { svc } = world();
    assert.throws(
      () => svc.getAccount({ organizationId: ORG, accountId: 'acc_lain' }),
      (err) => {
        assert.ok(err instanceof FinanceError);
        assert.equal(err.status, 404);
        assert.equal(err.code, 'ACCOUNT_NOT_FOUND');
        return true;
      }
    );
  });
});

/* -------------------------------------------------------------- kategori */

describe('(finance) listCategories: saringan arah dan status aktif', () => {
  function mkCategory(db, id, name, direction, isActive = 1, organizationId = ORG) {
    db.prepare(`
      INSERT INTO finance_categories (id, organization_id, code, name, direction, is_active)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(id, organizationId, id.toUpperCase(), name, direction, isActive).run();
  }

  it('dikelompokkan menurut arah dan disaring bila arah diminta', () => {
    const { db, svc } = world();
    mkCategory(db, 'cat_masuk', 'Infaq', 'IN');
    mkCategory(db, 'cat_keluar', 'Listrik', 'OUT');

    const semua = svc.listCategories({ organizationId: ORG });
    assert.equal(semua.length, 2);

    const masuk = svc.listCategories({ organizationId: ORG, direction: 'IN' });
    assert.deepEqual(masuk.map((c) => c.id), ['cat_masuk']);

    const keluar = svc.listCategories({ organizationId: ORG, direction: 'OUT' });
    assert.deepEqual(keluar.map((c) => c.id), ['cat_keluar']);
  });

  it('arah selain IN/OUT ditolak dengan INVALID_DIRECTION', () => {
    const { svc } = world();
    assert.throws(
      () => svc.listCategories({ organizationId: ORG, direction: 'TRANSFER' }),
      (err) => {
        assert.equal(err.status, 400);
        assert.equal(err.code, 'INVALID_DIRECTION');
        return true;
      }
    );
  });

  it('kategori nonaktif hanya muncul bila includeInactive diminta', () => {
    const { db, svc } = world();
    mkCategory(db, 'cat_aktif', 'Infaq', 'IN');
    mkCategory(db, 'cat_mati', 'Zakat lama', 'IN', 0);

    assert.deepEqual(
      svc.listCategories({ organizationId: ORG }).map((c) => c.id),
      ['cat_aktif']
    );
    assert.equal(svc.listCategories({ organizationId: ORG, includeInactive: true }).length, 2);
  });

  it('kategori organisasi lain tidak terlihat', () => {
    const { db, svc } = world();
    mkCategory(db, 'cat_milik_orang', 'Infaq', 'IN', 1, OTHER_ORG);
    assert.equal(svc.listCategories({ organizationId: ORG }).length, 0);
  });
});

/* ----------------------------------------------------- daftar transaksi */

describe('(finance) listTransactions: saringan, urutan, dan isolasi tenant', () => {
  it('urut tanggal terbaru lebih dulu', () => {
    const { db, svc, owner } = world();
    mkTransaction(db, { id: 'tx_lama', amount: 1000, occurredOn: '2026-11-01', createdBy: owner });
    mkTransaction(db, { id: 'tx_baru', amount: 2000, occurredOn: '2026-11-30', createdBy: owner });

    const rows = svc.listTransactions({ organizationId: ORG });
    assert.deepEqual(rows.map((r) => r.id), ['tx_baru', 'tx_lama']);
  });

  it('menyaring menurut status, akun, kategori, arah, dan rentang tanggal', () => {
    const { db, svc, owner } = world();
    db.prepare(`
      INSERT INTO finance_categories (id, organization_id, code, name, direction)
      VALUES ('cat_infaq', ?, 'INFAQ', 'Infaq', 'IN')
    `).bind(ORG).run();

    mkTransaction(db, { id: 'tx_a', amount: 1000, occurredOn: '2026-11-05', categoryId: 'cat_infaq', createdBy: owner });
    mkTransaction(db, { id: 'tx_b', amount: 2000, occurredOn: '2026-11-06', direction: 'OUT', createdBy: owner });
    mkTransaction(db, { id: 'tx_c', amount: 3000, occurredOn: '2026-11-07', accountId: ACCOUNT_LOCKED, createdBy: owner });
    mkTransaction(db, { id: 'tx_d', amount: 4000, occurredOn: '2026-11-08', status: 'DRAFT', createdBy: owner });

    const byStatus = svc.listTransactions({ organizationId: ORG, status: 'DRAFT' });
    assert.deepEqual(byStatus.map((r) => r.id), ['tx_d']);

    const byStatusArray = svc.listTransactions({ organizationId: ORG, status: ['DRAFT', 'APPROVED'] });
    assert.equal(byStatusArray.length, 4);

    const byCategory = svc.listTransactions({ organizationId: ORG, categoryId: 'cat_infaq' });
    assert.deepEqual(byCategory.map((r) => r.id), ['tx_a']);

    const byAccount = svc.listTransactions({ organizationId: ORG, accountId: ACCOUNT_LOCKED });
    assert.deepEqual(byAccount.map((r) => r.id), ['tx_c']);

    const byDirection = svc.listTransactions({ organizationId: ORG, direction: 'OUT' });
    assert.deepEqual(byDirection.map((r) => r.id), ['tx_b']);

    const byRange = svc.listTransactions({
      organizationId: ORG, start: '2026-11-06', end: '2026-11-07'
    });
    assert.deepEqual(byRange.map((r) => r.id).sort(), ['tx_b', 'tx_c']);
  });

  it('array status kosong berarti tanpa saringan status, bukan hasil kosong', () => {
    const { db, svc, owner } = world();
    mkTransaction(db, { id: 'tx_a', amount: 1000, status: 'APPROVED', createdBy: owner });
    mkTransaction(db, { id: 'tx_b', amount: 2000, status: 'DRAFT', createdBy: owner });

    const rows = svc.listTransactions({ organizationId: ORG, status: [] });
    assert.equal(rows.length, 2);
  });

  it('status asing dan rentang terbalik ditolak 400 sebelum menyentuh data', () => {
    const { svc } = world();
    assert.throws(
      () => svc.listTransactions({ organizationId: ORG, status: 'LUNAS' }),
      (err) => {
        assert.equal(err.code, 'INVALID_STATUS');
        return true;
      }
    );
    assert.throws(
      () => svc.listTransactions({ organizationId: ORG, start: '2026-11-10', end: '2026-11-01' }),
      (err) => {
        assert.equal(err.code, 'INVALID_RANGE');
        return true;
      }
    );
    assert.throws(
      () => svc.listTransactions({ organizationId: ORG, direction: 'SANA' }),
      (err) => {
        assert.equal(err.code, 'INVALID_DIRECTION');
        return true;
      }
    );
  });

  it('limit dan offset memotong halaman tanpa mengubah urutan', () => {
    const { db, svc, owner } = world();
    for (let i = 1; i <= 5; i += 1) {
      mkTransaction(db, {
        id: `tx_${i}`, amount: i * 1000, occurredOn: `2026-11-0${i}`, createdBy: owner
      });
    }

    const page1 = svc.listTransactions({ organizationId: ORG, limit: 2 });
    assert.deepEqual(page1.map((r) => r.id), ['tx_5', 'tx_4']);

    const page2 = svc.listTransactions({ organizationId: ORG, limit: 2, offset: 2 });
    assert.deepEqual(page2.map((r) => r.id), ['tx_3', 'tx_2']);

    // Offset negatif berarti "tanpa offset" di SQLite; dijepit ke 0 supaya
    // pemanggil tidak diam-diam menerima halaman pertama.
    const negatif = svc.listTransactions({ organizationId: ORG, limit: 2, offset: -10 });
    assert.deepEqual(negatif.map((r) => r.id), ['tx_5', 'tx_4']);
  });

  it('transaksi organisasi lain tidak pernah ikut', () => {
    const { svc, outsider } = world();
    const db2 = svc.db;
    mkTransaction(db2, {
      id: 'tx_orang_lain', organizationId: OTHER_ORG, accountId: 'acc_lain',
      amount: 99000, createdBy: outsider
    });

    const rows = svc.listTransactions({ organizationId: ORG });
    assert.ok(!rows.some((r) => r.id === 'tx_orang_lain'));
  });

  it('baris membawa nama akun dan kategori untuk ditampilkan', () => {
    const { db, svc, owner } = world();
    db.prepare(`
      INSERT INTO finance_categories (id, organization_id, code, name, direction)
      VALUES ('cat_x', ?, 'X', 'Infaq Jumat', 'IN')
    `).bind(ORG).run();
    mkTransaction(db, { id: 'tx_a', amount: 5000, categoryId: 'cat_x', createdBy: owner });

    const row = svc.listTransactions({ organizationId: ORG })[0];
    assert.equal(row.accountName, `Kas ${ACCOUNT}`);
    assert.equal(row.categoryName, 'Infaq Jumat');
    assert.equal(row.amount, 5000);
  });
});
