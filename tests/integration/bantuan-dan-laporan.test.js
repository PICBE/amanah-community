import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import worker from '../../workers/index.js';
import {
  SupportReportService,
  sanitizeTechContext,
  cleanPagePath,
  normalizePaging,
  normalizePhoneE164,
  normalizeContactEmail,
  whatsappLink,
  REPORT_STATUSES,
  REPORT_NO_ATTEMPTS
} from '../../src/modules/support/supportReportService.js';

/**
 * Bantuan & Masukan — laporan pengguna + panel «Laporan Pengguna» (migrasi 0014).
 *
 * Yang dikunci di sini adalah BATAS dan JANJI-nya, bukan bentuk JSON-nya:
 *
 *   1. pelapor hanya bisa membaca laporannya sendiri; laporan orang lain
 *      dijawab 404 (bukan 403) supaya keberadaannya tidak terbocorkan;
 *   2. catatan INTERNAL tidak pernah keluar lewat jalur pengguna, bahkan bila
 *      pelapor mengirim `visibility` sendiri;
 *   3. panel developer butuh izin `platform:reports`; memegang
 *      `platform:notify` atau `platform:maintenance` TIDAK cukup;
 *   4. `client_key` membuat kiriman ulang idempoten (tidak ada tiket ganda);
 *   5. metadata teknis disaring (token/query tidak tersimpan);
 *   6. galat tak terduga tidak membocorkan pesan internal, tetapi memberi
 *      `eventId` untuk disebut pelapor;
 *   7. laporan TIDAK membawa organization_id dan tidak masuk export backup.
 */
