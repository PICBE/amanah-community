import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Tes regresi untuk POST /api/auth/change-password.
 *
 * Endpoint ini adalah satu-satunya jalan bagi pemilik akun untuk memulihkan
 * diri saat akunnya diduga dipakai orang lain, jadi tiga hal harus dijaga:
 *
 * 1. Hanya pemilik sesi yang bisa mengubah, dan hanya kata sandinya sendiri
 *    (tidak ada `userId` di body).
 * 2. Kata sandi lama wajib benar; kesalahan dijawab tanpa membocorkan apakah
 *    akunnya ada.
 * 3. Setelah berhasil, sesi perangkat LAIN dicabut, sesi yang dipakai untuk
 *    mengubah tetap hidup supaya pengguna tidak terlempar keluar sendiri.
 */

const KATA_SANDI_AWAL = 'passwordRahasia123';
const KATA_SANDI_BARU = 'kataSandiBaru456';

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

async function daftarDanMasuk(email, password = KATA_SANDI_AWAL) {
  const reg = await apiCall('/api/auth/register', {
    method: 'POST',
    body: { email, password, fullName: email.split('@')[0] }
  });
  assert.equal(reg.status, 201, 'registrasi harus berhasil');
  return masuk(email, password);
}

async function masuk(email, password = KATA_SANDI_AWAL) {
  const login = await apiCall('/api/auth/login', {
    method: 'POST',
    body: { identifier: email, password }
  });
  assert.equal(login.status, 200, 'login harus berhasil');
  return login.data.data.token;
}

function ubahSandi(token, body) {
  return apiCall('/api/auth/change-password', { method: 'POST', token, body });
}

function sesiAktif(email) {
  return env.DB
    .prepare(`
      SELECT s.id, s.revoked_at
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE u.email = ?
    `)
    .bind(email)
    .all().results;
}

describe('Ubah kata sandi: hanya untuk pemilik sesi', () => {
  it('tanpa token dijawab 401', async () => {
    const hasil = await ubahSandi(undefined, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 401);
    assert.equal(hasil.data.success, false);
  });

  it('token palsu dijawab 401', async () => {
    const hasil = await ubahSandi('token-palsu-tidak-ada', {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 401);
  });

  it('userId di body diabaikan: kata sandi akun lain tidak berubah', async () => {
    const tokenA = await daftarDanMasuk('a@amanah.org');
    const tokenB = await daftarDanMasuk('b@amanah.org');

    const korban = env.DB.prepare('SELECT id FROM users WHERE email = ?').bind('b@amanah.org').first();

    // A menyisipkan userId milik B; server harus tetap mengubah milik A.
    const hasil = await ubahSandi(tokenA, {
      userId: korban.id,
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 200);

    // Kata sandi B tetap yang lama.
    const masukB = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'b@amanah.org', password: KATA_SANDI_AWAL }
    });
    assert.equal(masukB.status, 200, 'kata sandi B tidak boleh ikut berubah');

    // Kata sandi A berubah.
    const masukA = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'a@amanah.org', password: KATA_SANDI_BARU }
    });
    assert.equal(masukA.status, 200, 'kata sandi A harus berubah');
  });
});

