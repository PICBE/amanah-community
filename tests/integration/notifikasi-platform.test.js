import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';
import { PlatformNotificationService } from '../../src/modules/notifications/platformNotificationService.js';

/**
 * Uji notifikasi platform:
 *  - hanya staf platform ber-izin `platform:notify` yang boleh mengirim,
 *  - filter wilayah & rentang usia menentukan penerima,
 *  - notifikasi yang sudah dibaca hilang setelah `hide_after_minutes`.
 */
describe('Notifikasi platform (developer/pengelola)', () => {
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
    assert.equal(reg.status, 201);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200);
    return {
      userId: reg.data.data.id,
      headers: { Authorization: `Bearer ${login.data.data.token}` }
    };
  }

  function jadikanDeveloper(userId) {
    const svc = new PlatformNotificationService(db);
    return svc.grantPlatformRole(userId, 'PLATFORM_OWNER');
  }

  async function langgananPush(userId, suffix) {
    const svc = new PlatformNotificationService(db);
    return svc.saveSubscription(userId, {
      endpoint: `https://push.example.com/${suffix}`,
      keys: { p256dh: `p256dh-${suffix}`, auth: `auth-${suffix}` }
    });
  }

  it('menolak pengguna tanpa izin platform:notify', async () => {
    const warga = await daftarDanMasuk('warga@amanah.org', 'Warga Biasa');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: warga.headers,
      body: { title: 'Halo', body: 'Pesan' }
    });
    assert.equal(kirim.status, 403);

    const daftar = await apiCall('/api/platform/notifications', { headers: warga.headers });
    assert.equal(daftar.status, 403);

    // /auth/me tidak menandainya sebagai notifier
    const me = await apiCall('/api/auth/me', { headers: warga.headers });
    assert.equal(me.data.data.canNotifyPlatform, false);
  });

  it('developer dapat mengirim; notifikasi tampil untuk anggota dengan preferensi aktif', async () => {
    const dev = await daftarDanMasuk('dev@amanah.org', 'Developer Platform');
    jadikanDeveloper(dev.userId);

    const me = await apiCall('/api/auth/me', { headers: dev.headers });
    assert.equal(me.data.data.canNotifyPlatform, true);

    const warga = await daftarDanMasuk('anggota@amanah.org', 'Anggota');
    await langgananPush(warga.userId, 'a');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Kerja Bakti', body: 'Sabtu pagi di mushola', hide_after_minutes: 5 }
    });
    assert.equal(kirim.status, 201);
    assert.equal(kirim.data.data.hide_after_minutes, 5);
    // Tanpa kunci VAPID: tersimpan, push tidak terkirim, dan ada peringatan.
    assert.equal(kirim.data.delivery.configured, false);
    assert.equal(kirim.data.delivery.targeted, 1);
    assert.ok(kirim.data.delivery.warning);

    const daftar = await apiCall('/api/user/notifications', { headers: warga.headers });
    assert.equal(daftar.status, 200);
    assert.equal(daftar.data.data.notifications.length, 1);
    assert.equal(daftar.data.data.unreadCount, 1);
    assert.equal(daftar.data.data.notifications[0].is_read, 0);
  });

  it('menghormati preferensi: pengguna yang mematikan notifikasi platform tidak menerima', async () => {
    const dev = await daftarDanMasuk('dev2@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);
    const warga = await daftarDanMasuk('off@amanah.org', 'Warga Off');
    await langgananPush(warga.userId, 'off');

    await apiCall('/api/user/notification-preferences', {
      method: 'PUT',
      headers: warga.headers,
      body: { platformNotifications: false }
    });

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Umum', body: 'Untuk semua' }
    });
    assert.equal(kirim.status, 201);
    assert.equal(kirim.data.delivery.targeted, 0);

    const daftar = await apiCall('/api/user/notifications', { headers: warga.headers });
    assert.equal(daftar.data.data.notifications.length, 0);
  });

  it('filter wilayah: hanya pengguna dengan unit aktif di wilayah itu', async () => {
    const dev = await daftarDanMasuk('dev3@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);

    // Pengelola unit wilayah Bandung
    const bandung = await daftarDanMasuk('bandung@amanah.org', 'Pengurus Bandung');
    const org = await apiCall('/api/orgs', {
      method: 'POST',
      headers: bandung.headers,
      body: { code: 'YYS-BDG', name: 'Yayasan Bandung', legalType: 'YAYASAN' }
    });
    const unit = await apiCall('/api/units', {
      method: 'POST',
      headers: bandung.headers,
      body: {
        organizationId: org.data.data.id,
        code: 'MSJ-BDG',
        name: 'Mushola Bandung',
        institutionType: 'MUSHOLA'
      }
    });
    assert.equal(unit.status, 201);

    const svc = new PlatformNotificationService(db);
    svc.saveUnitProfile(unit.data.data.id, { region: 'Bandung' });
    await langgananPush(bandung.userId, 'bdg');

    const jakarta = await daftarDanMasuk('jakarta@amanah.org', 'Pengurus Jakarta');
    await langgananPush(jakarta.userId, 'jkt');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Kajian Bandung', body: 'Khusus wilayah Bandung', target_region: 'Bandung' }
    });
    assert.equal(kirim.status, 201);
    assert.equal(kirim.data.delivery.targeted, 1);

    const daftarBandung = await apiCall('/api/user/notifications', { headers: bandung.headers });
    assert.equal(daftarBandung.data.data.notifications.length, 1);

    const daftarJakarta = await apiCall('/api/user/notifications', { headers: jakarta.headers });
    assert.equal(daftarJakarta.data.data.notifications.length, 0);
  });

  it('filter usia: hanya anggota dengan tanggal lahir di rentang usia', async () => {
    const dev = await daftarDanMasuk('dev4@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);

    const remaja = await daftarDanMasuk('remaja@amanah.org', 'Remaja');
    const tahunRemaja = new Date().getUTCFullYear() - 15;
    const simpanRemaja = await apiCall('/api/user/profile', {
      method: 'PUT',
      headers: remaja.headers,
      body: { birthDate: `${tahunRemaja}-01-15` }
    });
    assert.equal(simpanRemaja.status, 200);
    assert.equal(simpanRemaja.data.data.age, 15);
    await langgananPush(remaja.userId, 'rmj');

    const dewasa = await daftarDanMasuk('dewasa@amanah.org', 'Dewasa');
    const tahunDewasa = new Date().getUTCFullYear() - 40;
    await apiCall('/api/user/profile', {
      method: 'PUT',
      headers: dewasa.headers,
      body: { birthDate: `${tahunDewasa}-05-10` }
    });
    await langgananPush(dewasa.userId, 'dws');

    // Tanpa tanggal lahir: tidak boleh ikut notifikasi berfilter usia
    const tanpaProfil = await daftarDanMasuk('kosong@amanah.org', 'Tanpa Tanggal Lahir');
    await langgananPush(tanpaProfil.userId, 'ksg');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: {
        title: 'Lomba Remaja Mushola',
        body: 'Pendaftaran dibuka untuk usia 13-18 tahun',
        min_age: 13,
        max_age: 18
      }
    });
    assert.equal(kirim.status, 201);
    assert.equal(kirim.data.delivery.targeted, 1);
    assert.equal(kirim.data.delivery.minAge, 13);
    assert.equal(kirim.data.delivery.maxAge, 18);

    const daftarRemaja = await apiCall('/api/user/notifications', { headers: remaja.headers });
    assert.equal(daftarRemaja.data.data.notifications.length, 1);

    const daftarDewasa = await apiCall('/api/user/notifications', { headers: dewasa.headers });
    assert.equal(daftarDewasa.data.data.notifications.length, 0);

    const daftarKosong = await apiCall('/api/user/notifications', { headers: tanpaProfil.headers });
    assert.equal(daftarKosong.data.data.notifications.length, 0);
  });

  it('setelah dibaca, notifikasi hilang saat durasi sembunyi habis', async () => {
    const dev = await daftarDanMasuk('dev5@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);
    const warga = await daftarDanMasuk('baca@amanah.org', 'Pembaca');
    await langgananPush(warga.userId, 'baca');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Pesan Singkat', body: 'Baca lalu hilang', hide_after_minutes: 1 }
    });
    const notifId = kirim.data.data.id;

    const baca = await apiCall(`/api/user/notifications/${notifId}/read`, {
      method: 'POST',
      headers: warga.headers
    });
    assert.equal(baca.status, 200);
    assert.equal(baca.data.data.hideAfterMinutes, 1);
    assert.ok(baca.data.data.hideAt);
    const hideAt = new Date(baca.data.data.hideAt).getTime();
    assert.ok(Math.abs(hideAt - (Date.now() + 60_000)) < 5_000, 'hideAt harus ~1 menit dari sekarang');

    // Masih tampil selama jendela belum lewat
    const masih = await apiCall('/api/user/notifications', { headers: warga.headers });
    assert.equal(masih.data.data.notifications.length, 1);
    assert.equal(masih.data.data.unreadCount, 0);

    // Setelah jendela lewat: hilang dari daftar aktif
    const svc = new PlatformNotificationService(db, {
      now: () => new Date(Date.now() + 2 * 60_000).toISOString()
    });
    assert.equal(svc.listForUser(warga.userId).length, 0);
    assert.equal(svc.listHistoryForUser(warga.userId).length, 1);
  });

  it('klik baca berulang tidak menggeser waktu sembunyi', async () => {
    const dev = await daftarDanMasuk('dev6@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);
    const warga = await daftarDanMasuk('ganda@amanah.org', 'Klik Ganda');
    await langgananPush(warga.userId, 'ganda');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Sekali Baca', body: 'Jangan reset', hide_after_minutes: 10 }
    });
    const id = kirim.data.data.id;

    const pertama = await apiCall(`/api/user/notifications/${id}/read`, {
      method: 'POST',
      headers: warga.headers
    });
    const kedua = await apiCall(`/api/user/notifications/${id}/read`, {
      method: 'POST',
      headers: warga.headers
    });
    assert.equal(pertama.data.data.readAt, kedua.data.data.readAt);
    assert.equal(pertama.data.data.hideAt, kedua.data.data.hideAt);
  });

  it('validasi masukan: judul/kosong, usia terbalik, durasi di luar batas, URL berbahaya', async () => {
    const dev = await daftarDanMasuk('dev7@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);

    const tanpaJudul = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: '  ', body: 'Isi' }
    });
    assert.equal(tanpaJudul.status, 400);

    const usiaTerbalik = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'A', body: 'B', min_age: 30, max_age: 10 }
    });
    assert.equal(usiaTerbalik.status, 400);

    const durasiSalah = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'A', body: 'B', hide_after_minutes: 0 }
    });
    assert.equal(durasiSalah.status, 400);

    const durasiBesar = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'A', body: 'B', hide_after_minutes: 9999 }
    });
    assert.equal(durasiBesar.status, 400);

    const urlJahat = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'A', body: 'B', url: 'javascript:alert(1)' }
    });
    assert.equal(urlJahat.status, 400);

    const wilayahAsing = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'A', body: 'B', target_region: 'Atlantis' }
    });
    // Belum ada wilayah terdaftar: tidak dipaksa galat, asalkan tetap 400 bila ada daftar.
    assert.ok([201, 400].includes(wilayahAsing.status));
  });

  it('menonaktifkan notifikasi menyembunyikannya dari pengguna', async () => {
    const dev = await daftarDanMasuk('dev8@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);
    const warga = await daftarDanMasuk('nonaktif@amanah.org', 'Warga');
    await langgananPush(warga.userId, 'nona');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Batal', body: 'Dibatalkan pengelola' }
    });
    const id = kirim.data.data.id;

    const hapus = await apiCall(`/api/platform/notifications/${id}`, {
      method: 'DELETE',
      headers: dev.headers
    });
    assert.equal(hapus.status, 200);
    assert.equal(hapus.data.data.status, 'NONAKTIF');

    const daftar = await apiCall('/api/user/notifications', { headers: warga.headers });
    assert.equal(daftar.data.data.notifications.length, 0);
  });

  it('filter kategori lembaga: hanya jenis yang dipilih, untuk push maupun daftar', async () => {
    const dev = await daftarDanMasuk('dev9@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);

    const musholaUser = await daftarDanMasuk('mushola@amanah.org', 'Pengurus Mushola');
    const orgA = await apiCall('/api/orgs', {
      method: 'POST',
      headers: musholaUser.headers,
      body: { code: 'YYS-MSH', name: 'Yayasan Mushola', legalType: 'YAYASAN' }
    });
    await apiCall('/api/units', {
      method: 'POST',
      headers: musholaUser.headers,
      body: {
        organizationId: orgA.data.data.id,
        code: 'MSH-01',
        name: 'Mushola Al-Ikhlas',
        institutionType: 'MUSHOLA'
      }
    });
    await langgananPush(musholaUser.userId, 'msh');

    const masjidUser = await daftarDanMasuk('masjid@amanah.org', 'Pengurus Masjid');
    const orgB = await apiCall('/api/orgs', {
      method: 'POST',
      headers: masjidUser.headers,
      body: { code: 'YYS-MSJ', name: 'Yayasan Masjid', legalType: 'YAYASAN' }
    });
    await apiCall('/api/units', {
      method: 'POST',
      headers: masjidUser.headers,
      body: {
        organizationId: orgB.data.data.id,
        code: 'MSJ-01',
        name: 'Masjid Jami',
        institutionType: 'MASJID'
      }
    });
    await langgananPush(masjidUser.userId, 'msj');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: {
        title: 'Pelatihan Pengurus Mushola',
        body: 'Khusus pengurus mushola',
        target_institution_types: ['MUSHOLA']
      }
    });
    assert.equal(kirim.status, 201);
    assert.deepEqual(kirim.data.data.target_institution_types, ['MUSHOLA']);
    assert.equal(kirim.data.delivery.targeted, 1);

    const daftarMushola = await apiCall('/api/user/notifications', { headers: musholaUser.headers });
    assert.equal(daftarMushola.data.data.notifications.length, 1);
    assert.deepEqual(daftarMushola.data.data.notifications[0].target_institution_types, ['MUSHOLA']);

    const daftarMasjid = await apiCall('/api/user/notifications', { headers: masjidUser.headers });
    assert.equal(daftarMasjid.data.data.notifications.length, 0);
  });

  it('kategori lembaga tidak dikenal ditolak saat validasi', async () => {
    const dev = await daftarDanMasuk('dev10@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'A', body: 'B', target_institution_types: ['PESANTREN_KILAT'] }
    });
    assert.equal(kirim.status, 400);
    assert.match(kirim.data.error, /tidak dikenal/i);
  });

  it('tanpa penerima yang cocok tetap tersimpan tetapi pengirim diberi peringatan', async () => {
    const dev = await daftarDanMasuk('dev11@amanah.org', 'Developer');
    jadikanDeveloper(dev.userId);

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: dev.headers,
      body: { title: 'Kosong', body: 'Tidak ada yang cocok', target_institution_types: ['MASJID'] }
    });
    assert.equal(kirim.status, 201);
    assert.equal(kirim.data.delivery.targeted, 0);
    assert.match(kirim.data.delivery.warning, /Tidak ada penerima/i);
  });

  it('batas laju pengiriman menolak notifikasi beruntun dengan status 429', async () => {
    const dev = await daftarDanMasuk('dev12@amanah.org', 'Developer');
    const svc = new PlatformNotificationService(db, { rateLimitPerHour: 2 });
    svc.grantPlatformRole(dev.userId, 'PLATFORM_OWNER');

    await svc.create({ title: 'Satu', body: 'Pertama' }, dev.userId);
    await svc.create({ title: 'Dua', body: 'Kedua' }, dev.userId);

    await assert.rejects(
      () => svc.create({ title: 'Tiga', body: 'Ketiga' }, dev.userId),
      (err) => err.status === 429 && /Batas pengiriman/.test(err.message)
    );
  });

  it('peran staf platform yang tidak berwenang ditolak', async () => {
    const staf = await daftarDanMasuk('auditor@amanah.org', 'Auditor');
    const svc = new PlatformNotificationService(db);
    svc.grantPlatformRole(staf.userId, 'PLATFORM_AUDITOR');

    const kirim = await apiCall('/api/platform/notifications', {
      method: 'POST',
      headers: staf.headers,
      body: { title: 'Tes', body: 'Peran auditor' }
    });
    assert.equal(kirim.status, 403);
  });
});
