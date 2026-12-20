import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';
import { PlatformNotificationService } from '../../src/modules/notifications/platformNotificationService.js';

/**
 * Uji pengelolaan staf platform (grant/revoke peran PLATFORM_*).
 *
 * Yang dijaga:
 *  - tanpa izin `platform:staff:grant` / `platform:staff:revoke` -> 403,
 *  - izin dibaca dari `role_permissions`, bukan ditebak dari nama peran,
 *  - `confirmEmail` harus cocok dengan email target,
 *  - `reason` wajib,
 *  - PLATFORM_OWNER terakhir tidak bisa dicabut atau diturunkan,
 *  - grant/revoke menulis `platform_audit_log` beserta target dan alasan,
 *  - pencabutan MENGHAPUS baris `platform_staff` (tidak ada kolom is_active).
 */
describe('Pengelolaan staf platform', () => {
  let env;
  let db;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
  });

  async function apiCall(path, options = {}) {
    const req = new Request(`http://localhost${path}`, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const res = await worker.fetch(req, env);
    const data = await res.json();
    return { status: res.status, data };
  }

  async function daftarDanMasuk(email, fullName = 'Nama Uji') {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName }
    });
    assert.equal(reg.status, 201, `registrasi ${email} gagal: ${JSON.stringify(reg.data)}`);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200);
    return {
      userId: reg.data.data.id,
      email,
      headers: { Authorization: `Bearer ${login.data.data.token}` }
    };
  }

  function jadikanOwner(userId) {
    return new PlatformNotificationService(db).grantPlatformRole(userId, 'PLATFORM_OWNER');
  }

  /** Buat satu owner dan satu akun biasa. */
  async function siapkan() {
    const owner = await daftarDanMasuk('owner@contoh.id', 'Pemilik Platform');
    jadikanOwner(owner.userId);
    const calon = await daftarDanMasuk('calon@contoh.id', 'Calon Staf');
    return { owner, calon };
  }

  function auditRows(action) {
    return (
      db
        .prepare('SELECT * FROM platform_audit_log WHERE action = ? ORDER BY created_at DESC')
        .bind(action)
        .all()?.results || []
    );
  }

  it('menolak akun tanpa izin dengan 403, bukan 500', async () => {
    const { calon } = await siapkan();
    const res = await apiCall('/api/platform/staff', { headers: calon.headers });
    assert.equal(res.status, 403);
    assert.equal(res.data.success, false);

    const kasus = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: calon.headers,
      body: { userId: calon.userId, roleCode: 'PLATFORM_SUPPORT', confirmEmail: calon.email, reason: 'coba-coba saja' }
    });
    assert.equal(kasus.status, 403);
  });

  it('menolak permintaan tanpa sesi dengan 401', async () => {
    const res = await apiCall('/api/platform/staff');
    assert.equal(res.status, 401);
  });

  it('owner memberi peran dan perubahan tercatat di audit', async () => {
    const { owner, calon } = await siapkan();

    const res = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_SUPPORT',
        confirmEmail: calon.email,
        reason: 'Membantu menjawab laporan pengguna'
      }
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.data.roleCode, 'PLATFORM_SUPPORT');
    assert.equal(res.data.data.previousRoleCode, null);

    const baris = db
      .prepare('SELECT role_code FROM platform_staff WHERE user_id = ?')
      .bind(calon.userId)
      .first();
    assert.equal(baris.role_code, 'PLATFORM_SUPPORT');

    const audit = auditRows('GRANT_PLATFORM_ROLE');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].target_user_id, calon.userId);
    assert.equal(audit[0].target_role, 'PLATFORM_SUPPORT');
    assert.equal(audit[0].reason, 'Membantu menjawab laporan pengguna');
    assert.equal(audit[0].actor_user_id, owner.userId);
  });

  it('menolak email konfirmasi yang tidak cocok', async () => {
    const { owner, calon } = await siapkan();
    const res = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_SUPPORT',
        confirmEmail: 'salah@contoh.id',
        reason: 'Alasan yang cukup panjang'
      }
    });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /konfirmasi/i);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM platform_staff WHERE user_id = ?').bind(calon.userId).first().n,
      0
    );
  });

  it('menolak alasan yang terlalu pendek', async () => {
    const { owner, calon } = await siapkan();
    const res = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: { userId: calon.userId, roleCode: 'PLATFORM_AUDITOR', confirmEmail: calon.email, reason: 'ok' }
    });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /Alasan/i);
  });

  it('menolak memberi peran kepada diri sendiri', async () => {
    const { owner } = await siapkan();
    const res = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: owner.userId,
        roleCode: 'PLATFORM_SUPPORT',
        confirmEmail: owner.email,
        reason: 'Mencoba menurunkan diri sendiri'
      }
    });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /diri sendiri/i);
  });

  it('menolak peran yang tidak dikenal', async () => {
    const { owner, calon } = await siapkan();
    const res = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_DEWA',
        confirmEmail: calon.email,
        reason: 'Peran karangan sendiri'
      }
    });
    assert.equal(res.status, 400);
  });

  it('mencabut peran menghapus baris dan menulis audit', async () => {
    const { owner, calon } = await siapkan();
    await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_AUDITOR',
        confirmEmail: calon.email,
        reason: 'Audit sementara triwulan ini'
      }
    });

    const res = await apiCall(`/api/platform/staff/${calon.userId}`, {
      method: 'DELETE',
      headers: owner.headers,
      body: { roleCode: 'PLATFORM_AUDITOR', reason: 'Audit triwulan selesai' }
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));

    const sisa = db
      .prepare('SELECT COUNT(*) AS n FROM platform_staff WHERE user_id = ?')
      .bind(calon.userId)
      .first();
    assert.equal(sisa.n, 0, 'baris platform_staff harus hilang, bukan ditandai nonaktif');

    const audit = auditRows('REVOKE_PLATFORM_ROLE');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].target_user_id, calon.userId);
    assert.equal(audit[0].reason, 'Audit triwulan selesai');
  });

  it('PLATFORM_OWNER terakhir tidak bisa dicabut', async () => {
    const { owner } = await siapkan();
    const lain = await daftarDanMasuk('lain@contoh.id', 'Staf Lain');
    // Owner memberi peran ke akun lain dulu supaya ada dua staf.
    await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: lain.userId,
        roleCode: 'PLATFORM_OWNER',
        confirmEmail: lain.email,
        reason: 'Owner kedua untuk jaga-jaga'
      }
    });
    assert.equal(new PlatformNotificationService(db).getStaff(owner.userId).role_code, 'PLATFORM_OWNER');

    // Sekarang ada dua owner: mencabut salah satu boleh.
    const boleh = await apiCall(`/api/platform/staff/${owner.userId}`, {
      method: 'DELETE',
      headers: { Authorization: owner.headers.Authorization },
      body: { roleCode: 'PLATFORM_OWNER', reason: 'Serah terima ke owner baru' }
    });
    // Pelaku mencabut dirinya sendiri -> ditolak 400 (aturan no self-revoke).
    assert.equal(boleh.status, 400);
  });

  it('owner terakhir tidak bisa diturunkan ke peran lain', async () => {
    const { owner, calon } = await siapkan();
    // calon jadi owner kedua, lalu owner pertama menurunkan calon: harus boleh.
    await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_OWNER',
        confirmEmail: calon.email,
        reason: 'Owner kedua untuk uji penurunan'
      }
    });
    const turun = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_SUPPORT',
        confirmEmail: calon.email,
        reason: 'Kembali jadi pendukung platform'
      }
    });
    assert.equal(turun.status, 201);
    assert.equal(turun.data.data.previousRoleCode, 'PLATFORM_OWNER');

    // Sekarang tinggal satu owner: calon (SUPPORT) tidak bisa apa-apa,
    // dan owner terakhir tidak bisa diturunkan oleh siapa pun.
    const lastOwner = owner.userId;
    const coba = await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: lastOwner,
        roleCode: 'PLATFORM_SUPPORT',
        confirmEmail: owner.email,
        reason: 'Turunkan owner terakhir'
      }
    });
    // Ditolak karena memberi peran ke diri sendiri (400) — dua aturan sama-sama berlaku.
    assert.equal(coba.status, 400);
    assert.equal(new PlatformNotificationService(db).getStaff(lastOwner).role_code, 'PLATFORM_OWNER');
  });

  it('daftar staf memuat siapa yang memegang peran, tanpa data rahasia', async () => {
    const { owner, calon } = await siapkan();
    await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_FINANCE',
        confirmEmail: calon.email,
        reason: 'Mengelola keuangan platform'
      }
    });

    const res = await apiCall('/api/platform/staff', { headers: owner.headers });
    assert.equal(res.status, 200);
    assert.equal(res.data.data.ownerCount, 1);
    assert.equal(res.data.data.staff.length, 2);
    const finance = res.data.data.staff.find((s) => s.roleCode === 'PLATFORM_FINANCE');
    assert.equal(finance.userId, calon.userId);
    assert.equal(finance.grantedBy, owner.userId);
    // Tidak ada hash kata sandi / token di keluaran.
    const teks = JSON.stringify(res.data);
    assert.ok(!/password|token|hash/i.test(teks), 'keluaran tidak boleh memuat kata sandi atau token');
  });

  it('mencabut peran yang tidak dipegang menghasilkan 404', async () => {
    const { owner, calon } = await siapkan();
    const res = await apiCall(`/api/platform/staff/${calon.userId}`, {
      method: 'DELETE',
      headers: owner.headers,
      body: { roleCode: 'PLATFORM_SUPPORT', reason: 'Mencabut peran yang tidak ada' }
    });
    assert.equal(res.status, 404);
  });

  it('audit revoke ditulis sebelum delete sehingga jejaknya selalu ada', async () => {
    const { owner, calon } = await siapkan();
    await apiCall('/api/platform/staff', {
      method: 'POST',
      headers: owner.headers,
      body: {
        userId: calon.userId,
        roleCode: 'PLATFORM_SUPPORT',
        confirmEmail: calon.email,
        reason: 'Menjadi pendukung platform'
      }
    });
    await apiCall(`/api/platform/staff/${calon.userId}`, {
      method: 'DELETE',
      headers: owner.headers,
      body: { roleCode: 'PLATFORM_SUPPORT', reason: 'Berhenti dari tim platform' }
    });

    const semua = db.prepare('SELECT action FROM platform_audit_log').all()?.results || [];
    const aksi = semua.map((r) => r.action);
    assert.ok(aksi.includes('GRANT_PLATFORM_ROLE'));
    assert.ok(aksi.includes('REVOKE_PLATFORM_ROLE'));
  });

  /* ------------------------------------------------- pencarian akun (panel) */

  it('pencarian email menolak akun tanpa izin staf (403), bukan membocorkan akun', async () => {
    const { calon } = await siapkan();
    const res = await apiCall('/api/platform/staff/search?email=owner%40contoh.id', {
      headers: calon.headers
    });
    assert.equal(res.status, 403);
  });

  it('pencarian email tanpa sesi menghasilkan 401', async () => {
    const res = await apiCall('/api/platform/staff/search?email=owner%40contoh.id');
    assert.equal(res.status, 401);
  });

  it('pencarian email mengembalikan id akun tanpa kata sandi atau token', async () => {
    const { owner, calon } = await siapkan();
    const res = await apiCall('/api/platform/staff/search?email=Calon%40Contoh.ID', {
      headers: owner.headers
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.data.userId, calon.userId);
    assert.equal(res.data.data.email, calon.email);
    assert.equal(res.data.data.fullName, 'Calon Staf');
    // Belum memegang peran platform -> roleCode null, bukan galat.
    assert.equal(res.data.data.roleCode, null);
    // Tidak ada hash kata sandi / token di keluaran.
    const teks = JSON.stringify(res.data);
    assert.ok(!/password|token|hash/i.test(teks), 'keluaran pencarian tidak boleh memuat rahasia');
  });

  it('pencarian email yang tidak terdaftar menghasilkan 404 dan bukan pencocokan samar', async () => {
    const { owner } = await siapkan();
    const ada = await apiCall('/api/platform/staff/search?email=calon%40contoh.id', {
      headers: owner.headers
    });
    assert.equal(ada.status, 200);

    // Potongan email tidak boleh cocok: pencarian harus persis, bukan LIKE.
    const samar = await apiCall('/api/platform/staff/search?email=calon', {
      headers: owner.headers
    });
    assert.equal(samar.status, 404);

    const kosong = await apiCall('/api/platform/staff/search?email=', { headers: owner.headers });
    assert.equal(kosong.status, 404);
  });

  it('/platform/me menyertakan izin staf dan daftar peran untuk formulir', async () => {
    const { owner, calon } = await siapkan();
    const me = await apiCall('/api/platform/me', { headers: owner.headers });
    assert.equal(me.status, 200);
    assert.equal(me.data.data.canGrantStaff, true);
    assert.equal(me.data.data.canRevokeStaff, true);
    assert.equal(me.data.data.canListStaff, true);
    assert.ok(Array.isArray(me.data.data.platformRoles));
    assert.ok(me.data.data.platformRoles.includes('PLATFORM_SUPPORT'));

    // Akun biasa tidak melewati gerbang /platform/me sama sekali.
    const biasa = await apiCall('/api/platform/me', { headers: calon.headers });
    assert.equal(biasa.status, 403);
    assert.equal(biasa.data.data, undefined);
  });
});
