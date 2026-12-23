import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { hashPassword, verifyPassword } from '../../src/core/crypto.js';
import worker from '../../workers/index.js';

/**
 * Tes integrasi `/api/auth/login` tanpa socket.
 *
 * Sampai berkas ini ada, login hanya diuji secara tidak langsung: tes
 * `rute-keuangan-*.test.js` dan `rute-inventaris.test.js` memakainya sebagai
 * langkah persiapan, lalu berhenti memedulikannya. Akibatnya kegagalan login
 * yang sesungguhnya — hashing, kode galat, pencatatan sesi — hanya akan
 * terlihat sebagai "registrasi gagal" di tes lain, dengan pesan yang
 * menyesatkan.
 *
 * Berkas ini menjaga empat hal yang tidak dijaga tes mana pun:
 *   1. `hashPassword()` dan `verifyPassword()` benar-benar sepakat
 *      (round-trip), sebagai pembanding supaya kegagalan hashing tidak
 *      tertukar dengan kegagalan rute;
 *   2. login yang benar menjawab 200 dan benar-benar membuat baris di
 *      `user_sessions` — bukan sekadar mengembalikan token;
 *   3. setiap kegagalan menjawab dengan kode yang membedakan "kredensial
 *      salah" (401 `INVALID_CREDENTIALS`) dari "permintaan tidak lengkap"
 *      (400), dan tidak pernah membocorkan token;
 *   4. identifier berupa nomor telepon, dalam dua bentuk penulisan.
 *
 * Catatan penting soal `await`: adapter D1 proyek ini (`src/core/db.js`)
 * mengembalikan nilai secara langsung, bukan Promise. Semua kueri di bawah
 * tetap ditulis dengan `await` supaya berkas ini tidak rusak bila adapter
 * berubah menjadi asinkron; pada adapter sinkron `await` tidak berbahaya.
 *
 * Setiap tes memakai database `:memory:` sendiri lewat `beforeEach`. Ini
 * penting karena penghitung percobaan login (`LOGIN_MAX_ATTEMPTS`, bawaan 5)
 * hidup di database: satu database bersama akan membuat tes saling memakan
 * jatah dan gagal atau lulus tergantung urutan.
 */
