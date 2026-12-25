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
  'focus', 'closest', 'remove',
  /* U8-0: properti kendali formulir. Batas U8-0 mengizinkan `type`, `required`,
     dan `placeholder`; `value` dan `disabled` sudah ada di atas. Sengaja TIDAK
     ada `innerHTML` baru, `dispatchEvent`, atau event bubbling: uji formulir
     memanggil fungsi submit lewat `__internals`, bukan menekan tombol. */
  'type', 'required', 'placeholder'
]);

/* U8-0 / I3: penghitung penulisan `innerHTML` per id elemen.
 *
 * Ini INSTRUMENTASI, bukan kemampuan DOM baru: setter `innerHTML` yang sudah
 * ada tidak berubah perilakunya, ia hanya mencatat. Tanpa penghitung ini,
 * "daftar ditulis di luar jalur render" tidak dapat dibedakan dari "daftar
 * ditulis oleh reload()" — keduanya menghasilkan markup yang sama. */
const HITUNG_TULIS_INNERHTML = new Map();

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
      HITUNG_TULIS_INNERHTML.set(simpanan.id, (HITUNG_TULIS_INNERHTML.get(simpanan.id) || 0) + 1);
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
        HITUNG_TULIS_INNERHTML.set(target.id, (HITUNG_TULIS_INNERHTML.get(target.id) || 0) + 1);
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
      /* U8-0: batas yang diizinkan pemilik — `input`, `button`, `label`, `form`
         ditambahkan supaya formulir inline dapat dibangun di dalam pohon yang
         sama. Tag lain TETAP melempar, dan uji G1 (`createElement('table')`)
         masih berlaku: kemampuan tiruan bertambah, perilaku lama tidak berubah. */
      const TAG_DIIZINKAN = ['h4', 'div', 'p', 'input', 'button', 'label', 'form'];
      if (!TAG_DIIZINKAN.includes(tag)) {
        throw new Error(`mock DOM: createElement("${tag}") belum diimplementasikan`);
      }
      const node = buatElemen('');
      // `type` dibaca kode produksi untuk membedakan tombol submit dari biasa.
      // Nilai bawaannya mengikuti HTML: tombol = "submit", input = "text".
      if (tag === 'button') node.type = 'submit';
      if (tag === 'input') node.type = 'text';
      return node;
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
  /* U8-0: `crypto` HANYA dengan `getRandomValues`.
   *
   * Keputusan terkunci menuntut UUID v4 dari `crypto.getRandomValues()` dan
   * melarang `crypto.randomUUID` (secure-context-only). Objek ini membuat
   * larangan itu BISA DIUJI: memanggil `crypto.randomUUID` di dalam sandbox
   * melempar TypeError, bukan diam-diam berhasil. Byte yang dihasilkan tetap
   * acak sungguhan, jadi uji tidak bergantung pada nilai tertentu. */
  sandbox.crypto = {
    getRandomValues(array) {
      for (let i = 0; i < array.length; i += 1) {
        array[i] = Math.floor(Math.random() * 256);
      }
      return array;
    }
  };
  // Penghitung penulisan direset per sandbox: id elemen berulang antar-uji,
  // dan hitungan yang bocor dari uji sebelumnya akan membuat I3 hijau palsu.
  HITUNG_TULIS_INNERHTML.clear();
  vm.createContext(sandbox);
  return { sandbox, registri };
}

/** Muat satu skrip klasik ke dalam sandbox. */
function jalankan(sandbox, sumber, nama) {
  vm.runInContext(sumber, sandbox, { filename: nama });
}

/** Muat education-ui.js dan init() dengan dependensi uji. */
function muatEdu({
  apiRequest = async () => ({}),
  can = () => false,
  inisialisasi = true,
  token = 'token-uji'
} = {}) {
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
      getUnits: () => [],
      // B6: `init()` menolak berjalan tanpa sumber token (ia melempar galat),
      // dan `reload()` menolak memuat data bila tokennya kosong. Bawaannya
      // token uji yang "hidup"; tes yang menguji sesi habis mengoper `token:
      // null` / `token: ''`.
      getToken: () => token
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

/* ---------------------------------------------------------------- (I1-I7) Tambah santri */

/* Akar pohon uji.
 *
 * Satu-satunya `getElementById` yang tersisa, dan alasannya: `#education-sections`
 * adalah elemen yang SAMA dengan yang dipakai produksi (`el()` di
 * education-ui.js:249 memakai `document.getElementById`), jadi kunci registrinya
 * memang ini dan tidak ada cara lain menjangkaunya dari luar modul.
 *
 * Node DI DALAM pohon TIDAK boleh dicari begitu (H5): tiruan tidak pernah
 * mengembalikan null, jadi id yang salah tulis menghasilkan elemen kosong baru
 * dan asersi bisa hijau tanpa menguji apa pun. */
function ambilHost(sandbox) {
  return sandbox.document.getElementById('education-sections');
}

/** Semua node ber-id `id` di dalam `akar`, hasil penelusuran `children` (H1). */
function semuaId(akar, id) {
  const hasil = [];
  (function telusuri(node) {
    if (!node || !node.children) return;
    for (const anak of node.children) {
      if (anak.id === id) hasil.push(anak);
      telusuri(anak);
    }
  })(akar);
  return hasil;
}

/**
 * Satu-satunya pencari node di dalam pohon uji (H1).
 *
 * MELEMPAR bila hasilnya bukan tepat satu node (H2). Duplikat id adalah temuan
 * NYATA tentang `buildSections()` — kalau id yang sama dipasang dua kali,
 * `getElementById` di browser hanya akan menemukan yang pertama dan sisanya
 * menjadi markup yatim. Menelan itu berarti menyembunyikan bug (B20).
 */
function cariId(akar, id) {
  const hasil = semuaId(akar, id);
  if (hasil.length !== 1) {
    throw new Error(`cariId('${id}'): ditemukan ${hasil.length} node, harus tepat 1`);
  }
  return hasil[0];
}

function ambilListenerSubmit(form) {
  const pen = Object.getOwnPropertyDescriptor(form, '_pendengar');
  const pendengar = pen ? pen.value : null;
  if (!pendengar) return null;
  const daftar = pendengar.get('submit');
  return daftar ? daftar[daftar.length - 1] : null;
}

/**
 * Pendengar `click` TERAKHIR pada sebuah tombol (P35).
 *
 * Cermin `ambilListenerSubmit`, dengan satu perbedaan yang disengaja: ia
 * MELEMPAR bila pendengar tidak ditemukan (Q109). `ambilListenerSubmit`
 * mengembalikan null karena pemanggilnya masih bisa membedakan "belum
 * dipasang" dari "dipasang tapi bukan fungsi"; di sini tidak ada pembedaan
 * semacam itu yang berguna — tombol batal yang tidak punya pendengar click
 * berarti handler batal tidak terpasang, dan uji harus berhenti dengan pesan
 * yang menyebut sebabnya, bukan gagal di asersi lain yang jauh dari sebab.
 *
 * Tidak perlu memperluas tiruan: `addEventListener` sudah mencatat per jenis
 * ke `_pendengar` (lihat buatElemen), dan `_pendengar` dibaca lewat
 * `getOwnPropertyDescriptor` supaya Proxy tidak melempar.
 */
function ambilListenerKlik(tombol) {
  const pen = Object.getOwnPropertyDescriptor(tombol, '_pendengar');
  const pendengar = pen ? pen.value : null;
  if (!pendengar) {
    throw new Error('ambilListenerKlik: tombol tidak punya pendengar terdaftar (B17)');
  }
  const daftar = pendengar.get('click');
  if (!daftar || !daftar.length) {
    throw new Error("ambilListenerKlik: tidak ada pendengar 'click' pada tombol (B17)");
  }
  return daftar[daftar.length - 1];
}

/**
 * Satu-satunya tombol `.btn-secondary` di dalam `form` (P35).
 *
 * `btnBatal` di produksi sengaja tidak diberi `id` — menambah id hanya demi
 * uji adalah pola yang sudah ditolak (F10/P34) — dan mencari lewat
 * `textContent` rapuh terhadap perubahan teks. Jadi dicari lewat kelasnya,
 * menelusuri `children` seperti `semuaId`.
 *
 * CACAT TIRUAN YANG HARUS DITAHAN DI SINI: `appendChild` di tiruan hanya
 * `children.push` dan TIDAK memindahkan node, sedangkan produksi memasang
 * `btnGrp` ke `form` dua kali (`:643` dan `:650`). Di DOM nyata pemasangan
 * kedua memindahkan grup yang sama; di tiruan ia muncul DUA KALI di
 * `form.children` sebagai objek yang SAMA. Karena itu penelusuran menyimpan
 * node yang sudah dikunjungi (`Set`) — tanpa itu `cariTombolBatal` akan
 * melaporkan dua tombol, dan itu cacat tiruan, bukan dua tombol di produksi.
 *
 * MELEMPAR bila hasilnya bukan tepat satu (Q109), dengan sebab yang terbaca:
 * nol berarti `btnBatal` tidak dibangun, lebih dari satu berarti ada tombol
 * `.btn-secondary` baru yang membuat pencarian ini ambigu.
 */
function cariTombolBatal(form) {
  const ditemukan = [];
  const dikunjungi = new Set();
  (function telusuri(node) {
    if (!node || !node.children) return;
    if (dikunjungi.has(node)) return;
    dikunjungi.add(node);
    for (const anak of node.children) {
      const kelas = String(anak.className || '').split(/\s+/).filter(Boolean);
      if (kelas.includes('btn-secondary')) ditemukan.push(anak);
      telusuri(anak);
    }
  })(form);
  if (ditemukan.length !== 1) {
    throw new Error(
      `cariTombolBatal: ditemukan ${ditemukan.length} tombol .btn-secondary, harus tepat 1`
    );
  }
  return ditemukan[0];
}

/** GET dihitung terpisah dari POST: `reload()` memakai GET, submit memakai POST. */
function apiRequestPencatat(kotak, jawabTulis) {
  return async function (jalur, metode, badan) {
    if (metode === 'GET') {
      kotak.get.push({ jalur });
      return { students: [], classes: [], limit: 10 };
    }
    kotak.tulis.push({ jalur, metode, badan });
    return jawabTulis(badan);
  };
}

/** Panel siap uji: satu `open()` selesai, form dan listener-nya terambil dari pohon. */
async function siapkanTambahSantri(opts = {}) {
  const { sandbox, modul } = muatEdu({
    can: () => true,
    ...opts
  });
  await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
  const host = ambilHost(sandbox);
  const form = cariId(host, 'tambah-santri-form');
  const listener = ambilListenerSubmit(form);
  assert.strictEqual(
    typeof listener,
    'function',
    'handler submit harus terdaftar di _pendengar (B17)'
  );
  return { sandbox, modul, host, form, listener };
}

/** Jalankan handler; kembalikan true bila preventDefault dipanggil. */
async function kirim(listener) {
  let dicegah = false;
  await listener({ preventDefault: () => { dicegah = true; } });
  return dicegah;
}


describe('Tambah santri — I1 sampai I7', () => {
  it('I1. gerbang izin: hanya baca -> tombol TIDAK ADA di pohon; dengan manage -> ada', async () => {
    /* Gerbangnya SENDIRI: `student:view_all` membuka panel, `student:manage`
       membuka tombol. Akun yang hanya boleh membaca tidak boleh melihat tombol
       yang akan ditolak server. */
    const izinBacaSaja = (unitId, izin) => izin === 'student:view_all';
    const { sandbox: sandBaca, modul: modBaca } = muatEdu({ can: izinBacaSaja });
    await modBaca.open('unt_01', { unit_name: 'Uji' });
    const hostBaca = ambilHost(sandBaca);
    assert.equal(
      semuaId(hostBaca, 'btn-tambah-santri').length,
      0,
      'tanpa student:manage tombol tidak boleh ada di pohon'
    );
    assert.equal(
      semuaId(hostBaca, 'tambah-santri-form-host').length,
      0,
      'tanpa student:manage wadah formulir juga tidak boleh dipasang'
    );
    // Panelnya sendiri HARUS tetap tergambar: izin baca ada.
    assert.equal(
      semuaId(hostBaca, 'education-students').length,
      1,
      'dengan izin baca, seksi Santri harus tetap ada'
    );

    const izinPenuh = (unitId, izin) => izin === 'student:view_all' || izin === 'student:manage';
    const { sandbox: sandTulis, modul: modTulis } = muatEdu({ can: izinPenuh });
    await modTulis.open('unt_01', { unit_name: 'Uji' });
    const hostTulis = ambilHost(sandTulis);
    cariId(hostTulis, 'btn-tambah-santri'); // melempar bila tidak tepat satu (H2)
    cariId(hostTulis, 'tambah-santri-form-host');
    assert.equal(
      sandTulis.AmanahEducation.__internals.state.studentsManageAllowed,
      true,
      'bendera manage harus ikut terisi dari can()'
    );
  });

  it('K2a. { created: true } -> sukses: notice successAdded, form tersembunyi, reload() dipanggil, pohon BARU', async () => {
    /* T1/T2. Jalur sukses = satu jalur render: state.formNotice diisi,
       state.formOpen = false, formHost disembunyikan, lalu `await reload()` ->
       buildSections() -> renderStudents().

       PAGAR P1/P2: buildSections() memasang `hidden` sejak awal (baris 477),
       jadi asersi "wadah form tersembunyi" setelah submit akan TERTUTUP-NYATA
       hijau apa pun yang terjadi bila form tidak pernah dibuka lebih dulu —
       termasuk bila setAttribute('hidden','') di jalur sukses dihapus. Karena
       itu tombol tambah DIKLIK di sini, dan keadaan "terbuka" diukur dulu
       sebagai prasyarat eksplisit. */

    const NAMA_BARU = 'Santri Kilat K2a';
    const kotak = { get: [], tulis: [] };
    const { sandbox, modul, internals } = muatEdu({
      can: () => true,
      apiRequest: async (jalur, metode, badan) => {
        if (metode === 'GET') {
          kotak.get.push({ jalur });
          // Santri yang "baru dibuat" hanya muncul lewat GET susulan: inilah
          // yang membuktikan renderStudents() benar-benar berjalan lagi.
          return {
            students: [{ full_name: NAMA_BARU, registration_no: 'REG-1' }],
            classes: [],
            limit: 10
          };
        }
        kotak.tulis.push({ jalur, metode, badan });
        return { student: { full_name: NAMA_BARU }, created: true };
      }
    });

    await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
    const host = ambilHost(sandbox);

    // --- P1: form DIBUKA lewat listener tombol tambah -------------------
    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    const hostSesudahBuka = cariId(host, 'tambah-santri-form-host');
    assert.equal(
      hostSesudahBuka.getAttribute('hidden'),
      null,
      'PRASYARAT: setelah diklik wadah form harus TERBUKA; tanpa ini asersi "tersembunyi" sesudah submit taotologis'
    );

    // --- isi formulir lalu simpan referensi SEBELUM submit ---------------
    cariId(host, 'student-full-name').value = NAMA_BARU;
    // F11: jalur sukses WAJIB mengisi Nomor Induk, supaya jalur "kosong"
    // hanya dijalani I4 (kalau tidak, sabotase I4b memerahkan semua uji).
    cariId(host, 'student-nomor-induk').value = '1234/2024';
    const noticeSebelum = cariId(host, 'education-form-notice');
    const hostSebelum = cariId(host, 'tambah-santri-form-host');

    const form = cariId(host, 'tambah-santri-form');
    const submit = ambilListenerSubmit(form);
    assert.strictEqual(typeof submit, 'function', 'handler submit harus terdaftar (B17)');

    const getSebelum = kotak.get.length;
    await submit({ preventDefault() {} });
    const deltaGet = kotak.get.length - getSebelum;

    // --- T1: reload() dipanggil -----------------------------------------
    assert.ok(deltaGet >= 1, `T1: jalur sukses harus memanggil reload() (GET), delta=${deltaGet}`);

    /* --- T2: baca ULANG lewat cariId SETELAH submit --------------------
       BUKAN referensi sebelum submit: buildSections() mengosongkan host dan
       membangun ulang seluruh pohon, jadi referensi lama menunjuk node
       TERLEPAS. Asersi yang memakai referensi lama bisa hijau karena node
       terlepas masih menyimpan teks benar, padahal pohon yang dilihat
       pengguna berbeda. */
    const noticeSesudah = cariId(host, 'education-form-notice');
    const hostSesudah = cariId(host, 'tambah-santri-form-host');

    // Asersi 1 — KEBARUAN pohon.
    assert.notStrictEqual(
      noticeSesudah,
      noticeSebelum,
      'T2: notice sesudah submit harus node BARU (buildSections membangun ulang)'
    );
    assert.notStrictEqual(
      hostSesudah,
      hostSebelum,
      'T2: wadah form sesudah submit harus node BARU (buildSections membangun ulang)'
    );

    // Asersi 2 — ISI pada node BARU.
    assert.match(
      String(noticeSesudah.textContent),
      /education\.successAdded/,
      `T1: notice pada node baru harus memuat successAdded -> "${noticeSesudah.textContent}"`
    );
    assert.notEqual(
      hostSesudah.getAttribute('hidden'),
      null,
      'T1: wadah form harus TERSEMBUNYI lewat atribut hidden setelah sukses'
    );

    /* Klaim "santri baru muncul di daftar" SENGAJA TIDAK diasersi di sini (C2
       dicabut). Sebabnya F10: tiruan punya DUA pandangan atas id yang sama.
       `getElementById('education-students')` mengembalikan objek registri yang
       dibuat malas dan TIDAK PERNAH masuk pohon, sedangkan `cariId(host, ...)`
       mengembalikan node di pohon hasil buildSections(). `renderStudents()`
       menulis lewat jalur PERTAMA; `cariId` membaca jalur KEDUA, dan keduanya
       tidak pernah bertemu — asersi lewat `cariId` akan SELALU kosong apa pun
       yang dilakukan produksi. Membacanya lewat `getElementById` akan hijau
       pada elemen yang tidak dilihat pengguna: hijau yang tidak membuktikan
       apa pun. Jadi klaim itu dijaga di browser nyata (B3), bukan di sini;
       perbaikan tiruan dicatat sebagai P34. */

    // Galat tidak boleh ikut menyala di jalur sukses.
    assert.equal(internals.state.formError, '', 'jalur sukses tidak boleh meninggalkan formError');
  });

  it('K3a. jalur sukses memanggil reload() TEPAT SEKALI; K3b. tidak ada tulisan daftar di luar jalur render', async () => {
    /* DUA KLAIM, DUA PATOKAN, KEDUANYA DIUKUR DI DALAM UJI INI.
       Tidak ada angka tetap: patokan diambil dari satu `reload()` yang
       sungguh dijalankan, lalu submit dibandingkan dengan patokan itu.

       Kenapa `strictEqual` dan bukan `> 0`: sabotase "reload() DUA kali"
       menghasilkan delta = 2 x patokan, dan sabotase "renderStudents()
       dipanggil langsung sesudah submit" menghasilkan delta = patokan + 1.
       Keduanya tetap > 0, jadi asersi `> 0` akan HIJAU pada dua sabotase itu.
       Hanya kesamaan dengan patokan yang menangkapnya.

       JALUR BACA COUNTER (F10): renderStudents() menulis lewat
       el('education-students') -> document.getElementById(...) -> objek
       REGISTRI yang dibuat malas dan tidak pernah masuk pohon (C1).
       Karena itu counter dibaca dari objek registri itu, BUKAN dari node
       pohon hasil cariId: node pohon tidak pernah menerima tulisan daftar,
       dan membacanya di sini akan memberi patokan 0 (taotologis).

       Satu reload() menulis daftar DUA kali: baris 790 (keadaan loading)
       dan baris 817 (sesudah loadStudents() selesai). Pemeriksaan silang
       di bawah menuntut angka 2 itu apa adanya; bila berbeda, dilaporkan
       sebagai B37, bukan dipaksa cocok. */
    const NAMA_BARU = 'Santri Kilat K3';
    const kotak = { get: [], tulis: [] };
    const { sandbox, modul } = muatEdu({
      can: () => true,
      apiRequest: async (jalur, metode, badan) => {
        if (metode === 'GET') {
          kotak.get.push({ jalur });
          return {
            students: [{ full_name: NAMA_BARU, registration_no: 'REG-3' }],
            classes: [],
            limit: 10
          };
        }
        kotak.tulis.push({ jalur, metode, badan });
        return { student: { full_name: NAMA_BARU }, created: true };
      }
    });

    // open() pertama (di dalamnya reload() pertama).
    await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });

    // Kunci counter diambil dari objek REGISTRI yang menerima tulisan.
    const sasaran = sandbox.document.getElementById('education-students');
    const kunci = sasaran.id;
    assert.strictEqual(
      kunci,
      'education-students',
      'prasyarat: objek registri harus memakai id education-students'
    );
    const bacaTulis = () => HITUNG_TULIS_INNERHTML.get(kunci) || 0;

    // --- KALIBRASI: satu reload() lewat open() kedua ---------------------
    const g0 = kotak.get.length;
    const t0 = bacaTulis();
    await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
    const patokanGET = kotak.get.length - g0;
    const patokanTulis = bacaTulis() - t0;

    assert.ok(
      patokanGET > 0,
      `kalibrasi: satu reload() harus memanggil GET, dapat ${patokanGET}`
    );
    assert.strictEqual(
      patokanTulis,
      2,
      `B37: satu reload() harus menulis daftar TEPAT 2x (loading + sesudah data), dapat ${patokanTulis}`
    );

    // --- buka form lewat listener tombol tambah, isi, lalu submit --------
    const host = ambilHost(sandbox);
    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    cariId(host, 'student-full-name').value = NAMA_BARU;
    // F11: jalur sukses mengisi Nomor Induk (numerik polos).
    cariId(host, 'student-nomor-induk').value = '0001';

    const form = cariId(host, 'tambah-santri-form');
    const submit = ambilListenerSubmit(form);
    assert.strictEqual(typeof submit, 'function', 'handler submit harus terdaftar (B17)');

    const g2 = kotak.get.length;
    const t2 = bacaTulis();
    await submit({ preventDefault() {} });
    const deltaGET = kotak.get.length - g2;
    const deltaTulis = bacaTulis() - t2;

    // --- K3a: reload() TEPAT SEKALI -------------------------------------
    assert.strictEqual(
      deltaGET,
      patokanGET,
      `K3a: jalur sukses harus memanggil reload() TEPAT SEKALI (delta=${deltaGET}, patokan=${patokanGET})`
    );

    // --- K3b: tidak ada tulisan daftar di luar jalur render -------------
    assert.strictEqual(
      deltaTulis,
      patokanTulis,
      `K3b: submit tidak boleh menulis daftar di luar jalur render (delta=${deltaTulis}, patokan=${patokanTulis})`
    );
  });
});

