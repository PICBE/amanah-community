import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import {
  EducationService,
  EducationError,
  MAX_REGISTRATION_ATTEMPTS
} from '../../src/modules/education/educationService.js';

/**
 * Tes tulis pendidikan — `EducationService.createStudent()` (putaran 1A).
 *
 * Berkas ini menguji LAYANAN, bukan rute: tidak ada `worker.fetch` di sini.
 * Otorisasi diuji terpisah di `tests/integration/rute-pendidikan-tulis.test.js`.
 *
 * Lima janji yang dijaga (U1-U5):
 *
 *   U1. Nomor induk berjalan pada angka, bukan abjad: `-9999` lalu `-10000`.
 *       `ORDER BY ... DESC` akan memilih `-9999` sebagai "terbesar" abjad dan
 *       menghasilkan nomor yang sudah terpakai.
 *   U2. Bentuk nomor `<code>-<NNNN>`, prefiks `unit.code` VERBATIM.
 *   U3. Nomor kiriman klien disimpan apa adanya (R2/R3) — NIS madrasah resmi
 *       seperti `1234/2024` tidak boleh ditolak hanya karena tidak berpola.
 *   U4. Prefiks dibaca SEKALI per pemanggilan dan pernyataan audit dibangun
 *       ULANG setiap percobaan (A2): `diff_json.registration_no` harus sama
 *       dengan nomor yang benar-benar tersimpan.
 *   U5. Santri dan jejak auditnya atomik; galat NON-UNIQUE diteruskan apa
 *       adanya (R2).
 *
 * Fixture ditulis sebagai SQL langsung, sama seperti tes pendidikan lain: nol
 * permintaan HTTP untuk menyiapkan data.
 */

