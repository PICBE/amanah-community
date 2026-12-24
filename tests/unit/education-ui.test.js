/* Uji modul panel Pendidikan tanpa basis data dan tanpa jsdom.
 *
 * `public/src/education-ui.js` dan `inventory-ui.js` adalah skrip klasik tanpa
 * build: keduanya mencari `window` lalu menempelkan globalnya di sana. Jadi
 * berkas ini dibaca, dijalankan di dalam `vm`, dan diuji lewat `__internals`.
 *
 * Prinsip tiruan (G1/G2):
 *   - Tiruan HANYA mengimplementasikan API DOM yang benar-benar dipakai, hasil
 *     grep atas kedua berkas sumber (lihat daftar API dalam laporan putaran).
 *   - Setiap properti/metode yang TIDAK diimplementasikan MELEMPAR galat dengan
 *     pesan jelas lewat Proxy, bukan mengembalikan `undefined` diam-diam.
 *   - `getElementById` sendiri generik: id adalah DATA, bukan API. Elemen dibuat
 *     atas permintaan dan disimpan di registri, sehingga uji dapat memeriksa
 *     elemen yang sama yang dipegang kode produksi.
 *
 * Spy dipasang DI DALAM sandbox (K1): pembungkus manual dengan penghitung,
 * bukan `mock.method` pada objek Node di luar sandbox. Setiap asersi spy punya
 * kontrol negatif (K2).
 *
 * Tidak ada `assert.ok(true` di berkas ini (K3).
 *
 * ---------------------------------------------------------------- CAKUPAN
 * CAKUPAN TIRUAN DOM (C1) — batas ini ditulis supaya orang lain dapat
 * memeriksanya tanpa membaca seluruh berkas.
 *
 * DIMODELKAN:
 *   - getElementById: generik, membuat elemen atas permintaan (id adalah DATA).
 *   - innerHTML: disimpan sebagai STRING. Setiap penugasan string biasa
 *     menyimpan teks apa adanya; penugasan '' mengosongkan `children`.
 *   - querySelectorAll: HANYA selektor kelas ('.x'), dan hanya mem-parse tag
 *     <button ...> dari string `innerHTML` (atribut class dan data-unit).
 *   - appendChild: menambah node ke `children`, seperti DOM nyata.
 *   - classList, setAttribute/getAttribute/removeAttribute, dataset, style,
 *     addEventListener/removeEventListener, focus, closest, remove,
 *     scrollIntoView, createElement untuk h3/h4/div/p.
 *   - Properti atau metode di luar daftar itu MELEMPAR galat lewat Proxy,
 *     bukan mengembalikan undefined diam-diam.
 *
 * TIDAK DIMODELKAN (keputusan pemilik, putaran 39 — Opsi C):
 *   - innerHTML -> children. Splitter HTML adalah kode paling rawan di
 *     seluruh tiruan; bug splitter akan tampak PERSIS seperti bug gating.
 *     Konsekuensi: `buildSections()` tetap terlihat benar karena ia memakai
 *     appendChild, sedangkan markup kartu unit TIDAK menjadi node anak.
 *   - getElementById TIDAK PERNAH mengembalikan null, jadi tiruan ini TIDAK
 *     dapat menemukan bug null-guard (mis. renderBell() menulis
 *     bellCount.textContent tanpa guard di app.js:1021).
 *   - querySelector (tunggal) selalu null; hanya selektor kelas yang dikenali.
 *   - Atribut selain class/data-unit tidak diparse dari string HTML.
 *   - Peristiwa nyata (event bubbling, default action, fokus, scroll).
 * ----------------------------------------------------------------
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const baca = (...bagian) =>
  readFileSync(join(__dirname, '..', '..', 'public', ...bagian), 'utf8');

const SUMBER_EDU = baca('src', 'education-ui.js');
const SUMBER_APP = baca('src', 'app.js');
const SUMBER_INV = baca('src', 'inventory-ui.js');

/* ------------------------------------------------------------------ tiruan DOM */

/** API elemen yang benar-benar dipakai kedua modul. Selain ini, Proxy melempar. */
const API_ELEMEN = new Set([
  'id', 'className', 'textContent', 'innerHTML', 'disabled', 'value', 'checked',
  'dataset', 'style', 'children', 'options', 'classList', 'setAttribute',
  'removeAttribute', 'getAttribute', 'appendChild', 'addEventListener',
  'removeEventListener', 'querySelector', 'querySelectorAll', 'scrollIntoView',
  'focus', 'closest', 'remove'
]);