/* ------------------------------------------------------------------ K2b: bentuk respons tak dikenal
 *
 * Blok ini DULU probe O4 tanpa asersi. Ia DIUBAH DI TEMPAT menjadi uji: kode
 * pengumpul yang sudah terbukti membaca keadaan yang benar dipertahankan apa
 * adanya, asersinya ditambahkan. Tidak dibuang lalu dikarang ulang, karena
 * mengarang ulang membuka celah uji yang menyimpang dari yang diamati.
 *
 * O4 pada pohon TANPA penjaga menunjukkan lima klaim awal SALAH (B26): galat
 * sudah tampil, form sudah terbuka, reload() sudah tidak dipanggil, dan notice
 * sudah bersih — semuanya benar tanpa penjaga, sehingga sabotase "hapus
 * penjaga" tidak akan pernah memerahkannya. Klaim itu turun pangkat menjadi
 * PENDUKUNG.
 *
 * Yang benar-benar dijaga penjaga HANYA satu hal: untuk bentuk `null`, tanpa
 * penjaga `data.created` melempar dan `catch` menaruh pesan runtime MENTAH
 * ('Cannot read properties of null (reading 'created')') ke #education-form-error
 * alih-alih pesan terlokalisasi. Itulah klaim DISKRIMINATIF di bawah.
 *
 * KONSEKUENSI YANG HARUS JUJUR DITULIS: sabotase hanya memerahkan lewat kasus
 * (ii). Kasus (i) dan (iii) TIDAK membedakan — tanpa penjaga pun sudah benar,
 * jadi jangan dihitung sebagai tiga bukti.
 */
