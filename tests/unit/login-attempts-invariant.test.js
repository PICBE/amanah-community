import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import {
  LoginAttemptService,
  resolveLoginRetentionHours,
  DEFAULT_LOGIN_RETENTION_HOURS
} from '../../src/modules/auth/loginAttemptService.js';

/**
 * INVARIANT retensi vs. jeda (migrasi 0015).
 *
 * Rumus yang dipakai `recordFailureForKey()`:
 *
 *   expires_at = max(blocked_until, window_started + window) + retensi
 *
 * Karena `retensi` selalu > 0 (lihat `resolvePositiveInt`), `expires_at` TIDAK
 * MUNGKIN lebih kecil daripada `blocked_until`. Berkas ini mengunci sifat itu
 * dengan angka, bukan dengan argumen: tiga nilai retensi (minimum yang
 * diizinkan = 1 jam, bawaan 24 jam, batas atas 168 jam) × kasus
 * `blocked_until > window_end` (jeda 30/60 menit melawan jendela 15 menit).
 *
 * Yang diperiksa pada setiap kombinasi:
 *  1. `expires_at >= blocked_until` (invariant utama);
 *  2. `expires_at >= window_started_at + window` (penghitung tidak hilang
 *     sebelum jendelanya habis);
 *  3. `cleanup()` TIDAK membuang baris selama `blocked_until` masih berlaku;
 *  4. `cleanup()` baru membuangnya setelah `expires_at` lewat.
 *
 * Jamnya disuntikkan, jadi tes tidak menunggu satu jam pun.
 */

const JAM = 60 * 60 * 1000;
const MENIT = 60 * 1000;
const MULAI = Date.parse('2026-12-21T08:00:00.000Z');

/** Retensi minimum yang masih lolos validasi (lihat `resolvePositiveInt`). */
const RETENSI_MINIMUM = 1;
const RETENSI_MAKSIMUM = 24 * 7;

const KUNCI = [
  {
    type: 'IDENTIFIER',
    hash: 'a'.repeat(64),
    hint: 'i***@contoh.id'
  }
];

/**
 * Buat service yang SELALU langsung menjeda pada kegagalan pertama, supaya
 * `lockout_level` cepat naik dan `blocked_until` melewati `window_end`.
 */
function buatService(db, retentionHours, { jam }) {
  return new LoginAttemptService(db, {
    env: {
      LOGIN_MAX_ATTEMPTS: '1',
      LOGIN_WINDOW_MINUTES: '15',
      LOGIN_ATTEMPT_RETENTION_HOURS: String(retentionHours)
    },
    now: () => jam()
  });
}

function baris(db) {
  return db.prepare('SELECT * FROM login_attempts').first();
}

/**
 * Catat kegagalan berulang, memajukan jam melewati setiap jeda, lalu
 * kembalikan semua baris yang pernah ditulis (hanya satu baris, karena
 * kuncinya sama).
 */
function catatBeberapaKegagalan(service, db, { jam, setJam = (v) => (jam.value = v) }, putaran = 4) {
  const jejak = [];
  const record = { value: jam.value };

  for (let i = 0; i < putaran; i += 1) {
    service.recordFailure(KUNCI);
    const row = baris(db);
    jejak.push({
      attemptCount: Number(row.attempt_count),
      lockoutLevel: Number(row.lockout_level),
      windowStartedAt: row.window_started_at,
      blockedUntil: row.blocked_until,
      expiresAt: row.expires_at
    });

    // Lewati jeda supaya kegagalan berikutnya benar-benar dihitung ulang dan
    // tingkat jeda naik (jeda makin panjang). Putaran TERAKHIR sengaja tidak
    // dimajukan, supaya baris yang tersisa masih benar-benar dijeda saat
    // pemanggil memeriksanya.
    if (i < putaran - 1) {
      const sampaiMs = Date.parse(row.blocked_until);
      record.value = sampaiMs + 1;
      setJam(record.value);
    }
  }

  return { jejak, jamAkhir: record.value };
}