function buatElemen(id) {
  const simpanan = {
    id: id || '',
    className: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    value: '',
    checked: false,
    dataset: {},
    style: {},
    children: [],
    options: [],
    _atribut: new Map(),
    _pendengar: new Map(),
    _kelas: []
  };

  const implikasi = {
    /* `innerHTML = ''` di DOM nyata mengosongkan anak. Tiruan harus begitu,
       atau buildSections() kedua akan tampak menumpuk node. */
    get innerHTML() { return simpanan.innerHTML; },
    set innerHTML(nilai) {
      simpanan.innerHTML = String(nilai);
      if (String(nilai) === '') simpanan.children.length = 0;
    },
    classList: {
      add(...c) {
        for (const k of c) if (!simpanan._kelas.includes(k)) simpanan._kelas.push(k);
      },
      remove(...c) {
        simpanan._kelas = simpanan._kelas.filter((k) => !c.includes(k));
      },
      toggle(k, paksa) {
        const ada = simpanan._kelas.includes(k);
        const harusAda = paksa === undefined ? !ada : Boolean(paksa);
        if (harusAda && !ada) simpanan._kelas.push(k);
        if (!harusAda && ada) simpanan._kelas = simpanan._kelas.filter((x) => x !== k);
        return harusAda;
      },
      contains(k) { return simpanan._kelas.includes(k); }
    },
    setAttribute(nama, nilai) { simpanan._atribut.set(nama, String(nilai)); },
    getAttribute(nama) {
      return simpanan._atribut.has(nama) ? simpanan._atribut.get(nama) : null;
    },
    removeAttribute(nama) { simpanan._atribut.delete(nama); },
    appendChild(anak) { simpanan.children.push(anak); return anak; },
    addEventListener(jenis, fn) {
      if (!simpanan._pendengar.has(jenis)) simpanan._pendengar.set(jenis, []);
      simpanan._pendengar.get(jenis).push(fn);
    },
    removeEventListener() {},
    querySelector() { return null; },
    /* Hanya selektor kelas ('.x') yang diimplementasikan, dan hanya terhadap
       tombol yang benar-benar ada di `innerHTML`. Tanpa ini, kartu unit yang
       dirender app.js lewat innerHTML tidak pernah menghasilkan node, sehingga
       `querySelectorAll('.unit-education-btn')` selalu kosong dan UJI-1 tidak
       dapat merekam apa pun. Elemen hasil parse di-cache supaya pendengar yang
       dipasang tetap menempel pada objek yang sama. */
    querySelectorAll(selektor) {
      if (typeof selektor !== 'string' || selektor[0] !== '.') return [];
      const kelasDicari = selektor.slice(1);
      if (simpanan._sumberParse !== simpanan.innerHTML) {
        simpanan._sumberParse = simpanan.innerHTML;
        simpanan._nodeParse = [];
        const polaTombol = /<button\b([^>]*)>/g;
        let cocok;
        while ((cocok = polaTombol.exec(String(simpanan.innerHTML))) !== null) {
          const kelasTag = /class="([^"]*)"/.exec(cocok[1]);
          const dataUnit = /data-unit="([^"]*)"/.exec(cocok[1]);
          const node = buatElemen('');
          node.className = kelasTag ? kelasTag[1] : '';
          node.dataset = { unit: dataUnit ? dataUnit[1] : undefined };
          simpanan._nodeParse.push(node);
        }
      }
      return simpanan._nodeParse.filter((n) => n.className.split(/\s+/).includes(kelasDicari));
    },
    scrollIntoView() {},
    focus() {},
    closest() { return null; },
    remove() {}
  };

  return new Proxy(simpanan, {
    get(target, prop) {
      if (typeof prop === 'symbol') return target[prop];
      if (prop in implikasi) return implikasi[prop];
      if (API_ELEMEN.has(prop)) return target[prop];
      throw new Error(`mock DOM: elemen.${String(prop)} belum diimplementasikan`);
    },
    set(target, prop, nilai) {
      if (typeof prop === 'symbol') { target[prop] = nilai; return true; }
      /* `innerHTML = ''` di DOM nyata mengosongkan anak. Tiruan harus begitu,
         atau buildSections() kedua akan tampak menumpuk node. */
      if (prop === 'innerHTML') {
        target.innerHTML = String(nilai);
        if (String(nilai) === '') target.children.length = 0;
        return true;
      }
      if (API_ELEMEN.has(prop) || prop in target) { target[prop] = nilai; return true; }
      throw new Error(`mock DOM: menulis elemen.${String(prop)} belum diimplementasikan`);
    },
    has(target, prop) {
      if (typeof prop === 'symbol') return prop in target;
      return prop in target || prop in implikasi || API_ELEMEN.has(prop);
    }
  });
}

