import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { AuthService, InvalidCredentialsError } from '../../src/modules/auth/authService.js';
import {
  LoginAttemptService,
  TooManyLoginAttemptsError,
  TOO_MANY_ATTEMPTS_MESSAGE,
  DEFAULT_LOGIN_MAX_ATTEMPTS,
  resolveLoginMaxAttempts,
  resolveLoginWindowMinutes,
  resolveLoginRetentionHours,
  DEFAULT_LOGIN_RETENTION_HOURS,
  maskIdentifier,
  maskIp
} from '../../src/modules/auth/loginAttemptService.js';

/**
 * Pembatas percobaan login (migrasi 0015).
 *
 * Jam diganti lewat `now`, jadi pengujian tidak pernah menunggu 15 menit nyata
 * dan hasilnya tidak bergantung pada kecepatan mesin.
 *
 * Yang dijaga:
 *  1. Percobaan ke-(maks+1) dalam jendela ditahan dengan 429 dan SATU pesan
 *     yang sama untuk identifier terdaftar maupun tidak.
 *  2. Setelah jendela lewat, percobaan diizinkan lagi.
 *  3. Login berhasil menghapus penghitung dan menurunkan tingkat jeda.
 *  4. Tidak ada penguncian permanen: setiap jeda berhingga dan bisa ditunggu.
 *  5. Baris kedaluwarsa dibersihkan, dan yang belum kedaluwarsa tidak.
 */

const KATA_SANDI = 'passwordRahasia123';
const MENIT = 60 * 1000;

let jam;
let db;
let auth;

const maju = (menit) => { jam += menit * MENIT; };

beforeEach(() => {
  db = createTestDatabase();
  jam = Date.parse('2026-12-21T08:00:00.000Z');
  auth = new AuthService(db, { env: {}, now: () => jam });
});

async function daftar(email, password = KATA_SANDI) {
  return auth.register({ email, password, fullName: email.split('@')[0] });
}

/** Login yang diharapkan gagal; mengembalikan galat yang dilempar. */
async function loginGagal(identifier, password = 'kataSandiSalah') {
  try {
    await auth.login({ identifier, password, ipAddress: '203.0.113.9' });
    assert.fail('login seharusnya gagal');
  } catch (err) {
    return err;
  }
}

function jumlahBaris() {
  const row = db.prepare('SELECT COUNT(*) AS n FROM login_attempts').first();
  return row.n;
}

describe('pembatas percobaan login — perilaku inti', () => {
  it('percobaan ke-6 dalam jendela ditahan dengan 429', async () => {
    await daftar('batas@contoh.id');

    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) {
      const err = await loginGagal('batas@contoh.id');
      assert.equal(err.status, 401, `percobaan ke-${i + 1} masih 401`);
    }

    const ditahan = await loginGagal('batas@contoh.id');
    assert.ok(ditahan instanceof TooManyLoginAttemptsError);
    assert.equal(ditahan.status, 429);
    assert.equal(ditahan.message, TOO_MANY_ATTEMPTS_MESSAGE);
    assert.ok(ditahan.retryAfterSeconds > 0, 'harus menyebut berapa lama menunggu');
  });

  it('kata sandi yang BENAR pun ditahan selama jeda berjalan', async () => {
    // Ini disengaja: kalau kata sandi benar langsung menembus pembatas, jeda
    // tidak melindungi apa pun — penyerang tinggal menunggu tebakan tepatnya.
    await daftar('kena@contoh.id');
    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('kena@contoh.id');

    const err = await loginGagal('kena@contoh.id', KATA_SANDI);
    assert.equal(err.status, 429);

    maju(16);
    const berhasil = await auth.login({
      identifier: 'kena@contoh.id',
      password: KATA_SANDI,
      ipAddress: '203.0.113.9'
    });
    assert.ok(berhasil.token, 'setelah jeda, kata sandi yang benar diterima lagi');
  });

  it('pesan 429 identik untuk akun terdaftar dan tidak terdaftar', async () => {
    await daftar('ada@contoh.id');

    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('ada@contoh.id');
    const terdaftar = await loginGagal('ada@contoh.id');

    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('tidak-ada@contoh.id');
    const asing = await loginGagal('tidak-ada@contoh.id');

    assert.equal(asing.status, terdaftar.status);
    assert.equal(asing.message, terdaftar.message);
    assert.equal(asing.name, terdaftar.name);
    assert.equal(asing.code, terdaftar.code);
  });

  it('pembatas tidak menahan sebelum batas tercapai', async () => {
    await daftar('aman@contoh.id');
    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS - 1; i += 1) {
      const err = await loginGagal('aman@contoh.id');
      assert.equal(err.status, 401);
    }

    const berhasil = await auth.login({
      identifier: 'aman@contoh.id',
      password: KATA_SANDI,
      ipAddress: '203.0.113.9'
    });
    assert.ok(berhasil.token, 'percobaan ke-5 masih boleh dan yang benar diterima');
  });
});