describe('K2b. bentuk respons tak dikenal', () => {
  it('K2b. bentuk tak dikenal -> pesan TERLOKALISASI, form terbuka, tanpa reload', async () => {
    const node1 = (akar, id) => {
      const hasil = semuaId(akar, id);
      return hasil.length === 1 ? hasil[0] : null;
    };

    const kasus = [
      [
        '(i)   { data: { student, created:true } }',
        () => ({ data: { student: { id: 'stu_01' }, created: true } })
      ],
      ['(ii)  null', () => null],
      ['(iii) { student: {id} } tanpa created', () => ({ student: { id: 'stu_01' } })]
    ];

    const baris = [];
    for (const [nama, jawab] of kasus) {
      const kotak = { get: [], tulis: [] };
      const { sandbox, modul, internals } = muatEdu({
        can: () => true,
        apiRequest: apiRequestPencatat(kotak, () => jawab())
      });

      await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
      const host = ambilHost(sandbox);

      // Form harus DIBUKA dulu: buildSections() memasang `hidden` selama
      // state.formOpen false, jadi tanpa klik ini "form tetap terbuka" tidak
      // bisa diukur — atributnya sudah ada sejak sebelum submit.
      const btn = node1(host, 'btn-tambah-santri');
      if (btn) {
        const pen = Object.getOwnPropertyDescriptor(btn, '_pendengar');
        const klik = pen ? pen.value.get('click') : null;
        if (klik && klik.length) klik[klik.length - 1]({});
      }
      const isian = node1(host, 'student-full-name');
      if (isian) isian.value = 'Santri Uji';
      // F11: jalur sukses mengisi Nomor Induk; sengaja BERSPASI.
      const isianNomor = node1(host, 'student-nomor-induk');
      if (isianNomor) isianNomor.value = ' NIS-002 ';

      const form = node1(host, 'tambah-santri-form');
      const submit = form ? ambilListenerSubmit(form) : null;

      const getSebelum = kotak.get.length;
      if (submit) await submit({ preventDefault() {} });
      const deltaGet = kotak.get.length - getSebelum;

      // Dibaca dari POHON SAAT INI (bukan referensi sebelum submit): kalau
      // reload() sempat berjalan, pohonnya sudah dibangun ulang.
      const err = node1(host, 'education-form-error');
      const wadah = node1(host, 'tambah-santri-form-host');
      const notice = node1(host, 'education-form-notice');

      baris.push({
        kasus: nama,
        formError: err ? String(err.textContent) : '(node tidak ada)',
        hidden: wadah ? String(wadah.getAttribute('hidden')) : '(node tidak ada)',
        deltaGet,
        notice: notice ? String(notice.textContent) : '(node tidak ada)',
        stateError: String(internals.state.formError),
        stateNotice: String(internals.state.formNotice)
      });
    }

    // Asersi dijalankan ATAS `baris`, bukan di dalam perulangan pengumpul:
    // pesan kegagalan menyebut NAMA KASUS, bukan indeks generik.
    for (const b of baris) {
      const label = `kasus ${b.kasus}`;

      // --- KLAIM UTAMA (DISKRIMINATIF) -------------------------------
      // Satu-satunya yang memerahkan sabotase "hapus penjaga", dan hanya
      // lewat kasus (ii): tanpa penjaga `data.created` melempar sehingga
      // `catch` menaruh pesan runtime MENTAH ('Cannot read properties of
      // null (reading 'created')') ke layar, bukan pesan terlokalisasi.
      assert.notEqual(b.formError, '', `${label}: #education-form-error harus TERISI`);
      assert.notEqual(
        b.formError,
        '(node tidak ada)',
        `${label}: node #education-form-error harus ada di pohon`
      );
      for (const jejak of ['Cannot read properties', 'TypeError', 'undefined']) {
        assert.equal(
          b.formError.includes(jejak),
          false,
          `${label}: pesan galat membocorkan runtime mentah "${jejak}" -> "${b.formError}"`
        );
      }

      // --- KLAIM PENDUKUNG (TIDAK diskriminatif untuk sabotase ini) ---
      // Ketiganya SUDAH benar tanpa penjaga (B26). Dipertahankan karena
      // perilakunya memang wajib, tapi jangan dihitung sebagai bukti
      // bahwa penjaga bekerja.
      //
      // Tiruan tidak punya hasAttribute (C1), jadi "tidak tersembunyi"
      // diukur lewat getAttribute('hidden') yang menghasilkan null, dan
      // String(null) === 'null'.
      assert.equal(b.hidden, 'null', `${label}: wadah form TIDAK boleh tersembunyi`);
      assert.equal(b.deltaGet, 0, `${label}: reload() TIDAK boleh dipanggil`);
      assert.equal(
        b.notice.includes('alreadyRegistered'),
        false,
        `${label}: notice tidak boleh memuat alreadyRegistered -> "${b.notice}"`
      );
      assert.equal(
        b.notice.includes('successAdded'),
        false,
        `${label}: notice tidak boleh memuat successAdded -> "${b.notice}"`
      );

      // Pendukung tambahan: state ikut bersih, bukan hanya pohon.
      for (const jejak of ['Cannot read properties', 'TypeError']) {
        assert.equal(
          b.stateError.includes(jejak),
          false,
          `${label}: state.formError membocorkan runtime mentah "${jejak}" -> "${b.stateError}"`
        );
      }
    }
  });

  });

  describe('Nomor Induk opsional', () => {
  it('I4. Nomor Induk tanpa atribut required, dan submit dengan Nomor Induk kosong TETAP mengirim request', async () => {
    /* DUA KLAIM INDEPENDEN, satu uji:
       (1) `#student-nomor-induk` TIDAK memasang atribut `required`.
       (2) Nomor Induk kosong TIDAK menghalangi pengiriman: POST tetap terjadi.

       Klaim (1) dan (2) sengaja dipisah sebagai dua asersi, karena
       sabotase keduanya berbeda: menambah `required` hanya memerahkan
       (1) — tiruan DOM tidak menegakkan validasi HTML, jadi request tetap
       terkirim; handler yang `return` lebih awal saat Nomor Induk kosong
       hanya memerahkan (2). Satu asersi gabungan akan lolos dari salah
       satunya.

       Tiruan TIDAK punya hasAttribute (C1), jadi ketiadaan atribut diukur
       lewat getAttribute('required') === null — bukan lewat hasAttribute. */
    const NAMA_BARU = 'Santri Tanpa Nomor Induk';
    const kotak = { get: [], tulis: [] };
    const { sandbox, modul } = muatEdu({
      can: () => true,
      apiRequest: async (jalur, metode, badan) => {
        if (metode === 'GET') {
          kotak.get.push({ jalur });
          return { students: [], classes: [], limit: 10 };
        }
        kotak.tulis.push({ jalur, metode, badan });
        return { student: { full_name: NAMA_BARU }, created: true };
      }
    });

    await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
    const host = ambilHost(sandbox);

    // Buka form lewat listener tombol tambah (form tertutup sejak buildSections).
    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    // Nama Lengkap diisi, Nomor Induk DIBIARKAN kosong.
    cariId(host, 'student-full-name').value = NAMA_BARU;
    const nomorInput = cariId(host, 'student-nomor-induk');
    assert.strictEqual(nomorInput.value, '', 'prasyarat: Nomor Induk harus kosong');

    // --- KLAIM 1: tidak ada atribut required -----------------------------
    assert.strictEqual(
      nomorInput.getAttribute('required'),
      null,
      `KLAIM 1: #student-nomor-induk TIDAK boleh punya atribut required, dapat "${nomorInput.getAttribute('required')}"`
    );

    // --- KLAIM 2: submit tetap mengirim request --------------------------
    const form = cariId(host, 'tambah-santri-form');
    const submit = ambilListenerSubmit(form);
    assert.strictEqual(typeof submit, 'function', 'handler submit harus terdaftar (B17)');

    const tulisSebelum = kotak.tulis.length;
    await submit({ preventDefault() {} });
    const deltaTulis = kotak.tulis.length - tulisSebelum;

    assert.strictEqual(
      deltaTulis,
      1,
      `KLAIM 2: submit dengan Nomor Induk kosong harus tetap mengirim TEPAT 1 request, dapat ${deltaTulis}`
    );
    assert.strictEqual(
      kotak.tulis[0].badan.student.registration_no,
      null,
      'Nomor Induk kosong harus dikirim sebagai null, bukan string kosong'
    );
  });

  it('Nomor Induk berisi spasi dikirim apa adanya', async () => {
    /* KLAIM 3 dipisah dari I4 (Q187): prasyaratnya BERBEDA — I4 menguji field
       KOSONG, uji ini menguji field BERISI SPASI. Menggabungkannya membuat
       satu kegagalan menutupi yang lain. */
    const NAMA_BARU = 'Santri Tanpa Nomor Induk';
    // --- KLAIM 3: Nomor Induk berisi SPASI SAJA dikirim APA ADANYA -------
    /* G2-7 menghapus trim KLIEN, sehingga '   ' tidak lagi runtuh menjadi ''
       (falsy) dan field yang tadinya ABSEN (null) kini TERKIRIM dengan isi
       mentahnya. Perubahan perilaku itu diuji di sini, bukan disimpulkan:
       kalau trim klien dikembalikan, '   ' kembali menjadi '' dan field
       kembali dikirim sebagai null — asersi di bawah memerah.

       Trim dan pembangkitan nomor tetap milik SERVER. Uji UI ini hanya
       membuktikan KLIEN meneruskan apa adanya; verbatim PENYIMPANAN milik
       uji integrasi. Sandbox BARU dipakai supaya submit sukses sebelumnya
       (yang menutup form dan mengisi notice) tidak mewarnai klaim ini. */
    const SPASI = '   ';
    const kotakSpasi = { get: [], tulis: [] };
    const kedua = muatEdu({
      can: () => true,
      apiRequest: async (jalur, metode, badan) => {
        if (metode === 'GET') {
          kotakSpasi.get.push({ jalur });
          return { students: [], classes: [], limit: 10 };
        }
        kotakSpasi.tulis.push({ jalur, metode, badan });
        return { student: { full_name: NAMA_BARU }, created: true };
      }
    });

    await kedua.modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
    const hostSpasi = ambilHost(kedua.sandbox);
    const btnSpasi = cariId(hostSpasi, 'btn-tambah-santri');
    const penSpasi = Object.getOwnPropertyDescriptor(btnSpasi, '_pendengar');
    const klikSpasi = penSpasi ? penSpasi.value.get('click') : null;
    assert.ok(klikSpasi && klikSpasi.length, 'tombol tambah harus punya listener click');
    klikSpasi[klikSpasi.length - 1]({});

    cariId(hostSpasi, 'student-full-name').value = NAMA_BARU;
    cariId(hostSpasi, 'student-nomor-induk').value = SPASI;

    const submitSpasi = ambilListenerSubmit(cariId(hostSpasi, 'tambah-santri-form'));
    assert.strictEqual(typeof submitSpasi, 'function', 'handler submit harus terdaftar (B17)');

    const tulisSebelumSpasi = kotakSpasi.tulis.length;
    await submitSpasi({ preventDefault() {} });
    const deltaSpasi = kotakSpasi.tulis.length - tulisSebelumSpasi;

    assert.strictEqual(
      deltaSpasi,
      1,
      `KLAIM 3: Nomor Induk berisi spasi saja harus TETAP mengirim TEPAT 1 request, dapat ${deltaSpasi}`
    );
    assert.strictEqual(
      kotakSpasi.tulis[0].badan.student.registration_no,
      SPASI,
      `KLAIM 3: klien TIDAK boleh memotong Nomor Induk; diharapkan ${JSON.stringify(SPASI)}, dapat ${JSON.stringify(kotakSpasi.tulis[0].badan.student.registration_no)}`
    );
  });
});

describe('Permintaan yang dikirim ke apiRequest', () => {
  it('I6. muatan POST memuat student{id, registration_no, full_name} apa adanya, tepat satu kali', async () => {
    /* LIMA KLAIM, satu uji, satu pengiriman. Semua klaim dibaca dari
       CATATAN deps.apiRequest (bukan dari state internal), karena yang
       diukur di sini adalah APA YANG MENYEBERANGI BATAS modul -> app.js.

       Spasi tepi dipakai SENGAJA di kedua field (' NIS-002 ' dan
       '  Ahmad Fauzi  '). Kalau klien menormalkan, asersi memerah: itulah
       gunanya F5 ("nilai dikirim apa adanya; trim milik SERVER").

       BATAS: uji ini membuktikan KLIEN meneruskan apa adanya. Trim dan
       pembangkitan nomor di sisi SERVER, serta verbatim PENYIMPANAN,
       dibuktikan uji integrasi — bukan di sini. */
    const NAMA_SPASI = '  Ahmad Fauzi  ';
    const NOMOR_SPASI = ' NIS-002 ';
    const catatan = [];
    const { sandbox, modul } = muatEdu({
      can: () => true,
      apiRequest: async (jalur, metode, badan) => {
        if (metode === 'GET') return { students: [], classes: [], limit: 10 };
        catatan.push({ metode, jalur, badan });
        return { student: { full_name: NAMA_SPASI }, created: true };
      }
    });

    await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
    const host = ambilHost(sandbox);

    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    cariId(host, 'student-full-name').value = NAMA_SPASI;
    cariId(host, 'student-nomor-induk').value = NOMOR_SPASI;

    const submit = ambilListenerSubmit(cariId(host, 'tambah-santri-form'));
    assert.strictEqual(typeof submit, 'function', 'handler submit harus terdaftar (B17)');

    await submit({ preventDefault() {} });

    // --- K1: TEPAT SEKALI -------------------------------------------------
    assert.strictEqual(
      catatan.length,
      1,
      `K1: submit harus memanggil apiRequest TEPAT SEKALI, dapat ${catatan.length}`
    );
    const { metode, badan } = catatan[0];
    assert.strictEqual(metode, 'POST', `K1: metode harus POST, dapat ${JSON.stringify(metode)}`);

    // --- K2: bentuk { student: {...} }, TANPA organization_id/unit_id -----
    assert.ok(
      badan && typeof badan === 'object',
      `K2: badan harus objek, dapat ${JSON.stringify(badan)}`
    );
    assert.deepStrictEqual(
      Object.keys(badan),
      ['student'],
      `K2: badan hanya boleh punya kunci "student", dapat ${JSON.stringify(Object.keys(badan))}`
    );
    assert.ok(
      badan.student && typeof badan.student === 'object',
      `K2: badan.student harus objek, dapat ${JSON.stringify(badan.student)}`
    );
    for (const terlarang of ['organization_id', 'unit_id']) {
      assert.strictEqual(
        Object.prototype.hasOwnProperty.call(badan, terlarang),
        false,
        `K2: badan TIDAK boleh memuat "${terlarang}" di tingkat atas`
      );
      assert.strictEqual(
        Object.prototype.hasOwnProperty.call(badan.student, terlarang),
        false,
        `K2: badan.student TIDAK boleh memuat "${terlarang}" — itu milik query string rute`
      );
    }

    // --- K3: id adalah UUID v4 (versi '4', varian 89ab) -------------------
    const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    assert.strictEqual(
      typeof badan.student.id,
      'string',
      `K3: student.id harus string, dapat ${typeof badan.student.id}`
    );
    assert.match(
      badan.student.id,
      UUID_V4,
      `K3: student.id harus UUID v4 (versi 4, varian 89ab), dapat ${JSON.stringify(badan.student.id)}`
    );

    // --- K4: registration_no APA ADANYA (tanpa trim klien) ----------------
    assert.strictEqual(
      badan.student.registration_no,
      NOMOR_SPASI,
      `K4: Nomor Induk harus dikirim APA ADANYA, diharapkan ${JSON.stringify(NOMOR_SPASI)}, dapat ${JSON.stringify(badan.student.registration_no)}`
    );

    // --- K5: full_name APA ADANYA (spasi tepi utuh) -----------------------
    assert.strictEqual(
      badan.student.full_name,
      NAMA_SPASI,
      `K5: Nama Lengkap harus dikirim APA ADANYA, diharapkan ${JSON.stringify(NAMA_SPASI)}, dapat ${JSON.stringify(badan.student.full_name)}`
    );
  });
});