describe('Bantuan & Masukan: laporan pengguna', () => {
  let env;
  let db;
  let svc;

  beforeEach(() => {
    db = createTestDatabase();
    env = { DB: db };
    svc = new SupportReportService(db);
  });

  /* ------------------------------------------------------------- bantuan */

  async function apiCall(path, { method = 'GET', body, token, rawBody, headers } = {}) {
    const h = { 'Content-Type': 'application/json', ...(headers || {}) };
    if (token) h.Authorization = `Bearer ${token}`;
    const req = new Request(`http://localhost${path}`, {
      method,
      headers: h,
      body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined
    });
    const res = await worker.fetch(req, env);
    const data = await res.json();
    return { status: res.status, data };
  }

  async function daftar(email) {
    const reg = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'passwordRahasia123', fullName: email.split('@')[0] }
    });
    assert.equal(reg.status, 201, `registrasi ${email} harus berhasil`);
    const login = await apiCall('/api/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'passwordRahasia123' }
    });
    assert.equal(login.status, 200);
    return { token: login.data.data.token, userId: login.data.data.user.id, email };
  }

  /** Jadikan akun staf platform dengan peran tertentu. */
  function jadikanStaf(userId, roleCode = 'PLATFORM_OWNER') {
    db.prepare(
      "INSERT INTO platform_staff (user_id, role_code) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET role_code = excluded.role_code"
    )
      .bind(userId, roleCode)
      .run();
  }

  const contoh = (extra = {}) => ({
    kind: 'MASALAH',
    body: 'Tombol simpan di panel anggota tidak bereaksi sejak kemarin.',
    expected: 'Data tersimpan dan muncul pesan berhasil.',
    ...extra
  });

  /* ------------------------------------------------------------ menyimpan */

  it('pengguna terdaftar bisa mengirim laporan dan menerima nomor laporan', async () => {
    const budi = await daftar('budi@amanah.org');
    const hasil = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh() });

    assert.equal(hasil.status, 201);
    assert.equal(hasil.data.success, true);
    assert.equal(hasil.data.duplicate, false);
    assert.match(hasil.data.data.reportNo, /^AC-\d{4}-\d{4}$/);
    assert.equal(hasil.data.data.status, 'DITERIMA');
    assert.equal(hasil.data.data.kind, 'MASALAH');
    // Bentuk publik: tanpa user_id, tanpa kolom internal.
    assert.equal(hasil.data.data.user_id, undefined);
    assert.equal(hasil.data.data.userId, undefined);
    assert.deepEqual(hasil.data.data.replies, []);
  });

  it('nomor laporan unik lintas akun (bukan urutan per akun)', async () => {
    // Regresi: dulu urutan nomor dihitung dari jumlah laporan MILIK akun itu,
    // padahal `report_no` UNIQUE di seluruh tabel. Akun kedua selalu meminta
    // AC-<tahun>-0001 dan lima percobaan bertabrakan -> 500.
    const siti = await daftar('siti@amanah.org');
    const ahmad = await daftar('ahmad@amanah.org');
    const satu = await apiCall('/api/reports', { method: 'POST', token: siti.token, body: contoh() });
    const dua = await apiCall('/api/reports', { method: 'POST', token: ahmad.token, body: contoh() });

    assert.equal(satu.status, 201);
    assert.equal(dua.status, 201, 'akun kedua harus tetap bisa mengirim laporan');
    assert.notEqual(satu.data.data.reportNo, dua.data.data.reportNo);
    assert.match(dua.data.data.reportNo, /^AC-\d{4}-\d{4}$/);
    // Dan tetap milik masing-masing: akun tidak melihat laporan akun lain.
    const daftarSiti = await apiCall('/api/reports', { token: siti.token });
    assert.equal(daftarSiti.data.data.items.length, 1);
    assert.equal(daftarSiti.data.data.items[0].reportNo, satu.data.data.reportNo);
  });

  it('tahun baru tanpa laporan sebelumnya mulai dari AC-<tahun>-0001', async () => {
    // Laporan tahun lalu TIDAK boleh memaksa tahun ini mulai dari 0002: urutan
    // dihitung per tahun, sehingga tanggal 1 Januari selalu mulai dari 0001.
    const tahunLalu = new Date().getUTCFullYear() - 1;
    const siti = await daftar('siti-tahun@amanah.org');

    // Satu laporan tahun lalu, ditulis langsung: layanan selalu memakai tahun
    // berjalan, sedangkan yang diuji adalah pembacaan nomor terakhir per tahun.
    const kemarin = new Date(Date.UTC(tahunLalu, 5, 1, 12, 0, 0)).toISOString();
    db.prepare(
      `INSERT INTO support_reports
         (id, user_id, kind, body, expected, client_key, status, report_no, created_at)
       VALUES ('rpt_lama', ?, 'SARAN', 'Laporan tahun lalu.', NULL, NULL, 'DITUTUP', ?, ?)`
    )
      .bind(siti.userId, `AC-${tahunLalu}-0007`, kemarin)
      .run();

    const baru = await apiCall('/api/reports', { method: 'POST', token: siti.token, body: contoh() });
    const tahunIni = new Date().getUTCFullYear();

    assert.equal(baru.status, 201);
    assert.equal(baru.data.data.reportNo, `AC-${tahunIni}-0001`);
  });

  it('banyak akun mengirim bersamaan: semua nomor unik, tidak ada yang hilang', async () => {
    const jumlah = 8;
    const akun = [];
    for (let i = 0; i < jumlah; i += 1) {
      akun.push(await daftar(`paralel${i}@amanah.org`));
    }

    // Semua dikirim tanpa menunggu satu per satu: saling mendahului.
    const hasil = await Promise.all(
      akun.map((a) => apiCall('/api/reports', { method: 'POST', token: a.token, body: contoh() }))
    );

    assert.deepEqual(
      hasil.map((h) => h.status),
      Array(jumlah).fill(201),
      'setiap kiriman harus diterima'
    );
    const nomor = hasil.map((h) => h.data.data.reportNo);
    assert.equal(new Set(nomor).size, jumlah, 'nomor tidak boleh ada yang kembar');
    nomor.forEach((n) => assert.match(n, /^AC-\d{4}-\d{4}$/));
    // Tidak ada nomor yang dilewati: berurutan mulai dari 0001 pada tahun ini.
    const urut = nomor.map((n) => Number(n.slice(-4))).sort((a, b) => a - b);
    assert.deepEqual(urut, Array.from({ length: jumlah }, (_, i) => i + 1));
    // Dan jumlah baris di tabel sama dengan jumlah kiriman (tidak ada duplikat).
    const total = db.prepare('SELECT COUNT(*) AS n FROM support_reports').first();
    assert.equal(Number(total.n), jumlah);
  });

  it('nomor terus bentrok: berhenti setelah batas percobaan dengan 409, bukan 500', async () => {
    // Batas percobaan harus tegas: bila nomor terus bertabrakan, layanan
    // berhenti setelah REPORT_NO_ATTEMPTS kali dan menjawab jujur (409), tidak
    // berputar tanpa akhir dan tidak berubah menjadi 500 «kesalahan server».
    // Untuk memaksanya, setiap INSERT dibuat gagal dengan galat UNIQUE yang
    // sama seperti tabrakan sungguhan, sambil menghitung berapa kali dicoba.
    const budi = await daftar('bentrok@amanah.org');
    const asliPrepare = db.prepare.bind(db);
    let percobaan = 0;
    db.prepare = (sql) => {
      if (/INSERT INTO support_reports/i.test(sql)) {
        percobaan += 1;
        throw new Error('UNIQUE constraint failed: support_reports.report_no');
      }
      return asliPrepare(sql);
    };

    let hasil;
    try {
      hasil = await apiCall('/api/reports', {
        method: 'POST',
        token: budi.token,
        body: contoh({ body: 'Kiriman saat semua nomor sudah terpakai di tabel.' })
      });
    } finally {
      db.prepare = asliPrepare;
    }

    assert.equal(percobaan, REPORT_NO_ATTEMPTS, 'percobaan berhenti tepat di batas');
    assert.equal(hasil.status, 409);
    assert.equal(hasil.data.success, false);
    assert.match(hasil.data.error, /ramai|bentrok|coba lagi/i);
    // Pesan jujur, bukan galat internal: tidak ada eventId dan tidak ada 500.
    assert.equal(hasil.data.eventId, undefined);
  });

  it('tanpa sesi tidak bisa mengirim maupun membaca', async () => {
    const kirim = await apiCall('/api/reports', { method: 'POST', body: contoh() });
    assert.equal(kirim.status, 401);
    const baca = await apiCall('/api/reports');
    assert.equal(baca.status, 401);
  });

  it('isi terlalu pendek, jenis asing, dan body bukan JSON ditolak 400', async () => {
    const budi = await daftar('budi2@amanah.org');

    const pendek = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: { kind: 'MASALAH', body: 'help' }
    });
    assert.equal(pendek.status, 400);

    const jenis = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ kind: 'PROMOSI' })
    });
    assert.equal(jenis.status, 400);

    const rusak = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      rawBody: '{"kind": "MASALAH", "body": '
    });
    assert.equal(rusak.status, 400);

    const kosong = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: {} });
    assert.equal(kosong.status, 400);
  });

  it('kueri tetap berada di teks biasa: HTML disimpan apa adanya, tidak dieksekusi', async () => {
    const budi = await daftar('budi3@amanah.org');
    const isi = '<img src=x onerror="alert(1)"> tombol hilang setelah simpan';
    const hasil = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ body: isi })
    });
    assert.equal(hasil.status, 201);
    // Server tidak mengubah teks menjadi markup lain dan tidak membuangnya;
    // tanggung jawab meng-escape ada di klien (escapeHtml saat render).
    assert.equal(hasil.data.data.body, isi);
  });

  it('client_key membuat kiriman ulang idempoten (tidak ada tiket ganda)', async () => {
    const budi = await daftar('budi4@amanah.org');
    const kunci = 'kunci-kirim-0001';

    const pertama = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ clientKey: kunci })
    });
    assert.equal(pertama.status, 201);

    const kedua = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ clientKey: kunci })
    });
    assert.equal(kedua.status, 200);
    assert.equal(kedua.data.duplicate, true);
    assert.equal(kedua.data.data.id, pertama.data.data.id, 'harus laporan yang sama');

    const daftarSaya = await apiCall('/api/reports', { token: budi.token });
    assert.equal(daftarSaya.data.data.total, 1, 'hanya satu tiket tersimpan');
  });

  it('kunci idempotensi tidak berlaku lintas akun', async () => {
    const budi = await daftar('budi5@amanah.org');
    const sari = await daftar('sari5@amanah.org');
    const kunci = 'kunci-bersama-9999';

    const a = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh({ clientKey: kunci }) });
    const b = await apiCall('/api/reports', { method: 'POST', token: sari.token, body: contoh({ clientKey: kunci }) });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201, 'akun lain dengan kunci sama tetap membuat tiketnya sendiri');
    assert.notEqual(a.data.data.id, b.data.data.id);
  });

  it('batas kiriman per jam berlaku per akun', async () => {
    const budi = await daftar('budi6@amanah.org');
    const ketat = new SupportReportService(db, { rateLimitPerHour: 2 });
    await ketat.create(budi.userId, contoh());
    await ketat.create(budi.userId, contoh());
    await assert.rejects(() => ketat.create(budi.userId, contoh()), (err) => {
      assert.equal(err.status, 429);
      return true;
    });
  });

  /* ------------------------------------------------------ batas kepemilikan */

  it('pelapor tidak bisa membaca laporan orang lain (404, bukan 403)', async () => {
    const budi = await daftar('budi7@amanah.org');
    const sari = await daftar('sari7@amanah.org');

    const milikBudi = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh() });
    const idBudi = milikBudi.data.data.id;

    const coba = await apiCall(`/api/reports/${idBudi}`, { token: sari.token });
    assert.equal(coba.status, 404, 'keberadaan laporan tidak boleh terbocorkan lewat 403');

    const daftarSari = await apiCall('/api/reports', { token: sari.token });
    assert.equal(daftarSari.data.data.total, 0, 'daftar hanya berisi laporan sendiri');

    const sendiri = await apiCall(`/api/reports/${idBudi}`, { token: budi.token });
    assert.equal(sendiri.status, 200);
    assert.equal(sendiri.data.data.id, idBudi);
  });

  it('catatan internal tidak pernah keluar lewat jalur pengguna', async () => {
    const budi = await daftar('budi8@amanah.org');
    const dev = await daftar('dev8@amanah.org');
    jadikanStaf(dev.userId, 'PLATFORM_OWNER');

    const laporan = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh() });
    const id = laporan.data.data.id;

    const catatan = await apiCall(`/api/platform/reports/${id}/replies`, {
      method: 'POST',
      token: dev.token,
      body: { body: 'Dugaan: cache service worker versi lama.', visibility: 'INTERNAL' }
    });
    assert.equal(catatan.status, 201);

    const balasan = await apiCall(`/api/platform/reports/${id}/replies`, {
      method: 'POST',
      token: dev.token,
      body: { body: 'Terima kasih, kami sedang memeriksa. Mohon coba muat ulang.' }
    });
    assert.equal(balasan.status, 201);

    const dariPengguna = await apiCall(`/api/reports/${id}`, { token: budi.token });
    assert.equal(dariPengguna.status, 200);
    const isi = JSON.stringify(dariPengguna.data);
    assert.match(isi, /memeriksa/, 'balasan publik harus terlihat');
    assert.doesNotMatch(isi, /cache service worker/i, 'catatan internal tidak boleh terlihat');

    const daftarPengguna = await apiCall('/api/reports', { token: budi.token });
    assert.doesNotMatch(JSON.stringify(daftarPengguna.data), /cache service worker/i);

    // Developer tetap melihat keduanya.
    const dariDev = await apiCall(`/api/platform/reports/${id}`, { token: dev.token });
    assert.equal(dariDev.data.data.replies.length, 2);
    assert.equal(dariDev.data.data.replies.filter((r) => r.visibility === 'INTERNAL').length, 1);
  });

  it('pelapor tidak bisa menulis catatan internal lewat endpoint-nya sendiri', async () => {
    const budi = await daftar('budi9@amanah.org');
    const laporan = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh() });
    const id = laporan.data.data.id;

    const coba = await apiCall(`/api/reports/${id}/replies`, {
      method: 'POST',
      token: budi.token,
      body: { body: 'catatan', visibility: 'INTERNAL' }
    });
    assert.equal(coba.status, 404, 'tidak ada rute balasan di jalur pengguna');
  });

  /* ---------------------------------------------------------------- panel */

  it('staf platform tanpa izin platform:reports ditolak 403', async () => {
    const dev = await daftar('auditor@amanah.org');
    jadikanStaf(dev.userId, 'PLATFORM_AUDITOR');

    const panel = await apiCall('/api/platform/reports', { token: dev.token });
    assert.equal(panel.status, 403);
  });

  it('memegang platform:notify atau platform:maintenance saja tidak cukup', async () => {
    const staf = await daftar('staf@amanah.org');
    jadikanStaf(staf.userId, 'PLATFORM_OWNER');
    // Cabut hanya izin laporan (meniru keputusan pemilik: batasi ke peran lain).
    db.prepare(
      `DELETE FROM role_permissions
       WHERE role_id = 'role_platform_owner'
         AND permission_id = (SELECT id FROM permissions WHERE code = 'platform:reports')`
    ).run();

    const punyaNotif = await apiCall('/api/platform/me', { token: staf.token });
    assert.equal(punyaNotif.status, 200);
    assert.equal(punyaNotif.data.data.canNotify, true, 'platform:notify tetap ada');
    assert.equal(punyaNotif.data.data.canHandleReports, false);

    const panel = await apiCall('/api/platform/reports', { token: staf.token });
    assert.equal(panel.status, 403);
  });

  it('bukan staf platform sama sekali ditolak 403', async () => {
    const budi = await daftar('budi10@amanah.org');
    const panel = await apiCall('/api/platform/reports', { token: budi.token });
    assert.equal(panel.status, 403);
    const detail = await apiCall('/api/platform/reports/rpt_apa_saja', { token: budi.token });
    assert.equal(detail.status, 403);
  });

  it('panel menampilkan daftar, rincian, ubah status, dan balasan', async () => {
    const budi = await daftar('budi11@amanah.org');
    const dev = await daftar('dev11@amanah.org');
    jadikanStaf(dev.userId, 'PLATFORM_OWNER');

    const laporan = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh() });
    const id = laporan.data.data.id;

    const daftarDev = await apiCall('/api/platform/reports', { token: dev.token });
    assert.equal(daftarDev.status, 200);
    assert.equal(daftarDev.data.data.total, 1);
    assert.equal(daftarDev.data.data.newCount, 1, 'satu laporan baru');
    assert.equal(daftarDev.data.summary.perStatus.DITERIMA, 1);
    // Daftar tidak memuat isi laporan: ringan untuk antrean.
    assert.equal(daftarDev.data.data.items[0].body, undefined);

    const detail = await apiCall(`/api/platform/reports/${id}`, { token: dev.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.data.report.reportNo, laporan.data.data.reportNo);
    assert.equal(detail.data.data.report.reporter.email, 'budi11@amanah.org');
    assert.deepEqual(detail.data.data.allowedNextStatuses, ['DIPERIKSA', 'PERLU_INFO', 'SELESAI', 'DITUTUP']);

    const ubah = await apiCall(`/api/platform/reports/${id}/status`, {
      method: 'POST',
      token: dev.token,
      body: { status: 'DIPERIKSA' }
    });
    assert.equal(ubah.status, 200);
    assert.equal(ubah.data.data.report.status, 'DIPERIKSA');
    assert.deepEqual(
      ubah.data.data.allowedNextStatuses,
      ['PERLU_INFO', 'SELESAI', 'DITUTUP'],
      'DITERIMA tidak boleh jadi tujuan lagi'
    );

    const jejak = ubah.data.data.audit.map((a) => a.action);
    assert.deepEqual(jejak, ['CREATED', 'STATUS_CHANGED']);

    const selesai = await apiCall(`/api/platform/reports/${id}/status`, {
      method: 'POST',
      token: dev.token,
      body: { status: 'SELESAI' }
    });
    assert.equal(selesai.status, 200);
    assert.equal(selesai.data.data.report.status, 'SELESAI');
    assert.ok(selesai.data.data.report.closedAt, 'closed_at terisi');

    // Yang sudah selesai tidak bisa dibuka ulang diam-diam.
    const bukaLagi = await apiCall(`/api/platform/reports/${id}/status`, {
      method: 'POST',
      token: dev.token,
      body: { status: 'DIPERIKSA' }
    });
    assert.equal(bukaLagi.status, 400);

    const statusAsing = await apiCall(`/api/platform/reports/${id}/status`, {
      method: 'POST',
      token: dev.token,
      body: { status: 'HILANG' }
    });
    assert.equal(statusAsing.status, 400);
  });

  it('semua status awal yang sah bisa dicapai dari DITERIMA', async () => {
    const dev = await daftar('dev12@amanah.org');
    jadikanStaf(dev.userId, 'PLATFORM_SUPPORT');
    for (const status of REPORT_STATUSES.filter((s) => s !== 'DITERIMA')) {
      const laporan = svc.create(dev.userId, contoh());
      const hasil = svc.changeStatus((await laporan).report.id, status, dev.userId);
      assert.equal(hasil.report.status, status);
    }
  });

  /* --------------------------------------------------- privasi metadata */

  it('metadata teknis disaring: token, query, dan kolom asing tidak tersimpan', async () => {
    const budi = await daftar('budi13@amanah.org');
    const hasil = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({
        techContext: {
          appVersion: 'v17',
          page: '/settings?token=rahasia#bagian',
          lang: 'id',
          online: false,
          eventId: 'ERR-ABC12345',
          // Kolom yang tidak dikenal harus dibuang, bukan disimpan.
          sessionToken: 'jwt-palsu',
          password: 'sandi-rahasia',
          localStorage: '{"amanah_token":"x"}'
        }
      })
    });
    assert.equal(hasil.status, 201);
    const tech = hasil.data.data.techContext;
    assert.deepEqual(tech, {
      appVersion: 'v17',
      page: '/settings',
      lang: 'id',
      online: false,
      eventId: 'ERR-ABC12345'
    });
    const mentah = JSON.stringify(hasil.data.data);
    assert.doesNotMatch(mentah, /rahasia|jwt-palsu|sandi-rahasia|amanah_token/);
  });

  it('sanitizeTechContext dan cleanPagePath menolak bentuk yang salah', () => {
    assert.equal(sanitizeTechContext(null), null);
    assert.equal(sanitizeTechContext('teks'), null);
    assert.equal(sanitizeTechContext([1, 2]), null);
    assert.equal(sanitizeTechContext({}), null);
    assert.equal(sanitizeTechContext({ lang: 'ja' }), null, 'bahasa di luar daftar dibuang');
    assert.equal(cleanPagePath('?a=1'), null);
    assert.equal(cleanPagePath(''), null);
    assert.equal(cleanPagePath('panel#x'), '/panel');
    assert.equal(cleanPagePath('/a/b?c=d#e'), '/a/b');

    const paging = normalizePaging({ page: '0', perPage: '9999' });
    assert.equal(paging.page, 1);
    assert.equal(paging.perPage, 50);
  });

  /* -------------------------------------------------------------- lain-lain */

  /* ------------------------------------------------- kontak pelapor (0018) */

  it('kontak pelapor opsional: tersimpan rapi dan hanya terlihat staf', async () => {
    const budi = await daftar('budi15@amanah.org');
    const dev = await daftar('dev15@amanah.org');
    jadikanStaf(dev.userId, 'PLATFORM_OWNER');

    const laporan = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ contactPhone: '0062 812-3456-7890', contactEmail: 'budi@amanah.org' })
    });
    assert.equal(laporan.status, 201);

    // `00` internasional dan pemisah dibuang; yang tersimpan E.164.
    const baris = db
      .prepare('SELECT contact_email, contact_phone FROM support_reports WHERE id = ?')
      .bind(laporan.data.data.id)
      .first();
    assert.equal(baris.contact_phone, '+6281234567890');
    assert.equal(baris.contact_email, 'budi@amanah.org');

    // Jalur pelapor TIDAK pernah memuat kontak, bahkan miliknya sendiri.
    const dariPengguna = await apiCall(`/api/reports/${laporan.data.data.id}`, { token: budi.token });
    assert.doesNotMatch(JSON.stringify(dariPengguna.data), /6281234567890/);
    assert.equal(dariPengguna.data.data.contact, undefined);

    // Staf melihatnya beserta tautan WhatsApp yang siap diklik.
    const dariDev = await apiCall(`/api/platform/reports/${laporan.data.data.id}`, { token: dev.token });
    assert.deepEqual(dariDev.data.data.report.contact, {
      email: 'budi@amanah.org',
      phone: '+6281234567890',
      whatsappUrl: 'https://wa.me/6281234567890'
    });
  });

  it('kontak boleh dikosongkan: laporan tetap tersimpan tanpa kontak', async () => {
    const budi = await daftar('budi16@amanah.org');
    const dev = await daftar('dev16@amanah.org');
    jadikanStaf(dev.userId, 'PLATFORM_OWNER');

    const laporan = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ contactPhone: '', contactEmail: '   ' })
    });
    assert.equal(laporan.status, 201, 'kontak kosong bukan galat');

    const detail = await apiCall(`/api/platform/reports/${laporan.data.data.id}`, { token: dev.token });
    assert.deepEqual(detail.data.data.report.contact, { email: null, phone: null, whatsappUrl: null });
  });

  it('nomor lokal dan nomor ngawur ditolak 400, bukan dikonversi diam-diam', async () => {
    const budi = await daftar('budi17@amanah.org');

    const lokal = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ contactPhone: '081234567890' })
    });
    assert.equal(lokal.status, 400);
    assert.match(lokal.data.error, /kode negara/i);

    const ngawur = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ contactPhone: 'telepon saya' })
    });
    assert.equal(ngawur.status, 400);

    // Tidak ada satu pun laporan yang tercipta dari dua kiriman gagal itu.
    const jumlah = db
      .prepare('SELECT COUNT(*) AS n FROM support_reports WHERE user_id = ?')
      .bind(budi.userId)
      .first();
    assert.equal(Number(jumlah.n), 0);
  });

  it('email kontak yang bentuknya salah ditolak 400', async () => {
    const budi = await daftar('budi18@amanah.org');
    const hasil = await apiCall('/api/reports', {
      method: 'POST',
      token: budi.token,
      body: contoh({ contactEmail: 'bukan-email' })
    });
    assert.equal(hasil.status, 400);
    assert.match(hasil.data.error, /email/i);
  });

  it('normalizePhoneE164 dan whatsappLink: bentuk yang diterima dan ditolak', () => {
    assert.equal(normalizePhoneE164(null), null);
    assert.equal(normalizePhoneE164(''), null);
    assert.equal(normalizePhoneE164('+62 812 3456 7890'), '+6281234567890');
    assert.equal(normalizePhoneE164('006281234567890'), '+6281234567890');
    assert.equal(normalizePhoneE164('(+62) 812.3456.7890'), '+6281234567890');
    assert.throws(() => normalizePhoneE164('0812 3456 7890'), /kode negara/i);
    assert.throws(() => normalizePhoneE164('+0123456'), /kode negara/i);

    assert.equal(normalizeContactEmail(undefined), null);
    assert.equal(normalizeContactEmail('  Nama@Contoh.COM '), 'Nama@Contoh.COM');
    assert.throws(() => normalizeContactEmail('a@b'), /email/i);

    assert.equal(whatsappLink(null), null);
    assert.equal(whatsappLink('081234567890'), null, 'nomor tak sah tidak diberi tautan');
    assert.equal(whatsappLink('+6281234567890'), 'https://wa.me/6281234567890');
  });

  it('laporan tidak membawa organization_id dan tidak masuk export backup', async () => {
    const kolom = db.prepare('PRAGMA table_info(support_reports)').all().results.map((c) => c.name);
    assert.equal(kolom.includes('organization_id'), false);

    const { EXPORT_TABLES, checkAllowlistAgainstSchema } = await import('../../src/modules/backup/backupService.js');
    assert.equal(EXPORT_TABLES.includes('support_reports'), false, 'laporan tidak ikut export organisasi');
    assert.equal(EXPORT_TABLES.includes('support_report_replies'), false);
    assert.equal(EXPORT_TABLES.includes('support_report_audit'), false);
    // Allowlist backup tetap cocok dengan skema setelah migrasi 0014: kalau
    // tidak, file backup buatan aplikasi sendiri tidak bisa dipulihkan.
    assert.deepEqual(checkAllowlistAgainstSchema(db), []);
  });

  it('galat tak terduga menjadi 500 dengan eventId, tanpa membocorkan pesan internal', async () => {
    const budi = await daftar('budi14@amanah.org');
    // Rusak tabel di belakang layanan: query akan melempar galat SQL asli.
    db.prepare('DROP TABLE support_report_replies').run();

    const hasil = await apiCall('/api/reports', { method: 'POST', token: budi.token, body: contoh() });
    assert.equal(hasil.status, 500);
    assert.equal(hasil.data.success, false);
    assert.match(hasil.data.eventId, /^ERR-[A-Z0-9]{8}$/);
    assert.match(hasil.data.error, /ID kejadian/i);
    assert.doesNotMatch(hasil.data.error, /no such table|support_report_replies|SQL/i);
  });

  it('migrasi 0014 idempoten dan izin platform:reports terpasang sekali', async () => {
    const izin = db
      .prepare("SELECT id, module FROM permissions WHERE code = 'platform:reports'")
      .all().results;
    assert.equal(izin.length, 1);
    assert.equal(izin[0].module, 'platform');

    const pemilik = db
      .prepare(
        `SELECT COUNT(*) AS n FROM role_permissions
         WHERE role_id = 'role_platform_owner'
           AND permission_id = (SELECT id FROM permissions WHERE code = 'platform:reports')`
      )
      .first();
    assert.equal(Number(pemilik.n), 1);
  });
});
