import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';

/**
 * Uji siaran notifikasi pengelola organisasi.
 *
 * Yang dibuktikan di sini:
 *  1. Hanya peran ber-izin `organization:notify` (OWNER/KETUA) yang bisa kirim.
 *  2. Anggota biasa (ANGGOTA) ditolak 403 — pengguna tidak punya hak siaran.
 *  3. Isolasi tenant: pengelola organisasi A tidak bisa mengirim ke B,
 *     dan anggota B tidak melihat siaran A.
 *  4. Preferensi `organizationNotifications` = false menyembunyikan siaran
 *     dari lonceng dan dari daftar penerima push.
 *  5. Tanda "sudah dibaca" bersifat per pengguna.
 */
describe('Siaran notifikasi organisasi (pengelola organisasi)', () => {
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

  async function daftarDanMasuk(email, fullName) {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName }
    });
    assert.equal(reg.status, 201, 'registrasi ' + email);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200, 'login ' + email);
    return {
      userId: reg.data.data.id,
      headers: { Authorization: `Bearer ${login.data.data.token}` }
    };
  }

  let urutan = 0;
  /** Buat organisasi + unit; pembuat otomatis menjadi OWNER unit. */
  async function buatOrganisasi(pemilik, nama) {
    urutan += 1;
    const kode = `ORG${urutan}-${Date.now().toString(36)}`;
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      headers: pemilik.headers,
      body: { code: kode, name: nama }
    });
    assert.equal(org.status, 201, 'buat organisasi ' + nama);
    const unit = await apiCall('/api/units', {
      method: 'POST',
      headers: pemilik.headers,
      body: {
        organizationId: org.data.data.id,
        code: `${kode}-01`,
        name: `Unit ${nama}`,
        institutionType: 'MASJID'
      }
    });
    assert.equal(unit.status, 201, 'buat unit ' + nama);
    return { organizationId: org.data.data.id, organizationName: nama, unitId: unit.data.data.id };
  }

  /** Tambahkan pengguna ke unit dengan peran tertentu langsung di database. */
  function tambahAnggota(unitId, userId, roleCode) {
    const unit = db.prepare('SELECT organization_id FROM organization_units WHERE id = ?').bind(unitId).first();
    const role = db.prepare('SELECT id FROM roles WHERE code = ?').bind(roleCode).first();
    const id = `mem_${Math.random().toString(36).slice(2, 10)}`;
    db.prepare(
      `INSERT INTO memberships (id, user_id, unit_id, role_id, status, organization_id)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?)`
    ).bind(id, userId, unitId, role.id, unit.organization_id).run();
    return id;
  }

  it('OWNER mengirim pengumuman; anggota organisasi yang sama menerimanya', async () => {
    const owner = await daftarDanMasuk('owner-a@contoh.id', 'Owner A');
    const anggota = await daftarDanMasuk('anggota-a@contoh.id', 'Anggota A');
    const org = await buatOrganisasi(owner, 'Masjid Amanah');
    tambahAnggota(org.unitId, anggota.userId, 'ANGGOTA');

    const kirim = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: {
        organizationId: org.organizationId,
        unitId: org.unitId,
        title: 'Kerja bakti Sabtu',
        body: 'Bersih-bersih masjid pukul 07.00. Bawa alat kebersihan.'
      }
    });
    assert.equal(kirim.status, 201, JSON.stringify(kirim.data));
    assert.equal(kirim.data.data.status, 'AKTIF');
    assert.equal(kirim.data.data.recipient_count, 2, 'owner + anggota');
    // VAPID tidak disetel di uji: push dilewati, bukan gagal.
    assert.equal(kirim.data.delivery.configured, false);
    assert.equal(kirim.data.delivery.skipped, 0, 'belum ada langganan push');

    const daftar = await apiCall('/api/user/organization-notifications', { headers: anggota.headers });
    assert.equal(daftar.status, 200);
    assert.equal(daftar.data.data.notifications.length, 1);
    const n = daftar.data.data.notifications[0];
    assert.equal(n.title, 'Kerja bakti Sabtu');
    assert.equal(n.is_read, false);
    assert.equal(n.organization_id, org.organizationId);
  });

  it('ANGGOTA biasa tidak boleh mengirim (403)', async () => {
    const owner = await daftarDanMasuk('owner-b@contoh.id', 'Owner B');
    const anggota = await daftarDanMasuk('anggota-b@contoh.id', 'Anggota B');
    const org = await buatOrganisasi(owner, 'Mushola B');
    tambahAnggota(org.unitId, anggota.userId, 'ANGGOTA');

    const kirim = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: anggota.headers,
      body: { organizationId: org.organizationId, title: 'Coba', body: 'Coba kirim' }
    });
    assert.equal(kirim.status, 403, JSON.stringify(kirim.data));
  });

  it('pengelola organisasi A tidak bisa mengirim ke organisasi B', async () => {
    const ownerA = await daftarDanMasuk('owner-c1@contoh.id', 'Owner C1');
    const ownerB = await daftarDanMasuk('owner-c2@contoh.id', 'Owner C2');
    const orgA = await buatOrganisasi(ownerA, 'Organisasi C1');
    const orgB = await buatOrganisasi(ownerB, 'Organisasi C2');

    const lintas = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: ownerA.headers,
      body: { organizationId: orgB.organizationId, title: 'Silang', body: 'Tidak boleh' }
    });
    assert.equal(lintas.status, 403, JSON.stringify(lintas.data));

    // Unit asal dari organisasi lain juga ditolak walau organizationId benar.
    const unitSilang = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: ownerA.headers,
      body: {
        organizationId: orgA.organizationId,
        unitId: orgB.unitId,
        title: 'Silang unit',
        body: 'Tidak boleh'
      }
    });
    assert.equal(unitSilang.status, 400, JSON.stringify(unitSilang.data));

    // Riwayat organisasi B tidak terbaca oleh A.
    const riwayat = await apiCall(
      `/api/organization/notifications?organization_id=${orgB.organizationId}`,
      { headers: ownerA.headers }
    );
    assert.equal(riwayat.status, 403);
  });

  it('anggota organisasi B tidak melihat siaran organisasi A', async () => {
    const ownerA = await daftarDanMasuk('owner-d1@contoh.id', 'Owner D1');
    const ownerB = await daftarDanMasuk('owner-d2@contoh.id', 'Owner D2');
    const orgA = await buatOrganisasi(ownerA, 'Organisasi D1');
    const orgB = await buatOrganisasi(ownerB, 'Organisasi D2');

    await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: ownerA.headers,
      body: { organizationId: orgA.organizationId, title: 'Khusus D1', body: 'Hanya untuk D1' }
    });

    const daftarB = await apiCall('/api/user/organization-notifications', { headers: ownerB.headers });
    assert.equal(daftarB.status, 200);
    assert.deepEqual(daftarB.data.data.notifications, []);
    assert.equal(daftarB.data.data.unreadCount, 0);

    const daftarA = await apiCall('/api/user/organization-notifications', { headers: ownerA.headers });
    assert.equal(daftarA.data.data.notifications.length, 1);
  });

  it('menandai dibaca berlaku per pengguna, dan read-all menandai sisanya', async () => {
    const owner = await daftarDanMasuk('owner-e@contoh.id', 'Owner E');
    const anggota = await daftarDanMasuk('anggota-e@contoh.id', 'Anggota E');
    const org = await buatOrganisasi(owner, 'Organisasi E');
    tambahAnggota(org.unitId, anggota.userId, 'ANGGOTA');

    const kirim = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: { organizationId: org.organizationId, title: 'Info 1', body: 'Isi 1' }
    });
    const id = kirim.data.data.id;

    const baca = await apiCall(`/api/user/organization-notifications/${id}/read`, {
      method: 'POST',
      headers: anggota.headers
    });
    assert.equal(baca.status, 200);
    assert.equal(baca.data.data.isRead, true);

    // Pengguna lain belum membaca.
    const daftarOwner = await apiCall('/api/user/organization-notifications', { headers: owner.headers });
    assert.equal(daftarOwner.data.data.notifications[0].is_read, false);

    await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: { organizationId: org.organizationId, title: 'Info 2', body: 'Isi 2' }
    });

    const semua = await apiCall('/api/user/organization-notifications/read-all', {
      method: 'POST',
      headers: anggota.headers
    });
    assert.equal(semua.status, 200);
    assert.equal(semua.data.data.marked, 1, 'hanya yang belum dibaca');

    const sisa = await apiCall('/api/user/organization-notifications?unread_only=true', {
      headers: anggota.headers
    });
    assert.deepEqual(sisa.data.data.notifications, []);
  });

  it('preferensi organizationNotifications=false menyembunyikan siaran', async () => {
    const owner = await daftarDanMasuk('owner-f@contoh.id', 'Owner F');
    const anggota = await daftarDanMasuk('anggota-f@contoh.id', 'Anggota F');
    const org = await buatOrganisasi(owner, 'Organisasi F');
    tambahAnggota(org.unitId, anggota.userId, 'ANGGOTA');

    const simpan = await apiCall('/api/user/notification-preferences', {
      method: 'PUT',
      headers: anggota.headers,
      body: { organizationNotifications: false }
    });
    assert.equal(simpan.status, 200);
    assert.equal(simpan.data.data.organizationNotifications, false);
    // Preferensi platform tidak ikut berubah.
    assert.equal(simpan.data.data.platformNotifications, true);

    await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: { organizationId: org.organizationId, title: 'Tidak untuk F', body: 'Isi' }
    });

    const daftar = await apiCall('/api/user/organization-notifications', { headers: anggota.headers });
    assert.deepEqual(daftar.data.data.notifications, []);

    const ownerLihat = await apiCall('/api/user/organization-notifications', { headers: owner.headers });
    assert.equal(ownerLihat.data.data.notifications.length, 1);
  });

  it('menolak judul kosong, URL berbahaya, dan pengumuman kedaluwarsa', async () => {
    const owner = await daftarDanMasuk('owner-g@contoh.id', 'Owner G');
    const org = await buatOrganisasi(owner, 'Organisasi G');

    const tanpaJudul = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: { organizationId: org.organizationId, title: '   ', body: 'Isi' }
    });
    assert.equal(tanpaJudul.status, 400);

    const urlJahat = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: {
        organizationId: org.organizationId,
        title: 'Hati-hati',
        body: 'Isi',
        url: 'javascript:alert(1)'
      }
    });
    assert.equal(urlJahat.status, 400);

    const kedaluwarsa = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: {
        organizationId: org.organizationId,
        title: 'Lewat',
        body: 'Isi',
        expiresAt: '2020-01-01T00:00:00.000Z'
      }
    });
    assert.equal(kedaluwarsa.status, 400);
  });

  it('pengguna tanpa organisasi mendapat daftar kosong, bukan galat', async () => {
    const sendirian = await daftarDanMasuk('sendiri@contoh.id', 'Sendiri');
    const daftar = await apiCall('/api/user/organization-notifications', { headers: sendirian.headers });
    assert.equal(daftar.status, 200);
    assert.deepEqual(daftar.data.data.notifications, []);

    const tanpaLogin = await apiCall('/api/user/organization-notifications');
    assert.equal(tanpaLogin.status, 401);
  });

  it('pengelola organisasi tanpa keanggotaan unit tetap bisa mengirim dan menerima', async () => {
    // ADR 0002 Fase 3 (migrasi 0012): wewenang siaran pindah ke
    // `organization_memberships`. Skenario ini adalah kasusnya — pengelola
    // organisasi yang TIDAK menjadi anggota unit mana pun. Sebelum perbaikan,
    // pengumumannya ditolak 400 ("Unit asal tidak berada di ...") dan ia tidak
    // pernah menerima pengumumannya sendiri.
    const pengelola = await daftarDanMasuk('orgowner-i@contoh.id', 'Pengelola I');
    const org = await buatOrganisasi(pengelola, 'Yayasan I');
    db.prepare('DELETE FROM memberships WHERE user_id = ?').bind(pengelola.userId).run();

    const sisaUnit = db
      .prepare('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?')
      .bind(pengelola.userId)
      .first();
    assert.equal(sisaUnit.n, 0, 'pengelola tidak lagi anggota unit');
    const sisaOrg = db
      .prepare(
        `SELECT COUNT(*) AS n FROM organization_memberships
          WHERE user_id = ? AND organization_id = ? AND status = 'ACTIVE'`
      )
      .bind(pengelola.userId, org.organizationId)
      .first();
    assert.equal(sisaOrg.n, 1, 'ORG_OWNER tetap ada');

    // Tanpa `unitId`: sah, karena wewenangnya tingkat organisasi.
    const kirim = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: pengelola.headers,
      body: { organizationId: org.organizationId, title: 'Rapat pengurus', body: 'Minggu pukul 09.00' }
    });
    assert.equal(kirim.status, 201, JSON.stringify(kirim.data));
    assert.equal(kirim.data.data.recipient_count, 1, 'hanya pengelola sendiri');

    // Dengan `unitId`: seluruh unit organisasi boleh jadi unit asal, bukan
    // hanya unit tempat ia kebetulan menjadi anggota.
    const kirimUnit = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: pengelola.headers,
      body: {
        organizationId: org.organizationId,
        unitId: org.unitId,
        title: 'Kerja bakti',
        body: 'Sabtu pukul 07.00'
      }
    });
    assert.equal(kirimUnit.status, 201, JSON.stringify(kirimUnit.data));

    const daftar = await apiCall('/api/user/organization-notifications', { headers: pengelola.headers });
    assert.equal(daftar.status, 200);
    assert.equal(daftar.data.data.notifications.length, 2, 'pengelola menerima pengumumannya sendiri');

    // Riwayat panel pengelola juga terisi.
    const riwayat = await apiCall(
      `/api/organization/notifications?organization_id=${org.organizationId}`,
      { headers: pengelola.headers }
    );
    assert.equal(riwayat.status, 200);
    assert.equal(riwayat.data.recipientCount, 1);
  });

  it('peran UNIT OWNER saja tidak lagi berwenang mengirim (tercabut oleh 0012)', async () => {
    const pemilik = await daftarDanMasuk('owner-j1@contoh.id', 'Owner J1');
    const unitOwner = await daftarDanMasuk('unitowner-j2@contoh.id', 'Unit Owner J2');
    const org = await buatOrganisasi(pemilik, 'Masjid J');
    // Hanya keanggotaan UNIT (OWNER), tanpa organization_memberships.
    tambahAnggota(org.unitId, unitOwner.userId, 'OWNER');

    const kirim = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: unitOwner.headers,
      body: { organizationId: org.organizationId, title: 'Coba', body: 'Dari unit owner' }
    });
    assert.equal(kirim.status, 403, JSON.stringify(kirim.data));
  });

  it('menonaktifkan siaran menyembunyikannya dari anggota', async () => {
    const owner = await daftarDanMasuk('owner-h@contoh.id', 'Owner H');
    const org = await buatOrganisasi(owner, 'Organisasi H');
    const kirim = await apiCall('/api/organization/notifications', {
      method: 'POST',
      headers: owner.headers,
      body: { organizationId: org.organizationId, title: 'Sementara', body: 'Isi' }
    });
    const id = kirim.data.data.id;

    const hapus = await apiCall(`/api/organization/notifications/${id}`, {
      method: 'DELETE',
      headers: owner.headers
    });
    assert.equal(hapus.status, 200);
    assert.equal(hapus.data.data.status, 'NONAKTIF');

    const daftar = await apiCall('/api/user/organization-notifications', { headers: owner.headers });
    assert.deepEqual(daftar.data.data.notifications, []);
  });
});