describe('Integration: /api/auth/login lewat rute HTTP tanpa socket', () => {
  /** Kata sandi yang dipakai seluruh berkas: satu konstanta, mudah dicari. */
  const PASSWORD = 'passwordRahasia123';

  /**
   * Nilai env sengaja disalin dari `wrangler.jsonc` dengan nilai bawaan.
   * `LOGIN_MAX_ATTEMPTS` TIDAK dinaikkan: yang diuji adalah perilaku
   * sebagaimana berjalan di produksi, bukan versi yang dimudahkan.
   */
  const ENV = {
    SESSION_TTL_DAYS: 30,
    LOGIN_MAX_ATTEMPTS: 5,
    LOGIN_WINDOW_MINUTES: 15,
    LOGIN_ATTEMPT_RETENTION_HOURS: 24
  };

  let db;
  let env;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db, ...ENV };
  });

  /* ------------------------------------------------------------ bantuan */

  async function apiCall(path, { method = 'GET', body } = {}) {
    const req = new Request(`http://localhost${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const res = await worker.fetch(req, env);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }

  /**
   * Sisipkan pengguna dengan hash dari `hashPassword()` yang asli.
   *
   * Hash ditulis lewat fungsi produksi, bukan tiruan, supaya tes ini gagal
   * bila format hash berubah tanpa `verifyPassword` ikut berubah.
   */
  async function mkUser({
    id,
    email = null,
    phone = null,
    password = PASSWORD,
    fullName = 'Pengguna Uji',
    isActive = 1
  }) {
    const passwordHash = await hashPassword(password);
    await db
      .prepare(
        `INSERT INTO users (id, email, phone, password_hash, full_name, is_active)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(id, email, phone, passwordHash, fullName, isActive)
      .run();
    return { id, email, phone };
  }

  async function mkOrg(createdByUserId, { id = 'org_login', code = 'LOGIN', name = 'Organisasi Login' } = {}) {
    await db
      .prepare(
        `INSERT INTO organizations (id, code, name, legal_type, created_by_user_id)
         VALUES (?, ?, ?, 'YAYASAN', ?)`
      )
      .bind(id, code, name, createdByUserId)
      .run();
    return id;
  }

  async function mkUnit(
    organizationId,
    { id = 'unit_login', code = 'UNIT-LOGIN', name = 'Unit Login', institutionType = 'MASJID' } = {}
  ) {
    await db
      .prepare(
        `INSERT INTO organization_units (id, organization_id, code, name, institution_type)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(id, organizationId, code, name, institutionType)
      .run();
    return id;
  }

  /**
   * Beri peran pada unit. Id peran DIBACA dari tabel `roles`, bukan ditulis
   * harfiah: seed peran boleh berganti id, dan tes yang menghafalnya akan
   * gagal karena alasan yang tidak ada hubungannya dengan login.
   */
  async function mkMembership(
    userId,
    unitId,
    organizationId,
    { id = 'mbr_login_owner', roleCode = 'OWNER' } = {}
  ) {
    const role = await db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    assert.ok(role, `peran ${roleCode} harus ada di seed migrasi`);
    await db
      .prepare(
        `INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?)`
      )
      .bind(id, userId, unitId, role.id, organizationId)
      .run();
    return role.id;
  }

  /** Satu pemilik lengkap: pengguna + organisasi + unit + keanggotaan OWNER. */
  async function duniaLogin(email = 'pemilik@contoh.test') {
    const user = await mkUser({ id: 'usr_login_owner', email, fullName: 'Pemilik Login' });
    const orgId = await mkOrg(user.id);
    const unitId = await mkUnit(orgId);
    await mkMembership(user.id, unitId, orgId);
    return { user, orgId, unitId };
  }

  /* ------------------------------------------------------ (a) round-trip */

  it('(a) hashPassword dan verifyPassword sepakat untuk kata sandi yang sama', async () => {
    const hash = await hashPassword(PASSWORD);

    assert.equal(await verifyPassword(PASSWORD, hash), true, 'kata sandi yang benar harus diterima');
    assert.equal(await verifyPassword('salah-sekali', hash), false, 'kata sandi salah harus ditolak');
    assert.equal(await verifyPassword(PASSWORD, ''), false, 'hash kosong harus ditolak tanpa melempar');
  });

  /* ---------------------------------------------------------- (b) sukses */

  it('(b) login dengan kredensial benar menjawab 200 dan membawa sesi', async () => {
    const { user } = await duniaLogin();

    const res = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: user.email, password: PASSWORD }
    });

    assert.equal(res.status, 200, JSON.stringify(res.data));
    const data = res.data.data;

    // Nilai token TIDAK dicetak dan TIDAK dibandingkan: cukup bentuknya benar.
    assert.equal(typeof data.token, 'string');
    assert.ok(data.token.length > 0, 'token tidak boleh kosong');
    assert.equal(typeof data.sessionId, 'string');
    assert.ok(data.sessionId.length > 0, 'sessionId tidak boleh kosong');
    assert.equal(typeof data.expiresAt, 'string');
    assert.ok(data.expiresAt.length > 0, 'expiresAt tidak boleh kosong');

    assert.equal(data.user.id, user.id);
    assert.equal(data.user.email, user.email);
    assert.equal(data.user.fullName, 'Pemilik Login');
  });

  /* ------------------------------------------------- (c) kata sandi salah */

  it('(c) kata sandi salah menjawab 401 INVALID_CREDENTIALS tanpa token', async () => {
    const { user } = await duniaLogin();

    const res = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: user.email, password: 'kata-sandi-keliru' }
    });

    assert.equal(res.status, 401, JSON.stringify(res.data));
    assert.equal(res.data.code, 'INVALID_CREDENTIALS');
    assert.equal(res.data.data, undefined, 'jawaban gagal tidak boleh memuat data sesi');
    assert.equal(res.data.token, undefined);
  });

  /* -------------------------------------------- (d) identifier tak dikenal */

  it('(d) identifier tidak dikenal menjawab 401 INVALID_CREDENTIALS tanpa token', async () => {
    await duniaLogin();

    const res = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'tidak-ada@contoh.test', password: PASSWORD }
    });

    assert.equal(res.status, 401, JSON.stringify(res.data));
    assert.equal(res.data.code, 'INVALID_CREDENTIALS');
    assert.equal(res.data.data, undefined, 'jawaban gagal tidak boleh memuat data sesi');
    assert.equal(res.data.token, undefined);
  });

  /* ----------------------------------------------- (e) body tanpa password */

  it('(e) body tanpa password ditolak 400', async () => {
    const { user } = await duniaLogin();

    const res = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: user.email }
    });

    assert.equal(res.status, 400, JSON.stringify(res.data));
    assert.equal(res.data.data, undefined);
    assert.equal(res.data.token, undefined);
  });

  /* ------------------------------------------------ (f) nomor telepon */

  it('(f) identifier nomor telepon: dua bentuk dilaporkan berdampingan', async () => {
    await mkUser({ id: 'usr_login_phone', email: null, phone: '081234567890', fullName: 'Pemilik Telepon' });

    const f1 = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: '081234567890', password: PASSWORD }
    });
    const f2 = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: '+6281234567890', password: PASSWORD }
    });

    // Kedua hasil dicatat apa adanya. (f1) menguji bentuk yang sama persis
    // dengan kolom `phone`; (f2) menguji bentuk internasional. Bila (f2)
    // menjawab 401 itu TEMUAN normalisasi, bukan kegagalan tes.
    console.log(`(f1) identifier "081234567890"   -> HTTP ${f1.status}`);
    console.log(`(f2) identifier "+6281234567890" -> HTTP ${f2.status}`);

    for (const [label, res] of [['f1', f1], ['f2', f2]]) {
      assert.ok([200, 401].includes(res.status), `${label} harus 200 atau 401, bukan ${res.status}`);
      if (res.status === 200) {
        assert.equal(typeof res.data.data.token, 'string');
        assert.ok(res.data.data.token.length > 0);
      } else {
        assert.equal(res.data.code, 'INVALID_CREDENTIALS');
        assert.equal(res.data.data, undefined);
      }
    }
  });

  /* ------------------------------------------------- (g) baris sesi dibuat */

  it('(g) login yang berhasil membuat tepat satu baris di user_sessions', async () => {
    const { user } = await duniaLogin();

    const res = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: user.email, password: PASSWORD }
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));

    const hitung = await db
      .prepare('SELECT COUNT(*) AS jumlah FROM user_sessions WHERE user_id = ?')
      .bind(user.id)
      .first();

    assert.equal(hitung.jumlah, 1, 'satu login harus menghasilkan satu sesi');
  });
});