describe('invariant expires_at >= blocked_until', () => {
  for (const [nama, retentionHours] of [
    ['retensi minimum (1 jam)', RETENSI_MINIMUM],
    ['retensi bawaan (24 jam)', DEFAULT_LOGIN_RETENTION_HOURS],
    ['retensi maksimum (168 jam)', RETENSI_MAKSIMUM]
  ]) {
    it(`berlaku pada ${nama}`, () => {
      const db = createTestDatabase();
      const jam = { value: MULAI };
      const service = buatService(db, retentionHours, { jam: () => jam.value });

      const { jejak } = catatBeberapaKegagalan(service, db, { jam, putaran: 5 });
      assert.ok(jejak.length >= 3, 'harus ada beberapa putaran untuk diperiksa');

      const windowMs = 15 * MENIT;
      const retensiMs = retentionHours * JAM;
      let adaBlokMelebihiJendela = false;

      for (const [i, row] of jejak.entries()) {
        assert.ok(row.blockedUntil, 'setiap baris yang dijeda harus punya blocked_until');

        const blockedMs = Date.parse(row.blockedUntil);
        const expiresMs = Date.parse(row.expiresAt);
        const windowStartMs = Date.parse(row.windowStartedAt);

        assert.ok(Number.isFinite(blockedMs), `putaran ${i}: blocked_until harus tanggal sah`);
        assert.ok(Number.isFinite(expiresMs), `putaran ${i}: expires_at harus tanggal sah`);

        // 1. Invariant utama.
        assert.ok(
          expiresMs >= blockedMs,
          `putaran ${i} (${nama}): expires_at (${row.expiresAt}) < blocked_until (${row.blockedUntil})`
        );

        // 2. Penghitung hidup minimal selama jendelanya.
        assert.ok(
          expiresMs >= windowStartMs + windowMs,
          `putaran ${i} (${nama}): expires_at lebih awal daripada akhir jendela`
        );

        // 3. Selisihnya tepat sebesar retensi bila blok mendominasi.
        if (blockedMs > windowStartMs + windowMs) {
          adaBlokMelebihiJendela = true;
          assert.equal(
            expiresMs,
            blockedMs + retensiMs,
            `putaran ${i} (${nama}): expires_at harus = blocked_until + retensi`
          );
        }
      }

      // Tes ini tidak ada gunanya kalau jedanya tidak pernah melewati jendela.
      assert.ok(
        adaBlokMelebihiJendela,
        `${nama}: perlu minimal satu kasus blocked_until > window_end (jeda 30/60 menit vs jendela 15 menit)`
      );
    });
  }

  it('blocked_until benar-benar melewati akhir jendela pada putaran kedua', () => {
    const db = createTestDatabase();
    const jam = { value: MULAI };
    const service = buatService(db, DEFAULT_LOGIN_RETENTION_HOURS, { jam: () => jam.value });

    service.recordFailure(KUNCI);
    const pertama = baris(db);
    jam.value = Date.parse(pertama.blocked_until) + 1;
    service.recordFailure(KUNCI);
    const kedua = baris(db);

    // Jeda pertama = satu jendela (15 menit). Jeda kedua dua kali lipat, dan
    // jendela baru dimulai saat jeda pertama lewat, jadi akhir jendela dihitung
    // dari `window_started_at` yang baru.
    const windowEndMs = Date.parse(kedua.window_started_at) + 15 * MENIT;
    assert.equal(Number(pertama.lockout_level), 1, 'tingkat tersimpan setelah dinaikkan');
    assert.equal(Number(kedua.lockout_level), 2, 'setiap kegagalan yang dijeda menaikkan tingkat');
    assert.ok(
      Date.parse(kedua.blocked_until) > windowEndMs,
      'jeda kedua (30 menit) harus melewati akhir jendela 15 menit'
    );
  });
});

