import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createTestDatabase } from '../../src/core/db.js';
import { AuthService } from '../../src/modules/auth/authService.js';
import {
  assertTargetEnvironment,
  bootstrapFirstOwner,
  countPlatformOwners,
  lastBootstrapAudit,
  BOOTSTRAP_ACTION
} from '../../src/modules/platform/platformStaffBootstrap.js';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const SEEDER = join(ROOT, 'scripts', 'bootstrap-owner.mjs');

/**
 * Uji seeder PLATFORM_OWNER pertama (opsi A).
 *
 * Yang dijaga:
 *  - menolak bila sudah ada PLATFORM_OWNER (tak peduli siapa yang memberi),
 *  - berhasil pada database yang belum punya owner,
 *  - audit tercatat dengan penanda bootstrap (actor_user_id NULL, actor_name
 *    'bootstrap', action BOOTSTRAP_FIRST_OWNER) dan granted_by NULL,
 *  - menolak bila akun target tidak ada,
 *  - menolak berjalan bila lingkungan bukan produksi atau dipanggil dari CI,
 *  - tidak ada rute HTTP yang memanggil seeder.
 */
describe('Bootstrap owner platform pertama', () => {
  let db;

  beforeEach(() => {
    db = createTestDatabase();
  });

  /** Daftarkan akun langsung lewat AuthService (tanpa lewat HTTP). */
  async function buatAkun(email, fullName = 'Nama Uji') {
    const auth = new AuthService(db);
    const user = await auth.register({ email, password: 'passwordRahasia123', fullName });
    return user.user?.id || user.id || user.data?.id;
  }

  function seedOwner(userId, grantedBy = 'usr_lain') {
    db.prepare(
      `INSERT INTO platform_staff (user_id, role_code, granted_by) VALUES (?, 'PLATFORM_OWNER', ?)`
    )
      .bind(userId, grantedBy)
      .run();
  }

  /** Panggil CLI dengan env terkendali; mengembalikan { code, stdout, stderr }. */
  async function jalankanCli(args, env = {}) {
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [SEEDER, ...args], {
        cwd: ROOT,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }
      });
      return { code: 0, stdout, stderr };
    } catch (err) {
      return { code: err.code ?? 1, stdout: err.stdout || '', stderr: err.stderr || '' };
    }
  }

  it('menolak bila sudah ada PLATFORM_OWNER', async () => {
    const lama = await buatAkun('lama@contoh.id');
    const baru = await buatAkun('baru@contoh.id');
    seedOwner(lama);

    assert.throws(
      () =>
        bootstrapFirstOwner(db, {
          email: 'baru@contoh.id',
          confirmEmail: 'baru@contoh.id',
          reason: 'mencoba menimpa owner lama'
        }),
      (err) => err.code === 'OWNER_ALREADY_EXISTS'
    );

    // Owner lama tetap satu-satunya, akun baru tidak mendapat peran apa pun.
    assert.equal(countPlatformOwners(db), 1);
    const stafBaru = db.prepare('SELECT 1 FROM platform_staff WHERE user_id = ?').bind(baru).first();
    assert.equal(stafBaru, null, 'akun baru tidak boleh mendapat peran apa pun');
    assert.ok(lama);
  });

  it('berhasil saat database belum punya owner sama sekali', async () => {
    const userId = await buatAkun('pemilik@contoh.id', 'Pemilik Awal');
    assert.equal(countPlatformOwners(db), 0);

    const hasil = bootstrapFirstOwner(db, {
      email: 'pemilik@contoh.id',
      confirmEmail: '  PEMILIK@contoh.id  ', // konfirmasi dinormalkan
      reason: 'pemilik infrastruktur pertama'
    });

    assert.equal(hasil.userId, userId);
    assert.equal(hasil.roleCode, 'PLATFORM_OWNER');
    assert.equal(countPlatformOwners(db), 1);

    const row = db
      .prepare('SELECT role_code, granted_by FROM platform_staff WHERE user_id = ?')
      .bind(userId)
      .first();
    assert.equal(row.role_code, 'PLATFORM_OWNER');
    assert.equal(row.granted_by, null, 'granted_by harus NULL untuk menandai bootstrap');
  });

  it('mencatat audit log dengan penanda bootstrap', async () => {
    await buatAkun('pemilik@contoh.id');
    bootstrapFirstOwner(db, {
      email: 'pemilik@contoh.id',
      confirmEmail: 'pemilik@contoh.id',
      reason: 'pemilik infrastruktur pertama',
      runBy: 'uji'
    });

    const audit = lastBootstrapAudit(db);
    assert.ok(audit, 'baris audit bootstrap harus ada');
    assert.equal(audit.action, BOOTSTRAP_ACTION);
    assert.equal(audit.actor_user_id, null, 'tidak ada pelaku manusia: ini bootstrap');
    assert.equal(audit.actor_name, 'bootstrap');
    assert.equal(audit.actor_role, 'BOOTSTRAP');
    assert.equal(audit.target_role, 'PLATFORM_OWNER');
    assert.equal(audit.reason, 'pemilik infrastruktur pertama');
    assert.match(audit.summary, /uji/);

    // Penanda ini yang membedakannya dari grant biasa lewat endpoint.
    const grantBiasa = db
      .prepare("SELECT COUNT(*) AS n FROM platform_audit_log WHERE action = 'GRANT_PLATFORM_ROLE'")
      .first();
    assert.equal(Number(grantBiasa.n), 0);
  });

  it('menolak bila akun target tidak ada', async () => {
    assert.throws(
      () =>
        bootstrapFirstOwner(db, {
          email: 'tidak-ada@contoh.id',
          confirmEmail: 'tidak-ada@contoh.id',
          reason: 'mencoba akun yang tidak terdaftar'
        }),
      (err) => err.code === 'USER_NOT_FOUND'
    );
    assert.equal(countPlatformOwners(db), 0);
  });

  it('menolak bila konfirmasi email tidak cocok, dan tidak mengubah apa pun', async () => {
    await buatAkun('pemilik@contoh.id');
    assert.throws(
      () =>
        bootstrapFirstOwner(db, {
          email: 'pemilik@contoh.id',
          confirmEmail: 'salah@contoh.id',
          reason: 'salah ketik email'
        }),
      (err) => err.code === 'CONFIRM_MISMATCH'
    );
    assert.equal(countPlatformOwners(db), 0);
    const audit = db.prepare('SELECT COUNT(*) AS n FROM platform_audit_log').first();
    assert.equal(Number(audit.n), 0, 'penolakan tidak boleh meninggalkan baris audit');
  });

  it('menolak alasan yang terlalu pendek', async () => {
    await buatAkun('pemilik@contoh.id');
    assert.throws(
      () =>
        bootstrapFirstOwner(db, {
          email: 'pemilik@contoh.id',
          confirmEmail: 'pemilik@contoh.id',
          reason: 'pendek'
        }),
      (err) => err.code === 'REASON_TOO_SHORT'
    );
    assert.equal(countPlatformOwners(db), 0);
  });

  it('menolak berjalan bila lingkungan bukan produksi', () => {
    assert.throws(() => assertTargetEnvironment({}), (err) => err.code === 'ENV_NOT_ALLOWED');
    assert.throws(
      () => assertTargetEnvironment({ HEFESTO_TARGET_ENV: 'development' }),
      (err) => err.code === 'ENV_NOT_ALLOWED'
    );
    assert.deepEqual(assertTargetEnvironment({ HEFESTO_TARGET_ENV: 'production' }), { target: 'production' });
  });

  it('menolak berjalan dari pipeline CI', () => {
    assert.throws(
      () => assertTargetEnvironment({ HEFESTO_TARGET_ENV: 'production', CI: 'true' }),
      (err) => err.code === 'ENV_NOT_ALLOWED'
    );
  });

  it('tidak ada rute HTTP yang memanggil seeder', async () => {
    const { readFile } = await import('node:fs/promises');
    const workerSource = await readFile(join(ROOT, 'workers', 'index.js'), 'utf8');
    assert.doesNotMatch(workerSource, /platformStaffBootstrap/);
    assert.doesNotMatch(workerSource, /bootstrapFirstOwner/);
    assert.doesNotMatch(workerSource, /bootstrap-owner\.mjs/);
  });

  describe('CLI scripts/bootstrap-owner.mjs', () => {
    it('berhenti tanpa mengubah apa pun bila HEFESTO_TARGET_ENV tidak diisi', async () => {
      const res = await jalankanCli(['--db', ':memory:', '--email', 'a@contoh.id', '--reason', 'alasan cukup panjang']);
      assert.notEqual(res.code, 0);
      assert.match(res.stderr, /HEFESTO_TARGET_ENV/);
    });

    it('mencetak SQL bootstrap dengan penanda dan penjaga owner', async () => {
      const res = await jalankanCli(
        ['--sql', '--email', 'Pemilik@Contoh.id', '--reason', "pemilik awal, jangan dihapus"],
        { HEFESTO_TARGET_ENV: 'production' }
      );
      assert.equal(res.code, 0, res.stderr);
      assert.match(res.stdout, /'PLATFORM_OWNER'/);
      assert.match(res.stdout, /NOT EXISTS \(SELECT 1 FROM platform_staff WHERE role_code = 'PLATFORM_OWNER'\)/);
      assert.match(res.stdout, /BOOTSTRAP_FIRST_OWNER/);
      assert.match(res.stdout, /lower\(email\) = 'pemilik@contoh\.id'/);
      assert.match(res.stdout, /"pemilik awal, jangan dihapus"|'pemilik awal, jangan dihapus'/);
      // Tidak boleh ada kata sandi/hash/token di keluaran.
      assert.doesNotMatch(res.stdout, /password|token|hash/i);
    });
  });
});
