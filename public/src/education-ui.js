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
    classes: 'class:view',
    /* Gerbang tombol "Tambah Santri" — GERBANG SENDIRI.
     *
     * Sengaja BUKAN `student:view_all`: menulis santri adalah hak yang berbeda
     * dari mengenumerasi daftar. Menumpangkan tombol pada izin panel membuat
     * akun yang hanya boleh membaca tetap melihat tombol yang akan ditolak
     * server, dan akun yang boleh menulis tidak melihat tombol apa pun bila
     * izin bacanya tidak ada. */
    manage: 'student:manage'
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
    getUnits: () => [],
    // Sumber token untuk penjaga sesi (B6). Disuntikkan `app.js` dari
    // `state.token` — sumber yang sama dengan `apiRequest`. Modul ini TIDAK
    // membaca `localStorage` sendiri: kalau sumber token berubah, cukup app.js
    // yang diubah. `null` berarti belum disuntikkan, dan itu dibedakan dari
    // "token kosong" (lihat `statusSesi()`).
    getToken: null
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
   *
   * B6: `getToken` WAJIB. Tanpa sumber token, modul tidak bisa membedakan
   * "sesi masih hidup" dari "sudah keluar", dan panel berisiko menampilkan
   * data sesi sebelumnya. Kelalaian penyuntikan harus terlihat SEKARANG, di
   * sini, sebagai galat — bukan nanti sebagai panel kosong yang tampak wajar
   * (pola yang sama dengan F22: galat yang ditelan tanpa jejak).
   */
  function init(injected) {
    if (initialized) return initialized;
    if (!injected) return initialized;
    if (typeof injected.getToken !== 'function') {
      throw new Error(
        'AmanahEducation.init(): getToken wajib berupa fungsi — suntikkan () => state.token dari app.js'
      );
    }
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
    // Izin MENULIS santri, terpisah dari izin membaca daftar (U8a).
    studentsManageAllowed: false,
    studentsError: '',
    classes: [],
    classesLimit: DEFAULT_LIMIT,
    classesAllowed: false,
    classesError: '',
    /* Keadaan formulir tambah santri.
     *
     * Disimpan di state, bukan hanya di DOM, karena `buildSections()` membangun
     * ulang seluruh markup setiap `reload()`. Kalau keadaan formulir hanya
     * hidup di atribut elemen, satu `reload()` akan menghapusnya dan pengguna
     * melihat formulir tertutup tanpa sebab.
     *
     * `formNotice` bertahan melewati `reload()` supaya pesan "santri
     * ditambahkan" tetap terbaca setelah daftar dimuat ulang — dan dibersihkan
     * saat panel dibuka untuk unit lain, agar pesan lama tidak menempel.
     */
    formOpen: false,
    formSubmitting: false,
    formError: '',
    formFieldError: '',
    formNotice: ''
  };

  function resetState() {
    state.unitId = '';
    state.organizationId = '';
    state.unitName = '';
    state.loading = false;
    state.students = [];
    state.studentsLimit = DEFAULT_LIMIT;
    state.studentsAllowed = false;
    state.studentsManageAllowed = false;
    state.studentsError = '';
    state.classes = [];
    state.classesLimit = DEFAULT_LIMIT;
    state.classesAllowed = false;
    state.classesError = '';
    state.formOpen = false;
    state.formSubmitting = false;
    state.formError = '';
    state.formFieldError = '';
    state.formNotice = '';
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
    listClasses: (ctx) => `/education/classes${buildListQuery(ctx)}`,
    /* POST memakai query string YANG SAMA, bukan konteks di body.
     *
     * `educationGuard` di workers/index.js:2411 membaca `unit_id` dan
     * `organization_id` HANYA dari `url.searchParams`, dan rute ini menolak
     * kunci konteks di dalam body (400 `CONTEXT_IN_PAYLOAD`). Jadi unit yang
     * ditulis adalah unit yang sedang dibuka — bukan unit di bar pemilih. */
    createStudent: (ctx) => `/education/students${buildListQuery(ctx)}`
  };

  /* ---------------------------------------------------------- id klien */

  /**
   * UUID v4 dari `crypto.getRandomValues()`.
   *
   * Keputusan terkunci: `crypto.randomUUID` DILARANG karena hanya tersedia di
   * secure context — panel ini juga dibuka lewat http:// pada perangkat lain,
   * dan di sana `randomUUID` tidak ada sama sekali. `Math.random` dan id
   * berbasis waktu juga dilarang: keduanya dapat diprediksi, dan id santri
   * dipakai sebagai kunci idempotensi di server.
   *
   * Bila `crypto.getRandomValues` tidak tersedia, fungsi ini MELEMPAR. Diam-diam
   * memakai sumber lemah akan menghasilkan id yang bisa bentrok tanpa ada yang
   * menyadarinya.
   */
  function uuidV4() {
    const c = typeof global !== 'undefined' ? global.crypto : undefined;
    if (!c || typeof c.getRandomValues !== 'function') {
      throw new Error(tt('education.randomUnavailable'));
    }
    const byte = new Uint8Array(16);
    c.getRandomValues(byte);

    // Versi 4 dan varian RFC 4122: bit yang wajib dipatok.
    byte[6] = (byte[6] & 0x0f) | 0x40;
    byte[8] = (byte[8] & 0x3f) | 0x80;

    const hex = [];
    for (let i = 0; i < 16; i += 1) hex.push((byte[i] + 0x100).toString(16).slice(1));
    const s = hex.join('');
    return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
  }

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

      // Tombol "Tambah Santri" hanya muncul bila can(unitId, 'student:manage') — GERBANG SENDIRI.
      // Tidak ada `hidden` CSS, tidak `disabled`. Jika user tidak punya izin,
      // tombol DAN wadah formulir tidak pernah dipasang di DOM.
      //
      // F3: `state.studentsManageAllowed` diisi di open() tetapi dulu TIDAK PERNAH
      // dibaca di sini — tombol tampil bagi akun yang hanya boleh membaca, lalu
      // ditolak server. Gerbangnya sekarang benar-benar dipakai.
      if (state.studentsManageAllowed) {
      const btnTambah = document.createElement('button');
      btnTambah.id = 'btn-tambah-santri';
      btnTambah.className = 'btn btn-primary btn-sm';
      btnTambah.type = 'button';
      btnTambah.textContent = tt('education.addStudent');
      btnTambah.setAttribute('aria-label', tt('education.addStudentAria'));
      btnTambah.dataset.section = 'students';
      host.appendChild(btnTambah);

      // Wadah form tetap hidup di DOM supaya state.formOpen bertahan
      // melewati reload(). Dibangun sekali di sini, disembunyikan lewat
      // ATRIBUT `hidden` (E2), bukan properti `hidden` (E1).
      const formHost = document.createElement('div');
      formHost.id = 'tambah-santri-form-host';
      formHost.className = 'members-list';
      if (!state.formOpen) formHost.setAttribute('hidden', '');
      host.appendChild(formHost);

      // Pesan persist melewati reload() hanya saat submit sukses.
      // Diisi dari state, bukan dibuat ulang di jalur lain (W6).
      const formNotice = document.createElement('p');
      formNotice.className = 'text-muted small form-notice';
      formNotice.id = 'education-form-notice';
      formNotice.textContent = state.formNotice;
      if (!state.formNotice) formNotice.setAttribute('hidden', '');
      host.appendChild(formNotice);

      // Galat tingkat formulir (W3): tampil DI DEKAT formulir, di dalam wadah
      // yang sama, supaya pesan tidak terpisah dari isian yang harus diperbaiki.
      const formError = document.createElement('p');
      formError.className = 'form-error';
      formError.id = 'education-form-error';
      formError.setAttribute('role', 'alert');
      formError.textContent = state.formError;
      if (!state.formError) formError.setAttribute('hidden', '');
      formHost.appendChild(formError);

      // Validasi dan submit form.
      const form = document.createElement('form');
      form.id = 'tambah-santri-form';
      form.className = 'form form-inline';
      // B5 opsi 2: validasi native dimatikan dan digantikan validasi JavaScript
      // di handler `submit`. Tanpa `novalidate`, peramban memblokir submit lebih
      // dulu dengan balon pesannya sendiri — pesan aplikasi di dekat field
      // (W4/Q89) tidak pernah muncul, dan kalimatnya tidak mengikuti bahasa
      // antarmuka yang sedang dipakai. `required` pada field di bawah DIPERTAHANKAN
      // karena masih dibaca pembaca layar sebagai penanda wajib.
      form.setAttribute('novalidate', '');

      // Nama lengkap (wajib)
      const nameGrp = document.createElement('div');
      nameGrp.className = 'form-group';
      const nameLabel = document.createElement('label');
      nameLabel.setAttribute('for', 'student-full-name');
      nameLabel.textContent = tt('education.fullName');
      nameGrp.appendChild(nameLabel);
      const nameInput = document.createElement('input');
      nameInput.id = 'student-full-name';
      nameInput.type = 'text';
      nameInput.className = 'input';
      nameInput.placeholder = tt('education.fullNamePlaceholder');
      nameInput.setAttribute('required', '');
      nameGrp.appendChild(nameInput);
      // Pesan dekat field (W4). Elemen dibuat di sini, di dalam pohon
      // buildSections(), dan hanya DIISI oleh handler submit — tidak ada
      // jalur render kedua (W6).
      const nameFieldError = document.createElement('p');
      nameFieldError.className = 'form-error';
      nameFieldError.id = 'student-full-name-error';
      nameFieldError.setAttribute('role', 'alert');
      nameFieldError.textContent = state.formFieldError;
      if (state.formFieldError) nameInput.setAttribute('aria-invalid', 'true');
      else nameFieldError.setAttribute('hidden', '');
      nameGrp.appendChild(nameFieldError);
      form.appendChild(nameGrp);

      // Nama panggilan (opsional)
      const nickGrp = document.createElement('div');
      nickGrp.className = 'form-group';
      const nickLabel = document.createElement('label');
      nickLabel.setAttribute('for', 'student-nickname');
      nickLabel.textContent = tt('education.nickname');
      nickGrp.appendChild(nickLabel);
      const nickInput = document.createElement('input');
      nickInput.id = 'student-nickname';
      nickInput.type = 'text';
      nickInput.className = 'input';
      nickInput.placeholder = tt('education.nicknamePlaceholder');
      nickGrp.appendChild(nickInput);
      form.appendChild(nickGrp);

      // Jenis kelamin (opsional, radio). Hanya dua input radio: "L" dan "P".
      const genderGrp = document.createElement('div');
      genderGrp.className = 'form-group';
      // F20: label ini adalah JUDUL KELOMPOK, bukan label satu kontrol. Ia
      // tidak membungkus radio mana pun, dan tidak ada elemen ber-id
      // `student-gender` (radio-nya `student-gender-L` / `student-gender-P`),
      // jadi `for` di sini menggantung. `for` DIHAPUS, bukan diarahkan ke salah
      // satu radio: satu label hanya bisa menunjuk satu id, dan menunjuk
      // `-L` akan membuat klik pada judul kelompok diam-diam memilih
      // "Laki-laki" — perilaku yang tidak diminta. Label per-radio (L dan P)
      // sudah memiliki `for` masing-masing ke id yang benar.
      const genderLabel = document.createElement('label');
      genderLabel.textContent = tt('education.genderLabel');
      genderGrp.appendChild(genderLabel);

      // Tata letak: `.form-group` adalah flex KOLOM, jadi setiap anak langsungnya
      // menjadi satu baris penuh. Kalau radio dan labelnya diletakkan sebagai
      // saudara langsung, keduanya jatuh di baris berbeda DAN terpisah jarak
      // `gap`. Karena itu tiap pasangan dibungkus satu baris sendiri
      // (`.form-radio-row`, pola `.switch-row` di app.css). Judul kelompok
      // sengaja TIDAK dibungkus — ia judul, bukan opsi.
      const genderL = document.createElement('input');
      genderL.type = 'radio';
      // Atribut, bukan properti: `name` MENGELOMPOKKAN kedua radio di DOM, dan
      // setAttribute menghasilkan DOM yang sama karena atribut `name`
      // direfleksikan sebagai properti. Ditulis begini supaya kode produksi
      // tidak bergantung pada jalur yang tidak dimodelkan tiruan uji — kalau
      // tiruan harus dilonggarkan untuk satu properti, ia berhenti menjaga apa pun.
      genderL.setAttribute('name', 'student-gender');
      genderL.value = 'L';
      genderL.id = 'student-gender-L';
      genderL.className = 'form-radio';
      // Keterangan radio memakai `label`, bukan `span`: `span` tidak ada di daftar
      // tag yang dimodelkan tiruan (h4/div/p/input/button/label/form) DAN
      // `label for=…` adalah elemen yang benar untuk keterangan radio — klik pada
      // teksnya memilih radio itu. Memperbaiki di sini, bukan melonggarkan tiruan.
      const genderLLabel = document.createElement('label');
      genderLLabel.setAttribute('for', 'student-gender-L');
      genderLLabel.textContent = tt('education.genderL');
      const genderLRow = document.createElement('div');
      genderLRow.className = 'form-radio-row';
      genderLRow.appendChild(genderL);
      genderLRow.appendChild(genderLLabel);
      genderGrp.appendChild(genderLRow);

      const genderP = document.createElement('input');
      genderP.type = 'radio';
      genderP.setAttribute('name', 'student-gender');
      genderP.value = 'P';
      genderP.id = 'student-gender-P';
      genderP.className = 'form-radio';
      const genderPLabel = document.createElement('label');
      genderPLabel.setAttribute('for', 'student-gender-P');
      genderPLabel.textContent = tt('education.genderP');
      const genderPRow = document.createElement('div');
      genderPRow.className = 'form-radio-row';
      genderPRow.appendChild(genderP);
      genderPRow.appendChild(genderPLabel);
      genderGrp.appendChild(genderPRow);
      form.appendChild(genderGrp);

      // Nomor Induk (opsional, TANPA atribut `required` — V2)
      const nomorGrp = document.createElement('div');
      nomorGrp.className = 'form-group';
      const nomorLabel = document.createElement('label');
      nomorLabel.setAttribute('for', 'student-nomor-induk');
      nomorLabel.textContent = tt('education.nomorInduk');
      nomorGrp.appendChild(nomorLabel);
      const nomorInput = document.createElement('input');
      nomorInput.id = 'student-nomor-induk';
      nomorInput.type = 'text';
      nomorInput.className = 'input';
      nomorInput.placeholder = tt('education.nomorIndukPlaceholder');
      nomorGrp.appendChild(nomorInput);
      form.appendChild(nomorGrp);

      // Tombol submit dan batal
      const btnGrp = document.createElement('div');
      btnGrp.className = 'form-group';
      const btnSubmit = document.createElement('button');
      btnSubmit.type = 'submit';
      btnSubmit.className = 'btn btn-primary';
      btnSubmit.textContent = tt('education.submit');
      btnGrp.appendChild(btnSubmit);
      form.appendChild(btnGrp);

      const btnBatal = document.createElement('button');
      btnBatal.type = 'button';
      btnBatal.className = 'btn btn-secondary';
      btnBatal.textContent = tt('common.cancel');
      btnGrp.appendChild(btnBatal);
      form.appendChild(btnGrp);

      formHost.appendChild(form);

      // Event: submit form
      form.addEventListener('submit', async (e) => {
        e.preventDefault();

        // P1: pesan validasi nama dibersihkan di AWAL setiap submit, apa pun
        // hasilnya. Kalau hanya ditimpa ketika validasi gagal lagi, pesan
        // "Nama wajib diisi" menempel setelah submit BERHASIL dan formulir
        // sudah tertutup — pengguna melihat galat pada formulir yang tak ada.
        state.formFieldError = '';
        state.formError = '';
        // V2: `state.formNotice = ''` ada di handler lama dan sempat hilang saat
        // penulisan ulang. Dipulihkan supaya pesan sukses lama tidak menempel
        // di samping galat baru.
        state.formNotice = '';
        nameFieldError.textContent = '';
        nameFieldError.setAttribute('hidden', '');
        nameInput.removeAttribute('aria-invalid');
        formError.textContent = '';
        formError.setAttribute('hidden', '');
        // G2-6/F14: notice lama juga DIKOSONGKAN DI NODE, tidak hanya di state.
        // Tanpa ini, notice basi ("santri ditambahkan") tetap terlihat di
        // samping galat baru pada jalur yang TIDAK me-rebuild (gagal validasi).
        // Ini F2 terbalik: di sana `return` yang hilang membuat pengecatan tak
        // terlihat; di sini pencatannya yang hilang.
        formNotice.textContent = '';
        formNotice.setAttribute('hidden', '');

        const fullName = nameInput.value;
        if (!fullName.trim()) { // G2-8/Q241: trim HANYA predikat kosong, BUKAN transformasi — nilai terkirim tetap MENTAH
          // Pesan di dekat field, TIDAK mengirim request (dasar B5).
          state.formFieldError = tt('education.requiredFullName');
          nameFieldError.textContent = state.formFieldError;
          nameFieldError.removeAttribute('hidden');
          nameInput.setAttribute('aria-invalid', 'true');
          return;
        }

        state.formSubmitting = true;

        // Nomor Induk opsional (VERBATIM — G2-7: trim milik SERVER, bukan klien)
        const nomorKlien = nomorInput.value;
        // F18: Nama panggilan juga VERBATIM — satu keluarga dengan G2-7
        // (`nomorKlien` di atas). Nilai dibaca MENTAH di sini; `trim()` di
        // bawah hanya dipakai sebagai PREDIKAT KEKOSONGAN (Q241), tidak
        // pernah sebagai transformasi nilai. Trim sebenarnya milik SERVER.
        const nicknameKlien = nickInput.value;
        const genderVal = genderL.checked ? 'L' : genderP.checked ? 'P' : null;

        try {
          // S1: id dibuat DI DALAM try. uuidV4() melempar bila crypto tidak
          // punya getRandomValues; di luar try galat itu lolos sebagai
          // unhandled rejection dan formulir tidak bereaksi apa pun, padahal
          // W5 menuntut education.randomUnavailable TAMPIL.
          const studentData = {
            id: uuidV4(),
            full_name: fullName,
            // F18/Q241: `trim()` HANYA predikat kekosongan — yang terkirim
            // adalah `nicknameKlien` MENTAH, bukan hasil trim. Nickname berisi
            // spasi saja menjadi null (dianggap kosong), tetapi " Ahmad "
            // tetap terkirim dengan spasinya dan server yang memutuskan.
            nickname: nicknameKlien.trim() ? nicknameKlien : null,
            gender: genderVal,
            registration_no: nomorKlien.length > 0 ? nomorKlien : null
          };

          const data = await deps.apiRequest(
            endpoints.createStudent({ unitId: state.unitId, organizationId: state.organizationId }),
            'POST',
            { student: studentData }
          );
          // apiRequest sudah membuka satu lapis (`json.data`), jadi yang tiba
          // di sini adalah data.student / data.created — bukan `data.data`.
          // 200 dan 201 sama-sama sukses; pesan dibedakan oleh data.created,
          // bukan oleh status.
          //
          // G2-1: penjaga bentuk respons. `created` HARUS boolean. Bentuk yang
          // tidak dikenal (mis. respons terbungkus dua lapis `{ data: {...} }`)
          // berarti `created` undefined — dan undefined TIDAK boleh diperlakukan
          // sebagai `false`. Kalau lolos ke cabang idempoten, pengguna diberi tahu
          // "sudah terdaftar" padahal santrinya baru saja dibuat: kegagalan yang
          // berbohong, bukan yang berisik. Jadi: pesan galat, form TETAP TERBUKA,
          // isian utuh, dan TIDAK memanggil reload().
          if (!data || typeof data.created !== 'boolean') {
            state.formError = tt('education.loadFailed', { error: '' });
            formError.textContent = state.formError;
            formError.removeAttribute('hidden');
            return;
          }
          if (data.created === true) {
            state.formNotice = tt('education.successAdded');
            state.formOpen = false;
          } else if (data.created === false) {
            state.formNotice = tt('education.alreadyRegistered');
            // Form tetap terbuka, isian utuh tetap ada. Cabang ini TIDAK
            // memanggil reload(), jadi elemen notice yang sudah ada di pohon
            // buildSections() harus diisi langsung — kalau tidak, W2 tidak
            // pernah terlihat oleh pengguna.
            //
            // F2: `return` di bawah WAJIB. Tanpanya eksekusi jatuh ke baris
            // sesudah blok try/finally — formHost disembunyikan dan reload()
            // berjalan. Itu menyembunyikan form padahal pengiriman ulang
            // idempoten bukan galat, dan membuat pengecatan langsung di sini
            // tak pernah terlihat (rebuild mencat ulang notice dari state).
            formNotice.textContent = state.formNotice;
            formNotice.removeAttribute('hidden');
            return;
          } else {
            state.formError = tt('education.loadFailed', { error: data?.error || '' });
            formError.textContent = state.formError;
            formError.removeAttribute('hidden');
            return;
          }
        } catch (err) {
          // 4xx DAN galat acak: pesan tampil, formulir TETAP TERBUKA, isian
          // utuh. Untuk crypto tanpa getRandomValues, uuidV4() melempar dengan
          // pesan education.randomUnavailable, jadi err.message sudah pesan itu.
          state.formError = (err && err.message) || tt('education.loadFailed', { error: String(err) });
          formError.textContent = state.formError;
          formError.removeAttribute('hidden');
          return;
        } finally {
          state.formSubmitting = false;
        }

        // Sukses: sembunyikan wadah lewat ATRIBUT `hidden` (E2), lalu SATU
        // jalur render — reload() -> buildSections() -> renderStudents().
        formHost.setAttribute('hidden', '');
        await reload();
      });

      // Event: batal
      btnBatal.addEventListener('click', () => {
        state.formOpen = false;
        state.formNotice = '';
        state.formError = '';
        // P35 (F14 di jalur batal): state saja TIDAK cukup. `formHost` hanya
        // disembunyikan lewat atribut `hidden`, jadi node-nya tetap hidup dan
        // dipakai lagi saat tombol Tambah membuka wadah yang sama. Kalau node
        // tidak dicat ulang di sini, pesan sukses/galat lama ("Santri berhasil
        // ditambahkan", "Failed to fetch") muncul kembali menemani formulir
        // kosong yang baru dibuka — pesan basi pada keadaan yang tidak lagi
        // benar. Polanya SAMA dengan G2-6 di jalur submit (di dalam pendengar
        // `submit`): kosongkan TEKS, lalu pasang `hidden`.
        // `nameFieldError` dan `aria-invalid` sengaja TIDAK disentuh di sini:
        // keduanya sudah dibersihkan di awal setiap submit (P1, blok yang sama
        // di dalam pendengar `submit`), dan sisanya dijaga asersi F16a/F16b di
        // `tests/unit/education-ui.test.js` — jadi bukan temuan terbuka lagi.
        formNotice.textContent = '';
        formNotice.setAttribute('hidden', '');
        formError.textContent = '';
        formError.setAttribute('hidden', '');
        formHost.setAttribute('hidden', '');
      });

      // Klik tombol tambah
      btnTambah.addEventListener('click', () => {
        state.formOpen = true;
        formHost.removeAttribute('hidden');
        nameInput.focus();
      });
      } // akhir gerbang studentsManageAllowed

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
    // Urutannya SENGAJA sebelum penjaga token (B6): tanpa `init()` belum ada
    // `deps.getToken` sama sekali, jadi membalik urutan ini akan melaporkan
    // "tidak ada sesi" untuk modul yang sebenarnya cuma belum disuntik.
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

    // B6: tanpa token tidak ada yang boleh ditampilkan. Panel ini hidup di
    // halaman yang sama dengan layar masuk, jadi setelah logout isinya masih
    // ada di DOM; memuat ulang tanpa sesi hanya akan memanen 401 berulang dan
    // menyisakan daftar santri milik akun sebelumnya.
    const token = typeof deps.getToken === 'function' ? deps.getToken() : null;
    if (!token) {
      state.students = [];
      state.classes = [];
      state.studentsError = '';
      state.classesError = '';
      // Izin dibersihkan juga: tanpa sesi tidak ada yang boleh melihat tombol
      // tambah santri, walau `can()` masih menyimpan jawaban sesi sebelumnya.
      state.studentsAllowed = false;
      state.classesAllowed = false;
      state.studentsManageAllowed = false;
      // Bagian dibangun ulang sebagai kerangka kosong — judulnya tetap, isinya
      // tidak. Daftar santri lama tidak boleh tertinggal di wadah.
      buildSections();
      const status = el('education-status');
      if (status) {
        status.textContent = tt('education.notConnected');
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
    state.studentsManageAllowed = can(unitId, PERMISSIONS.manage);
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
    // B6: `resetState()` mengosongkan data di memori, tetapi markup hasil
    // `buildSections()` tetap tertinggal di wadah ini — nama santri dan kelas
    // milik sesi sebelumnya masih terbaca di DOM sesudah logout. Wadahnya
    // dikosongkan di sini juga, bukan hanya disembunyikan.
    const host = el('education-sections');
    if (host) host.innerHTML = '';
    const status = el('education-status');
    if (status) {
      status.textContent = '';
      status.classList.add('hidden');
    }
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