/** Dokumen tiruan dengan registri id. Elemen dibuat malas dan disimpan. */
function buatDokumen() {
  const registri = new Map();

  const dokumen = {
    documentElement: { lang: 'id' },
    body: buatElemen('body'),
    title: '',
    getElementById(id) {
      const kunci = String(id);
      if (!registri.has(kunci)) registri.set(kunci, buatElemen(kunci));
      return registri.get(kunci);
    },
    createElement(tag) {
      if (tag !== 'h4' && tag !== 'div' && tag !== 'p') {
        throw new Error(`mock DOM: createElement("${tag}") belum diimplementasikan`);
      }
      return buatElemen('');
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };

  return { dokumen, registri };
}

/* ------------------------------------------------------------------ pemuat sandbox */

function buatSandbox() {
  const { dokumen, registri } = buatDokumen();
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.document = dokumen;
  sandbox.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  };
  sandbox.sessionStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  };
  sandbox.navigator = { language: 'id', languages: ['id'], onLine: true };
  sandbox.location = { hash: '', pathname: '/', origin: 'http://localhost', search: '' };
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  sandbox.setTimeout = setTimeout;
  sandbox.clearTimeout = clearTimeout;
  /* Stub bawaan MENOLAK semua path: uji yang membutuhkan jaringan harus
     memasang fixture sendiri lewat `sandbox.fetch`. Kalau tidak, sebuah
     permintaan tak terduga akan lolos diam-diam dengan `{}` dan uji menjadi
     hijau karena alasan yang salah. */
  sandbox.fetch = async (url) => {
    throw new Error(`fetch tiruan: tidak ada fixture untuk ${String(url)}`);
  };
  sandbox.Intl = Intl;
  sandbox.Date = Date;
  sandbox.Math = Math;
  sandbox.JSON = JSON;
  vm.createContext(sandbox);
  return { sandbox, registri };
}

/** Muat satu skrip klasik ke dalam sandbox. */
function jalankan(sandbox, sumber, nama) {
  vm.runInContext(sumber, sandbox, { filename: nama });
}

/** Muat education-ui.js dan init() dengan dependensi uji. */
function muatEdu({ apiRequest = async () => ({}), can = () => false, inisialisasi = true } = {}) {
  const { sandbox } = buatSandbox();
  jalankan(sandbox, SUMBER_EDU, 'education-ui.js');
  const modul = sandbox.AmanahEducation;
  assert.ok(modul, 'AmanahEducation harus ditempelkan ke window');
  assert.ok(modul.__internals, '__internals harus diekspor');

  const status = [];
  if (inisialisasi) {
    modul.init({
      apiRequest,
      t: (kunci) => kunci,
      can,
      escapeHtml: (s) => (s == null ? '' : String(s)),
      escapeAttr: (s) => (s == null ? '' : String(s)),
      setPanelStatus: (el, pesan, jenis) => {
        status.push({ pesan, jenis });
        if (el) el.textContent = pesan;
      },
      getUnits: () => []
    });
  }
  return { sandbox, modul, internals: modul.__internals, status };
}

/* ------------------------------------------------------------------ closeUnitPanels (spy di dalam sandbox) */

/** Hitungan pemanggilan close() inventaris dan closeFinancePanel(), disimpan di dalam sandbox sebagai pembungkus manual (K1). */
function siapkanApp({ denganModulNyata = true } = {}) {
  const { sandbox } = buatSandbox();
  const hitung = { inventaris: 0, education: 0, finance: 0, members: 0 };

  if (denganModulNyata) {
    jalankan(sandbox, SUMBER_INV, 'inventory-ui.js');
    assert.ok(sandbox.AmanahInventory, 'AmanahInventory harus tersedia');
    const asliInv = sandbox.AmanahInventory.close;
    sandbox.AmanahInventory.close = function (...arg) {
      hitung.inventaris += 1;
      return asliInv.apply(this, arg);
    };
  }

  jalankan(sandbox, SUMBER_APP, 'app.js');
  assert.equal(
    typeof sandbox.closeUnitPanels,
    'function',
    'closeUnitPanels harus ada di app.js'
  );

  /* Modul pendidikan asli, dibungkus penghitung. Dipasang SETELAH app.js
     karena app.js menyimpan referensi panel saat dimuat. */
  jalankan(sandbox, SUMBER_EDU, 'education-ui.js');
  const asliEdu = sandbox.AmanahEducation.close;
  sandbox.AmanahEducation.close = function (...arg) {
    hitung.education += 1;
    return asliEdu.apply(this, arg);
  };

  if (typeof sandbox.closeFinancePanel === 'function') {
    const asliFin = sandbox.closeFinancePanel;
    sandbox.closeFinancePanel = function (...arg) {
      hitung.finance += 1;
      return asliFin.apply(this, arg);
    };
  }
  if (typeof sandbox.closeMembersPanel === 'function') {
    const asliMem = sandbox.closeMembersPanel;
    sandbox.closeMembersPanel = function (...arg) {
      hitung.members += 1;
      return asliMem.apply(this, arg);
    };
  }

  return { sandbox, hitung };
}

