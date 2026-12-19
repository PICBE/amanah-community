import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';
import { RbacService } from '../../src/modules/rbac/rbacService.js';
import {
  AuthService,
  DEFAULT_SESSION_TTL_DAYS,
  MAX_SESSION_TTL_DAYS,
  resolveSessionTtlDays
} from '../../src/modules/auth/authService.js';

/**
 * Tes regresi tiga hal yang dulu tidak diuji sama sekali:
 *
 * 1. `SESSION_TTL_DAYS` dulu hanya tulisan di konfigurasi — AuthService selalu
 *    memakai angka 30 yang ditulis di dalam kode. Sekarang env benar-benar
 *    dipakai, dan nilai yang tidak masuk akal jatuh ke 30 hari.
 * 2. Body JSON rusak/kosong pada /api/auth/register dan /api/auth/login dulu
 *    menghasilkan pesan parser mentah. Sekarang 400 dengan pesan umum.
 * 3. `audit_logs.organization_id` dulu selalu NULL untuk peristiwa unit
 *    (UNIT_CREATE, UNIT_PROFILE_UPDATE), sehingga baris itu tidak ikut tersaring
 *    saat backup per organisasi. Sekarang kolom itu diisi dari relasi unit.
 */

describe('Session TTL: resolusi nilai dari env', () => {
  it('memakai 30 hari bila SESSION_TTL_DAYS tidak ada', () => {
    assert.equal(resolveSessionTtlDays(undefined), DEFAULT_SESSION_TTL_DAYS);
    assert.equal(resolveSessionTtlDays({}), DEFAULT_SESSION_TTL_DAYS);
  });

  it('menerima angka maupun string, karena wrangler menulis angka dan dev server menulis string', () => {
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: 30 }), 30);
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: '7' }), 7);
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: ' 14 ' }), 14);
  });

  it('menolak nilai tidak masuk akal dan jatuh ke nilai bawaan', () => {
    for (const buruk of ['', '   ', 'tiga puluh', 'abc', 0, '0', -5, '-5', NaN, Infinity, -Infinity, null]) {
      assert.equal(
        resolveSessionTtlDays({ SESSION_TTL_DAYS: buruk }),
        DEFAULT_SESSION_TTL_DAYS,
        `nilai ${String(buruk)} harus jatuh ke ${DEFAULT_SESSION_TTL_DAYS} hari`
      );
    }
  });

  it('membulatkan pecahan ke bawah dan tidak pernah menghasilkan 0 hari', () => {
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: '7.9' }), 7);
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: '0.5' }), DEFAULT_SESSION_TTL_DAYS);
  });

  it('membatasi masa berlaku sesi pada batas atas', () => {
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: '100000' }), MAX_SESSION_TTL_DAYS);
    assert.equal(resolveSessionTtlDays({ SESSION_TTL_DAYS: MAX_SESSION_TTL_DAYS }), MAX_SESSION_TTL_DAYS);
  });

  it('AuthService memakai nilai itu saat menerbitkan sesi', async () => {
    const db = createTestDatabase();
    const auth = new AuthService(db, { env: { SESSION_TTL_DAYS: '1' } });

    await auth.register({ email: 'ttl@amanah.org', password: 'passwordRahasia123', fullName: 'Uji TTL' });
    const sesi = await auth.login({ identifier: 'ttl@amanah.org', password: 'passwordRahasia123' });

    const sisaHari = (new Date(sesi.expiresAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(sisaHari > 0.9 && sisaHari <= 1.001, `sesi harus berlaku ~1 hari, dapat ${sisaHari}`);
  });
});

describe('Keamanan: body JSON pada endpoint autentikasi', () => {
  let env;

  beforeEach(() => {
    env = { DB: createTestDatabase(), ENVIRONMENT: 'development' };
  });

  /** Kirim body mentah (bukan objek) supaya bentuk rusaknya bisa diuji. */
  async function kirimMentah(path, { body, contentType = 'application/json' } = {}) {
    const headers = {};
    if (contentType) headers['Content-Type'] = contentType;
    const req = new Request(`http://localhost${path}`, { method: 'POST', headers, body });
    const res = await worker.fetch(req, env);
    return { status: res.status, data: await res.json() };
  }

  /** Pesan galat tidak boleh membocorkan detail internal. */
  function assertPesanUmum(pesan) {
    assert.ok(typeof pesan === 'string' && pesan.length > 0, 'harus ada pesan galat');
    for (const bocor of ['JSON.parse', 'SyntaxError', 'Unexpected', 'stack', 'SELECT', 'D1_', 'undefined']) {
      assert.ok(!pesan.includes(bocor), `pesan galat tidak boleh memuat "${bocor}": ${pesan}`);
    }
  }

  it('JSON rusak dijawab 400 dengan pesan umum, bukan pesan parser', async () => {
    const hasil = await kirimMentah('/api/auth/register', { body: '{"email": "a@b.c", ' });
    assert.equal(hasil.status, 400);
    assert.equal(hasil.data.success, false);
    assertPesanUmum(hasil.data.error);
  });

  it('JSON yang sah tetapi bukan objek dijawab 400', async () => {
    for (const body of ['[1,2,3]', '"halo"', '42', 'null', 'true']) {
      const hasil = await kirimMentah('/api/auth/login', { body });
      assert.equal(hasil.status, 400, `body ${body} harus ditolak`);
      assertPesanUmum(hasil.data.error);
    }
  });

  it('body kosong dijawab 400', async () => {
    const hasil = await kirimMentah('/api/auth/login', { body: '' });
    assert.equal(hasil.status, 400);
    assert.match(hasil.data.error, /kosong/i);
  });

  it('Content-Type yang bukan JSON dijawab 400', async () => {
    const hasil = await kirimMentah('/api/auth/register', {
      body: 'email=a%40b.c&password=rahasia123',
      contentType: 'application/x-www-form-urlencoded'
    });
    assert.equal(hasil.status, 400);
    assert.match(hasil.data.error, /application\/json/i);
  });

  it('login tanpa body sama sekali tidak menjadi 500', async () => {
    const req = new Request('http://localhost/api/auth/login', { method: 'POST' });
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 400);
  });

  it('permintaan yang sah tetap berhasil setelah validasi ditambahkan', async () => {
    const reg = await kirimMentah('/api/auth/register', {
      body: JSON.stringify({
        email: 'sah@amanah.org',
        password: 'passwordRahasia123',
        fullName: 'Pengguna Sah'
      })
    });
    assert.equal(reg.status, 201);

    const masuk = await kirimMentah('/api/auth/login', {
      body: JSON.stringify({ identifier: 'sah@amanah.org', password: 'passwordRahasia123' })
    });
    assert.equal(masuk.status, 200);
    assert.ok(masuk.data.data.token);
  });
});

