/* Uji modul panel Inventaris TANPA basis data dan TANPA jsdom.
 *
 * `public/src/inventory-ui.js` adalah skrip klasik tanpa build: ia mencari
 * `window` lalu menempelkan `AmanahInventory` di sana. Jadi berkas ini dibaca,
 * dijalankan di dalam `vm`, dan diuji lewat `__internals` — tidak ada DOM nyata
 * yang dibutuhkan, hanya `document` tiruan yang menjawab `getElementById`.
 *
 * Yang dijaga di sini adalah bagian yang paling mudah rusak diam-diam:
 *   1. bentuk permintaan (`unit_id` di query, `unitId` di body),
 *   2. aturan alasan selisih (harus sama persis dengan server),
 *   3. kontrak nama izin,
 *   4. method/path/body dua aksi tulis yang paling berbahaya.
 */
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SUMBER = readFileSync(join(__dirname, '..', '..', 'public', 'src', 'inventory-ui.js'), 'utf8');

/**
 * Salin objek ke realm tes (host).
 *
 * Objek yang dibuat di dalam `vm` membawa `Object.prototype` milik konteks itu,
 * sehingga `assert.deepStrictEqual` menolaknya walaupun isinya sama persis
 * (`{ a: 1 }` vs `{ a: 1 }`). Menyalin satu tingkat membuat perbandingan
 * memeriksa NILAI, bukan asal-usul prototipe — tanpa melonggarkan satu pun
 * harapan di bawah.
 */
const polos = (nilai) => (nilai && typeof nilai === 'object' ? { ...nilai } : nilai);

/** `document` tiruan minimal: hanya `getElementById` dan `documentElement.lang`. */
function dokumenTiruan(elemen) {
  return {
    documentElement: { lang: 'id' },
    getElementById: (id) => (id in elemen ? elemen[id] : null)
  };
}

/**
 * Muat modul di dalam konteks `vm` tersendiri.
 * `deps` disuntikkan lewat `init()` supaya tidak ada jaringan sungguhan.
 */
function muatModul({ elemen = {}, apiRequest, can = () => false } = {}) {
  const sandbox = { console, document: dokumenTiruan(elemen) };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SUMBER, sandbox, { filename: 'inventory-ui.js' });

  const modul = sandbox.AmanahInventory;
  assert.ok(modul, 'modul harus menempelkan AmanahInventory ke window');
  assert.ok(modul.__internals, 'modul harus mengekspos __internals untuk uji');

  const status = [];
  modul.init({
    apiRequest,
    t: (key) => key,
    can,
    escapeHtml: (s) => (s == null ? '' : String(s)),
    escapeAttr: (s) => (s == null ? '' : String(s)),
    setPanelStatus: (el, pesan, jenis) => status.push({ pesan, jenis })
  });

  return { modul, internals: modul.__internals, status };
}

/** `apiRequest` palsu yang mencatat panggilan dan menjawab per path. */
function apiPalsu() {
  const panggilan = [];
  const fn = async (path, method = 'GET', body) => {
    panggilan.push({ path, method, body });
    if (String(path).endsWith('/lines')) {
      return { id: 'st_1', status: 'DRAFT', lines: [{ itemName: 'Kursi', difference: 2 }] };
    }
    if (String(path).endsWith('/complete')) {
      return { id: 'st_1', status: 'COMPLETED', lines: [] };
    }
    if (String(path).startsWith('/inventory/stocktakes')) return { stocktakes: [] };
    return { items: [] };
  };
  return { fn, panggilan };
}

/* ----------------------------------------------------------- query/body */