/* ------------------------------------------------- PARSER MARKUP KARTU (P2)
 *
 * Kenapa parser ini ada: `renderView()` menulis kartu unit lewat
 * `innerHTML`, dan tiruan (keputusan Opsi C) TIDAK mengubah string itu
 * menjadi node anak. Supaya asersi tombol dapat dibaca langsung dari
 * produksi, string hasil render di-parse dengan aturan yang SEMPIT dan
 * BERISIK: setiap penyimpangan melempar pesan galat yang berbeda, sehingga
 * kerusakan terbaca sebagai kerusakan parser, bukan sebagai lulus diam-diam.
 *
 * Yang diperiksa: hanya <button> di dalam region kartu, atribut yang
 * didukung (`class`, `data-unit`, `type`), dan `type` wajib "button".
 * Atribut lain ditolak, bukan diabaikan.
 */

/** Region markup kartu unit di renderView(): baris 812-827 (batas pemilik). */
const REGION_KARTU = { awal: 812, akhir: 827, penanda: '<div class="unit-card-actions">' };

/** Atribut tombol yang dikenal. Selain ini -> galat (mode c). */
const ATRIBUT_DIKENAL = new Set(['class', 'data-unit', 'type']);

/**
 * Ambil region kartu dari app.js, lalu pecah menjadi BLOK AKSI PER KARTU
 * (keputusan pemilik, putaran 41 — Opsi B).
 *
 * Satu blok = teks antara satu penanda pembuka region dan penutup
 * `<div class="unit-card-actions">`. Jumlah blok harus sama dengan jumlah
 * penanda: kalau tidak, ada tombol yang jatuh di luar penanda, dan itu
 * mode kegagalan (b) yang wajib berbunyi, bukan lolos.
 *
 * `slice` (opsional) menggantikan region asli. Dipakai HANYA oleh uji mode
 * kegagalan untuk menyusun masukan yang sah secara bentuk; masukan yang
 * dipakai membuktikan produksi selalu berasal dari `sumberApp`.
 */
function ambilRegionKartu(sumberApp, slice = null) {
  let teks;
  if (slice === null) {
    const baris = String(sumberApp).split('\n');
    if (baris.length < REGION_KARTU.akhir) {
      throw new Error(
        `parser kartu: region ${REGION_KARTU.awal}-${REGION_KARTU.akhir} tidak ditemukan (berkas hanya ${baris.length} baris)`
      );
    }
    teks = baris.slice(REGION_KARTU.awal - 1, REGION_KARTU.akhir).join('\n');
    const jumlahTombol = (teks.match(/<button\b/g) || []).length;
    const jumlahPenanda = (teks.match(/<div class="unit-card-actions">/g) || []).length;
    if (jumlahTombol === 0 || jumlahPenanda === 0) {
      throw new Error(
        `parser kartu: region ${REGION_KARTU.awal}-${REGION_KARTU.akhir} tidak ditemukan ` +
          `(tombol=${jumlahTombol}, penanda region=${jumlahPenanda})`
      );
    }
  } else {
    teks = String(slice);
  }

  const PENUTUP = '</div>';
  const blok = [];
  let sisa = teks;
  for (;;) {
    const awal = sisa.indexOf(REGION_KARTU.penanda);
    if (awal === -1) break;
    const penutup = sisa.indexOf(PENUTUP, awal);
    if (penutup === -1) {
      throw new Error(
        `parser kartu: blok aksi tidak ditutup setelah ${REGION_KARTU.penanda} (baris ${REGION_KARTU.awal}-${REGION_KARTU.akhir})`
      );
    }
    blok.push(sisa.slice(awal, penutup + PENUTUP.length));
    sisa = sisa.slice(penutup + PENUTUP.length);
  }

  /* Mode (b): tombol yang berada di luar semua blok penanda. Teks yang
     sudah "dikonsumsi" oleh blok dibuang, lalu sisa teks dicari tombolnya. */
  const diLuar = (sisa.match(/<button\b/g) || []).length;
  if (diLuar > 0) {
    throw new Error(
      `parser kartu: ${diLuar} tombol berada di luar region ${REGION_KARTU.penanda}`
    );
  }
  return blok;
}

/**
 * Parse tombol dari SATU region string.
 * Mengembalikan array { kelas: [...], dataUnit, type }.
 */