describe('I5b. formNotice dibersihkan di awal submit', () => {
  it('I5b. state.formNotice DAN node #education-form-notice dikosongkan di awal submit', async () => {
    /* SETUP MEMAKAI MUTASI LANGSUNG (state + node), BUKAN jalur nyata.
       Alasannya: notice basi hanya muncul setelah submit sukses sebelumnya,
       dan merangkainya lewat jalur sukses akan mencampur klaim K2a/I7 ke
       dalam uji ini. Yang diuji di sini BUKAN bagaimana notice terisi,
       melainkan bahwa ia dibersihkan di awal submit berikutnya. */
    const { sandbox, modul, internals } = muatEdu({ can: () => true });
    await modul.open('unt_01', { unit_name: 'Unit Uji', organization_id: 'org_01' });
    const host = ambilHost(sandbox);

    // Buka form lewat listener tombol tambah (form tertutup sejak buildSections).
    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    const SISA = 'SISA-SUBMIT-LALU';
    internals.state.formNotice = SISA;
    const notice = cariId(host, 'education-form-notice');
    notice.textContent = SISA;
    notice.removeAttribute('hidden');

    assert.strictEqual(
      internals.state.formNotice,
      SISA,
      'B45: state harus dapat ditulis dari uji, kalau tidak setup tidak sah'
    );
    assert.strictEqual(
      notice.textContent,
      SISA,
      'prasyarat: node notice harus TERISI dulu, kalau tidak pembersihan tak terbukti apa pun'
    );
    assert.strictEqual(
      notice.getAttribute('hidden'),
      null,
      'setup gagal: hidden masih terpasang, K3 tidak akan mengukur apa pun'
    );

    // Submit dengan Nama Lengkap KOSONG: berhenti di validasi, tetapi
    // pembersihan terjadi di AWAL submit.
    cariId(host, 'student-full-name').value = '';
    const submit = ambilListenerSubmit(cariId(host, 'tambah-santri-form'));
    assert.strictEqual(typeof submit, 'function', 'handler submit harus terdaftar (B17)');
    await submit({ preventDefault() {} });

    assert.strictEqual(
      internals.state.formNotice,
      '',
      `KLAIM 1: state.formNotice harus kosong di awal submit, dapat "${internals.state.formNotice}"`
    );
    assert.strictEqual(
      notice.textContent,
      '',
      `KLAIM 2: node #education-form-notice harus ikut dikosongkan, dapat "${notice.textContent}"`
    );
    assert.notStrictEqual(
      notice.getAttribute('hidden'),
      null,
      'KLAIM 3: node #education-form-notice harus kembali disembunyikan (atribut hidden), bukan hanya dikosongkan teksnya'
    );
  });
});

describe('I5a. pesan field dibersihkan di awal submit', () => {
  it('I5a. pesan #student-full-name-error kosong dan tersembunyi lagi setelah submit berikutnya (tanpa rebuild)', async () => {
    /* KLAIM INI TENTANG PROLOG, BUKAN TENTANG REBUILD.
       Kalau submit kedua berhasil, reload() membangun ulang pohon dan node
       field-error baru KOSONG SEJAK LAHIR — asersi "pesan kosong" jadi hijau
       apa pun yang dilakukan prolog (taotologis). Karena itu submit kedua
       sengaja diarahkan ke jalur TANPA reload: `apiRequest` POST
       mengembalikan `null` (bentuk tak dikenal), sehingga baik penjaga G2-1
       maupun catch menghentikan eksekusi sebelum reload().
       Yang diasersi adalah KETIADAAN GET (tidak ada reload), BUKAN jalur mana
       yang ditempuh: dua jalur itu sama-sama sah, dan mengasersi salah
       satunya akan memerahkan uji bila produksi memilih yang lain.
       Fake `deps` di sini MINIMAL dan milik uji ini sendiri (tidak memakai
       fake I5b, yang membawa cabang created:false yang tak pernah dijalankan
       di sini -> kelas F12). Yang dibagi hanya boilerplate: muatEdu,
       siapkanTambahSantri, kirim, cariId. */
    const panggilan = [];
    const apiRequest = async (jalur, metode) => {
      panggilan.push({ metode, jalur });
      if (metode === 'GET') return { students: [], classes: [], limit: 10 };
      return null; // bentuk tak dikenal -> berhenti sebelum reload()
    };
    const jumlah = (metode) => panggilan.filter((p) => p.metode === metode).length;

    const { host, listener } = await siapkanTambahSantri({ apiRequest });

    // (a) Buka form lewat listener tombol tambah (boilerplate, bukan perilaku).
    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    const errNode = cariId(host, 'student-full-name-error');

    // (b) Submit dengan Nama Lengkap KOSONG: berhenti di validasi nama.
    cariId(host, 'student-full-name').value = '';
    const sebelumKosong = panggilan.length;
    await kirim(listener);
    assert.strictEqual(
      panggilan.length,
      sebelumKosong,
      'submit dengan nama kosong tidak boleh memanggil apiRequest sama sekali'
    );

    // (c) ASERSI PRASYARAT: tanpa ini, asersi KLAIM 1 di bawah hijau tanpa
    // membuktikan apa pun (node sudah kosong sejak lahir).
    assert.notStrictEqual(
      errNode.textContent,
      '',
      'prasyarat: pesan field harus TERISI dulu setelah submit kosong, kalau tidak pembersihan di submit berikutnya tak terbukti apa pun'
    );
    assert.strictEqual(
      errNode.getAttribute('hidden'),
      null,
      'prasyarat: pesan field harus TERLIHAT (hidden dilepas) setelah submit kosong'
    );

    // (d) Titik hitung GET sebelum submit kedua.
    const g0 = jumlah('GET');

    // (e) Isi Nama Lengkap dengan nilai sah, lalu (f) submit lagi.
    cariId(host, 'student-full-name').value = 'Ahmad Fauzi';
    await kirim(listener);

    // (g) KLAIM 1: teks pesan field dibersihkan di AWAL submit berikutnya.
    assert.strictEqual(
      errNode.textContent,
      '',
      `KLAIM 1: pesan #student-full-name-error harus kosong di awal submit berikutnya, dapat "${errNode.textContent}"`
    );
    // (h) KLAIM 2: node-nya disembunyikan kembali, bukan hanya dikosongkan.
    assert.notStrictEqual(
      errNode.getAttribute('hidden'),
      null,
      'KLAIM 2: #student-full-name-error harus kembali disembunyikan (atribut hidden), bukan hanya dikosongkan teksnya'
    );
    // (i) KLAIM 3 (anti-taotologi): tidak ada GET tambahan -> reload() TIDAK
    // berjalan -> node di atas adalah node yang SAMA, dibersihkan prolog.
    assert.strictEqual(
      jumlah('GET'),
      g0,
      'submit kedua memicu reload() -> pohon dibangun ulang, klaim 1 taotologis'
    );
    // (j) KLAIM 4: submit kosong tidak mengirim POST; hanya submit kedua.
    assert.strictEqual(
      jumlah('POST'),
      1,
      `hanya submit kedua yang boleh mencapai apiRequest (POST), dapat ${jumlah('POST')}`
    );
  });
});

describe('Pengiriman ulang dengan id yang sama', () => {
  it('I7. submit kedua dengan id sama: notice alreadyRegistered dicat, reload() TIDAK dipanggil', async () => {
    /* DUA KLAIM + SATU PRASYARAT, satu `it`, dua submit — prasyarat keduanya
       SERAGAM (submit kedua, jalur created:false), jadi tidak dipecah (Q187).

       CABANG YANG DIJAGA: `created === false` (idempoten). Jalur ini pernah
       punya bug nyata (F2): notice disetel di state tetapi TIDAK dicat ke node,
       sehingga pengiriman ulang tampak gagal bagi pengguna. Karena cabang ini
       TIDAK memanggil reload(), node notice yang ada di pohon harus diisi
       langsung — itulah yang diukur KLAIM 1.

       Q249: crypto diganti HANYA pada sandbox uji ini, supaya kedua submit
       mengirim id yang SAMA. Penggantian GLOBAL akan mematahkan uji yang
       menuntut id berbeda, dan sebabnya tidak dapat dipisahkan dari uji ini.
       Filler mengisi 0 semua; produksi sendiri mematok versi/variant
       (byte[6] |= 0x40, byte[8] |= 0x80), jadi hasilnya UUID v4 SAH:
       00000000-0000-4000-8000-000000000000.

       BATAS: uji ini membuktikan KLIEN berhenti sebelum reload() dan mencat
       notice. Keunikan (id, organization_id, unit_id) milik SERVER — uji
       integrasi, bukan di sini. */
    const NAMA_BARU = 'Ahmad Fauzi';
    const catatan = [];
    const apiRequest = async (jalur, metode, badan) => {
      catatan.push({ metode, jalur, badan });
      if (metode === 'GET') return { students: [], classes: [], limit: 10 };
      // POST pertama membuat, POST kedua menemukan id yang sama sudah ada.
      const ke = catatan.filter((p) => p.metode === 'POST').length;
      return ke === 1
        ? { student: { full_name: NAMA_BARU }, created: true }
        : { student: { full_name: NAMA_BARU }, created: false };
    };
    const jumlah = (metode) => catatan.filter((p) => p.metode === metode).length;

    const { sandbox, host, listener } = await siapkanTambahSantri({ apiRequest });

    /* Q249/Q249b: crypto deterministik, TERBATAS pada sandbox ini, hasilnya
       tetap UUID v4 sah. Dipasang SEBELUM submit pertama karena uuidV4()
       membaca global.crypto pada saat dipanggil, bukan saat modul dimuat. */
    sandbox.crypto = {
      getRandomValues(array) {
        for (let i = 0; i < array.length; i += 1) array[i] = 0;
        return array;
      }
    };

    // (a) Buka form lewat listener tombol tambah (boilerplate, bukan perilaku).
    const btn = cariId(host, 'btn-tambah-santri');
    const penBtn = Object.getOwnPropertyDescriptor(btn, '_pendengar');
    const klik = penBtn ? penBtn.value.get('click') : null;
    assert.ok(klik && klik.length, 'tombol tambah harus punya listener click');
    klik[klik.length - 1]({});

    // (b) Isi kedua field: jalur sukses WAJIB mengisi Nomor Induk (F11),
    // kalau tidak jalur "kosong" ikut dijalani di sini.
    cariId(host, 'student-full-name').value = NAMA_BARU;
    cariId(host, 'student-nomor-induk').value = '1234/2024';

    // (c) Submit PERTAMA -> created:true -> reload() -> pohon DIBANGUN ULANG.
    await kirim(listener);

    /* (d) AMBIL ULANG form, listener, dan FIELD di pohon BARU. Referensi
       sebelum submit menunjuk node TERLEPAS setelah buildSections(). */
    const formBaru = cariId(host, 'tambah-santri-form');
    const listenerBaru = ambilListenerSubmit(formBaru);
    assert.strictEqual(
      typeof listenerBaru,
      'function',
      'handler submit harus terdaftar di form pohon BARU (B17)'
    );
    assert.notStrictEqual(
      formBaru,
      undefined,
      'PRASYARAT: form harus ada lagi setelah rebuild'
    );
    cariId(host, 'student-full-name').value = NAMA_BARU;
    cariId(host, 'student-nomor-induk').value = '1234/2024';

    // (e) Titik hitung GET sebelum submit kedua.
    const g0 = jumlah('GET');

    // (f) Submit KEDUA.
    await kirim(listenerBaru);

    /* (g) PRASYARAT (Q250): kedua submit benar-benar mengirim id yang SAMA,
       dibaca dari CATATAN apiRequest — bukan dari produksi. Tanpa asersi ini
       determinisme hanya DIASUMSIKAN, dan uji berjudul "id yang sama" akan
       tetap hijau meski kedua submit mengirim id berbeda. */
    const post = catatan.filter((p) => p.metode === 'POST');
    const idPertama = post[0] && post[0].badan && post[0].badan.student
      ? post[0].badan.student.id
      : undefined;
    const idKedua = post[1] && post[1].badan && post[1].badan.student
      ? post[1].badan.student.id
      : undefined;
    assert.strictEqual(
      idKedua,
      idPertama,
      `PRASYARAT: kedua submit harus mengirim id SAMA, dapat "${idPertama}" lalu "${idKedua}"`
    );

    /* (h) KLAIM 1: Q247 — node notice DIAMBIL ULANG sesudah submit. */
    const noticeKedua = cariId(host, 'education-form-notice');
    assert.match(
      String(noticeKedua.textContent),
      /education\.alreadyRegistered/,
      `KLAIM 1: notice harus memuat alreadyRegistered pada cabang created:false, dapat "${noticeKedua.textContent}"`
    );

    // (i) KLAIM 2: cabang created:false TIDAK memanggil reload().
    assert.strictEqual(
      jumlah('GET'),
      g0,
      `KLAIM 2: submit kedua tidak boleh memanggil reload() (GET), dapat delta ${jumlah('GET') - g0}`
    );
  });
});

