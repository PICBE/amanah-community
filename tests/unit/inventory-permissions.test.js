/* Uji matriks izin inventaris DARI SEED MIGRASI, bukan dari salinan aturan.
 *
 * Panel inventaris merender tombol «Selesaikan» hanya bila pengguna memegang
 * `inventory:stocktake:approve`. Kalau migrasi 0036 berubah dan uji ini tidak,
 * tombolnya bisa hilang untuk semua orang (atau muncul untuk BENDAHARA) tanpa
 * satu pun tes gagal — karena itu di sini yang dibaca adalah isi database
 * setelah migrasi dijalankan, bukan daftar peran yang ditulis ulang di tes.
 *
 * Sengaja TIDAK menyebut id peran (`role_unit_owner` dsb.): 0036 memetakan
 * lewat `roles.code`, dan id bisa berubah tanpa mengubah kontrak.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';

const APPROVE = 'inventory:stocktake:approve';
const STOCKTAKE = 'inventory:stocktake';

let db;

/** Apakah peran `roleCode` memegang izin `permissionCode`? Dibaca dari database. */
function punya(roleCode, permissionCode) {
  const row = db.prepare(`
    SELECT COUNT(*) AS jml
    FROM role_permissions rp
    JOIN roles r ON r.id = rp.role_id
    JOIN permissions p ON p.id = rp.permission_id
    WHERE r.code = ? AND p.code = ?
  `).bind(roleCode, permissionCode).first();
  return Number(row && row.jml ? row.jml : 0) > 0;
}

/** Semua kode peran yang memegang satu izin, diurutkan supaya pesan galat stabil. */
function pemegang(permissionCode) {
  const hasil = db.prepare(`
    SELECT r.code AS code
    FROM role_permissions rp
    JOIN roles r ON r.id = rp.role_id
    JOIN permissions p ON p.id = rp.permission_id
    WHERE p.code = ?
    ORDER BY r.code
  `).bind(permissionCode).all();
  return hasil.results.map((r) => r.code);
}

describe('Izin inventaris — matriks dari seed migrasi', () => {
  before(() => {
    db = createTestDatabase();
  });

  it('izin inventory:stocktake:approve benar-benar ada di seed', () => {
    const row = db.prepare('SELECT code, module FROM permissions WHERE code = ?')
      .bind(APPROVE).first();
    assert.ok(row, `izin ${APPROVE} harus disemai (migrasi 0021)`);
    assert.equal(row.code, APPROVE);
    assert.equal(row.module, 'inventory');
  });

  it('OWNER memegang inventory:stocktake:approve', () => {
    assert.equal(punya('OWNER', APPROVE), true, 'OWNER adalah penyetuju sah opname');
  });

  it('KETUA memegang inventory:stocktake:approve', () => {
    assert.equal(punya('KETUA', APPROVE), true, 'KETUA adalah penyetuju sah opname');
  });

  it('BENDAHARA TIDAK memegang inventory:stocktake:approve', () => {
    assert.equal(punya('BENDAHARA', APPROVE), false,
      'yang menghitung fisik tidak boleh mengesahkan angkanya sendiri (pemisahan tugas)');
  });

  it('BENDAHARA tetap memegang inventory:stocktake (boleh menghitung)', () => {
    assert.equal(punya('BENDAHARA', STOCKTAKE), true,
      'tanpa ini BENDAHARA tidak bisa menjalankan opname sama sekali');
  });

  it('daftar pemegang inventory:stocktake:approve persis OWNER dan KETUA', () => {
    assert.deepEqual(pemegang(APPROVE), ['KETUA', 'OWNER']);
  });

  it('setiap izin inventaris punya setidaknya satu peran pemegang', () => {
    const izin = db.prepare("SELECT code FROM permissions WHERE module = 'inventory' ORDER BY code").all();
    assert.ok(izin.results.length >= 4, 'modul inventory harus punya beberapa izin');
    for (const { code } of izin.results) {
      assert.ok(pemegang(code).length > 0, `izin ${code} tidak dipegang peran mana pun`);
    }
  });
});