describe('Audit: organization_id terisi untuk peristiwa unit', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db, ENVIRONMENT: 'development' };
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

  async function daftar(email) {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName: email.split('@')[0] }
    });
    assert.equal(reg.status, 201);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200);
    return login.data.data.token;
  }

  async function buatOrgDenganUnit(token, code) {
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      token,
      body: { code, name: `Organisasi ${code}`, legalType: 'YAYASAN' }
    });
    assert.equal(org.status, 201);
    const unit = await apiCall('/api/units', {
      method: 'POST',
      token,
      body: {
        organizationId: org.data.data.id,
        code: `UNIT-${code}`,
        name: `Unit ${code}`,
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201);
    return { orgId: org.data.data.id, unitId: unit.data.data.id };
  }

  function auditUntuk(action, targetId) {
    return db
      .prepare('SELECT unit_id, organization_id, action FROM audit_logs WHERE action = ? AND target_id = ?')
      .bind(action, targetId)
      .first();
  }

  it('UNIT_CREATE mencatat organization_id, bukan NULL', async () => {
    const token = await daftar('pendiri@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(token, 'YYS-A');

    const baris = auditUntuk('UNIT_CREATE', unitId);
    assert.ok(baris, 'baris audit UNIT_CREATE harus ada');
    assert.equal(baris.unit_id, unitId);
    assert.equal(baris.organization_id, orgId);
  });

  it('UNIT_PROFILE_UPDATE mencatat organization_id yang sama', async () => {
    const token = await daftar('ketua@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(token, 'YYS-B');

    const ubah = await apiCall(`/api/units/${unitId}/profile`, {
      method: 'PUT',
      token,
      body: { region: 'Jawa Barat', address: 'Jl. Uji No. 1' }
    });
    assert.equal(ubah.status, 200);

    const baris = auditUntuk('UNIT_PROFILE_UPDATE', unitId);
    assert.ok(baris, 'baris audit UNIT_PROFILE_UPDATE harus ada');
    assert.equal(baris.organization_id, orgId);
  });

  it('audit satu organisasi tidak ikut terbaca saat menyaring organisasi lain', async () => {
    const pendiri = await daftar('p1@amanah.org');
    const a = await buatOrgDenganUnit(pendiri, 'ORG-A');

    const pendiri2 = await daftar('p2@amanah.org');
    const b = await buatOrgDenganUnit(pendiri2, 'ORG-B');

    // Query yang sama dengan yang dipakai exportBackup untuk tabel berskop.
    const auditA = db
      .prepare('SELECT id FROM audit_logs WHERE organization_id = ?')
      .bind(a.orgId)
      .all().results;
    const auditB = db
      .prepare('SELECT id FROM audit_logs WHERE organization_id = ?')
      .bind(b.orgId)
      .all().results;

    assert.ok(auditA.length >= 1, 'organisasi A harus punya baris audit');
    assert.ok(auditB.length >= 1, 'organisasi B harus punya baris audit');
    assert.ok(
      auditA.every((r) => !auditB.some((s) => s.id === r.id)),
      'tidak boleh ada baris audit yang muncul di dua organisasi'
    );
  });

  it('organisasi yang tidak ada tidak pernah dipakai sebagai nilai audit', async () => {
    const token = await daftar('p3@amanah.org');
    const { orgId, unitId } = await buatOrgDenganUnit(token, 'ORG-C');

    const rbac = new RbacService(db);
    rbac.recordAudit({
      organizationId: 'org_tidak_ada',
      actorUserId: null,
      action: 'UJI_ORGANISASI_ASING',
      targetType: 'TEST',
      targetId: unitId
    });

    const asing = db
      .prepare("SELECT organization_id FROM audit_logs WHERE action = 'UJI_ORGANISASI_ASING'")
      .first();
    assert.equal(asing.organization_id, null, 'id organisasi asing harus menjadi NULL, bukan disimpan apa adanya');

    // Dan organisasi yang sah tetap bisa dipakai bila memang diberikan.
    rbac.recordAudit({
      organizationId: orgId,
      actorUserId: null,
      action: 'UJI_ORGANISASI_SAH',
      targetType: 'TEST',
      targetId: unitId
    });
    const sah = db
      .prepare("SELECT organization_id FROM audit_logs WHERE action = 'UJI_ORGANISASI_SAH'")
      .first();
    assert.equal(sah.organization_id, orgId);
  });
});
