/* Panel Pendidikan — modul antarmuka BACA-SAJA.
 *
 * Dipisahkan dari app.js dengan alasan yang sama seperti inventory-ui.js:
 * bentuk permintaan ke server harus bisa diperiksa tanpa menjalankan seluruh
 * aplikasi.
 *
 * Aturan yang dijaga modul ini:
 *   1. Unit yang ditampilkan SELALU unit dari kartu yang diklik, bukan unit
 *      yang sedang terpilih di bar pemilih. Karena itu `unitId` diterima
 *      sebagai parameter `open()` dan disimpan di state modul ini — state
 *      global aplikasi (`state.currentContext` / `contextQuery()`) TIDAK
 *      dibaca dan TIDAK diubah.
 *   2. Hanya GET. Tidak ada formulir, unggahan, ekspor, atau tautan berbagi.
 *   3. Bagian yang izinnya tidak ada tidak dirender sama sekali (bukan
 *      dinonaktifkan, bukan disembunyikan CSS), mengikuti pola tombol
 *      inventaris di app.js.
 *
 * Ketergantungan dari app.js TIDAK diimpor: modul ini skrip klasik tanpa build,
 * jadi helper disuntikkan lewat `init()` (apiRequest, t, can, escapeHtml,
 * escapeAttr, setPanelStatus, getUnits).
 */
