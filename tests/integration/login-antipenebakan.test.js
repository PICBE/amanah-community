import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';
import { INVALID_CREDENTIALS_MESSAGE } from '../../src/modules/auth/authService.js';

/**
 * Pengunci perilaku `POST /api/auth/login` terhadap penebakan akun
 * (user enumeration) dan penyemprotan kata sandi.
 *
 * Yang dijaga:
 *
 * 1. Email terdaftar dengan kata sandi salah, email yang tidak terdaftar, dan
 *    email yang tidak aktif dijawab SAMA PERSIS: status 401 dan pesan
 *    generik. Kalau berbeda sedikit saja (401 vs 404, atau pesan
 *    "akun tidak ditemukan"), endpoint ini menjadi alat untuk memetakan siapa
 *    saja yang punya akun.
 * 2. Jalur nomor telepon tidak membuka celah: nomor yang tidak terdaftar juga
 *    dijawab sama.
 * 3. Bentuk body yang salah tetap 400 dengan pesan field yang kosong, bukan
 *    pesan kredensial, sehingga tidak tertukar dengan kegagalan otentikasi.
 *
 * Catatan: nomor status adalah 401 (bukan 400). Ini sudah benar dan sesuai
 * makna HTTP; kalau suatu saat berubah, ubah juga tes E2E yang memakainya.
 */

const KATA_SANDI = 'passwordRahasia123';

let env;

beforeEach(() => {
  env = { DB: createTestDatabase(), ENVIRONMENT: 'development' };
});

async function apiCall(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const req = new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

async function daftar(email, password = KATA_SANDI) {
  const reg = await apiCall('/api/auth/register', {
    method: 'POST',
    body: { email, password, fullName: email.split('@')[0] }
  });
  assert.equal(reg.status, 201, 'registrasi harus berhasil');
  return reg.data.data;
}

function masuk(identifier, password) {
  return apiCall('/api/auth/login', { method: 'POST', body: { identifier, password } });
}

describe('POST /api/auth/login — anti-penebakan akun', () => {
  it('email terdaftar + kata sandi salah dijawab 401 dengan pesan generik', async () => {
    await daftar('terdaftar@contoh.id');
    const r = await masuk('terdaftar@contoh.id', 'kataSandiSalah');

    assert.equal(r.status, 401);
    assert.equal(r.data.success, false);
    assert.equal(r.data.error, INVALID_CREDENTIALS_MESSAGE);
  });

  it('email tidak terdaftar dijawab identik dengan kata sandi salah', async () => {
    await daftar('terdaftar@contoh.id');
    const salah = await masuk('terdaftar@contoh.id', 'kataSandiSalah');
    const asing = await masuk('tidak-ada@contoh.id', 'kataSandiSalah');

    assert.equal(asing.status, salah.status, 'status harus sama');
    assert.equal(asing.data.error, salah.data.error, 'pesan harus sama');
    assert.deepEqual(asing.data, salah.data, 'body jawaban harus persis sama');
  });

  it('akun nonaktif dijawab sama seperti kredensial salah (bukan pesan khusus)', async () => {
    const user = await daftar('nonaktif@contoh.id');
    // `register()` mengembalikan objek pengguna langsung (id, email, ...),
    // bukan dibungkus `user`.
    env.DB.prepare('UPDATE users SET is_active = 0 WHERE id = ?').bind(user.id).run();

    const r = await masuk('nonaktif@contoh.id', KATA_SANDI);
    assert.equal(r.status, 401);
    assert.equal(r.data.error, INVALID_CREDENTIALS_MESSAGE);
  });

  it('nomor telepon terdaftar dengan kata sandi salah juga 401 generik', async () => {
    const user = await daftar('bertelp@contoh.id');
    env.DB.prepare('UPDATE users SET phone = ? WHERE id = ?')
      .bind('+628123456789', user.id)
      .run();

    const r = await masuk('+628123456789', 'kataSandiSalah');
    assert.equal(r.status, 401);
    assert.equal(r.data.error, INVALID_CREDENTIALS_MESSAGE);

    const asing = await masuk('+628000000000', 'kataSandiSalah');
    assert.equal(asing.status, r.status);
    assert.deepEqual(asing.data, r.data);
  });

  it('login yang benar tetap mengembalikan token sesi', async () => {
    await daftar('benar@contoh.id');
    const r = await masuk('benar@contoh.id', KATA_SANDI);

    assert.equal(r.status, 200);
    assert.equal(r.data.success, true);
    assert.ok(r.data.data.token, 'token harus ada');
    assert.ok(r.data.data.sessionId, 'sessionId harus ada');
    assert.equal(r.data.data.user.email, 'benar@contoh.id');
  });

  it('body tanpa identitas atau kata sandi dijawab 400 dan bukan pesan kredensial', async () => {
    const tanpaKataSandi = await masuk('ada@contoh.id', undefined);
    assert.equal(tanpaKataSandi.status, 400);
    assert.notEqual(tanpaKataSandi.data.error, INVALID_CREDENTIALS_MESSAGE);

    const kosong = await apiCall('/api/auth/login', { method: 'POST', body: {} });
    assert.equal(kosong.status, 400);
    assert.notEqual(kosong.data.error, INVALID_CREDENTIALS_MESSAGE);
  });

  it('berkas sumber tidak pernah memakai kata sandi sebagai jalur pembeda', () => {
    // Penjaga sederhana terhadap penambahan dini: pesan kredensial harus
    // berasal dari satu konstanta bersama, bukan ditulis ulang dengan variasi
    // ("Email tidak ditemukan", "Kata sandi salah"). Dua pesan berbeda sudah
    // cukup untuk membocorkan akun mana yang ada.
    assert.equal(INVALID_CREDENTIALS_MESSAGE, 'Kredensial tidak valid');
  });
});