function parseTombol(region) {
  const hasil = [];
  const polaTombol = /<button\b([^>]*)>/g;
  let cocok;
  while ((cocok = polaTombol.exec(region)) !== null) {
    const mentah = cocok[1];
    const atribut = new Map();
    const polaAtribut = /([a-zA-Z-]+)="([^"]*)"/g;
    let atr;
    while ((atr = polaAtribut.exec(mentah)) !== null) {
      atribut.set(atr[1], atr[2]);
    }
    for (const nama of atribut.keys()) {
      if (!ATRIBUT_DIKENAL.has(nama)) {
        throw new Error(`parser kartu: atribut tidak didukung "${nama}"`);
      }
    }
    if (atribut.get('type') !== 'button') {
      throw new Error(
        `parser kartu: type bukan "button" (ditemukan "${atribut.get('type') ?? '(tidak ada)'}")`
      );
    }
    hasil.push({
      kelas: (atribut.get('class') || '').split(/\s+/).filter(Boolean),
      dataUnit: atribut.get('data-unit') ?? null,
      type: atribut.get('type')
    });
  }
  if (!hasil.length) {
    throw new Error('parser kartu: blok aksi tidak memuat satu tombol pun');
  }
  return hasil;
}

/**
 * Gabungkan blok per-kartu menjadi daftar tombol dengan penanda kartu.
 * Ini yang dibaca UJI-1: bukan `children` dari innerHTML, melainkan
 * REKAMAN tombol yang diparse dari teks produksi.
 */
function rekamTombolKartu(sumberApp = SUMBER_APP) {
  const blok = ambilRegionKartu(sumberApp);
  return blok.map((satu, i) => ({ indeks: i, tombol: parseTombol(satu) }));
}

/* --------------------------------------------------------- FIXTURE SERVER (F1/F2)
 *
 * LIMA pola path (M9), tidak lebih:
 *   1. /api/auth/me
 *   2. /api/units/:id      (DUA URL eksplisit: P dan Q)
 *   3. /api/user/notifications
 *   4. /api/user/organization-notifications
 *   5. /api/reports
 *
 * `/api/orgs` SENGAJA tidak dimock: loadProfile() menangkap galatnya sendiri
 * (app.js:720-724), jadi ia menjadi bukti M6 bahwa fetch tiruan benar-benar
 * melempar untuk path yang tidak punya fixture.
 */

const ORG_SAH = 'org-uji-1';
const UNIT_P = 'unit-pendidikan';
const UNIT_Q = 'unit-tanpa-izin';

/** Dua unit; SATU-SATUNYA beda adalah izin di `/api/units/:id` (F2). */
function unitP() {
  return {
    unit_id: UNIT_P,
    unit_name: 'Unit P',
    organization_id: ORG_SAH,
    organization_name: 'Organisasi Uji',
    membership_status: 'ACTIVE',
    role_code: 'ADMIN_UNIT'
  };
}

function unitQ() {
  return {
    unit_id: UNIT_Q,
    unit_name: 'Unit Q',
    organization_id: ORG_SAH,
    organization_name: 'Organisasi Uji',
    membership_status: 'ACTIVE',
    role_code: 'ADMIN_UNIT'
  };
}

/* --- KEDUA URL BERDAMPINGAN (F1). Tidak ada wildcard. --- */
const IZIN_P = ['student:view_all', 'class:view', 'member:view'];
const IZIN_Q = [];

/**
 * Pasang fixture lima pola path ke sandbox dan kembalikan pencatat panggilan.
 * `fetch` tiruan MELEMPAR untuk path tanpa fixture (M6).
 */
function pasangFixture(sandbox, opsi = {}) {
  const rekam = { url: [], units: {}, lain: [] };
  const {
    izinP = IZIN_P,
    izinQ = IZIN_Q,
    units = [unitP(), unitQ()],
    me = null
  } = opsi;

  const jawab = (data, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ success: status < 400, data })
  });

  sandbox.fetch = async (url, init = {}) => {
    const alamat = String(url);
    rekam.url.push(`${init.method || 'GET'} ${alamat}`);
    const jalur = alamat.replace(/^\/api/, '').split('?')[0];

    if (jalur === '/auth/me') {
      return jawab(me || {
        user: { id: 'user-uji', fullName: 'Pengguna Uji', email: 'uji@contoh.invalid' },
        units,
        memberProfile: null,
        canNotifyPlatform: false,
        canMaintainPlatform: false,
        isPlatformStaff: false,
        organizationPermissions: {}
      });
    }

    /* Pola 2: DUA URL EKSPLISIT (F1). Wildcard DILARANG. */
    if (jalur === `/units/${UNIT_P}`) {
      rekam.units[UNIT_P] = (rekam.units[UNIT_P] || 0) + 1;
      return jawab({ userAccess: { permissions: izinP } });
    }
    if (jalur === `/units/${UNIT_Q}`) {
      rekam.units[UNIT_Q] = (rekam.units[UNIT_Q] || 0) + 1;
      return jawab({ userAccess: { permissions: izinQ } });
    }

    if (jalur === '/user/notifications') {
      return jawab({ notifications: [], unreadCount: 0, preferences: { platformNotifications: true } });
    }
    if (jalur === '/user/organization-notifications') {
      return jawab({ notifications: [], unreadCount: 0 });
    }
    if (jalur === '/reports') {
      return jawab({ items: [] });
    }

    throw new Error(`fetch tiruan: tidak ada fixture untuk ${alamat}`);
  };

  return rekam;
}