describe('cleanup menghormati blocked_until', () => {
  for (const [nama, retentionHours] of [
    ['retensi minimum (1 jam)', RETENSI_MINIMUM],
    ['retensi bawaan (24 jam)', DEFAULT_LOGIN_RETENTION_HOURS],
    ['retensi maksimum (168 jam)', RETENSI_MAKSIMUM]
  ]) {
    it(`tidak membuang baris selagi jeda berlaku — ${nama}`, () => {
      const db = createTestDatabase();
      const jam = { value: MULAI };
      const pencatat = buatService(db, retentionHours, { jam: () => jam.value });

      // Naikkan tingkat jeda supaya bloknya lebih panjang daripada jendela.
      const { jamAkhir } = catatBeberapaKegagalan(pencatat, db, { jam, putaran: 3 });

      const row = baris(db);
      assert.ok(row, 'baris harus ada');
      const blockedMs = Date.parse(row.blocked_until);
      const expiresMs = Date.parse(row.expires_at);
      assert.ok(blockedMs > jamAkhir - 1, 'jeda masih berlaku saat tes berjalan');

      // Pembersih memakai env-nya sendiri: retensi hanya berpengaruh saat
      // baris DITULIS, jadi env kosong di sini tidak mengubah apa pun.
      const pembersih = new LoginAttemptService(db, { env: {}, now: () => jam.value });

      // Tepat sebelum jeda berakhir: tidak boleh ada yang terhapus.
      jam.value = blockedMs - 1;
      assert.equal(pembersih.cleanup(jam.value), 0, 'baris tidak boleh dibuang selama jeda berlaku');
      assert.ok(baris(db), 'baris masih ada');

      // Tepat sebelum expires_at: masih harus utuh.
      jam.value = expiresMs - 1;
      assert.equal(pembersih.cleanup(jam.value), 0, 'baris tidak boleh dibuang sebelum expires_at');
      assert.ok(baris(db), 'baris masih ada sebelum expires_at');

      // Setelah expires_at: barulah dibuang.
      jam.value = expiresMs + 1;
      assert.equal(pembersih.cleanup(jam.value), 1, 'baris harus dibuang setelah expires_at');
      assert.equal(baris(db), null, 'tabel kembali kosong');
    });
  }
});

describe('validasi LOGIN_ATTEMPT_RETENTION_HOURS', () => {
  it('menolak nol dan negatif dengan jatuh ke bawaan', () => {
    for (const buruk of [0, -1, -100, '0', '-5', 0.4]) {
      assert.equal(
        resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: buruk }),
        DEFAULT_LOGIN_RETENTION_HOURS,
        `nilai ${JSON.stringify(buruk)} harus jatuh ke bawaan`
      );
    }
  });

  it('punya batas bawah yang jelas: 1 jam, dan pecahan dibulatkan ke bawah', () => {
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '1' }), 1);
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: 1 }), 1);
    // 0.9 jam → floor 0 → tidak masuk akal → bawaan. Tidak ada retensi nol.
    assert.equal(
      resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '0.9' }),
      DEFAULT_LOGIN_RETENTION_HOURS
    );
    // 1.9 jam → 1 jam. Pembulatan ke bawah, tidak pernah ke atas.
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '1.9' }), 1);
  });

  it('punya batas atas 168 jam dan satuan yang konsisten (jam → milidetik)', () => {
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '168' }), 168);
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '169' }), 168);
    assert.equal(resolveLoginRetentionHours({ LOGIN_ATTEMPT_RETENTION_HOURS: '9999999' }), 168);

    // Service memakai jam→ms satu kali saja, di satu tempat.
    const db = createTestDatabase();
    const jam = { value: MULAI };
    for (const hours of [RETENSI_MINIMUM, DEFAULT_LOGIN_RETENTION_HOURS, RETENSI_MAKSIMUM]) {
      const service = buatService(db, hours, { jam: () => jam.value });
      assert.equal(service.retentionHours, hours, 'retensi tersimpan dalam JAM');

      jam.value = MULAI;
      db.prepare('DELETE FROM login_attempts').run();
      service.recordFailure(KUNCI);
      const row = baris(db);
      const selisih = Date.parse(row.expires_at) - Date.parse(row.window_started_at) - 15 * MENIT;
      assert.equal(
        selisih,
        hours * JAM,
        `${hours} jam harus menjadi ${hours * JAM} ms pada expires_at`
      );
    }
  });
});