describe('Inventaris — bentuk permintaan', () => {
  let internals;

  before(() => {
    ({ internals } = muatModul({ apiRequest: async () => ({}) }));
  });

  it('buildListQuery memakai unit_id (snake_case) di query GET', () => {
    assert.equal(internals.buildListQuery({ unitId: 'unt_01' }), '?unit_id=unt_01');
  });

  it('buildListQuery menambahkan filter lain tanpa mengubah nama unit', () => {
    const q = internals.buildListQuery({
      unitId: 'unt_01',
      kind: 'WAKAF',
      search: '  kursi ',
      lowStockOnly: true,
      includeInactive: true
    });
    assert.equal(q, '?unit_id=unt_01&kind=WAKAF&low_stock=1&include_inactive=1&q=kursi');
  });

  it('buildListQuery mengembalikan string kosong bila tidak ada filter', () => {
    assert.equal(internals.buildListQuery({}), '');
    assert.equal(internals.buildListQuery(), '');
  });

  it('withUnit menaruh unitId di BODY, bukan di query', () => {
    const body = internals.withUnit('unt_01', { itemId: 'it_1' });
    assert.deepEqual(polos(body), { itemId: 'it_1', unitId: 'unt_01' });
    // Jalur tulis tidak pernah membawa unit di URL: hanya jalur baca yang memakainya.
    assert.equal(internals.endpoints.createItem(), '/inventory/items');
    assert.ok(!internals.endpoints.createItem().includes('unit'), 'unit tidak boleh di path tulis');
  });

  it('withUnit tidak menambah unitId bila unit kosong', () => {
    assert.deepEqual(polos(internals.withUnit(null, { a: 1 })), { a: 1 });
  });

  it('buildItemPayload mengirim unitId pada body POST/PUT barang', () => {
    const payload = internals.buildItemPayload('unt_01', {
      name: '  Kursi lipat  ',
      kind: 'ASET',
      sku: '  KRS-01 ',
      category: '',
      uom: '',
      minStock: '3.9',
      isRestricted: true
    });

    assert.equal(payload.unitId, 'unt_01');
    assert.equal(payload.name, 'Kursi lipat');
    assert.equal(payload.kind, 'ASET');
    assert.equal(payload.sku, 'KRS-01');
    assert.equal(payload.category, null);
    assert.equal(payload.uom, 'pcs');
    assert.equal(payload.minStock, 3);
    assert.equal(payload.isRestricted, true);
    assert.equal(payload.isActive, undefined, 'isActive hanya dikirim saat edit');
  });

  it('buildItemPayload menjatuhkan jenis tak dikenal ke WAKAF', () => {
    const payload = internals.buildItemPayload('unt_01', { name: 'X', kind: 'NGARANG' });
    assert.equal(payload.kind, 'WAKAF');
  });

  it('path POST/PUT barang terpisah: daftar tanpa id, ubah dengan id', () => {
    assert.equal(internals.endpoints.createItem(), '/inventory/items');
    assert.equal(internals.endpoints.updateItem('it 1'), '/inventory/items/it%201');
  });
});

/* ------------------------------------------------------------- izin     */

describe('Inventaris — kontrak nama izin', () => {
  it('PERMISSIONS berisi empat kunci dengan nama izin persis', () => {
    const { internals } = muatModul({ apiRequest: async () => ({}) });
    assert.deepEqual({ ...internals.PERMISSIONS }, {
      view: 'inventory:view',
      manage: 'inventory:manage',
      stocktake: 'inventory:stocktake',
      approve: 'inventory:stocktake:approve'
    });
    assert.equal(Object.keys(internals.PERMISSIONS).length, 4);
  });
});

/* -------------------------------------------------------- alasan selisih */

describe('Inventaris — validateLineReason', () => {
  let internals;

  before(() => {
    ({ internals } = muatModul({ apiRequest: async () => ({}) }));
  });

  it('menolak kuantitas tidak valid dengan INVALID_QUANTITY', () => {
    for (const fisik of [-1, 1.5, NaN, 'bukan angka', undefined]) {
      const hasil = internals.validateLineReason({ recordedQty: 10, physicalQty: fisik, reason: 'rusak' });
      assert.equal(hasil.ok, false, `fisik=${String(fisik)} harus ditolak`);
      assert.equal(hasil.code, 'INVALID_QUANTITY', `fisik=${String(fisik)}`);
    }
  });

  it('mewajibkan alasan saat selisih bukan nol', () => {
    const hasil = internals.validateLineReason({ recordedQty: 10, physicalQty: 7, reason: '' });
    assert.equal(hasil.ok, false);
    assert.equal(hasil.code, 'REASON_REQUIRED');
    assert.equal(hasil.difference, -3);
  });

  it('menolak alasan yang setelah trim kurang dari 3 karakter', () => {
    for (const alasan of ['ab', '  ab  ', ' a ', '   ']) {
      const hasil = internals.validateLineReason({ recordedQty: 10, physicalQty: 11, reason: alasan });
      assert.equal(hasil.ok, false, `alasan=${JSON.stringify(alasan)} harus ditolak`);
      assert.equal(hasil.code, 'REASON_REQUIRED');
    }
  });

  it('meloloskan alasan 3 karakter setelah trim dan mengembalikan versi ter-trim', () => {
    const hasil = internals.validateLineReason({ recordedQty: 10, physicalQty: 11, reason: '  abc  ' });
    assert.equal(hasil.ok, true);
    assert.equal(hasil.difference, 1);
    assert.equal(hasil.reason, 'abc');
  });

  it('meloloskan selisih nol tanpa alasan sama sekali', () => {
    for (const alasan of ['', '   ', undefined, null]) {
      const hasil = internals.validateLineReason({ recordedQty: 10, physicalQty: 10, reason: alasan });
      assert.equal(hasil.ok, true, `alasan=${String(alasan)}`);
      assert.equal(hasil.difference, 0);
      assert.equal(hasil.reason, null);
    }
  });

  it('selisih nol tidak memakai stok tercatat yang tidak valid sebagai alasan penolakan', () => {
    const hasil = internals.validateLineReason({ recordedQty: undefined, physicalQty: 0, reason: '' });
    assert.equal(hasil.ok, true);
    assert.equal(hasil.difference, 0);
  });
});