/* ------------------------------------------------------------------ uji */

/* (iii-a)/(iii-b) */
describe('closeUnitPanels()', () => {
  it('except cocok: closeUnitPanels("inventory-panel") -> close inventaris = 0', () => {
    const { sandbox, hitung } = siapkanApp();
    sandbox.closeUnitPanels('inventory-panel');
    assert.equal(
      hitung.inventaris,
      0,
      'close() inventaris TIDAK boleh dipanggil saat except cocok'
    );
  });

  it('kontrol negatif: closeUnitPanels("education-panel") -> close inventaris = 1', () => {
    const { sandbox, hitung } = siapkanApp();
    sandbox.closeUnitPanels('education-panel');
    assert.equal(
      hitung.inventaris,
      1,
      'close() inventaris harus dipanggil 1 kali saat except tidak cocok'
    );
  });

  it('except cocok: closeUnitPanels("finance-panel") -> closeFinancePanel = 0', () => {
    const { sandbox, hitung } = siapkanApp();
    sandbox.closeUnitPanels('finance-panel');
    assert.equal(
      hitung.finance,
      0,
      'closeFinancePanel TIDAK boleh dipanggil saat except cocok'
    );
  });

  it('kontrol negatif: closeUnitPanels("education-panel") -> closeFinancePanel = 1', () => {
    const { sandbox, hitung } = siapkanApp();
    sandbox.closeUnitPanels('education-panel');
    assert.equal(
      hitung.finance,
      1,
      'closeFinancePanel harus dipanggil 1 kali saat except tidak cocok'
    );
  });

  it('(i) closeUnitPanels("education-panel") menyembunyikan panel inventaris (efek DOM nyata)', () => {
    const { sandbox } = siapkanApp();
    const panel = sandbox.document.getElementById('inventory-panel');
    panel.classList.remove('hidden');
    sandbox.closeUnitPanels('education-panel');
    assert.equal(
      panel.classList.contains('hidden'),
      true,
      'panel inventaris harus mendapat class hidden'
    );
  });

  it('(i) kontrol negatif: closeUnitPanels("inventory-panel") membiarkan panel inventaris terbuka', () => {
    const { sandbox } = siapkanApp();
    const panel = sandbox.document.getElementById('inventory-panel');
    panel.classList.remove('hidden');
    sandbox.closeUnitPanels('inventory-panel');
    assert.equal(
      panel.classList.contains('hidden'),
      false,
      'panel inventaris harus tetap terbuka'
    );
  });

  it('(iv) exceptPanelId yang tidak ada di DOM: tidak melempar, semua penutup berjalan', () => {
    const { sandbox, hitung } = siapkanApp();
    let galat = null;
    try {
      sandbox.closeUnitPanels('tidak-ada-di-dom');
    } catch (e) {
      galat = e;
    }
    assert.equal(
      galat,
      null,
      'closeUnitPanels tidak boleh melempar untuk id asing'
    );
    assert.equal(
      hitung.inventaris,
      1,
      'inventaris ikut ditutup karena tidak ada yang dikecualikan'
    );
    assert.equal(
      hitung.education,
      1,
      'pendidikan ikut ditutup karena tidak ada yang dikecualikan'
    );
    assert.equal(
      hitung.finance,
      1,
      'finance ikut ditutup karena tidak ada yang dikecualikan'
    );
  });
});