/* (B6) Guard getToken — tiga jalur yang berbeda dan tidak boleh tertukar.
 *
 * (a) init() TANPA argumen = "belum diinisialisasi", BUKAN kesalahan:
 *     mengembalikan false. Kontrak ini sah dan harus dipertahankan.
 * (b) init(deps TANPA getToken) = penyuntikan yang LUPA: MELEMPAR, dan
 *     melempar SEBELUM state berubah — kalau tidak, modul mati permanen
 *     karena `if (initialized) return` menelan penyuntikan yang benar.
 * (c) reload() saat token kosong = tidak ada sesi: memendek dengan
 *     education.notConnected, mengosongkan data sesi sebelumnya, dan
 *     tidak memanggil API sama sekali.
 */
describe('B6. guard getToken: init() dan reload()', () => {
  /** Dep lengkap KECUALI getToken — bentuk "penyuntikan yang lupa". */
  function depsTanpaToken() {
    return {
      apiRequest: async () => ({}),
      t: (kunci) => kunci,
      can: () => false,
      escapeHtml: (s) => (s == null ? '' : String(s)),
      escapeAttr: (s) => (s == null ? '' : String(s)),
      setPanelStatus: () => {},
      getUnits: () => []
    };
  }

  it('B6a. init() tanpa argumen TIDAK melempar dan mengembalikan false', () => {
    const { modul } = muatEdu({ inisialisasi: false });

    let hasil = 'belum dipanggil';
    assert.doesNotThrow(
      () => { hasil = modul.init(); },
      'init() tanpa argumen berarti "belum diinisialisasi", bukan kesalahan — tidak boleh melempar'
    );
    assert.strictEqual(
      hasil,
      false,
      `init() tanpa argumen harus mengembalikan false, dapat ${String(hasil)}`
    );
  });

  it('B6b. init(deps tanpa getToken) MELEMPAR dan tidak menyisakan modul setengah tersambung', () => {
    const { modul } = muatEdu({ inisialisasi: false });

    assert.throws(
      () => modul.init(depsTanpaToken()),
      /getToken/,
      'penyuntikan tanpa getToken adalah kesalahan: init() harus melempar galat yang menyebut getToken'
    );

    /* Galat harus terjadi SEBELUM `initialized` diset. Kalau init() sempat
       menandai tersambung lalu melempar, modul mati permanen: penyuntikan
       yang BENAR sesudahnya akan ditelan `if (initialized) return initialized`. */
    const hasil = modul.init({ ...depsTanpaToken(), getToken: () => 'token-uji' });
    assert.strictEqual(
      hasil,
      true,
      'setelah galat, penyuntikan yang benar masih harus berhasil (modul tidak boleh setengah tersambung)'
    );
  });

  it('B6c. reload() dengan token kosong menampilkan education.notConnected tanpa memanggil API', async () => {
    const panggilan = [];
    const { sandbox, modul, internals } = muatEdu({
      token: null,
      apiRequest: async (jalur, metode) => {
        panggilan.push(`${metode} ${jalur}`);
        return {};
      }
    });

    /* Prasyarat: state dibuat KOTOR dulu. Tanpa ini, "students kosong" bisa
       hijau hanya karena daftarnya memang belum pernah diisi (tautologis). */
    internals.state.unitId = 'unt_01';
    internals.state.students = [{ id: 'stu_lama' }];
    internals.state.classes = [{ id: 'cls_lama' }];
    internals.state.studentsAllowed = true;
    internals.state.classesAllowed = true;
    internals.state.studentsManageAllowed = true;

    await modul.reload();

    const statusEl = sandbox.document.getElementById('education-status');
    assert.match(
      String(statusEl.textContent),
      /education\.notConnected/,
      `status harus memuat education.notConnected, dapat "${statusEl.textContent}"`
    );
    assert.strictEqual(
      statusEl.classList.contains('hidden'),
      false,
      'status education.notConnected harus terlihat'
    );
    assert.strictEqual(
      internals.state.students.length,
      0,
      'daftar santri milik sesi sebelumnya harus dikosongkan'
    );
    assert.strictEqual(
      internals.state.classes.length,
      0,
      'daftar kelas milik sesi sebelumnya harus dikosongkan'
    );
    assert.strictEqual(internals.state.studentsAllowed, false, 'izin lihat santri harus dimatikan');
    assert.strictEqual(internals.state.classesAllowed, false, 'izin lihat kelas harus dimatikan');
    assert.strictEqual(internals.state.studentsManageAllowed, false, 'izin kelola santri harus dimatikan');
    assert.deepStrictEqual(
      panggilan,
      [],
      `tanpa token tidak boleh ada satu pun panggilan API, dapat: ${panggilan.join('; ')}`
    );
  });
});

/* ================================================================ F16
 *
 * "Cabang validasi nama menyentuh textContent, removeAttribute('hidden'), dan
 * aria-invalid. Dua yang pertama diasersi; yang ketiga tidak."
 *
 * Kode produksinya SUDAH benar (set di :687 dan :551, hapus di :670); yang
 * tidak ada hanyalah asersi. Uji di bawah menutup celah itu dan sengaja
 * memakai DUA jalur berbeda, karena keduanya bisa rusak sendiri-sendiri:
 *
 *   (1) PENGHAPUSAN di :670 — jalur submit KEDUA yang lolos validasi. Tidak
 *       boleh dibuktikan lewat submit sukses: jalur sukses membangun ulang
 *       pohon sesudah `reload()`, jadi node yang diperiksa adalah node BARU
 *       dari :551 (yang kebetulan juga tidak memasang atributnya karena
 *       `state.formFieldError` kosong) — hijau yang tidak mengukur apa pun.
 *       Karena itu POST dibuat GAGAL: formulir tetap terbuka, node tetap
 *       node yang sama, dan satu-satunya cara `aria-invalid` bisa hilang
 *       adalah baris :670.
 *   (2) PEMASANGAN di :687 — jalur validasi gagal.
 */
describe('F16. aria-invalid pada input nama mengikuti keadaan validasi', () => {
  it('F16a. nama kosong: aria-invalid="true" terpasang bersama pesan galat', async () => {
    const kotak = { get: [], tulis: [] };
    const { host, listener } = await siapkanTambahSantri({
      apiRequest: apiRequestPencatat(kotak, () => ({ student: {}, created: true }))
    });

    const nameInput = cariId(host, 'student-full-name');
    const nameErr = cariId(host, 'student-full-name-error');

    /* PRASYARAT: atribut memang BELUM ada sebelum submit, kalau tidak
       "terpasang setelah submit" tidak membedakan apa pun. */
    assert.strictEqual(
      nameInput.getAttribute('aria-invalid'),
      null,
      'prasyarat: aria-invalid belum boleh ada sebelum validasi dijalankan'
    );

    cariId(host, 'student-full-name').value = '';
    await kirim(listener);

    assert.strictEqual(
      kotak.tulis.length,
      0,
      `F16a: nama kosong tidak boleh mengirim request, dapat ${kotak.tulis.length}`
    );
    assert.strictEqual(
      nameInput.getAttribute('aria-invalid'),
      'true',
      `F16a: aria-invalid harus "true" saat nama kosong, dapat ${JSON.stringify(nameInput.getAttribute('aria-invalid'))}`
    );
    assert.strictEqual(
      nameErr.getAttribute('hidden'),
      null,
      'F16a: pesan galat field harus terlihat berdampingan dengan aria-invalid'
    );
    assert.match(
      String(nameErr.textContent),
      /requiredFullName/,
      `F16a: pesan field harus education.requiredFullName, dapat "${nameErr.textContent}"`
    );
  });

  it('F16b. nama valid: aria-invalid DIHAPUS saat submit (bukan oleh pohon baru)', async () => {
    const kotak = { get: [], tulis: [] };
    /* POST pertama GAGAL (4xx) supaya formulir TETAP TERBUKA dan node-nya
       tetap node yang sama — lihat catatan blok di atas. */
    let panggilanKe = 0;
    const { host, listener } = await siapkanTambahSantri({
      apiRequest: async (jalur, metode, badan) => {
        if (metode === 'GET') {
          kotak.get.push({ jalur });
          return { students: [], classes: [], limit: 10 };
        }
        panggilanKe += 1;
        kotak.tulis.push({ jalur, metode, badan });
        if (panggilanKe === 1) throw new Error('education.loadFailed: server menolak');
        return { student: { full_name: badan.student.full_name }, created: true };
      }
    });

    const nameInput = cariId(host, 'student-full-name');
    const form = cariId(host, 'tambah-santri-form');

    // Langkah 1: aria-invalid dipasang LANGSUNG di sini, bukan lewat jalur
    // produksi. Kalau prasyarat ini dipasang lewat `:687` (submit dengan nama
    // kosong), F16b ikut memerah saat `:687` disabotase — padahal F16b
    // mengukur PENGHAPUSAN di `:670`, bukan pemasangan. Prasyarat harus bebas
    // dari baris yang sedang diuji supaya kedua asersi independen.
    nameInput.setAttribute('aria-invalid', 'true');
    assert.strictEqual(
      nameInput.getAttribute('aria-invalid'),
      'true',
      'prasyarat F16b: aria-invalid harus terpasang sebelum submit, kalau tidak penghapusan tak terbukti'
    );

    // Langkah 2: nama valid -> jalur submit berjalan dan atribut DIHAPUS di :670.
    nameInput.value = 'Santri Uji F16';
    await kirim(listener);

    assert.strictEqual(
      kotak.tulis.length,
      1,
      `prasyarat F16b: submit kedua harus benar-benar sampai ke apiRequest, dapat ${kotak.tulis.length}`
    );
    assert.strictEqual(
      cariId(host, 'tambah-santri-form'),
      form,
      'prasyarat F16b: pohon TIDAK boleh dibangun ulang, kalau tidak node yang diukur sudah bukan node yang dipakai kode'
    );
    assert.strictEqual(
      nameInput.getAttribute('aria-invalid'),
      null,
      `F16b: aria-invalid harus DIHAPUS (:670) saat nama valid, dapat ${JSON.stringify(nameInput.getAttribute('aria-invalid'))}`
    );
  });
});

/* ================================================================ F19
 *
 * "Setelah G2-8, 'nama berisi spasi saja ditolak' bergantung pada
 * !fullName.trim() dan tidak dijaga asersi apa pun."
 *
 * Perhatikan bedanya dengan K4/K5 di atas: di sana `'  Ahmad Fauzi  '` adalah
 * nama VALID yang harus terkirim APA ADANYA (trim hanya predikat). Di sini
 * yang diuji adalah predikat itu sendiri: seluruh isian spasi harus dibaca
 * sebagai KOSONG.
 */
describe('F19. nama berisi spasi saja ditolak seperti nama kosong', () => {
  it('F19. tiga varian spasi: 0 request + pesan field tampil', async () => {
    for (const SPASI of ['   ', '\t\t', ' \n ']) {
      const kotak = { get: [], tulis: [] };
      const { host, listener } = await siapkanTambahSantri({
        apiRequest: apiRequestPencatat(kotak, () => ({ student: {}, created: true }))
      });

      const nameInput = cariId(host, 'student-full-name');
      const nameErr = cariId(host, 'student-full-name-error');
      nameInput.value = SPASI;

      await kirim(listener);

      assert.strictEqual(
        kotak.tulis.length,
        0,
        `F19: nama ${JSON.stringify(SPASI)} harus DITOLAK tanpa request, dapat ${kotak.tulis.length}`
      );
      assert.strictEqual(
        nameErr.getAttribute('hidden'),
        null,
        `F19: pesan field harus terlihat untuk nama ${JSON.stringify(SPASI)}`
      );
      assert.match(
        String(nameErr.textContent),
        /requiredFullName/,
        `F19: pesan harus education.requiredFullName, dapat "${nameErr.textContent}"`
      );
      /* `aria-invalid` SENGAJA TIDAK diasersi di sini (Q222): F19 menguji
         PENOLAKAN spasi, dan atribut itu sudah dijaga F16a. Menjaganya di dua
         tempat membuat sabotase `:687` memerahkan F19 juga, sehingga "F19
         menguji penolakan" tak bisa dibedakan dari "F19 menguji aria-invalid". */
    }
  });

  it('F19-kontrol. nama yang punya satu huruf di antara spasi TETAP dikirim', async () => {
    /* Kontrol negatif (K2): tanpa ini, "0 request" di atas bisa hijau karena
       sebab lain — misalnya handler menolak SEMUA nama. Satu huruf nyata di
       antara spasi harus lolos gerbang dan terkirim MENTAH. */
    const kotak = { get: [], tulis: [] };
    const { host, listener } = await siapkanTambahSantri({
      apiRequest: apiRequestPencatat(kotak, (badan) => ({ student: badan.student, created: true }))
    });

    cariId(host, 'student-full-name').value = '   A   ';
    await kirim(listener);

    assert.strictEqual(
      kotak.tulis.length,
      1,
      `F19-kontrol: nama "   A   " harus LOLOS gerbang dan mengirim 1 request, dapat ${kotak.tulis.length}`
    );
    assert.strictEqual(
      kotak.tulis[0].badan.student.full_name,
      '   A   ',
      `F19-kontrol: nilainya harus MENTAH, dapat ${JSON.stringify(kotak.tulis[0].badan.student.full_name)}`
    );
  });
});