describe('EducationService.createStudent — tulis santri', () => {
  let db;
  let service;

  const ORG = 'org_a';
  const UNIT = 'unit_a';
  const UNIT_CODE = 'TPQ-02';
  const AKTOR = 'usr_sekretaris';

  /** UUID v4 deterministik: sah menurut pola (versi 4, varian 8) dan terbaca. */
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  beforeEach(() => {
    db = createTestDatabase();
    service = new EducationService(db);

    db.prepare(
      'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
    ).bind(AKTOR, 'sekretaris@contoh.test', 'x', 'Sekretaris').run();

    db.prepare(
      `INSERT INTO organizations (id, code, name, created_by_user_id)
       VALUES (?, 'ORG_A', 'Organisasi A', ?)`
    ).bind(ORG, AKTOR).run();

    db.prepare(
      `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
       VALUES (?, ?, ?, 'Unit A', 'TPQ', 1)`
    ).bind(UNIT, ORG, UNIT_CODE).run();
  });

  /* ------------------------------------------------------------- bantuan */

  /** Santri lama, ditulis langsung supaya nomor yang "sudah terpakai" pasti ada. */
  function mkSantriLama(id, registrationNo, { unitId = UNIT, organizationId = ORG } = {}) {
    db.prepare(
      `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, status)
       VALUES (?, ?, ?, ?, 'Santri Lama', 'ACTIVE')`
    ).bind(id, organizationId, unitId, registrationNo).run();
  }

  function jumlahAudit() {
    return db.prepare('SELECT COUNT(*) AS n FROM audit_logs').first().n;
  }

  function auditTerakhir() {
    return db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at ASC, rowid ASC')
      .all()
      .results.slice(-1)[0];
  }

  function nomorTersimpan(studentId) {
    return db
      .prepare('SELECT registration_no FROM students WHERE id = ?')
      .bind(studentId)
      .first()?.registration_no;
  }

  /** Payload klien minimal yang sah. Nomor induk TIDAK diisi: server yang membuat. */
  function santriBaru(id, tambahan = {}) {
    return { id, full_name: 'Ahmad Fauzi', gender: 'L', ...tambahan };
  }

  function buat(id, tambahan = {}, konteks = {}) {
    return service.createStudent({
      organizationId: ORG,
      unitId: UNIT,
      actorUserId: AKTOR,
      student: santriBaru(id, tambahan),
      ...konteks
    });
  }

  /* ================================================================ U1 */

  it('U1: nomor berjalan pada ANGKA — TPQ-02-9999 lalu TPQ-02-10000', async () => {
    mkSantriLama(uuid(1), 'TPQ-02-0001');
    // Angka terbesar yang ada, dan sengaja bukan yang "terbesar secara abjad".
    mkSantriLama(uuid(2), 'TPQ-02-9999');
    mkSantriLama(uuid(3), 'TPQ-02-0009');

    const baru = uuid(90);
    await buat(baru);

    // Bukan '0001'/'0010' (abjad) dan bukan '10000' yang dipotong.
    assert.equal(nomorTersimpan(baru), 'TPQ-02-10000');
  });

  /* ================================================================ U2 */

  it('U2: nomor pertama TPQ-02-0001, berikutnya TPQ-02-0002, prefiks verbatim', async () => {
    const pertama = uuid(10);
    await buat(pertama);
    assert.equal(nomorTersimpan(pertama), 'TPQ-02-0001');

    const kedua = uuid(11);
    await buat(kedua);
    assert.equal(nomorTersimpan(kedua), 'TPQ-02-0002');

    // Prefiks diambil dari unit.code apa adanya — bukan dari nama unit, bukan
    // dari kode organisasi.
    assert.ok(nomorTersimpan(kedua).startsWith(`${UNIT_CODE}-`));
  });

  it('U2b: angka di atas 9999 tidak dipotong oleh padStart(4)', async () => {
    mkSantriLama(uuid(4), 'TPQ-02-10000');
    const baru = uuid(12);
    await buat(baru);
    assert.equal(nomorTersimpan(baru), 'TPQ-02-10001');
  });

  /* ================================================================ U3 */

  it('U3: nomor kiriman klien disimpan VERBATIM — "1234/2024" diterima', async () => {
    const baru = uuid(20);
    await buat(baru, { registration_no: '1234/2024' });

    // Tanpa diubah huruf besar/kecil, tanpa penormalan pemisah.
    assert.equal(nomorTersimpan(baru), '1234/2024');
  });

  it('U3b: "MI-ALH-042" dan nomor berpola lain tetap verbatim', async () => {
    const baru = uuid(21);
    await buat(baru, { registration_no: '  MI-ALH-042  ' });
    assert.equal(nomorTersimpan(baru), 'MI-ALH-042');
  });

  it('U3c: field kosong / hanya spasi -> server membangkitkan nomor (R1)', async () => {
    const kosongTanpaField = uuid(22);
    await buat(kosongTanpaField);
    assert.equal(nomorTersimpan(kosongTanpaField), 'TPQ-02-0001');

    const spasiSaja = uuid(23);
    await buat(spasiSaja, { registration_no: '   ' });
    assert.equal(nomorTersimpan(spasiSaja), 'TPQ-02-0002');
  });

  it('U3d: nomor kiriman klien yang kebetulan berpola ikut dihitung generator (R6)', async () => {
    const klien = uuid(24);
    await buat(klien, { registration_no: 'TPQ-02-0005' });
    assert.equal(nomorTersimpan(klien), 'TPQ-02-0005');

    // Pembuatan berikutnya harus 0006, BUKAN bentrok 409.
    const berikut = uuid(25);
    await buat(berikut);
    assert.equal(nomorTersimpan(berikut), 'TPQ-02-0006');
  });

  it('U3e: nomor kiriman klien yang sudah dipakai -> 409 yang menyebut nomornya', async () => {
    mkSantriLama(uuid(26), '1234/2024');

    await assert.rejects(
      () => buat(uuid(27), { registration_no: '1234/2024' }),
      (err) => {
        assert.ok(err instanceof EducationError);
        assert.equal(err.status, 409);
        // Pesan menyebut nomor yang bentrok supaya pengguna tahu apa yang salah.
        assert.match(err.message, /1234\/2024/);
        return true;
      }
    );

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM students WHERE id = ?').bind(uuid(27)).first().n,
      0
    );
  });

  it('U3f: nomor kiriman klien 65 karakter -> 400 tanpa menyimpan apa pun', async () => {
    const panjang = 'A'.repeat(65);
    await assert.rejects(
      () => buat(uuid(28), { registration_no: panjang }),
      (err) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
    assert.equal(nomorTersimpan(uuid(28)), undefined);
  });

  it('U3g: nomor kiriman klien ber-newline / tab -> 400', async () => {
    for (const nomor of ['1234\n2024', '1234\t2024', '1234\r2024']) {
      await assert.rejects(
        () => buat(uuid(29), { registration_no: nomor }),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        }
      );
    }
    assert.equal(nomorTersimpan(uuid(29)), undefined);
  });

  /* ================================================================ U4 */

  it('U4: prefiks dibaca SEKALI dan audit memakai nomor yang benar-benar tersimpan', async () => {
    const asliBatch = db.batch.bind(db);
    let percobaan = 0;

    // Percobaan pertama kalah balapan: nomor bentrok. Kode unit diubah SETELAH
    // prefiks dibaca, meniru perubahan di tengah jalan. Implementasi yang
    // membaca ulang `organization_units` di dalam loop akan memakai prefiks
    // baru dan gagal di bawah.
    db.batch = (statements) => {
      percobaan += 1;
      if (percobaan === 1) {
        db.prepare('UPDATE organization_units SET code = ? WHERE id = ?').bind('ZZZ-99', UNIT).run();
        throw new Error(
          'UNIQUE constraint failed: students.organization_id, students.registration_no'
        );
      }
      return asliBatch(statements);
    };

    const baru = uuid(30);
    await buat(baru);

    assert.equal(percobaan, 2, 'harus ada tepat satu percobaan ulang');
    // Percobaan kedua menaikkan ANGKA (aturan loop), tetapi prefiksnya HARUS
    // dari pembacaan pertama: 'TPQ-02-0002', bukan 'ZZZ-99-0002'.
    assert.equal(nomorTersimpan(baru), 'TPQ-02-0002');

    const audit = auditTerakhir();
    assert.equal(JSON.parse(audit.diff_json).registration_no, nomorTersimpan(baru));
  });

  /**
   * G3 — dua pembuatan BERURUTAN tanpa balapan pada unit kosong.
   *
   * U4 di atas adalah SIMULASI BALAPAN: percobaan pertama sengaja ditolak dan
   * percobaan kedualah yang menang. Karena itu U4 TIDAK membuktikan bahwa dua
   * pembuatan biasa (tanpa balapan) menghasilkan 0001 lalu 0002 — ia hanya
   * membuktikan prefiks dibaca sekali. Uji ini menutup celah yang berbeda:
   * generator yang melompati nomor (mis. mulai dari 2, atau `maks + 2`) akan
   * lolos dari U4 tetapi tertangkap di sini.
   *
   * Jangan hapus U4 saat mengubah uji ini: keduanya menguji hal berbeda.
   */
  it('G3: unit kosong -> 0001 lalu 0002, dua baris berbeda di DB', async () => {
    // Fixture `beforeEach` tidak menyemai satu pun baris `students`: unit
    // benar-benar kosong, jadi tidak ada nomor yang bisa "sudah ada".
    const awal = db.prepare('SELECT COUNT(*) AS n FROM students').first().n;
    assert.equal(awal, 0, 'prasyarat: unit uji harus kosong sebelum G3');

    const pertama = uuid(70);
    await buat(pertama);

    const kedua = uuid(71);
    await buat(kedua);

    // (a) pembuatan pertama mengambil nomor pertama, bukan nomor kedua.
    assert.equal(nomorTersimpan(pertama), 'TPQ-02-0001');
    // (b) pembuatan kedua melanjutkan, tanpa balapan dan tanpa lompatan.
    assert.equal(nomorTersimpan(kedua), 'TPQ-02-0002');

    // (c) kedua baris benar-benar ada dan nomornya BERBEDA — inilah yang
    // menutup celah "generator melompati nomor": satu asersi nomor-pertama
    // saja tidak akan menangkap nomor kembar.
    const baris = db
      .prepare('SELECT id, registration_no FROM students ORDER BY registration_no ASC')
      .all()
      .results;
    assert.equal(baris.length, 2);
    assert.deepEqual(
      baris.map((b) => b.registration_no),
      ['TPQ-02-0001', 'TPQ-02-0002']
    );
    assert.notEqual(baris[0].registration_no, baris[1].registration_no);
  });

  it('U4b: nomor bangkitan mentok di MAX_REGISTRATION_ATTEMPTS, bukan loop tanpa ujung', async () => {
    const asliBatch = db.batch.bind(db);
    let percobaan = 0;
    db.batch = () => {
      percobaan += 1;
      throw new Error(
        'UNIQUE constraint failed: students.organization_id, students.registration_no'
      );
    };

    await assert.rejects(
      () => buat(uuid(31)),
      (err) => {
        assert.equal(err.status, 409);
        return true;
      }
    );
    assert.equal(percobaan, MAX_REGISTRATION_ATTEMPTS);
    db.batch = asliBatch;
  });

  /* ================================================================ U5 */

  it('U5: audit gagal -> santri TIDAK dibuat, galat diteruskan (A4)', async () => {
    const asliPrepare = db.prepare.bind(db);
    db.prepare = (sql, params) => {
      if (String(sql).includes('INSERT INTO audit_logs')) {
        throw new Error('sabotase: penulisan audit ditolak');
      }
      return asliPrepare(sql, params);
    };

    const baru = uuid(40);
    await assert.rejects(() => buat(baru), /penulisan audit ditolak/);

    db.prepare = asliPrepare;

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM students WHERE id = ?').bind(baru).first().n,
      0,
      'tanpa audit tidak boleh ada santri'
    );
    assert.equal(jumlahAudit(), 0);
  });

  it('U5b: galat NON-UNIQUE diteruskan apa adanya, tidak diubah menjadi 409 (R2)', async () => {
    const asliBatch = db.batch.bind(db);
    db.batch = () => {
      throw new Error('database is locked');
    };

    await assert.rejects(
      () => buat(uuid(41)),
      (err) => {
        // Bukan EducationError: galat asli, tanpa dibungkus.
        assert.equal(err instanceof EducationError, false);
        assert.match(err.message, /database is locked/);
        return true;
      }
    );
    db.batch = asliBatch;
  });

  /* ==================================================== audit & idempotensi */

  it('201: tepat SATU baris audit dengan isi yang dijanjikan', async () => {
    const baru = uuid(50);
    const hasil = await buat(baru, { registration_no: '1234/2024' });

    assert.equal(hasil.created, true);
    assert.equal(jumlahAudit(), 1);

    const audit = auditTerakhir();
    assert.equal(audit.action, 'STUDENT_CREATE');
    assert.equal(audit.target_type, 'STUDENT');
    assert.equal(audit.target_id, baru);
    assert.equal(audit.actor_user_id, AKTOR);
    assert.equal(audit.organization_id, ORG);
    assert.equal(audit.unit_id, UNIT);
    // Data pribadi anak tidak boleh ikut ke jejak audit.
    assert.equal(audit.ip_address, null);

    const diff = JSON.parse(audit.diff_json);
    assert.equal(diff.registration_no, '1234/2024');
    assert.equal(diff.unit_id, UNIT);
    assert.deepEqual(Object.keys(diff).sort(), ['registration_no', 'unit_id']);
    const teks = JSON.stringify(diff);
    for (const terlarang of ['full_name', 'birth_date', 'notes', 'nickname', 'Ahmad Fauzi']) {
      assert.equal(teks.includes(terlarang), false, `diff_json tidak boleh memuat ${terlarang}`);
    }
  });

  it('id sama + organisasi sama -> created:false, TANPA menimpa dan TANPA audit baru', async () => {
    const baru = uuid(51);
    await buat(baru, { registration_no: 'NIS-1' });
    const auditSemula = jumlahAudit();

    const ulang = await buat(baru, { full_name: 'Nama Lain', registration_no: 'NIS-9' });

    assert.equal(ulang.created, false);
    assert.equal(ulang.student.registration_no, 'NIS-1');
    assert.equal(nomorTersimpan(baru), 'NIS-1', 'baris lama tidak boleh ditimpa');
    assert.equal(
      db.prepare('SELECT full_name FROM students WHERE id = ?').bind(baru).first().full_name,
      'Ahmad Fauzi'
    );
    assert.equal(jumlahAudit(), auditSemula);
  });

  it('id sama di organisasi LAIN -> 409 tanpa membocorkan data tenant lain', async () => {
    // Organisasi kedua beserta unitnya.
    db.prepare(
      `INSERT INTO organizations (id, code, name, created_by_user_id)
       VALUES ('org_b', 'ORG_B', 'Organisasi B', ?)`
    ).bind(AKTOR).run();
    db.prepare(
      `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
       VALUES ('unit_b', 'org_b', 'TPQ-09', 'Unit B', 'TPQ', 1)`
    ).run();

    const bersama = uuid(52);
    db.prepare(
      `INSERT INTO students (id, organization_id, unit_id, registration_no, full_name, status)
       VALUES (?, 'org_b', 'unit_b', 'RAHASIA-B', 'Santri Tenant B', 'ACTIVE')`
    ).bind(bersama).run();

    await assert.rejects(
      () => buat(bersama),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.message.includes('RAHASIA-B'), false);
        assert.equal(err.message.includes('Santri Tenant B'), false);
        return true;
      }
    );

    assert.equal(jumlahAudit(), 0);
  });

  /* ============================================== penjaga konteks (S2) */

  it('payload memuat organization_id -> 400 dan tidak ada baris dibuat', async () => {
    await assert.rejects(
      () => buat(uuid(60), { organization_id: 'org_b' }),
      (err) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM students').first().n,
      0
    );
  });

  it('payload memuat unit_id -> 400 dan tidak ada baris dibuat', async () => {
    await assert.rejects(
      () => buat(uuid(61), { unit_id: 'unit_b' }),
      (err) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').first().n, 0);
  });

  it('actorUserId kosong -> galat, tidak ada baris santri maupun audit', async () => {
    for (const aktor of [undefined, null, '', '   ']) {
      await assert.rejects(
        () =>
          service.createStudent({
            organizationId: ORG,
            unitId: UNIT,
            actorUserId: aktor,
            student: santriBaru(uuid(62))
          }),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        }
      );
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').first().n, 0);
    assert.equal(jumlahAudit(), 0);
  });

  it('unit milik organisasi lain -> ditolak, tidak ada baris dibuat (S2c)', async () => {
    db.prepare(
      `INSERT INTO organizations (id, code, name, created_by_user_id)
       VALUES ('org_b', 'ORG_B', 'Organisasi B', ?)`
    ).bind(AKTOR).run();
    db.prepare(
      `INSERT INTO organization_units (id, organization_id, code, name, institution_type, is_active)
       VALUES ('unit_b', 'org_b', 'TPQ-09', 'Unit B', 'TPQ', 1)`
    ).run();

    await assert.rejects(
      () =>
        service.createStudent({
          organizationId: ORG,
          unitId: 'unit_b',
          actorUserId: AKTOR,
          student: santriBaru(uuid(63))
        }),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').first().n, 0);
    assert.equal(jumlahAudit(), 0);
  });

  it('unitId tidak ada di organization_units -> 404, bukan nomor "undefined"', async () => {
    await assert.rejects(
      () =>
        service.createStudent({
          organizationId: ORG,
          unitId: 'unit_hantu',
          actorUserId: AKTOR,
          student: santriBaru(uuid(64))
        }),
      (err) => {
        assert.equal(err.status, 404);
        return true;
      }
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').first().n, 0);
  });

  it('id bukan UUID v4 -> 400 dan tidak ada baris dibuat', async () => {
    for (const id of ['stu_1', '00000000-0000-1000-8000-000000000000', 'abc', '']) {
      await assert.rejects(
        () => buat(id),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        }
      );
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').first().n, 0);
  });
});
