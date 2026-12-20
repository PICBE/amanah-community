import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';
import { TOO_MANY_ATTEMPTS_MESSAGE } from '../../src/modules/auth/loginAttemptService.js';

/**
 * Pembatas percobaan login di tingkat HTTP: `POST /api/auth/login`.
 *
 * Berkas ini menguji apa yang benar-benar dilihat klien: status 429, header
 * `Retry-After`, dan `retryAfterSeconds` di body. Perhitungan jeda bertingkat
 * dan pembersihan baris diuji di `tests/unit/login-attempts.test.js`.
 *
 * Catatan: batas di sini kecil (`LOGIN_MAX_ATTEMPTS = 3`) supaya tes cepat.
 * Semua permintaan mengirim IP yang sama, jadi kunci IP dan kunci identifier
 * sama-sama mencapai batas — sesuai keinginan: pembatasnya harus tidak bisa
 * dilewati hanya dengan mengganti email.
 */

const KATA_SANDI = 'passwordRahasia123';

let env;

beforeEach(() => {
  env = {
    DB: createTestDatabase(),
    ENVIRONMENT: 'development',
    LOGIN_MAX_ATTEMPTS: '3',
    LOGIN_WINDOW_MINUTES: '15'
  };
});

async function apiCall(path, { method = 'GET', body, token, ip } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ip) headers['cf-connecting-ip'] = ip;
  const req = new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json(), headers: res.headers };
}

function masuk(identifier, password, ip = '198.51.100.7') {
  return apiCall('/api/auth/login', { method: 'POST', body: { identifier, password }, ip });
}

async function daftar(email) {
  const reg = await apiCall('/api/auth/register', {
    method: 'POST',
    body: { email, password: KATA_SANDI, fullName: email.split('@')[0] }
  });
  assert.equal(reg.status, 201, 'registrasi harus berhasil');
  return reg.data.data;
}

describe('POST /api/auth/login — pembatas percobaan', () => {
  it('melewati batas dijawab 429 dengan Retry-After', async () => {
    await daftar('dibatasi@contoh.id');

    for (let i = 0; i < 3; i += 1) {
      const r = await masuk('dibatasi@contoh.id', 'kataSandiSalah');
      assert.equal(r.status, 401, `percobaan ke-${i + 1} masih 401`);
    }

    const keempat = await masuk('dibatasi@contoh.id', 'kataSandiSalah');
    assert.equal(keempat.status, 429);
    assert.equal(keempat.data.success, false);
    assert.equal(keempat.data.error, TOO_MANY_ATTEMPTS_MESSAGE);

    const retry = Number(keempat.headers.get('Retry-After'));
    assert.ok(Number.isInteger(retry) && retry > 0, 'header Retry-After harus berisi detik');
    assert.equal(keempat.data.retryAfterSeconds, retry, 'body dan header harus sepakat');
  });

  it('jawaban 429 sama untuk email terdaftar dan tidak terdaftar', async () => {
    await daftar('ada2@contoh.id');

    for (let i = 0; i < 3; i += 1) await masuk('ada2@contoh.id', 'kataSandiSalah');
    const terdaftar = await masuk('ada2@contoh.id', 'kataSandiSalah');

    // IP berbeda: supaya yang membatasi murni kunci identifier, bukan IP.
    for (let i = 0; i < 3; i += 1) await masuk('hantu@contoh.id', 'kataSandiSalah', '198.51.100.8');
    const asing = await masuk('hantu@contoh.id', 'kataSandiSalah', '198.51.100.8');

    assert.equal(terdaftar.status, 429);
    assert.equal(asing.status, 429);
    assert.equal(asing.data.error, terdaftar.data.error);
    assert.equal(asing.headers.get('Retry-After'), terdaftar.headers.get('Retry-After'));
  });

  it('satu IP tidak bisa menyemprot banyak akun tanpa batas', async () => {
    // Email berbeda-beda, IP sama: kunci IP yang menahan.
    const ip = '198.51.100.99';
    for (let i = 0; i < 3; i += 1) {
      const r = await masuk(`korban${i}@contoh.id`, 'kataSandiSalah', ip);
      assert.equal(r.status, 401);
    }

    const ditahan = await masuk('korban-baru@contoh.id', 'kataSandiSalah', ip);
    assert.equal(ditahan.status, 429, 'email baru dari IP yang sama tetap ditahan');
  });

  it('permintaan yang ditahan tidak menghabiskan biaya verifikasi kata sandi', async () => {
    await daftar('hemat@contoh.id');
    for (let i = 0; i < 3; i += 1) await masuk('hemat@contoh.id', 'kataSandiSalah');

    const mulai = process.hrtime.bigint();
    await masuk('hemat@contoh.id', 'kataSandiSalah');
    const ditahanMs = Number(process.hrtime.bigint() - mulai) / 1e6;

    const pembanding = process.hrtime.bigint();
    await masuk('lain-lagi@contoh.id', 'kataSandiSalah', '198.51.100.44');
    const verifikasiMs = Number(process.hrtime.bigint() - pembanding) / 1e6;

    // PBKDF2 600.000 iterasi jauh lebih mahal daripada satu DELETE/SELECT.
    // Ambang dibuat longgar supaya tes tidak gagal di mesin lambat.
    assert.ok(ditahanMs < verifikasiMs,
      `jalur ditahan harus lebih murah (${ditahanMs.toFixed(1)}ms vs ${verifikasiMs.toFixed(1)}ms)`);
  });

  it('login yang benar sebelum batas tetap berhasil dan mengosongkan penghitung', async () => {
    await daftar('benar2@contoh.id');
    await masuk('benar2@contoh.id', 'kataSandiSalah');
    await masuk('benar2@contoh.id', 'kataSandiSalah');

    const berhasil = await masuk('benar2@contoh.id', KATA_SANDI);
    assert.equal(berhasil.status, 200);

    const sisa = env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE key_type = 'IDENTIFIER'").first();
    assert.equal(sisa.n, 0, 'penghitung identifier harus kosong setelah login sukses');

    // Batas penuh tersedia lagi.
    for (let i = 0; i < 3; i += 1) {
      const r = await masuk('benar2@contoh.id', 'kataSandiSalah', '198.51.100.7');
      assert.equal(r.status, 401, `percobaan ke-${i + 1} setelah reset masih 401`);
    }
  });

  it('body yang tidak lengkap tidak dihitung sebagai percobaan gagal', async () => {
    const r = await apiCall('/api/auth/login', { method: 'POST', body: {}, ip: '198.51.100.11' });
    assert.equal(r.status, 400);

    const n = env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts').first();
    assert.equal(n.n, 0, 'permintaan 400 bukan percobaan menebak kata sandi');
  });
});