/* ================================================================ P35
 *
 * P35 = F14 di jalur BATAL. Kode produksinya sudah benar
 * (`education-ui.js:800-803`): handler batal mengosongkan TEKS `formNotice`
 * dan `formError`, LALU memasang `hidden` pada keduanya — pola yang sama
 * dengan G2-6 di jalur submit (`:671-679`). Yang tidak ada hanyalah asersi.
 *
 * MENGAPA HANDLER BATAL DIUJI LANGSUNG, BUKAN LEWAT GEJALA AKHIRNYA:
 * satu-satunya efek yang terlihat dari luar adalah `formHost` tertutup, dan
 * itu sudah dikerjakan baris `:804` sendirian. Kalau pesan basi tidak
 * dibersihkan, gejala akhirnya TETAP "tertutup" — jadi uji yang hanya
 * memeriksa form tertutup akan hijau meski `:800-803` dihapus seluruhnya.
 * Karena itu pendengar `click` tombol batal dipanggil langsung, dan yang
 * diukur adalah node pesannya.
 *
 * MENGAPA DUA JALUR (a dan b): `formNotice` dan `formError` tidak pernah
 * berisi bersamaan — setiap submit mengosongkan notice di awal (`:678-679`),
 * jadi galat submit hanya mengisi `formError`, dan `created:false` hanya
 * mengisi `formNotice`. Satu jalur saja akan meninggalkan separuh asersi
 * mengukur node yang kebetulan sudah kosong sejak build, yaitu hijau yang
 * tidak mengukur pengosongan. Dua jalur membuat keempat baris `:800-803`
 * terukur: (a) menguji `formError`, (b) menguji `formNotice`.
 *
 * MENGAPA `getAttribute('hidden') === ''` DAN BUKAN `hasAttribute`:
 * tiruan elemen TIDAK punya `hasAttribute` dan Proxy-nya melempar untuk
 * properti di luar API_ELEMEN (cacat tiruan yang sudah dicatat sebagai C1).
 * Memperluas tiruan hanya untuk asersi ini ditolak (Q84). Produksi memasang
 * atributnya dengan `setAttribute('hidden', '')`, dan tiruan menyimpan
 * `String(nilai)` lalu mengembalikan nilai yang sama (terverifikasi), jadi
 * `=== ''` adalah bentuk yang tepat — bukan `!== null` yang juga menerima
 * nilai lain.
 */
describe('P35. handler batal mengosongkan TEKS + memasang hidden pada notice & error', () => {
  /**
   * Buka formulir lewat tombol Tambah (bukan dengan mengubah state), isi
   * kedua field, lalu submit dengan jawaban POST yang ditentukan pemanggil.
   * Kedua cabang yang dipakai di bawah TIDAK memanggil `reload()`, jadi pohon
   * tidak dibangun ulang dan node pesan tetap node yang sama.
   */
  async function siapkanDenganPesan(jawabTulis) {
    const apiRequest = async (jalur, metode, badan) => {
      if (metode === 'GET') return { students: [], classes: [], limit: 10 };
      return jawabTulis(badan);
    };
    const { host, listener } = await siapkanTambahSantri({ apiRequest });

    ambilListenerKlik(cariId(host, 'btn-tambah-santri'))({});
    cariId(host, 'student-full-name').value = 'Santri Uji';
    // F11: jalur sukses wajib mengisi Nomor Induk, kalau tidak gerbang
    // validasi lain yang dijalani dan POST tidak pernah terkirim.
    cariId(host, 'student-nomor-induk').value = '1234/2024';

    await kirim(listener);

    return { host, form: cariId(host, 'tambah-santri-form') };
  }

  it('P35a. galat submit: formError berisi -> batal mengosongkan teks + memasang hidden', async () => {
    const { host, form } = await siapkanDenganPesan(() => {
      throw new Error('Failed to fetch');
    });
    const formNotice = cariId(host, 'education-form-notice');
    const formError = cariId(host, 'education-form-error');

    /* PRASYARAT (Q198): tanpa ini asersi di bawah bisa hijau karena node-nya
       memang sudah kosong/tersembunyi sejak buildSections(), bukan karena
       handler batal membersihkannya. */
    assert.notStrictEqual(
      formError.textContent,
      '',
      'PRASYARAT: galat submit harus mengisi formError lebih dulu'
    );
    assert.strictEqual(
      formError.getAttribute('hidden'),
      null,
      'PRASYARAT: galat submit harus melepas hidden formError lebih dulu'
    );

    // PRASYARAT: tombol batal ada tepat satu dan pendengar click-nya terpasang.
    const btnBatal = cariTombolBatal(form);
    const klikBatal = ambilListenerKlik(btnBatal);
    assert.strictEqual(typeof klikBatal, 'function', 'handler batal harus berupa fungsi');

    klikBatal({});

    assert.strictEqual(
      formNotice.textContent,
      '',
      `P35: teks formNotice harus dikosongkan, dapat ${JSON.stringify(formNotice.textContent)}`
    );
    assert.strictEqual(
      formNotice.getAttribute('hidden'),
      '',
      'P35: hidden harus TERPASANG pada formNotice (C1: tiruan tanpa hasAttribute)'
    );
    assert.strictEqual(
      formError.textContent,
      '',
      `P35: teks formError harus dikosongkan, dapat ${JSON.stringify(formError.textContent)}`
    );
    assert.strictEqual(
      formError.getAttribute('hidden'),
      '',
      'P35: hidden harus TERPASANG pada formError (C1: tiruan tanpa hasAttribute)'
    );
  });

  it('P35b. created:false: formNotice berisi -> batal mengosongkan teks + memasang hidden', async () => {
    const { host, form } = await siapkanDenganPesan(() => ({
      student: { full_name: 'Santri Uji' },
      created: false
    }));
    const formNotice = cariId(host, 'education-form-notice');
    const formError = cariId(host, 'education-form-error');

    assert.notStrictEqual(
      formNotice.textContent,
      '',
      'PRASYARAT: jalur idempoten harus mengisi formNotice lebih dulu'
    );
    assert.strictEqual(
      formNotice.getAttribute('hidden'),
      null,
      'PRASYARAT: jalur idempoten harus melepas hidden formNotice lebih dulu'
    );

    const klikBatal = ambilListenerKlik(cariTombolBatal(form));
    klikBatal({});

    assert.strictEqual(
      formNotice.textContent,
      '',
      `P35: teks formNotice harus dikosongkan, dapat ${JSON.stringify(formNotice.textContent)}`
    );
    assert.strictEqual(
      formNotice.getAttribute('hidden'),
      '',
      'P35: hidden harus TERPASANG pada formNotice (C1: tiruan tanpa hasAttribute)'
    );
    assert.strictEqual(
      formError.textContent,
      '',
      `P35: teks formError harus dikosongkan, dapat ${JSON.stringify(formError.textContent)}`
    );
    assert.strictEqual(
      formError.getAttribute('hidden'),
      '',
      'P35: hidden harus TERPASANG pada formError (C1: tiruan tanpa hasAttribute)'
    );
  });
});

/* ================================================================ F22
 *
 * "public/src/app.js:26-31 menelan galat tanpa jejak: catch {
 * state.unitAccess[u.unit_id] = []; } ... penolakan izin, unit tak ditemukan,
 * dan kegagalan jaringan TAMPAK IDENTIK: tombol tidak muncul."
 *
 * JALAN MASUK: `loadProfile()` — jalur NYATA di produksi, tanpa ekspor uji
 * dan tanpa pintu belakang. `loadProfile()` (app.js:707) memanggil
 * `apiRequest('/auth/me')`, menetapkan `state.units` dari jawaban itu, lalu
 * `await loadUnitAccess()` di app.js:721. Satu-satunya yang dipalsukan adalah
 * `fetch`; tidak ada fungsi produksi yang diubah atau dibuka demi uji.
 *
 * Akibatnya `fetch` tiruan WAJIB menjawab setiap jalur yang dipakai
 * `loadProfile()` dan ekornya (`/orgs`, notifikasi, laporan), bukan hanya
 * `/api/units/...`: kalau tidak, `loadProfile()` berhenti sebelum sampai ke
 * `loadUnitAccess()` dan uji menjadi hijau karena alasan yang salah.
 */
describe('F22. loadProfile() meninggalkan jejak galat izin per unit', () => {
  /** Bentuk jawaban yang diterima `apiRequest` (app.js:261). */
  function jawabanSukses(data) {
    return { ok: true, status: 200, json: async () => ({ success: true, data }) };
  }

  /** Jawaban 4xx seperti yang membuat `apiRequest` melempar galat. */
  function jawabanDitolak(status, code) {
    return { ok: false, status, json: async () => ({ success: false, error: code, code }) };
  }

  /** Isi `state.<kunci>` sebagai data biasa (array buatan realm `vm`). */
  function stateSebagaiData(sandbox, kunci) {
    return JSON.parse(vm.runInContext(`JSON.stringify(state.${kunci})`, sandbox));
  }

  /**
   * Sandbox berisi app.js + modul asli, `console` dicatat, dan `fetch`
   * diganti. `loadProfile` wajib terjangkau: ia deklarasi function tingkat
   * atas, jadi menjadi properti global sandbox (sama seperti `loadUnitAccess`).
   */
  function siapkanAppDenganConsole(fetchTiruan) {
    const { sandbox } = siapkanApp();
    assert.strictEqual(
      typeof sandbox.loadProfile,
      'function',
      'loadProfile harus terjangkau dari luar sandbox (deklarasi function tingkat atas)'
    );
    const catatan = [];
    sandbox.console = {
      error: (...arg) => { catatan.push(arg); },
      log: () => {},
      warn: () => {},
      info: () => {},
      debug: () => {}
    };
    sandbox.fetch = fetchTiruan;
    return { sandbox, catatan };
  }

  /**
   * Jalankan `loadProfile()`. Galat di EKOR-nya (notifikasi, laporan) berada
   * di luar lingkup F22 dan tidak boleh menggagalkan uji ini; yang diukur
   * adalah apa yang terjadi SELAMA `loadUnitAccess()` berjalan.
   */
  async function picuLoadProfile(sandbox) {
    try {
      await sandbox.loadProfile();
      return null;
    } catch (err) {
      return err;
    }
  }

  it('F22a. dua unit ditolak 403: satu jejak per unit, dengan unit_id + galat asli', async () => {
    const UNITS = [{ unit_id: 'unt_aa', unit_name: 'Unit AA' }, { unit_id: 'unt_bb', unit_name: 'Unit BB' }];
    const { sandbox, catatan } = siapkanAppDenganConsole(async (url) => {
      const u = String(url);
      if (u.includes('/api/auth/me')) {
        return jawabanSukses({
          user: { fullName: 'Pengguna Uji', email: 'uji@contoh.test' },
          units: UNITS
        });
      }
      if (u.includes('/api/units/')) return jawabanDitolak(403, 'FORBIDDEN');
      if (u.includes('/api/orgs')) return jawabanSukses({ organizations: [] });
      return jawabanSukses({});
    });

    await picuLoadProfile(sandbox);

    /* PRASYARAT: `loadUnitAccess()` benar-benar berjalan. Tanpa pemeriksaan
       ini, "2 jejak" bisa saja berasal dari jalur lain di `loadProfile()`. */
    assert.strictEqual(
      catatan.length,
      2,
      `F22a: harus ada TEPAT 2 jejak (satu per unit gagal), dapat ${catatan.length} — jejak: ${catatan.map((a) => String(a[0])).join(' | ')}`
    );

    for (const u of UNITS) {
      const jumlah = catatan.filter((arg) => String(arg[0]).includes(u.unit_id)).length;
      assert.strictEqual(
        jumlah,
        1,
        `F22a: unit_id ${u.unit_id} harus muncul TEPAT sekali di jejak, dapat ${jumlah}`
      );
    }

    /* Konteks galatnya: argumen kedua harus objek galat asli, bukan string
       kosong. Tanpa ini, "ada jejak" bisa dipenuhi pesan tanpa sebab. */
    const asli = catatan.map((arg) => arg[1]);
    assert.strictEqual(
      asli.filter((e) => e && typeof e.message === 'string').length,
      2,
      `F22a: kedua jejak harus membawa objek galat, dapat ${asli.map((e) => Object.prototype.toString.call(e)).join(', ')}`
    );
    for (const galat of asli) {
      assert.strictEqual(
        galat.status,
        403,
        `F22a: status galat asli harus diteruskan (403), dapat ${galat.status}`
      );
    }

    const izin = stateSebagaiData(sandbox, 'unitAccess');
    assert.deepStrictEqual(
      izin,
      { unt_aa: [], unt_bb: [] },
      'F22a: izin unit yang gagal tetap harus dikosongkan (arah gagal yang aman)'
    );
  });

  it('F22b. satu unit ditolak satu unit berhasil: jejak hanya untuk yang gagal', async () => {
    /* Kontrol arah sebaliknya: kalau `console.error` dipanggil di luar
       `catch` (mis. setiap kali), uji ini memerah. */
    const { sandbox, catatan } = siapkanAppDenganConsole(async (url) => {
      const u = String(url);
      if (u.includes('/api/auth/me')) {
        return jawabanSukses({
          user: { fullName: 'Pengguna Uji', email: 'uji@contoh.test' },
          units: [{ unit_id: 'unt_gagal' }, { unit_id: 'unt_ok' }]
        });
      }
      if (u.includes('/api/units/unt_gagal')) return jawabanDitolak(403, 'FORBIDDEN');
      if (u.includes('/api/units/unt_ok')) {
        return jawabanSukses({ userAccess: { permissions: ['member:view'] } });
      }
      if (u.includes('/api/orgs')) return jawabanSukses({ organizations: [] });
      return jawabanSukses({});
    });

    await picuLoadProfile(sandbox);

    assert.strictEqual(
      catatan.length,
      1,
      `F22b: hanya unit yang GAGAL yang boleh meninggalkan jejak, dapat ${catatan.length}`
    );
    assert.match(
      String(catatan[0][0]),
      /unt_gagal/,
      `F22b: jejak harus menyebut unit yang gagal, dapat "${catatan[0][0]}"`
    );
    assert.doesNotMatch(
      String(catatan[0][0]),
      /unt_ok/,
      'F22b: unit yang berhasil tidak boleh disebut di jejak galat'
    );

    const izin = stateSebagaiData(sandbox, 'unitAccess');
    assert.deepStrictEqual(
      izin.unt_gagal,
      [],
      'F22b: unit gagal tetap dikosongkan'
    );
    assert.deepStrictEqual(
      izin.unt_ok,
      ['member:view'],
      'F22b: unit yang berhasil harus menyimpan izinnya (kontrol: pengosongan tidak boleh menyeluruh)'
    );
  });

  it('F22c. semua unit berhasil: console.error TIDAK dipanggil sama sekali', async () => {
    const { sandbox, catatan } = siapkanAppDenganConsole(async (url) => {
      const u = String(url);
      if (u.includes('/api/auth/me')) {
        return jawabanSukses({
          user: { fullName: 'Pengguna Uji', email: 'uji@contoh.test' },
          units: [{ unit_id: 'unt_ok' }]
        });
      }
      if (u.includes('/api/units/unt_ok')) {
        return jawabanSukses({ userAccess: { permissions: [] } });
      }
      if (u.includes('/api/orgs')) return jawabanSukses({ organizations: [] });
      return jawabanSukses({});
    });

    await picuLoadProfile(sandbox);

    assert.deepStrictEqual(
      catatan,
      [],
      `F22c: jalur sehat tidak boleh menulis ke konsol, dapat ${catatan.length} jejak`
    );
  });
});