/* (vi) */
describe('gating seksi (vi)', () => {
  it('can() false -> node seksi Santri TIDAK ada di children wadah seksi', async () => {
    const { sandbox, modul } = muatEdu({ can: () => false });
    const wadah = sandbox.document.getElementById('education-sections');
    await modul.open('unt_01', { unit_name: 'Uji A' });
    assert.equal(
      wadah.children.filter((n) => n.id === 'education-students').length,
      0
    );
  });

  it('can() true -> node seksi Santri ADA di children wadah seksi (dua open() satu sesi)', async () => {
    const { sandbox, modul } = muatEdu({ can: () => true });
    const wadah = sandbox.document.getElementById('education-sections');

    await modul.open('unt_01', { unit_name: 'Uji A' });
    const pertama = wadah.children.filter((n) => n.id === 'education-students').length;

    await modul.open('unt_02', { unit_name: 'Uji B' });
    const kedua = wadah.children.filter((n) => n.id === 'education-students').length;

    assert.equal(
      pertama,
      1,
      'open() pertama harus membuat tepat satu node seksi Santri'
    );
    assert.equal(
      kedua,
      1,
      'open() kedua tidak boleh menggandakan node seksi Santri'
    );
  });

  it('can() hanya class:view -> seksi Santri tidak ada, seksi Kelas ada', async () => {
    const { sandbox, modul } = muatEdu({
      can: (_u, izin) => izin === 'class:view'
    });
    const wadah = sandbox.document.getElementById('education-sections');
    await modul.open('unt_01', { unit_name: 'Uji' });
    assert.equal(
      wadah.children.filter((n) => n.id === 'education-students').length,
      0
    );
    assert.equal(
      wadah.children.filter((n) => n.id === 'education-classes').length,
      1
    );
  });
});

/* (v) */
describe('modul tanpa init()', () => {
  it('#education-status memuat pesan galat, bukan daftar kosong', async () => {
    const { sandbox, modul, internals } = muatEdu({ inisialisasi: false });
    const statusEl = sandbox.document.getElementById('education-status');
    internals.state.unitId = 'unt_01';
    await modul.reload();

    assert.match(
      String(statusEl.textContent),
      /belum tersambung/,
      'status harus menjelaskan modul belum tersambung'
    );
    assert.notEqual(
      String(statusEl.textContent),
      '',
      'status tidak boleh kosong'
    );
    assert.match(
      String(statusEl.textContent),
      /init\(\)/,
      'pesan harus menyebut init()'
    );
    assert.equal(
      statusEl.classList.contains('hidden'),
      false,
      'status harus terlihat'
    );
  });
});

/* (G1) */
describe('tiruan DOM melempar (G1)', () => {
  it('createElement untuk tag di luar h4/div/p melempar galat', () => {
    const { sandbox } = muatEdu();
    assert.throws(() => sandbox.document.createElement('table'), /belum diimplementasikan/);
  });

  it('akses properti elemen yang tidak diimplementasikan melempar galat', () => {
    const { sandbox } = muatEdu();
    const el = sandbox.document.getElementById('education-panel');
    assert.throws(() => el.insertAdjacentHTML, /belum diimplementasikan/);
  });
});

/* (F3) — regresi parsing + render, putaran 46.
 *
 * Dua cacat yang dikunci di sini:
 *
 *   1. PARSING. `apiRequest` di app.js:272 mengembalikan `json.data`, jadi
 *      nilai yang tiba di loadStudents()/loadClasses() SUDAH berupa isi
 *      `data` (`{ students, limit, offset }`), bukan amplop
 *      `{ success, data }`. Versi lama membaca `data.data` sekali lagi,
 *      sehingga isinya selalu `{}` dan kedua daftar selalu kosong walau
 *      server menjawab 200 dengan data lengkap.
 *   2. RENDER. Pesan galat dan empty state tidak boleh tampil bersamaan;
 *      bila ada galat, pesan galat yang menang.
 *
 * Fixture sengaja memakai BENTUK YANG SUDAH DIBUKA (tanpa amplop `success`).
 * Kalau suatu saat apiRequest berubah mengembalikan amplop lagi, uji ini
 * harus ikut diubah — dan itu memang tujuannya: bentuk kontraknya dikunci.
 */