describe('pembatas percobaan login — jendela dan pemulihan', () => {
  it('setelah jendela lewat, percobaan diizinkan lagi', async () => {
    await daftar('jendela@contoh.id');
    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('jendela@contoh.id');
    assert.equal((await loginGagal('jendela@contoh.id')).status, 429);

    // Jendela bawaan 15 menit; jeda pertama juga 15 menit.
    maju(16);
    const err = await loginGagal('jendela@contoh.id');
    assert.equal(err.status, 401, 'jeda habis: kembali ke kegagalan kredensial biasa, bukan 429');
  });

  it('login berhasil mereset penghitung dan tingkat jeda', async () => {
    await daftar('reset@contoh.id');
    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('reset@contoh.id');

    maju(16);
    await auth.login({ identifier: 'reset@contoh.id', password: KATA_SANDI, ipAddress: '203.0.113.9' });

    // Baris untuk identifier itu hilang; yang tersisa hanya kunci IP (belum
    // sampai batas, jadi belum memberi jeda).
    const sisa = db
      .prepare("SELECT * FROM login_attempts WHERE key_type = 'IDENTIFIER'")
      .all().results;
    assert.deepEqual(sisa, [], 'penghitung identifier harus terhapus setelah login sukses');

    // Hitungan mulai dari nol: batas penuh tersedia lagi.
    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS - 1; i += 1) {
      const err = await loginGagal('reset@contoh.id');
      assert.equal(err.status, 401, 'tingkat jeda tidak boleh terbawa setelah login sukses');
    }
  });

  it('akun tidak pernah terkunci permanen walau gagal berkali-kali', async () => {
    await daftar('sabar@contoh.id');

    let totalJeda = 0;
    for (let putaran = 0; putaran < 6; putaran += 1) {
      for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('sabar@contoh.id');
      const err = await loginGagal('sabar@contoh.id');
      assert.equal(err.status, 429);
      assert.ok(err.retryAfterSeconds > 0 && err.retryAfterSeconds <= 60 * 60,
        'jeda bertingkat tetapi berbatas satu jam');
      totalJeda = err.retryAfterSeconds;
      maju(err.retryAfterSeconds / 60 + 1);
    }

    // Setelah serangkaian jeda, kata sandi yang benar tetap diterima.
    const berhasil = await auth.login({
      identifier: 'sabar@contoh.id',
      password: KATA_SANDI,
      ipAddress: '203.0.113.9'
    });
    assert.ok(berhasil.token, 'tidak ada penguncian permanen');
    assert.ok(totalJeda > 0);
  });

  it('jeda bertingkat memanjang, bukan tetap', async () => {
    await daftar('tingkat@contoh.id');
    const jeda = [];

    for (let putaran = 0; putaran < 3; putaran += 1) {
      for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) await loginGagal('tingkat@contoh.id');
      const err = await loginGagal('tingkat@contoh.id');
      jeda.push(err.retryAfterSeconds);
      maju(err.retryAfterSeconds / 60 + 1);
    }

    assert.ok(jeda[1] > jeda[0], `jeda kedua harus lebih panjang: ${jeda.join(' -> ')}`);
    assert.ok(jeda[2] >= jeda[1], `jeda ketiga tidak boleh turun: ${jeda.join(' -> ')}`);
  });
});