(function (global) {
  'use strict';

  /* --------------------------------------------------------------- izin */

  // Kontrak server (workers/index.js):
  //   GET /api/education/students → student:view_all
  //   GET /api/education/classes  → class:view
  //
  // Keduanya izin STAF unit: `student:view_all` adalah enumerasi daftar santri,
  // bukan hak wali. Wali tetap memakai jalur per-anak yang terpisah.
  const PERMISSIONS = {
    students: 'student:view_all',
    classes: 'class:view'
  };

  /**
   * Batas baris bawaan server, dibaca dari `educationService.js`.
   *
   * `DEFAULT_LIMIT = 50`, `MAX_ROWS = 100`, dan respons TIDAK memuat jumlah
   * total. Tanpa angka ini pengguna tidak akan tahu daftar bisa terpotong —
   * dan daftar terpotong tanpa keterangan adalah cacat kebenaran data. Nilainya
   * ditulis di sini hanya untuk keterangan; permintaan tidak mengirim `limit`,
   * jadi server tetap yang menentukan.
   */
  const DEFAULT_LIMIT = 50;

  /* ------------------------------------------------------------- helper */

  let deps = {
    apiRequest: null,
    t: (key) => key,
    can: () => false,
    escapeHtml: (s) => (s == null ? '' : String(s)),
    escapeAttr: (s) => (s == null ? '' : String(s)),
    setPanelStatus: () => {},
    getUnits: () => []
  };

  /**
   * Penanda dependensi sudah terpasang.
   *
   * Tanpa penanda ini, modul yang lupa di-`init()` akan menjawab `can()` dengan
   * `false` dan `apiRequest` dengan `null`, lalu menampilkan "belum ada santri"
   * — kalimat yang sama dengan unit yang memang kosong. Pengguna dan orang yang
   * mendiagnosis tidak bisa membedakan dua keadaan yang sangat berbeda itu,
   * jadi modul menolak menampilkan daftar kosong sebelum tersambung.
   */
  let initialized = false;

  // Penanda `wire()` sudah dipasang. `renderView()` di app.js membangun ulang
  // kartu unit, tetapi panel ini statis di index.html; pendengar yang terpasang
  // dua kali akan menjalankan `reload()` dua kali untuk satu klik.
  let wired = false;

  /**
   * Suntikkan dependensi dari app.js.
   *
   * Idempoten: panggilan kedua diabaikan supaya dependensi yang sudah terpasang
   * tidak tertimpa. Mengembalikan `true` bila dependensi kini terpasang.
   */
  function init(injected) {
    if (initialized || !injected) return initialized;
    deps = Object.assign({}, deps, injected);
    initialized = true;
    return initialized;
  }

  function isInitialized() {
    return initialized;
  }

  function tt(key, params) {
    try {
      const out = deps.t(key, params);
      // Kalau kuncinya tidak ada, I18n mengembalikan kuncinya sendiri. Lebih
      // baik menampilkan kunci itu daripada string kosong yang tak bisa dicari.
      return out == null ? key : String(out);
    } catch {
      return key;
    }
  }

  function esc(value) {
    return deps.escapeHtml(value == null ? '' : value);
  }

  function escAttr(value) {
    return (deps.escapeAttr || deps.escapeHtml)(value == null ? '' : value);
  }

  function can(unitId, permission) {
    try {
      return Boolean(deps.can(unitId, permission));
    } catch {
      return false;
    }
  }

  /* -------------------------------------------------------------- state */

  const state = {
    unitId: '',
    organizationId: '',
    unitName: '',
    loading: false,
    students: [],
    studentsLimit: DEFAULT_LIMIT,
    studentsAllowed: false,
    studentsError: '',
    classes: [],
    classesLimit: DEFAULT_LIMIT,
    classesAllowed: false,
    classesError: ''
  };

  function resetState() {
    state.unitId = '';
    state.organizationId = '';
    state.unitName = '';
    state.loading = false;
    state.students = [];
    state.studentsLimit = DEFAULT_LIMIT;
    state.studentsAllowed = false;
    state.studentsError = '';
    state.classes = [];
    state.classesLimit = DEFAULT_LIMIT;
    state.classesAllowed = false;
    state.classesError = '';
  }

  /* -------------------------------------------------------- permintaan */

  /**
   * Query string untuk GET daftar.
   *
   * `unit_id` dan `organization_id` (bukan camelCase) dipakai karena
   * `educationGuard` di workers/index.js membaca nama itu dari
   * `url.searchParams`. Keduanya berasal dari kartu unit yang diklik, BUKAN
   * dari bar pemilih konteks.
   */
  function buildListQuery({ unitId, organizationId } = {}) {
    const parts = [];
    if (unitId) parts.push(`unit_id=${encodeURIComponent(unitId)}`);
    if (organizationId) parts.push(`organization_id=${encodeURIComponent(organizationId)}`);
    return parts.length ? `?${parts.join('&')}` : '';
  }

  const endpoints = {
    listStudents: (ctx) => `/education/students${buildListQuery(ctx)}`,
    listClasses: (ctx) => `/education/classes${buildListQuery(ctx)}`
  };

  /* --------------------------------------------------------------- DOM */

  function el(id) {
    return typeof document === 'undefined' ? null : document.getElementById(id);
  }

  /* ------------------------------------------------------------ format */

  function genderLabel(gender) {
    if (!gender) return '';
    const key = `education.gender.${gender}`;
    const label = tt(key);
    return label === key ? String(gender) : label;
  }

  function studentStatusLabel(status) {
    if (!status) return '';
    const key = `education.studentStatus.${status}`;
    const label = tt(key);
    return label === key ? String(status) : label;
  }

  /* ------------------------------------------------------------ render */

  /**
   * Keterangan batas baris.
   *
   * Respons daftar memuat `limit` tetapi TIDAK memuat jumlah total, jadi tidak
   * mungkin menulis «menampilkan N dari T». Yang bisa dijamin hanya: berapa
   * baris yang tampil dan berapa batas yang dipakai server. Ketika baris yang
   * tampil mencapai batas, keterangannya diperjelas karena saat itulah
   * kemungkinan data terpotong menjadi nyata.
   */
  function rowsNote(rows, limit) {
    const shown = rows.length;
    const batas = Number(limit) || DEFAULT_LIMIT;
    if (shown >= batas) {
      return tt('education.truncated', { count: shown, limit: batas });
    }
    return tt('education.shown', { count: shown, limit: batas });
  }

  function renderStudents() {
    const box = el('education-students');
    if (!box) return;

    if (!state.studentsAllowed) {
      box.innerHTML = '';
      return;
    }
    if (state.loading) {
      box.innerHTML = `<p class="text-muted small">${esc(tt('education.loading'))}</p>`;
      return;
    }
    if (state.studentsError) {
      box.innerHTML = `<p class="text-muted small">${esc(tt('education.studentsLoadFailed', { error: state.studentsError }))}</p>`;
      return;
    }
    if (!state.students.length) {
      box.innerHTML = `<p class="text-muted small">${esc(tt('education.studentsEmpty'))}</p>`;
      return;
    }

    box.innerHTML = state.students.map((s) => {
      const nama = s.full_name || s.nickname || tt('education.noName');
      const panggilan = s.nickname && s.nickname !== s.full_name
        ? ` &bull; ${esc(s.nickname)}`
        : '';
      const jk = genderLabel(s.gender);
      const status = studentStatusLabel(s.status);
      return `
        <div class="member-item">
          <div class="member-item-head">
            <strong>${esc(nama)}</strong>
            ${status ? `<span class="member-role-tag">${esc(status)}</span>` : ''}
          </div>
          <p class="text-muted small">${esc(s.registration_no || tt('education.noRegistrationNo'))}${panggilan}${jk ? ' &bull; ' + esc(jk) : ''}</p>
        </div>
      `;
    }).join('');

    const note = el('education-students-note');
    if (note) note.textContent = rowsNote(state.students, state.studentsLimit);
  }

  function renderClasses() {
    const box = el('education-classes');
    if (!box) return;

    if (!state.classesAllowed) {
      box.innerHTML = '';
      return;
    }
    if (state.loading) {
      box.innerHTML = `<p class="text-muted small">${esc(tt('education.loading'))}</p>`;
      return;
    }
    if (state.classesError) {
      box.innerHTML = `<p class="text-muted small">${esc(tt('education.classesLoadFailed', { error: state.classesError }))}</p>`;
      return;
    }
    if (!state.classes.length) {
      box.innerHTML = `<p class="text-muted small">${esc(tt('education.classesEmpty'))}</p>`;
      return;
    }

    box.innerHTML = state.classes.map((c) => {
      const nama = c.name || c.code || tt('education.noName');
      const aktif = Number(c.is_active) === 1
        ? tt('education.active')
        : tt('education.inactive');
      const tingkat = c.grade_level ? ` &bull; ${esc(c.grade_level)}` : '';
      return `
        <div class="member-item">
          <div class="member-item-head">
            <strong>${esc(nama)}</strong>
            <span class="member-role-tag${Number(c.is_active) === 1 ? '' : ' is-off'}">${esc(aktif)}</span>
          </div>
          <p class="text-muted small">${esc(c.code || tt('education.noCode'))}${tingkat}</p>
        </div>
      `;
    }).join('');

    const note = el('education-classes-note');
    if (note) note.textContent = rowsNote(state.classes, state.classesLimit);
  }

  /* ------------------------------------------------------- pemuatan */

  async function loadStudents() {
    if (!state.studentsAllowed) return;
    const ctx = { unitId: state.unitId, organizationId: state.organizationId };
    // `apiRequest` di app.js sudah mengembalikan `json.data` (app.js:272), jadi
    // yang tiba di sini adalah isi `data` itu sendiri — bukan seluruh amplop.
    // Sebelumnya baris ini membaca `data.data`, satu lapis terlalu dalam, dan
    // hasilnya selalu `{}` sehingga daftar selalu tampak kosong.
    const data = await deps.apiRequest(endpoints.listStudents(ctx), 'GET');
    const isi = data || {};
    state.students = isi.students || [];
    state.studentsLimit = Number(isi.limit) || DEFAULT_LIMIT;
    state.studentsError = '';
  }

  async function loadClasses() {
    if (!state.classesAllowed) return;
    const ctx = { unitId: state.unitId, organizationId: state.organizationId };
    // Sama seperti loadStudents(): `apiRequest` sudah membuka satu lapis
    // (`json.data`), jadi `.data` kedua di sini selalu `undefined`.
    const data = await deps.apiRequest(endpoints.listClasses(ctx), 'GET');
    const isi = data || {};
    state.classes = isi.classes || [];
    state.classesLimit = Number(isi.limit) || DEFAULT_LIMIT;
    state.classesError = '';
  }

  /**
   * Muat ulang kedua bagian.
   *
   * Galat ditangkap PER BAGIAN, bukan bersama: akun yang hanya memegang
   * `class:view` tetap melihat daftar kelas walau bagian santri tidak diminta,
   * dan kegagalan satu endpoint tidak mengosongkan bagian lain.
   */
  /**
   * Bangun seksi yang IZINNYA DIMILIKI, dari kode, setiap kali dipanggil.
   *
   * Seksi tanpa izin tidak dibuat sama sekali — bukan `hidden`, bukan
   * `disabled`, bukan disembunyikan CSS. Wadah `#education-sections` selalu
   * dikosongkan lebih dulu supaya membuka unit B (izin berbeda) setelah unit A
   * menghasilkan struktur yang benar tanpa memuat ulang halaman.
   *
   * Tidak ada salinan template di memori: kerangka panel di index.html hanya
   * berisi judul dan wadah, jadi markup seksi hanya hidup di fungsi ini.
   */
  function buildSections() {
    const host = el('education-sections');
    if (!host) return;
    host.innerHTML = '';

    const judul = el('education-title');
    if (judul) {
      judul.textContent = state.unitName
        ? tt('education.titleNamed', { unit: state.unitName })
        : tt('education.title');
    }

    const buatSeksi = (subtitleKey, listId, noteId, labelKey) => {
      const sub = document.createElement('h4');
      sub.className = 'members-subtitle';
      sub.id = `${listId}-heading`;
      sub.textContent = tt(subtitleKey);
      host.appendChild(sub);

      const daftar = document.createElement('div');
      daftar.className = 'members-list';
      daftar.id = listId;
      daftar.setAttribute('data-edu-section', labelKey);
      host.appendChild(daftar);

      const catatan = document.createElement('p');
      catatan.className = 'text-muted small';
      catatan.id = noteId;
      host.appendChild(catatan);
    };

    if (state.studentsAllowed) {
      buatSeksi('education.sectionStudents', 'education-students', 'education-students-note', 'students');
    }
    if (state.classesAllowed) {
      buatSeksi('education.sectionClasses', 'education-classes', 'education-classes-note', 'classes');
    }
  }

  /**
   * Satu-satunya jalur render.
   *
   * `open()` TIDAK merender apa pun sendiri: ia hanya menetapkan identitas unit
   * lalu memanggil fungsi ini. Dua jalur render untuk markup yang sama akan
   * menyimpang, dan divergensinya muncul sebagai bug data yang sulit dilacak.
   */
  async function reload() {
    if (!state.unitId) return;

    const btnRefresh = el('btn-education-refresh');

    // Modul yang belum tersambung tidak boleh menampilkan daftar kosong:
    // "belum ada santri" dan "modul tidak tersambung" tidak boleh terlihat sama.
    if (!initialized) {
      buildSections();
      // Ditulis LANGSUNG ke elemennya, bukan lewat deps.setPanelStatus: saat
      // modul belum tersambung, deps.setPanelStatus masih bawaan (tanpa efek)
      // dan deps.t masih memantulkan kunci apa adanya — dua-duanya membuat
      // pesan ini hilang, sehingga panel tampil kosong tanpa penjelasan.
      const status = el('education-status');
      if (status) {
        status.textContent = 'Modul pendidikan belum tersambung: init() di app.js tidak dijalankan.';
        status.classList.remove('hidden');
      }
      return;
    }

    buildSections();
    state.loading = true;
    if (btnRefresh) btnRefresh.disabled = true;
    renderStudents();
    renderClasses();

    try {
      if (state.studentsAllowed) {
        try {
          await loadStudents();
        } catch (err) {
          state.students = [];
          state.studentsError = (err && err.message) || String(err);
        }
      }
      if (state.classesAllowed) {
        try {
          await loadClasses();
        } catch (err) {
          state.classes = [];
          state.classesError = (err && err.message) || String(err);
        }
      }
    } finally {
      state.loading = false;
      // Selalu diaktifkan lagi, termasuk ketika fetch gagal: tombol yang mati
      // permanen setelah satu galat membuat panel tidak bisa dipulihkan.
      if (btnRefresh) btnRefresh.disabled = false;
    }

    renderStudents();
    renderClasses();

    const gagal = state.studentsError || state.classesError;
    deps.setPanelStatus(
      el('education-status'),
      gagal ? tt('education.loadFailed', { error: gagal }) : '',
      gagal ? 'error' : ''
    );
  }


  /* --------------------------------------------------------- buka/tutup */

  /**
   * Buka panel untuk satu unit.
   *
   * `unitId` WAJIB datang dari kartu unit yang diklik. `unitInfo` hanya dipakai
   * untuk judul (nama unit) dan `organization_id` — tidak ada pembacaan
   * `state.currentContext` di sini, dan tidak ada penulisan ke sana.
   */
  async function open(unitId, unitInfo) {
    const panel = el('education-panel');
    if (!panel) return;

    // Panel tingkat unit tidak boleh terbuka bersamaan. Panel ini sendiri
    // dikecualikan supaya mengklik ulang tombol unit yang sama tidak
    // mengosongkan apa pun lewat fungsi tutup resmi panel lain.
    if (typeof global.closeUnitPanels === 'function') {
      global.closeUnitPanels('education-panel');
    }

    resetState();
    state.unitId = unitId;

    const info = unitInfo || (deps.getUnits() || []).find((u) => u.unit_id === unitId) || {};
    state.unitName = info.unit_name || '';
    state.organizationId = info.organization_id || info.organizationId || '';

    state.studentsAllowed = can(unitId, PERMISSIONS.students);
    state.classesAllowed = can(unitId, PERMISSIONS.classes);

    panel.classList.remove('hidden');

    // Tidak ada render, fetch, atau pembangunan seksi di sini: seluruh markup
    // dan data diurus reload() supaya hanya ada satu jalur render.
    await reload();
  }

  function close() {
    const panel = el('education-panel');
    if (panel) panel.classList.add('hidden');
    resetState();
  }

  /**
   * Pasang pendengar panel. Dipanggil SEKALI dari app.js.
   *
   * Panel ini statis di index.html, jadi pendengar cukup satu kali; memasangnya
   * di `open()`/`reload()` akan menggandakan `reload()` untuk satu klik.
   */
  function wire() {
    if (wired) return false;
    wired = true;

    const btnClose = el('btn-education-close');
    if (btnClose) {
      btnClose.addEventListener('click', () => {
        const panel = el('education-panel');
        if (panel) panel.classList.add('hidden');
      });
    }

    const refresh = el('btn-education-refresh');
    if (refresh) refresh.addEventListener('click', () => { void reload(); });

    return true;
  }

  const AmanahEducation = {
    init,
    wire,
    open,
    close,
    reload,
    permissions: PERMISSIONS,
    DEFAULT_LIMIT,
    __internals: {
      PERMISSIONS,
      DEFAULT_LIMIT,
      endpoints,
      buildListQuery,
      rowsNote,
      genderLabel,
      studentStatusLabel,
      state,
      resetState,
      renderStudents,
      renderClasses,
      loadStudents,
      loadClasses
    }
  };

  global.AmanahEducation = AmanahEducation;

  // Juga diekspor untuk tes vm: modul ini skrip klasik, jadi tidak ada
  // `export`. Tes memuat berkas dengan `vm.runInContext` dan membaca global.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AmanahEducation;
  }
})(typeof window !== 'undefined' ? window : globalThis);
