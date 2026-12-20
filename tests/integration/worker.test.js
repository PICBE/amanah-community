import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

describe('Sprint 1 - Worker Integration Tests', () => {
  let env;

  beforeEach(() => {
    const db = createTestDatabase();
    env = { DB: db };
  });

  async function apiCall(path, options = {}) {
    const url = `http://localhost${path}`;
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    const req = new Request(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const res = await worker.fetch(req, env);
    const data = await res.json();
    return { status: res.status, data };
  }

  it('Alur Penuh: Register -> Login -> Me -> Buat Org -> Buat Unit -> Hak Akses Terpasang', async () => {
    // 1. Register
    const regRes = await apiCall('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'pendiri@amanah.org',
        password: 'passwordRahasia123',
        fullName: 'H. Pendiri Yayasan'
      }
    });
    assert.equal(regRes.status, 201);
    assert.ok(regRes.data.data.id);

    // 2. Login
    const loginRes = await apiCall('/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'pendiri@amanah.org',
        password: 'passwordRahasia123'
      }
    });
    assert.equal(loginRes.status, 200);
    const token = loginRes.data.data.token;
    assert.ok(token);

    const authHeaders = { Authorization: `Bearer ${token}` };

    // 3. GET /api/auth/me (Awalnya belum ada unit)
    const meRes1 = await apiCall('/api/auth/me', { headers: authHeaders });
    assert.equal(meRes1.status, 200);
    assert.equal(meRes1.data.data.units.length, 0);

    // 4. Buat Organisasi
    const orgRes = await apiCall('/api/orgs', {
      method: 'POST',
      headers: authHeaders,
      body: {
        code: 'YYS-AMANAH-PUSAT',
        name: 'Yayasan Amanah Komunitas Pusat',
        legalType: 'YAYASAN'
      }
    });
    assert.equal(orgRes.status, 201);
    const orgId = orgRes.data.data.id;

    // 5. Buat Unit Lembaga (Masjid)
    const unitRes = await apiCall('/api/units', {
      method: 'POST',
      headers: authHeaders,
      body: {
        organizationId: orgId,
        code: 'MSJ-PUSAT',
        name: 'Masjid Raya Amanah',
        institutionType: 'MASJID'
      }
    });
    assert.equal(unitRes.status, 201);
    const unitId = unitRes.data.data.id;

    // 6. Cek /api/auth/me sekarang memiliki unit
    const meRes2 = await apiCall('/api/auth/me', { headers: authHeaders });
    assert.equal(meRes2.status, 200);
    assert.equal(meRes2.data.data.units.length, 1);
    assert.equal(meRes2.data.data.units[0].role_code, 'OWNER');

    // 7. Cek detail unit & otorisasi
    const unitDetail = await apiCall(`/api/units/${unitId}`, { headers: authHeaders });
    assert.equal(unitDetail.status, 200);
    assert.ok(unitDetail.data.data.userAccess.permissions.includes('unit:edit'));
    assert.ok(unitDetail.data.data.userAccess.permissions.includes('finance:record'));
  });

  it('Daftar: GET /api/orgs dan GET /api/units hanya mengembalikan milik pengguna', async () => {
    async function daftar(email) {
      await apiCall('/api/auth/register', {
        method: 'POST',
        body: { email, password: 'passwordRahasia123', fullName: email.split('@')[0] }
      });
      const login = await apiCall('/api/auth/login', {
        method: 'POST',
        body: { identifier: email, password: 'passwordRahasia123' }
      });
      return { Authorization: `Bearer ${login.data.data.token}` };
    }

    const headersA = await daftar('a@amanah.org');
    const headersB = await daftar('b@amanah.org');

    // Pengguna baru: daftar kosong, bukan galat
    const kosong = await apiCall('/api/units', { headers: headersA });
    assert.equal(kosong.status, 200);
    assert.deepEqual(kosong.data.data, []);
    const kosongOrg = await apiCall('/api/orgs', { headers: headersA });
    assert.equal(kosongOrg.status, 200);
    assert.deepEqual(kosongOrg.data.data, []);

    // A membuat org + unit
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      headers: headersA,
      body: { code: 'YYS-A', name: 'Yayasan A', legalType: 'YAYASAN' }
    });
    await apiCall('/api/units', {
      method: 'POST',
      headers: headersA,
      body: {
        organizationId: org.data.data.id,
        code: 'MSJ-A',
        name: 'Masjid A',
        institutionType: 'MASJID'
      }
    });

    const unitsA = await apiCall('/api/units', { headers: headersA });
    assert.equal(unitsA.status, 200);
    assert.equal(unitsA.data.data.length, 1);
    assert.equal(unitsA.data.data[0].unit_code, 'MSJ-A');
    assert.equal(unitsA.data.data[0].role_code, 'OWNER');

    const orgsA = await apiCall('/api/orgs', { headers: headersA });
    assert.equal(orgsA.data.data.length, 1);
    assert.equal(orgsA.data.data[0].id, org.data.data.id);

    // B tidak boleh melihat data A
    const unitsB = await apiCall('/api/units', { headers: headersB });
    assert.deepEqual(unitsB.data.data, []);
    const orgsB = await apiCall('/api/orgs', { headers: headersB });
    assert.deepEqual(orgsB.data.data, []);
  });

  it('Security: GET /api/orgs dan /api/units menolak tanpa token', async () => {
    const orgs = await apiCall('/api/orgs');
    assert.equal(orgs.status, 401);
    const units = await apiCall('/api/units');
    assert.equal(units.status, 401);
  });

  it('Cron: scheduled() membuang penghitung login yang sudah kedaluwarsa', async () => {
    // Satu percobaan gagal supaya tabel login_attempts tidak kosong.
    await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email: 'cron@amanah.org', password: 'passwordRahasia123', fullName: 'cron' }
    });
    await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'cron@amanah.org', password: 'salahSekali' }
    });
    const sebelum = env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts').first().n;
    assert.ok(sebelum > 0, 'percobaan login harus tercatat');

    // Baris baru saja ditulis: cron tidak boleh membuangnya.
    const dihapusAwal = await worker.scheduled({ scheduledTime: Date.now() }, env);
    assert.equal(dihapusAwal, 0);
    assert.equal(env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts').first().n, sebelum);

    // Tiga hari kemudian semua baris sudah lewat masa berlakunya.
    const nanti = Date.now() + 3 * 86_400_000;
    const dihapus = await worker.scheduled({ scheduledTime: nanti }, { DB: env.DB });
    assert.ok(dihapus > 0, 'cron harus melaporkan jumlah baris yang dibuang');
    assert.equal(env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts').first().n, 0);

    // Tanpa D1 terikat (mis. dipanggil di lokal) cron diam saja, bukan melempar.
    assert.equal(await worker.scheduled({ scheduledTime: nanti }, {}), undefined);
  });

  it('Security: Menolak akses API terlindungi tanpa token valid', async () => {
    const res = await apiCall('/api/auth/me', {
      headers: { Authorization: 'Bearer token-ngawur' }
    });
    assert.equal(res.status, 401);
  });
});