/* ------------------------------------------------------------ aksi tulis */

describe('Inventaris — submitLine lewat apiRequest palsu', () => {
  let konteks;

  beforeEach(() => {
    konteks = {
      elemen: {
        'inventory-line-item': { value: 'it_1' },
        'inventory-line-qty': { value: '12' },
        'inventory-line-reason': { value: '  rusak  ' }
      }
    };
  });

  it('POST ke /lines dengan body unitId dan alasan ter-trim', async () => {
    const api = apiPalsu();
    const { internals } = muatModul({ elemen: konteks.elemen, apiRequest: api.fn });
    internals.state.unitId = 'unt_01';
    internals.state.items = [{ id: 'it_1', stockQty: 10 }];
    internals.state.openStocktake = { id: 'st_1', status: 'DRAFT', lines: [] };

    await internals.submitLine();

    const tulis = api.panggilan.find((p) => p.path.endsWith('/lines'));
    assert.ok(tulis, 'harus ada satu panggilan ke /lines');
    assert.equal(tulis.method, 'POST');
    assert.equal(tulis.path, '/inventory/stocktakes/st_1/lines');
    assert.deepEqual(polos(tulis.body), {
      itemId: 'it_1',
      physicalQty: 12,
      reason: 'rusak',
      unitId: 'unt_01'
    });
  });

  it('tidak memanggil jaringan saat alasan kurang dari 3 karakter', async () => {
    const api = apiPalsu();
    const elemen = { ...konteks.elemen, 'inventory-line-reason': { value: ' ab ' } };
    const { internals, status } = muatModul({ elemen, apiRequest: api.fn });
    internals.state.unitId = 'unt_01';
    internals.state.items = [{ id: 'it_1', stockQty: 10 }];
    internals.state.openStocktake = { id: 'st_1', status: 'DRAFT', lines: [] };

    await internals.submitLine();

    assert.equal(api.panggilan.filter((p) => p.path.endsWith('/lines')).length, 0);
    assert.ok(status.some((s) => s.jenis === 'error'), 'harus ada pesan galat ke pengguna');
  });

  it('selisih nol tersimpan tanpa alasan', async () => {
    const api = apiPalsu();
    const elemen = {
      ...konteks.elemen,
      'inventory-line-qty': { value: '10' },
      'inventory-line-reason': { value: '' }
    };
    const { internals } = muatModul({ elemen, apiRequest: api.fn });
    internals.state.unitId = 'unt_01';
    internals.state.items = [{ id: 'it_1', stockQty: 10 }];
    internals.state.openStocktake = { id: 'st_1', status: 'DRAFT', lines: [] };

    await internals.submitLine();

    const tulis = api.panggilan.find((p) => p.path.endsWith('/lines'));
    assert.ok(tulis);
    assert.equal(tulis.body.reason, null);
    assert.equal(tulis.body.physicalQty, 10);
  });
});

describe('Inventaris — completeStocktake lewat apiRequest palsu', () => {
  it('POST ke /complete dengan body unitId', async () => {
    const api = apiPalsu();
    const { internals } = muatModul({ apiRequest: api.fn });
    internals.state.unitId = 'unt_01';
    internals.state.openStocktake = { id: 'st_1', status: 'DRAFT', lines: [{ difference: 0 }] };

    await internals.completeStocktake('st_1');

    const tulis = api.panggilan.find((p) => p.path.endsWith('/complete'));
    assert.ok(tulis, 'harus ada satu panggilan ke /complete');
    assert.equal(tulis.method, 'POST');
    assert.equal(tulis.path, '/inventory/stocktakes/st_1/complete');
    assert.deepEqual(polos(tulis.body), { unitId: 'unt_01' });
  });

  it('tidak memanggil jaringan tanpa id opname', async () => {
    const api = apiPalsu();
    const { internals } = muatModul({ apiRequest: api.fn });
    internals.state.unitId = 'unt_01';

    await internals.completeStocktake(null);
    await internals.completeStocktake('');

    assert.equal(api.panggilan.length, 0);
  });

  it('id opname di-encode di path', async () => {
    const api = apiPalsu();
    const { internals } = muatModul({ apiRequest: api.fn });
    internals.state.unitId = 'unt_01';

    await internals.completeStocktake('st 1/aneh');

    assert.equal(api.panggilan[0].path, '/inventory/stocktakes/st%201%2Faneh/complete');
  });
});