describe('Ubah kata sandi: validasi masukan', () => {
  let token;

  beforeEach(async () => {
    token = await daftarDanMasuk('validasi@amanah.org');
  });

  it('kata sandi lama yang salah ditolak dan tidak mengubah apa pun', async () => {
    const hasil = await ubahSandi(token, {
      currentPassword: 'salahSekali99',
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 400);
    assert.equal(hasil.data.success, false);

    // Kata sandi lama masih berlaku; yang baru tidak.
    await masuk('validasi@amanah.org', KATA_SANDI_AWAL);
    const gagal = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'validasi@amanah.org', password: KATA_SANDI_BARU }
    });
    assert.notEqual(gagal.status, 200, 'kata sandi baru tidak boleh berlaku');
  });

  it('kata sandi baru kurang dari 8 karakter ditolak', async () => {
    const hasil = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: 'pendek',
      confirmPassword: 'pendek'
    });
    assert.equal(hasil.status, 400);
    assert.match(hasil.data.error, /8/);
  });

  it('konfirmasi yang tidak sama ditolak walaupun kedua sisi dikirim klien', async () => {
    const hasil = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU + 'x'
    });
    assert.equal(hasil.status, 400);
    assert.match(hasil.data.error, /konfirmasi/i);
  });

  it('kata sandi baru yang sama dengan yang lama ditolak', async () => {
    const hasil = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_AWAL,
      confirmPassword: KATA_SANDI_AWAL
    });
    assert.equal(hasil.status, 400);
    assert.match(hasil.data.error, /berbeda/i);
  });

  it('field yang kosong ditolak tanpa 500', async () => {
    for (const body of [
      {},
      { currentPassword: '', newPassword: KATA_SANDI_BARU, confirmPassword: KATA_SANDI_BARU },
      { currentPassword: KATA_SANDI_AWAL, newPassword: '', confirmPassword: '' },
      { currentPassword: KATA_SANDI_AWAL, newPassword: KATA_SANDI_BARU }
    ]) {
      const hasil = await ubahSandi(token, body);
      assert.equal(hasil.status, 400, `body ${JSON.stringify(body)} harus ditolak`);
      assert.equal(hasil.data.success, false);
    }
  });

  it('body bukan JSON dijawab 400 dengan pesan umum', async () => {
    const req = new Request('http://localhost/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: '{"currentPassword": '
    });
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.ok(!String(data.error).includes('JSON.parse'));
  });

  it('respons tidak pernah memuat kata sandi', async () => {
    const hasil = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 200);
    const teks = JSON.stringify(hasil.data);
    assert.ok(!teks.includes(KATA_SANDI_AWAL), 'kata sandi lama tidak boleh muncul di respons');
    assert.ok(!teks.includes(KATA_SANDI_BARU), 'kata sandi baru tidak boleh muncul di respons');
  });
});

describe('Ubah kata sandi: kebijakan sesi', () => {
  it('sesi perangkat lain dicabut, sesi yang dipakai tetap hidup', async () => {
    const perangkatIni = await daftarDanMasuk('sesi@amanah.org');
    const perangkatLain = await masuk('sesi@amanah.org');

    const hasil = await ubahSandi(perangkatIni, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 200);
    assert.equal(hasil.data.data.revokedSessions, 1, 'hanya sesi lain yang dicabut');

    // Perangkat yang melakukan perubahan masih bisa memakai API.
    const profil = await apiCall('/api/auth/me', { token: perangkatIni });
    assert.equal(profil.status, 200, 'perangkat sendiri tidak boleh terlempar keluar');

    // Perangkat lain sudah tidak sah.
    const lain = await apiCall('/api/auth/me', { token: perangkatLain });
    assert.equal(lain.status, 401);

    const sesi = sesiAktif('sesi@amanah.org');
    assert.equal(sesi.length, 2);
    assert.equal(sesi.filter(s => s.revoked_at).length, 1);
  });

  it('kata sandi baru langsung berlaku untuk login berikutnya', async () => {
    const token = await daftarDanMasuk('lanjut@amanah.org');
    const hasil = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 200);

    await masuk('lanjut@amanah.org', KATA_SANDI_BARU);

    const lama = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'lanjut@amanah.org', password: KATA_SANDI_AWAL }
    });
    assert.notEqual(lama.status, 200, 'kata sandi lama tidak boleh berlaku lagi');
  });

  it('perubahan tercatat di audit tanpa menyimpan kata sandi', async () => {
    const token = await daftarDanMasuk('audit@amanah.org');
    const hasil = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(hasil.status, 200);

    const baris = env.DB
      .prepare("SELECT action, target_type, diff_json FROM audit_logs WHERE action = 'PASSWORD_CHANGE'")
      .first();
    assert.ok(baris, 'perubahan kata sandi harus tercatat');
    assert.equal(baris.target_type, 'USER');

    const teks = String(baris.diff_json);
    assert.ok(!teks.includes(KATA_SANDI_AWAL), 'audit tidak boleh memuat kata sandi lama');
    assert.ok(!teks.includes(KATA_SANDI_BARU), 'audit tidak boleh memuat kata sandi baru');
  });

  it('pemanggilan berulang dengan kata sandi baru tetap konsisten', async () => {
    const token = await daftarDanMasuk('ulang@amanah.org');
    const pertama = await ubahSandi(token, {
      currentPassword: KATA_SANDI_AWAL,
      newPassword: KATA_SANDI_BARU,
      confirmPassword: KATA_SANDI_BARU
    });
    assert.equal(pertama.status, 200);

    // Ganti sekali lagi: kata sandi lama kini KATA_SANDI_BARU.
    const kedua = await ubahSandi(token, {
      currentPassword: KATA_SANDI_BARU,
      newPassword: 'kataSandiKetiga789',
      confirmPassword: 'kataSandiKetiga789'
    });
    assert.equal(kedua.status, 200);
    await masuk('ulang@amanah.org', 'kataSandiKetiga789');
  });
});