describe('pembatas percobaan login — kunci dan data yang disimpan', () => {
  it('identifier dinormalisasi supaya besar huruf tidak mengosongkan hitungan', async () => {
    await daftar('huruf@contoh.id');

    for (let i = 0; i < DEFAULT_LOGIN_MAX_ATTEMPTS; i += 1) {
      // Berganti-ganti bentuk penulisan, tetap satu penghitung.
      const varian = i % 2 === 0 ? 'huruf@contoh.id' : '  HuRuF@Contoh.ID  ';
      const err = await loginGagal(varian);
      assert.equal(err.status, 401);
    }

    assert.equal((await loginGagal('huruf@contoh.id')).status, 429);
  });

  it('penyamaran email/nomor telepon dipakai untuk kunci IP juga', () => {
    assert.equal(maskIdentifier('budi@contoh.id'), 'b***@contoh.id');
    assert.equal(maskIdentifier('+628123456789'), '********6789');
    assert.equal(maskIp('203.0.113.9'), '203.0.x.x');
  });

  it('kunci hanya menyimpan hash dan petunjuk tersamar, tanpa data pribadi', async () => {
    await loginGagal('rahasia@contoh.id', 'kataSandiSalah');
    const baris = db.prepare('SELECT * FROM login_attempts').all().results;

    assert.ok(baris.length >= 1);
    const kolom = Object.keys(baris[0]);
    assert.ok(!kolom.includes('email'), 'tabel tidak boleh punya kolom email');
    assert.ok(!kolom.includes('ip_address'), 'tabel tidak boleh punya kolom ip_address');
    assert.ok(!kolom.includes('password'), 'tabel tidak boleh punya kolom password');

    for (const row of baris) {
      assert.match(row.key_hash, /^[0-9a-f]{64}$/, 'kunci harus SHA-256 heksadesimal');
      assert.ok(!String(row.key_hint || '').includes('rahasia@contoh.id'), 'email utuh tidak boleh tersimpan');
    }

    // Kata sandi yang dicoba tidak ada di mana pun dalam tabel.
    const dump = JSON.stringify(baris);
    assert.ok(!dump.includes('kataSandiSalah'), 'kata sandi tidak boleh tercatat');
  });

  it('pembersihan membuang baris kedaluwarsa dan menyisakan yang masih berlaku', async () => {
    await loginGagal('bersih@contoh.id');
    assert.ok(jumlahBaris() > 0);

    const service = new LoginAttemptService(db, { env: {}, now: () => jam });
    // Baru saja dicatat: belum boleh dibuang.
    assert.equal(service.cleanup(), 0, 'baris yang masih berlaku tidak boleh terhapus');

    // Retensi 24 jam setelah jendela/jeda berakhir.
    assert.ok(service.cleanup(jam + 26 * 60 * MENIT) > 0, 'baris lama harus terbuang');
    assert.equal(jumlahBaris(), 0);
  });
});