/* ================================================================ F20
 *
 * F20 berasal dari bukti X2 di DOM nyata: `label grup for="student-gender" |
 * #student-gender ada: false` — label yang menunjuk id yang tidak pernah
 * dipasang. Kode produksi saat ini SUDAH BENAR (`education-ui.js:582-584`):
 * label grup gender hanya berisi teks `education.genderLabel` TANPA `for`,
 * dan dua label opsi menunjuk `student-gender-L` / `student-gender-P` yang
 * memang dipasang di baris `:595` / `:611`. Yang tidak ada hanyalah asersi,
 * jadi uji di bawah mengunci keadaan benar itu.
 *
 * MENGAPA `for` KOSONG PADA LABEL GRUP ADALAH BENTUK YANG BENAR: label grup
 * bukan label sebuah kontrol tunggal — ia judul untuk sekelompok radio.
 * Satu-satunya `for` yang sah untuk sebuah radio adalah id radio itu, dan
 * `student-gender` bukan id apa pun (yang ada `student-gender-L` dan
 * `student-gender-P`). Menambahkan `for="student-gender"` karena itu membuat
 * label MATI: klik teks tidak memilih apa pun. Persis itulah sabotase yang
 * dipakai untuk membuktikan asersi ini mengukur.
 *
 * MENGAPA DUA UJI: F20 menuntut DUA hal yang berbeda — (1) label grup tidak
 * punya `for` menggantung, (2) label opsi menunjuk id yang ADA. Satu uji
 * untuk keduanya akan menyembunyikan mana yang rusak saat memerah.
 *
 * CARA MENGENALI LABEL DI TIRUAN: `createElement` tiruan tidak menyimpan nama
 * tag (cacat tiruan, C1), jadi label dikenali dari STRUKTUR: anak grup gender
 * yang TIDAK punya atribut `name` adalah label; radio-nya punya
 * `name="student-gender"`. Tidak ada perluasan tiruan untuk asersi ini.
 */
describe('F20. label grup gender tanpa for menggantung; label opsi menunjuk id radio yang ada', () => {
  /**
   * Grup gender = satu-satunya anak `form` yang POHONNYA memuat radio ber-id
   * `student-gender-L`. Mengembalikan grupnya dan daftar LABEL-nya.
   *
   * PENCARIAN GRUP REKURSIF, BUKAN ANAK LANGSUNG (R1): setelah radio dan
   * labelnya dibungkus `div.form-radio-row`, radio berhenti menjadi anak
   * langsung grup. Pencarian yang menuntut `children.some(...)` langsung
   * karena itu tidak lagi menemukan grupnya sama sekali — prasyarat ini yang
   * memerah lebih dulu, bukan asersi `for`-nya. `semuaId` menelusuri sampai
   * kedalaman berapa pun, jadi kedalaman markup TIDAK lagi ikut menentukan
   * hasil. Yang diukur tetap sama: grupnya ada, dan labelnya tiga.
   */
  async function ambilGrupGender() {
    const { host } = await siapkanTambahSantri();
    const form = cariId(host, 'tambah-santri-form');
    const grup = (form.children || []).find(
      (n) => semuaId(n, 'student-gender-L').length === 1
    );
    assert.ok(
      grup,
      'PRASYARAT: harus ada satu grup di dalam form yang memuat radio student-gender-L'
    );

    /* Label dikenali dari STRUKTUR, dua syarat sekaligus: (1) tidak punya
       atribut `name` — radio punya `name="student-gender"`; (2) adalah DAUN
       (`children` kosong) — pembungkus baris `.form-radio-row` punya anak,
       jadi ia tidak ikut terhitung walaupun juga tanpa `name`. Tiruan tidak
       menyimpan nama tag (cacat C1), jadi ini satu-satunya cara mengenali
       label TANPA membaca `textContent` — membaca teks untuk menemukan label
       akan membuat asersi teks di F20a/F20b mengukur dirinya sendiri.

       Penelusurannya REKURSIF karena dua label opsi kini sedalam dua tingkat
       dari grup. Jumlahnya tetap dituntut TIGA: asersi jumlah ini yang
       menjaga agar label tidak bisa "menghilang" dari hitungan hanya karena
       strukturnya berubah. */
    const label = [];
    (function kumpulkan(node) {
      for (const anak of node.children || []) {
        const punyaNama = anak.getAttribute('name') !== null;
        const daun = !anak.children || anak.children.length === 0;
        if (!punyaNama && daun) label.push(anak);
        kumpulkan(anak);
      }
    })(grup);

    assert.strictEqual(
      label.length,
      3,
      `PRASYARAT: grup gender harus punya TIGA label (grup + L + P), dapat ${label.length}`
    );
    return { host, grup, label };
  }

  it('F20a. label grup gender TIDAK punya for — tidak ada for yang menggantung', async () => {
    const { host, label } = await ambilGrupGender();

    const tanpaFor = label.filter((n) => n.getAttribute('for') === null);
    assert.strictEqual(
      tanpaFor.length,
      1,
      `F20: hanya label grup yang boleh tanpa for, dapat ${tanpaFor.length} label tanpa for`
    );
    assert.strictEqual(
      String(tanpaFor[0].textContent),
      'education.genderLabel',
      `F20: label tanpa for harus label GRUP gender, dapat ${JSON.stringify(String(tanpaFor[0].textContent))}`
    );

    /* Setiap `for` yang ADA harus menunjuk id yang benar-benar ada di pohon.
       Inilah yang menangkap `for="student-gender"`: id itu tidak pernah
       dipasang, jadi labelnya menggantung.

       PENCARIAN DI `host`, BUKAN DI NODE LABEL: `semuaId` menelusuri
       `children`, dan sebuah `<label>` tidak punya anak. Mencari dari node
       label membuat SETIAP `for` tampak menggantung — pemanggilan pertama
       asersi ini memerah justru karena `student-gender-L` dan
       `student-gender-P` dilaporkan tidak ada, padahal keduanya ada di dalam
       form. Yang sah diukur adalah keberadaan id di SELURUH pohon formulir. */
    const menggantung = label
      .filter((n) => n.getAttribute('for') !== null)
      .filter((n) => semuaId(host, n.getAttribute('for')).length === 0);
    assert.deepStrictEqual(
      menggantung.map((n) => n.getAttribute('for')),
      [],
      'F20: tidak boleh ada label ber-for yang menunjuk id tidak ada'
    );
  });

  it('F20b. label opsi L/P menunjuk id radio yang ADA dan berisi teks yang benar', async () => {
    const { host, label } = await ambilGrupGender();

    const berFor = label.filter((n) => n.getAttribute('for') !== null);
    assert.deepStrictEqual(
      berFor.map((n) => n.getAttribute('for')).sort(),
      ['student-gender-L', 'student-gender-P'],
      `F20: label opsi harus menunjuk student-gender-L/P, dapat ${JSON.stringify(
        berFor.map((n) => n.getAttribute('for'))
      )}`
    );

    const teks = new Map(berFor.map((n) => [n.getAttribute('for'), String(n.textContent)]));
    assert.strictEqual(
      teks.get('student-gender-L'),
      'education.genderL',
      `F20: label student-gender-L harus berisi education.genderL, dapat ${JSON.stringify(
        teks.get('student-gender-L')
      )}`
    );
    assert.strictEqual(
      teks.get('student-gender-P'),
      'education.genderP',
      `F20: label student-gender-P harus berisi education.genderP, dapat ${JSON.stringify(
        teks.get('student-gender-P')
      )}`
    );

    // Target `for` benar-benar ADA dan benar-benar radio dengan nilai yang benar.
    for (const target of ['student-gender-L', 'student-gender-P']) {
      const radio = cariId(host, target);
      assert.strictEqual(
        radio.getAttribute('name'),
        'student-gender',
        `F20: #${target} harus radio bernama student-gender`
      );
    }
    assert.strictEqual(cariId(host, 'student-gender-L').value, 'L', 'F20: nilai radio L harus "L"');
    assert.strictEqual(cariId(host, 'student-gender-P').value, 'P', 'F20: nilai radio P harus "P"');
  });
});

/* ================================================================ R1
 *
 * R1 — RADIO JENIS KELAMIN: satu baris per opsi.
 *
 * KEADAAN KODE: `genderGrp` adalah `.form-group`, yaitu `display: flex;
 * flex-direction: column` (app.css). Selama radio dan labelnya diletakkan
 * sebagai SAUDARA LANGSUNG grup, keduanya menjadi dua baris penuh yang
 * terpisah jarak `gap` — bulatan radio di satu baris, teksnya di baris
 * berikutnya. Itulah yang terlihat pada tangkapan layar B8a/B8b di 390x844.
 *
 * YANG BISA DAN TIDAK BISA DIUKUR DI SINI: tiruan tidak punya CSS sama
 * sekali — `getComputedStyle` tidak ada, jadi `display: flex` pada
 * `.form-radio-row` TIDAK bisa diperiksa dari uji ini. Yang diukur adalah
 * STRUKTUR DOM yang membuat CSS itu punya sasaran: pasangan radio+label
 * berada dalam SATU pembungkus, dan pembungkusnya berkelas `.form-radio-row`.
 * Kalau pembungkusnya dicabut, CSS-nya tidak lagi mengenai apa pun dan asersi
 * ini memerah.
 *
 * CACAT TIRUAN YANG HARUS DITAHAN DI SINI: tidak ada `parentNode` (tiruan
 * hanya menyimpan `children`), jadi induk dicari dengan menelusuri pohon dan
 * mencari node yang daftar anaknya memuat target.
 */