describe('parsing respons dan render daftar (F3)', () => {
  const DUA_SANTRI = {
    students: [
      {
        id: 'stu_uji_01',
        registration_no: 'REG-UJI-001',
        full_name: 'Ahmad Fauzi',
        nickname: 'Ahmad',
        gender: 'L',
        status: 'ACTIVE'
      },
      {
        id: 'stu_uji_02',
        registration_no: 'REG-UJI-002',
        full_name: 'Siti Aminah',
        nickname: 'Siti',
        gender: 'P',
        status: 'ACTIVE'
      }
    ],
    limit: 50,
    offset: 0
  };

  const DUA_KELAS = {
    classes: [
      { id: 'cls_uji_01', code: 'KLS-001', name: 'Kelas A', grade_level: '1', is_active: 1 },
      { id: 'cls_uji_02', code: 'KLS-002', name: 'Kelas B', grade_level: '2', is_active: 1 }
    ],
    limit: 50,
    offset: 0
  };

  it('F3a. students: isi terbaca dan nama santri tampil, bukan empty state', async () => {
    const { sandbox, modul, internals } = muatEdu({
      can: () => true,
      apiRequest: async (jalur) =>
        String(jalur).includes('/students') ? DUA_SANTRI : DUA_KELAS
    });

    await modul.open('unt_my0x6cij3t296r3z26', { unit_name: 'Pendidikan TPQ' });

    // Inti cacatnya: satu lapis terlalu dalam membuat panjangnya 0.
    assert.equal(
      internals.state.students.length,
      2,
      'dua santri dari respons harus masuk ke state'
    );
    assert.equal(
      internals.state.students[0].full_name,
      'Ahmad Fauzi',
      'nama santri pertama harus terbaca apa adanya'
    );
    assert.equal(
      internals.state.studentsLimit,
      50,
      'limit harus benar-benar dibaca dari respons server, bukan hanya dari DEFAULT_LIMIT'
    );

    const kotak = sandbox.document.getElementById('education-students');
    assert.match(String(kotak.innerHTML), /Ahmad Fauzi/, 'nama santri harus dirender');
    assert.match(String(kotak.innerHTML), /Siti Aminah/, 'santri kedua harus dirender');
    assert.doesNotMatch(
      String(kotak.innerHTML),
      /education\.studentsEmpty/,
      'empty state tidak boleh muncul saat daftar berisi'
    );
  });

  it('F3c. classes: isi terbaca dan nama kelas tampil, bukan empty state', async () => {
    const { sandbox, modul, internals } = muatEdu({
      can: (_u, izin) => izin === 'class:view',
      apiRequest: async (jalur) =>
        String(jalur).includes('/classes') ? DUA_KELAS : DUA_SANTRI
    });

    await modul.open('unt_my0x6cij3t296r3z26', { unit_name: 'Pendidikan TPQ' });

    assert.equal(
      internals.state.classes.length,
      2,
      'dua kelas dari respons harus masuk ke state'
    );
    assert.equal(internals.state.classes[0].name, 'Kelas A');
    assert.equal(
      internals.state.classesLimit,
      50,
      'limit kelas harus dibaca dari respons server'
    );

    const kotak = sandbox.document.getElementById('education-classes');
    assert.match(String(kotak.innerHTML), /Kelas A/, 'nama kelas harus dirender');
    assert.match(String(kotak.innerHTML), /Kelas B/, 'kelas kedua harus dirender');
    assert.doesNotMatch(
      String(kotak.innerHTML),
      /education\.classesEmpty/,
      'empty state tidak boleh muncul saat daftar berisi'
    );
  });

  it('F3b. students: galat tampil sebagai pesan galat, BUKAN empty state', async () => {
    const { sandbox, modul } = muatEdu({
      can: () => true,
      apiRequest: async () => {
        throw new Error('jaringan putus');
      }
    });

    await modul.open('unt_my0x6cij3t296r3z26', { unit_name: 'Pendidikan TPQ' });

    const kotak = sandbox.document.getElementById('education-students');
    const html = String(kotak.innerHTML);

    // `t` tiruan memantulkan kunci, jadi kunci pesan galat muncul apa adanya.
    assert.match(html, /education\.studentsLoadFailed/, 'pesan galat harus menang');
    assert.doesNotMatch(
      html,
      /education\.studentsEmpty/,
      'empty state tidak boleh menimpa pesan galat'
    );
  });

  it('F3b. classes: galat tampil sebagai pesan galat, BUKAN empty state', async () => {
    const { sandbox, modul } = muatEdu({
      can: (_u, izin) => izin === 'class:view',
      apiRequest: async () => {
        throw new Error('jaringan putus');
      }
    });

    await modul.open('unt_my0x6cij3t296r3z26', { unit_name: 'Pendidikan TPQ' });

    const kotak = sandbox.document.getElementById('education-classes');
    const html = String(kotak.innerHTML);

    assert.match(html, /education\.classesLoadFailed/, 'pesan galat harus menang');
    assert.doesNotMatch(
      html,
      /education\.classesEmpty/,
      'empty state tidak boleh menimpa pesan galat'
    );
  });
});

/* (G2) */
describe('kunci tt() di sumber', () => {
  it('education-ui.js memakai kunci tt() dan tidak memakai teks mentah "Siswa"', () => {
    const kunci = SUMBER_EDU.match(/tt\(['"][a-zA-Z.]+['"]\)/g) || [];
    assert.ok(kunci.length > 0, 'harus ada kunci tt() di sumber');
    assert.equal(
      /Siswa|Peserta Didik/.test(SUMBER_EDU),
      false,
      'modul tidak boleh memakai istilah "Siswa"'
    );
  });
});