describe('pembatas percobaan login — env', () => {
  it('batas dibaca dari env dan nilai aneh jatuh ke bawaan', () => {
    assert.equal(resolveLoginMaxAttempts({ LOGIN_MAX_ATTEMPTS: '3' }), 3);
    assert.equal(resolveLoginMaxAttempts({ LOGIN_MAX_ATTEMPTS: 7 }), 7);
    for (const buruk of ['', '  ', 'abc', 0, -5, NaN, null, undefined]) {
      assert.equal(resolveLoginMaxAttempts({ LOGIN_MAX_ATTEMPTS: buruk }), DEFAULT_LOGIN_MAX_ATTEMPTS);
    }
    assert.equal(resolveLoginMaxAttempts({}), DEFAULT_LOGIN_MAX_ATTEMPTS);
  });

  it('panjang jendela dibaca dari env dengan batas atas', () => {
    assert.equal(resolveLoginWindowMinutes({ LOGIN_WINDOW_MINUTES: '5' }), 5);
    assert.equal(resolveLoginWindowMinutes({}), 15);
    assert.equal(resolveLoginWindowMinutes({ LOGIN_WINDOW_MINUTES: '999999' }), 1440);
  });

  it('retensi dibaca dari env dan tidak boleh melewati batas atas', () => {
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '48' }), 48);
    assert.equal(resolveLoginRetentionHours({}), DEFAULT_LOGIN_RETENTION_HOURS);
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '9999999' }), 24 * 7);
    for (const buruk of ['', '  ', 'abc', 0, -5, NaN, null, undefined]) {
      assert.equal(
        resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: buruk }),
        DEFAULT_LOGIN_RETENTION_HOURS
      );
    }

    // Retensi kecil tidak boleh membuat penghitung terbuang sebelum jedanya habis.
    const pendek = new LoginAttemptService(db, { env: { LOGIN_ATTEMPT_RETENTION_HOURS: '1' }, now: () => jam });
    assert.equal(pendek.retentionHours, 1);
    const panjang = new LoginAttemptService(db, { env: { LOGIN_ATTEMPT_RETENTION_HOURS: '48' }, now: () => jam });
    assert.equal(panjang.retentionHours, 48);
  });

  it('retensi dari env benar-benar menggeser kapan baris dibuang', async () => {
    // Retensi dipakai saat baris DITULIS, jadi yang menentukan adalah env milik
    // service yang mencatat percobaan, bukan milik pemanggil cleanup.
    const ketat = new AuthService(db, {
      env: { LOGIN_ATTEMPT_RETENTION_HOURS: '1' },
      now: () => jam
    });
    await ketat.register({ email: 'retensi@contoh.id', password: KATA_SANDI, fullName: 'retensi' });
    await assert.rejects(
      () => ketat.login({ identifier: 'retensi@contoh.id', password: 'kataSandiSalah', ipAddress: '203.0.113.9' }),
      (err) => err.status === 401
    );

    const pembersih = new LoginAttemptService(db, { env: {}, now: () => jam });
    assert.equal(pembersih.cleanup(jam + 30 * MENIT), 0, 'masih di dalam jendela: jangan dibuang');
    assert.ok(pembersih.cleanup(jam + 90 * MENIT) > 0, 'jendela + retensi 1 jam sudah lewat: buang');

    // Dengan retensi bawaan 24 jam, titik yang sama belum boleh dibuang.
    await loginGagal('retensi2@contoh.id');
    assert.equal(pembersih.cleanup(jam + 90 * MENIT), 0, 'retensi bawaan masih menyimpan baris');
  });

  it('env mengubah batas yang benar-benar dipakai service', async () => {
    const ketat = new AuthService(createTestDatabase(), { env: { LOGIN_MAX_ATTEMPTS: '2' }, now: () => jam });
    await ketat.register({ email: 'ketat@contoh.id', password: KATA_SANDI, fullName: 'ketat' });

    for (let i = 0; i < 2; i += 1) {
      await assert.rejects(
        () => ketat.login({ identifier: 'ketat@contoh.id', password: 'salah', ipAddress: '203.0.113.9' }),
        (err) => err instanceof InvalidCredentialsError
      );
    }
    await assert.rejects(
      () => ketat.login({ identifier: 'ketat@contoh.id', password: 'salah', ipAddress: '203.0.113.9' }),
      (err) => err.status === 429
    );
  });
});