describe('R1. radio dan label gender berada dalam satu pembungkus baris', () => {
  /** Induk dari `target` di dalam `akar`, hasil penelusuran anak (tanpa parentNode). */
  function cariInduk(akar, target) {
    const hasil = [];
    (function telusuri(node) {
      for (const anak of node.children || []) {
        if (anak === target) hasil.push(node);
        telusuri(anak);
      }
    })(akar);
    return hasil;
  }

  function kelas(node) {
    return String((node && node.className) || '').split(/\s+/).filter(Boolean);
  }

  /** Semua node ber-kelas `form-radio-row` di dalam `akar`. */
  function semuaBarisRadio(akar) {
    const hasil = [];
    (function telusuri(node) {
      for (const anak of node.children || []) {
        if (kelas(anak).includes('form-radio-row')) hasil.push(anak);
        telusuri(anak);
      }
    })(akar);
    return hasil;
  }

  /* Asersi STRUKTUR MURNI untuk satu opsi: radio dan labelnya berada dalam SATU
     pembungkus berkelas `.form-radio-row` yang hanya berisi dua node itu. Teks
     tidak dibaca di sini — F20a/F20b yang menguncinya. */
  function periksaOpsi(host, form, id) {
      const radio = cariId(host, id);

      /* Label opsi dikenali dari `for`-nya, bukan dari teks: asersi ini tidak
         boleh bergantung pada isi teks yang diperiksa F20b. */
      const label = [];
      (function telusuri(node) {
        for (const anak of node.children || []) {
          if (anak.getAttribute('for') === id) label.push(anak);
          telusuri(anak);
        }
      })(form);
      assert.strictEqual(
        label.length,
        1,
        `R1: harus ada tepat satu label for=${id}, dapat ${label.length}`
      );

      const indukRadio = cariInduk(form, radio);
      const indukLabel = cariInduk(form, label[0]);
      assert.strictEqual(
        indukRadio.length,
        1,
        `R1: #${id} harus punya tepat satu induk, dapat ${indukRadio.length}`
      );
      assert.strictEqual(
        indukLabel.length,
        1,
        `R1: label for=${id} harus punya tepat satu induk, dapat ${indukLabel.length}`
      );

      /* Inilah inti R1: satu pembungkus yang SAMA untuk radio dan labelnya.
         Kalau keduanya kembali menjadi saudara langsung grup, induknya berbeda
         (dua-duanya grup) dan asersi ini memerah. */
      assert.strictEqual(
        indukRadio[0],
        indukLabel[0],
        `R1: #${id} dan label for=${id} harus berada dalam SATU pembungkus yang sama`
      );

      // Pembungkusnya harus berkelas yang dituju CSS.
      assert.ok(
        kelas(indukRadio[0]).includes('form-radio-row'),
        `R1: pembungkus #${id} harus berkelas form-radio-row, dapat ${JSON.stringify(
          indukRadio[0].className
        )}`
      );

      // Pembungkus hanya memuat radio + labelnya; bukan wadah untuk semua opsi.
      assert.strictEqual(
        (indukRadio[0].children || []).length,
        2,
        `R1: pembungkus #${id} harus memuat tepat DUA node (radio + label), dapat ${
          (indukRadio[0].children || []).length
        }`
      );
  }

  it('R1-L. radio L dan labelnya satu pembungkus .form-radio-row', async () => {
    const { host } = await siapkanTambahSantri();
    const form = cariId(host, 'tambah-santri-form');
    periksaOpsi(host, form, 'student-gender-L');
  });

  it('R1-P. radio P dan labelnya satu pembungkus .form-radio-row', async () => {
    const { host } = await siapkanTambahSantri();
    const form = cariId(host, 'tambah-santri-form');
    periksaOpsi(host, form, 'student-gender-P');
  });

  it('R1-judul. judul kelompok gender di luar pembungkus baris opsi', async () => {
    const { host } = await siapkanTambahSantri();
    const form = cariId(host, 'tambah-santri-form');

    /* Judul kelompok TIDAK boleh ikut dibungkus: ia judul, bukan opsi. Diukur
       TANPA membaca teks — F20a sudah mengunci teksnya. Yang diukur di sini
       murni struktur: (1) label daun tanpa `for` di dalam GRUP GENDER ada
       TEPAT SATU (judul kelompok), dan (2) induknya bukan pembungkus baris
       opsi.

       CACAKAN YANG SUDAH TERJADI, JANGAN DIULANG: pemeriksaan (1) sempat
       dijalankan pada SELURUH form dan memerah dengan "dapat 9" — form
       Tambah Santri punya banyak judul kelompok lain (nama, nama panggilan,
       nomor induk, ...). Cakupan yang benar adalah GRUP GENDER saja, dengan
       radio `student-gender-L` sebagai jangkar. Mengunci angka 9 akan rapuh
       (berubah setiap ada judul kelompok baru) dan tidak menguji gender
       sama sekali.

       (1) tetap berguna walau F20a ada: F20a hanya menuntut "ada satu label
       tanpa for" DI DALAM grup; kalau salah satu label opsi kehilangan `for`,
       jumlahnya menjadi DUA dan asersi ini memerah. Asersi ini juga yang
       menahan judul agar tidak ikut dibungkus (2): judul di dalam
       `.form-radio-row` berubah menjadi baris opsi tanpa pilihan. */
    const grupGender = (form.children || []).find(
      (n) => semuaId(n, 'student-gender-L').length === 1
    );
    assert.ok(grupGender, 'R1: PRASYARAT grup gender harus ada di dalam form');

    const labelTanpaFor = [];
    (function telusuri(node) {
      for (const anak of node.children || []) {
        const daun = !anak.children || anak.children.length === 0;
        if (daun && anak.getAttribute('for') === null && anak.getAttribute('name') === null) {
          labelTanpaFor.push(anak);
        }
        telusuri(anak);
      }
    })(grupGender);

    assert.strictEqual(
      labelTanpaFor.length,
      1,
      `R1: harus ada TEPAT SATU label tanpa for di grup gender (judul kelompok), dapat ${labelTanpaFor.length}`
    );

    const indukJudul = cariInduk(form, labelTanpaFor[0]);
    assert.strictEqual(
      indukJudul.length,
      1,
      `R1: judul kelompok harus punya tepat satu induk, dapat ${indukJudul.length}`
    );
    assert.ok(
      !kelas(indukJudul[0]).includes('form-radio-row'),
      'R1: judul kelompok TIDAK boleh berada di dalam pembungkus baris opsi'
    );
  });

  /* Dijalankan PALING AKHIR dan terpisah: kalau jumlah baris bukan dua, tes L
     dan P di atas bisa lolos karena alasan yang salah (mis. kedua opsi
     dibungkus SATU wadah besar yang sama — "satu pembungkus" jadi benar, tetapi
     tetap satu baris panjang). Dulu asersi ini diletakkan di awal sehingga
     memerahkan seluruh tes lebih dulu dan MENUTUPI asersi per-opsi; sekarang ia
     berdiri sendiri supaya sabotase L/P terbaca di tesnya masing-masing. */
  it('R1-jumlah. dua radio gender L dan P ada di dalam form', async () => {
    const { host } = await siapkanTambahSantri();
    const form = cariId(host, 'tambah-santri-form');

    /* KENAPA BUKAN HITUNGAN `.form-radio-row`: menghitung baris mengukur HAL
       YANG SAMA dengan R1-L/R1-P (duplikasi cakupan, Q222). Waktu salah satu
       baris dibongkar, hitungannya turun ke 1 dan tes ini ikut memerah —
       sehingga sabotase L/P tidak bisa dibaca sendirian dan asersi ini tidak
       menambah daya uji apa pun.

       Yang diukur di sini adalah PRASYARATnya, bukan hasil pembungkusan:
       KEDUA radio gender harus ada di dalam form, masing-masing tepat satu.
       Membongkar pembungkus tidak menghilangkan radio maupun `id`-nya, jadi
       tes ini tetap hijau saat L atau P disabotase — dan tetap memerah bila
       ada opsi yang hilang seluruhnya (regresi yang tidak tertangkap R1-L/P). */
    for (const id of ['student-gender-L', 'student-gender-P']) {
      const radio = cariId(host, id);
      assert.ok(radio, `R1: radio #${id} harus ada di dalam form`);
      assert.strictEqual(
        radio.getAttribute('name'),
        'student-gender',
        `R1: radio #${id} harus bernama student-gender, dapat ${JSON.stringify(
          radio.getAttribute('name')
        )}`
      );
    }

    const grupGender = (form.children || []).find(
      (n) => semuaId(n, 'student-gender-L').length === 1
    );
    assert.ok(grupGender, 'R1: PRASYARAT grup gender harus ada di dalam form');
  });
});

/* ================================================================ F18
 *
 * F18: nama panggilan (nickname) harus MENYEBERANG batas modul apa adanya —
 * satu keluarga dengan G2-7 (`registration_no`, lihat uji I6). Trim adalah
 * milik SERVER.
 *
 * KEADAAN KODE: `education-ui.js:714` menjalankan
 * `nicknameKlien.trim() ? nicknameKlien : null`. Perhatikan bentuknya:
 * `trim()` dipakai sebagai PREDIKAT KEKOSONGAN (Q241) — yang dikirim adalah
 * `nicknameKlien` MENTAH, bukan hasil trim. Jadi kode ini SUDAH BENAR; yang
 * hilang hanya asersi. Sabotase yang membuktikan asersi ini hidup adalah
 * mengubahnya menjadi `nicknameKlien.trim() ? nicknameKlien.trim() : null`
 * (trim sebagai TRANSFORMASI) — persis kesalahan yang dilarang Q241.
 *
 * MENGAPA TIGA UJI: (a) spasi tepi harus SELAMAT — ini inti F18; (b) isi
 * spasi semua harus menjadi null — ini mengunci bahwa predikat kekosongan
 * masih bekerja, supaya perbaikan "hapus trim" tidak diam-diam mengirim
 * "   " sebagai nickname; (c) kosong harus tetap null — kontrol bahwa
 * perilaku lama tidak berubah.
 *
 * BATAS: uji ini membuktikan KLIEN meneruskan apa adanya. Trim di sisi SERVER
 * dan verbatim PENYIMPANAN dibuktikan uji integrasi, bukan di sini.
 */
describe('F18. nickname dikirim VERBATIM — trim hanya predikat kekosongan', () => {
  /** Isi formulir, submit satu kali, kembalikan `badan.student` yang terkirim. */
  async function kirimDenganNickname(nilaiNick) {
    const kotak = [];
    const apiRequest = async (jalur, metode, badan) => {
      if (metode === 'GET') return { students: [], classes: [], limit: 10 };
      kotak.push({ metode, badan });
      return { student: { full_name: 'Santri Uji' }, created: true };
    };
    const { host, listener } = await siapkanTambahSantri({ apiRequest });

    ambilListenerKlik(cariId(host, 'btn-tambah-santri'))({});
    cariId(host, 'student-full-name').value = 'Santri Uji';
    // F11: jalur sukses wajib mengisi Nomor Induk, kalau tidak POST tidak terkirim.
    cariId(host, 'student-nomor-induk').value = '1234/2024';
    cariId(host, 'student-nickname').value = nilaiNick;

    await kirim(listener);

    assert.strictEqual(kotak.length, 1, `PRASYARAT: harus tepat satu POST, dapat ${kotak.length}`);
    return kotak[0].badan.student;
  }

  it('F18a. nickname dengan spasi tepi dikirim APA ADANYA (tidak di-trim klien)', async () => {
    const NICK_SPASI = '  Ahmad  ';
    const student = await kirimDenganNickname(NICK_SPASI);

    assert.strictEqual(
      student.nickname,
      NICK_SPASI,
      `F18: nickname harus terkirim VERBATIM, dapat ${JSON.stringify(student.nickname)}`
    );
  });

  it('F18b. nickname berisi spasi semua -> null (trim sebagai PREDIKAT, bukan transformasi)', async () => {
    const student = await kirimDenganNickname('     ');

    assert.strictEqual(
      student.nickname,
      null,
      `F18: nickname spasi semua harus menjadi null, dapat ${JSON.stringify(student.nickname)}`
    );
  });

  it('F18c. nickname kosong -> null (kontrol: perilaku lama tidak berubah)', async () => {
    const student = await kirimDenganNickname('');

    assert.strictEqual(
      student.nickname,
      null,
      `F18: nickname kosong harus tetap null, dapat ${JSON.stringify(student.nickname)}`
    );
  });
});

describe('B5. form Tambah Santri mematikan validasi native dan memakai pesan aplikasi', () => {
  /* B5 punya DUA sisi dan keduanya harus terkunci di sini:
     (1) `novalidate` membuat peramban TIDAK memblokir submit lebih dulu.
         Tanpa atribut itu, balon bawaan peramban ("Please fill out this
         field.") muncul dan pesan aplikasi di dekat field tidak pernah
         tercapai — kalimatnya juga tidak mengikuti bahasa antarmuka.
     (2) karena peramban tidak lagi menahan, validasi JavaScript-lah yang
         harus menolak nama kosong DAN memunculkan pesan aplikasi.
     Mengunci hanya salah satu tidak membuktikan B5 (Q222): (1) saja bisa
     hijau walau validasi JS mati, (2) saja bisa hijau di tiruan DOM walau
     peramban nyata memblokir lebih dulu. */
  it('B5. form punya novalidate DAN nama kosong ditolak pesan aplikasi', async () => {
    const kotak = { get: [], tulis: [] };
    const { host, form, listener } = await siapkanTambahSantri({
      apiRequest: apiRequestPencatat(kotak, () => ({ student: {}, created: true }))
    });

    const nameErr = cariId(host, 'student-full-name-error');

    /* PRASYARAT (Q198): pesan field harus SUDAH tersembunyi sebelum submit,
       kalau tidak "terlihat sesudah submit" tidak membedakan apa pun. */
    assert.notStrictEqual(
      nameErr.getAttribute('hidden'),
      null,
      'prasyarat: #student-full-name-error harus sudah tersembunyi sebelum submit'
    );

    /* SISI 1 — atribut `novalidate` benar-benar terpasang di form. */
    assert.notStrictEqual(
      form.getAttribute('novalidate'),
      null,
      'B5-1: form #tambah-santri-form harus punya atribut novalidate, '
        + 'kalau tidak peramban memblokir submit lebih dulu dan pesan aplikasi tidak pernah muncul'
    );

    /* SISI 2 — validasi JavaScript berjalan: nama kosong ditolak pesan aplikasi. */
    cariId(host, 'student-full-name').value = '';
    await kirim(listener);

    assert.strictEqual(
      kotak.tulis.length,
      0,
      `B5-2: nama kosong tidak boleh mengirim request, dapat ${kotak.tulis.length}`
    );
    assert.strictEqual(
      nameErr.getAttribute('hidden'),
      null,
      'B5-2: pesan aplikasi #student-full-name-error harus TERLIHAT sesudah submit nama kosong'
    );
    assert.match(
      String(nameErr.textContent),
      /requiredFullName/,
      `B5-2: pesan harus education.requiredFullName, dapat "${nameErr.textContent}"`
    );
  });
});

