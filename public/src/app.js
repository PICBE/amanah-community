// Frontend SPA Controller untuk Sprint 1
const API_BASE = '/api';

/**
 * Lapisan bahasa. `t()` selalu mengembalikan teks yang terbaca (kamus aktif ->
 * kamus Indonesia -> key), jadi tidak pernah muncul "undefined" di layar.
 * Bahasa dipilih lewat window.AmanahI18n (public/src/i18n.js).
 */
const I18n = window.AmanahI18n;
const t = (key, params) => (I18n ? I18n.t(key, params) : key);
const langDir = () => (I18n ? I18n.dir() : 'ltr');

const state = {
  token: localStorage.getItem('amanah_token') || null,
  user: null,
  units: [],
  organizations: [],
  notifications: [],
  history: [],
  unreadCount: 0,
  notifFilter: 'unread',
  preferences: { platformNotifications: true, prayerReminders: true, organizationNotifications: true },
  orgNotifications: [],
  // Panel pengelola organisasi (ADR 0002 Fase 5): ringkasan organisasi yang
  // dikelola akun ini beserta anggotanya. `orgAdminLoaded` mencegah panel
  // menembak server berulang kali pada setiap renderView().
  orgAdmin: null,
  orgAdminOrgId: null,
  orgAdminLoaded: false,
  orgAdminLoadPromise: null,
  orgUnreadCount: 0,
  orgAuthorized: [],
  orgPanelOrgId: null,
  // Cache pemeriksaan izin `organization:notify` + promise yang sedang jalan:
  // satu permintaan saja per sesi.
  orgPanelLoaded: false,
  orgPanelLoadPromise: null,
  memberProfile: null,
  // Konteks organisasi/unit yang dipilih pengguna. Ini PREFERENSI TAMPILAN:
  // server selalu membangun ulang konteks dari database dan menolak (403)
  // pilihan yang bukan milik pengguna, jadi menyimpan id di sini tidak
  // memberi akses tambahan apa pun.
  currentContext: { organizationId: null, unitId: null },
  // Izin tingkat organisasi per organisasi: { [organizationId]: [kode izin] }.
  // Server mengirimnya di /auth/me; dipakai untuk memutuskan tombol backup.
  organizationPermissions: {},
  canNotifyPlatform: false,
  canMaintainPlatform: false,
  isPlatformStaff: false,
  hideTimers: new Map(),
  isNotifier: false,
  maintenance: null,
  maintenanceTab: 'diagnostik',
  pushSubscription: null,
  unitAccess: {},
  membersUnitId: null,
  membersData: [],
  invitationsData: [],
  // Buku Kas. `financeUnitId` = unit yang bukunya sedang dibuka; akun dan
  // transaksi disimpan supaya perubahan daftar tidak perlu memuat ulang
  // semuanya. `financeLocked` menandai akun dana terikat (wajib tujuan).
  financeUnitId: null,
  financeAccountsData: [],
  financeTransactionsData: [],
  financeLocked: false,
  // Inventaris TIDAK punya state di sini: seluruhnya milik
  // `public/src/inventory-ui.js` (unit aktif, salinan jawaban server, barang
  // yang sedang diubah, opname yang terbuka). Menyimpannya dua kali membuat
  // panel dan modul bisa menampilkan angka yang berbeda.
  // Bantuan & Masukan (pelapor). `reports` = laporan milik akun ini menurut
  // server (disaring `user_id` di SQL, bukan di sini).
  reports: [],
  reportsLoaded: false,
  reportsLoading: false,
  reportsOpenId: null,
  // Panel «Laporan Pengguna» (staf platform, izin `platform:reports`).
  // `canHandleReports` datang dari /platform/me, tidak ditebak dari nama peran.
  canHandleReports: false,
  staffReports: [],
  staffReportsSummary: null,
  staffReportsFilters: { status: '', kind: '' },
  staffReportsOpenId: null,
  // Jawaban /platform/me disimpan di sini supaya satu sesi cukup sekali
  // bertanya; panel laporan dan panel staf memakai objek yang sama.
  platformMe: null,
  // Panel «Staf Platform»: izin grant/revoke DITANYAKAN ke /platform/me,
  // tidak ditebak dari nama peran. `platformRoles` datang dari server supaya
  // formulir tidak pernah menawarkan peran yang akan ditolak.
  canGrantStaff: false,
  canRevokeStaff: false,
  platformRoles: [],
  platformStaffData: null,
  platformStaffLoaded: false
};

// Elemen DOM
const authView = document.getElementById('auth-view');
const dashboardView = document.getElementById('dashboard-view');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const createUnitForm = document.getElementById('create-unit-form');
const btnLogout = document.getElementById('btn-logout');
const userBadge = document.getElementById('user-badge');
const welcomeMsg = document.getElementById('welcome-msg');
const userInfo = document.getElementById('user-info');
const unitsList = document.getElementById('units-list');
const notifPanel = document.getElementById('notif-panel');
const btnBell = document.getElementById('btn-bell');
const bellCount = document.getElementById('bell-count');
const notifList = document.getElementById('notif-list');
const btnNotifClose = document.getElementById('btn-notif-close');
const btnPushEnable = document.getElementById('btn-push-enable');
const btnPushDisable = document.getElementById('btn-push-disable');
const notifPushText = document.getElementById('notif-push-text');
const prefPlatformNotif = document.getElementById('pref-platform-notif');
const prefOrgNotif = document.getElementById('pref-org-notif');
const orgNotifBlock = document.getElementById('org-notif-block');
const orgNotifInbox = document.getElementById('org-notif-inbox');
const orgNotifCount = document.getElementById('org-notif-count');
const btnOrgNotifReadAll = document.getElementById('btn-org-notif-read-all');
const orgNotifPanel = document.getElementById('org-notif-panel');
// Panel pengelola organisasi (ADR 0002 Fase 5).
const orgAdminPanel = document.getElementById('org-admin-panel');
const oaOrg = document.getElementById('oa-org');
const oaUnits = document.getElementById('oa-units');
const oaManagers = document.getElementById('oa-managers');
const oaMembers = document.getElementById('oa-members');
const oaStatus = document.getElementById('org-admin-status');
const oaAssignForm = document.getElementById('oa-assign-form');
const oaAssignBlock = document.getElementById('oa-assign-block');
const oaEmail = document.getElementById('oa-email');
const oaRole = document.getElementById('oa-role');
const orgNotifForm = document.getElementById('org-notif-form');
const onOrg = document.getElementById('on-org');
const onUnit = document.getElementById('on-unit');
const orgNotifRecipients = document.getElementById('org-notif-recipients');
const orgNotifResult = document.getElementById('org-notif-result');
const orgNotifHistory = document.getElementById('org-notif-history');
const platformPanel = document.getElementById('platform-panel');
const maintenancePanel = document.getElementById('maintenance-panel');
const maintenanceWarnings = document.getElementById('maintenance-warnings');
const maintenancePreviewForm = document.getElementById('maintenance-preview-form');
const mpRegion = document.getElementById('mp-region');
const mpInstitutionOptions = document.getElementById('mp-institution-options');
const mpMinAge = document.getElementById('mp-min-age');
const mpMaxAge = document.getElementById('mp-max-age');
const maintenancePreviewResult = document.getElementById('maintenance-preview-result');
const maintenanceAudit = document.getElementById('maintenance-audit');
const maintenanceTestResult = document.getElementById('maintenance-test-result');
const btnTestPush = document.getElementById('btn-test-push');
const btnRefreshAudit = document.getElementById('btn-refresh-audit');
// Bantuan & Masukan (pelapor) dan panel Laporan Pengguna (staf platform).
const supportPanel = document.getElementById('support-panel');
const supportForm = document.getElementById('support-form');
const spKind = document.getElementById('sp-kind');
const spBody = document.getElementById('sp-body');
const spExpected = document.getElementById('sp-expected');
const spContactPhone = document.getElementById('sp-contact-phone');
const spContactEmail = document.getElementById('sp-contact-email');
const supportStatus = document.getElementById('support-status');
const supportList = document.getElementById('support-list');
const supportDetail = document.getElementById('support-detail');
const btnSupportRefresh = document.getElementById('btn-support-refresh');
const reportsPanel = document.getElementById('reports-panel');
const reportsSummary = document.getElementById('reports-summary');
const reportsList = document.getElementById('reports-list');
const reportsDetail = document.getElementById('reports-detail');
const rpStatus = document.getElementById('rp-status');
const rpKind = document.getElementById('rp-kind');
const btnReportsRefresh = document.getElementById('btn-reports-refresh');
// Panel «Staf Platform» (izin `platform:staff:grant` / `platform:staff:revoke`).
const platformStaffPanel = document.getElementById('platform-staff-panel');
const pstaffSummary = document.getElementById('pstaff-summary');
const pstaffList = document.getElementById('pstaff-list');
const pstaffGrantBox = document.getElementById('pstaff-grant-box');
const pstaffGrantNote = document.getElementById('pstaff-grant-note');
const pstaffGrantForm = document.getElementById('pstaff-grant-form');
const pstaffEmail = document.getElementById('pstaff-email');
const pstaffRole = document.getElementById('pstaff-role');
const pstaffConfirm = document.getElementById('pstaff-confirm');
const pstaffReason = document.getElementById('pstaff-reason');
const pstaffStatus = document.getElementById('pstaff-status');
const btnPstaffRefresh = document.getElementById('btn-pstaff-refresh');
const platformForm = document.getElementById('platform-notif-form');
const platformList = document.getElementById('platform-list');
const pnRegion = document.getElementById('pn-region');
const pnInstitutionOptions = document.getElementById('pn-institution-options');
const pnMinAge = document.getElementById('pn-min-age');
const pnMaxAge = document.getElementById('pn-max-age');
const pnHide = document.getElementById('pn-hide');
const userBirthDate = document.getElementById('user-birth-date');
const btnSaveBirthDate = document.getElementById('btn-save-birth-date');
const birthDateInfo = document.getElementById('birth-date-info');
const regionOptions = document.getElementById('region-options');
const membersPanel = document.getElementById('members-panel');
const membersTitle = document.getElementById('members-title');
const membersStatus = document.getElementById('members-status');
const membersToolbar = document.getElementById('members-toolbar');
const membersList = document.getElementById('members-list');
const invitationsList = document.getElementById('invitations-list');
const inviteForm = document.getElementById('invite-form');
const inviteRole = document.getElementById('invite-role');
const inviteResult = document.getElementById('invite-result');
const btnInviteToggle = document.getElementById('btn-invite-toggle');
const btnInviteCancel = document.getElementById('btn-invite-cancel');
const btnMembersClose = document.getElementById('btn-members-close');
// Buku Kas (panel keuangan). Semua elemen boleh null: panel ini hanya hidup
// bila pengguna memegang izin `finance:view` di unit yang dipilih.
const financePanel = document.getElementById('finance-panel');
const financeTitle = document.getElementById('finance-title');
const financeStatus = document.getElementById('finance-status');
const financeAccounts = document.getElementById('finance-accounts');
const financeForm = document.getElementById('finance-form');
const financeAccount = document.getElementById('finance-account');
const financeDirection = document.getElementById('finance-direction');
const financeAmount = document.getElementById('finance-amount');
const financeDate = document.getElementById('finance-date');
const financeDescription = document.getElementById('finance-description');
const financeCounterparty = document.getElementById('finance-counterparty');
const financeRestriction = document.getElementById('finance-restriction');
const financeRestrictionHint = document.getElementById('finance-restriction-hint');
const financeRestrictionLabel = document.querySelector('label[for="finance-restriction"]');
const financeFilterStatus = document.getElementById('finance-filter-status');
const financeTransactions = document.getElementById('finance-transactions');
const btnFinanceClose = document.getElementById('btn-finance-close');
const financeSubmitBtn = financeForm?.querySelector('button[type="submit"]');
// Inventaris. Elemennya TIDAK diambil di sini: panel tinggal di
// `public/src/inventory-ui.js` dan modul itu mencari elemennya sendiri saat
// dipakai. Satu-satunya yang perlu diketahui app.js adalah modulnya.
const acceptInviteForm = document.getElementById('accept-invite-form');
const acceptInviteStatus = document.getElementById('accept-invite-status');
const btnAcceptInvite = acceptInviteForm?.querySelector('button[type="submit"]');
const inviteSubmitBtn = document.getElementById('invite-form')?.querySelector('button[type="submit"]');
const btnMembersTitle = document.getElementById('members-title');
const langSelect = document.getElementById('lang-select');
const changePasswordForm = document.getElementById('change-password-form');
const contextBar = document.getElementById('context-bar');
const ctxOrg = document.getElementById('ctx-org');
const ctxUnit = document.getElementById('ctx-unit');
const ctxUnitField = document.getElementById('ctx-unit-field');
const ctxStatus = document.getElementById('context-status');
const cpCurrent = document.getElementById('cp-current');
const cpNew = document.getElementById('cp-new');
const cpConfirm = document.getElementById('cp-confirm');
const btnChangePassword = document.getElementById('btn-change-password');
const changePasswordStatus = document.getElementById('change-password-status');

async function apiRequest(endpoint, method = 'GET', body = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`;
  }

  const res = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  const json = await res.json();
  if (!res.ok || !json.success) {
    const err = new Error(json.error || t('err.generic'));
    err.status = res.status;
    // `code` dan `retryAfterSeconds` diteruskan apa adanya: pemanggil butuh
    // keduanya untuk memilih pesan dalam bahasa aktif dan menghitung sisa
    // waktu tunggu. Tanpa ini, jawaban 429 hanya bisa ditampilkan sebagai
    // teks server berbahasa Indonesia di semua bahasa antarmuka.
    err.code = json.code;
    err.retryAfterSeconds = json.retryAfterSeconds;
    throw err;
  }
  return json.data;
}

/**
 * Susun pesan untuk percobaan login yang ditahan server (HTTP 429).
 *
 * Umumnya pesan diambil dari kamus bahasa aktif lewat `code`. Kalau `code`
 * tidak dikenal (server lama, atau pembatas dari sumber lain), dipakai teks
 * server — lebih baik menampilkan kalimat yang benar dalam bahasa yang salah
 * daripada "Terjadi kesalahan sistem" yang menyembunyikan sebabnya.
 *
 * Sisa waktu dibulatkan ke atas dalam menit supaya pengguna tidak menunggu
 * kurang dari yang dijanjikan; di bawah satu menit disebut "kurang dari
 * semenit" agar tidak muncul "0 menit".
 */
function pesanTerlaluBanyakPercobaan(err) {
  if (err?.code !== 'TOO_MANY_ATTEMPTS') return err?.message || t('err.generic');

  const detik = Number(err.retryAfterSeconds) || 0;
  const dasar = t('err.tooManyAttempts');
  if (!(detik > 0)) return dasar;

  // Dibulatkan ke ATAS, minimal 1 menit: menampilkan "0 menit" atau menunggu
  // kurang dari yang dijanjikan sama-sama membuat pengguna mencoba lagi
  // terlalu cepat dan menerima 429 berikutnya.
  const menit = Math.max(1, Math.ceil(detik / 60));
  return `${dasar} ${t('err.tooManyAttemptsWait', { menit })}`;
}

/**
 * Panel anggota: isi pilihan peran dan ikat tombolnya. Dipanggil dari init(),
 * saat semua konstanta (INVITABLE_ROLES) dan fungsi sudah siap.
 */
function wireMembersPanel() {
  if (inviteRole) {
    inviteRole.innerHTML = INVITABLE_ROLES
      .map(r => `<option value="${escapeAttr(r.code)}"${r.code === 'ANGGOTA' ? ' selected' : ''}>${escapeHtml(r.label)}</option>`)
      .join('');
  }
  if (inviteForm) inviteForm.addEventListener('submit', submitInvite);
  if (btnInviteToggle) {
    btnInviteToggle.addEventListener('click', () => {
      inviteForm.classList.toggle('hidden');
      if (!inviteForm.classList.contains('hidden')) document.getElementById('invite-email').focus();
    });
  }
  if (btnInviteCancel) {
    btnInviteCancel.addEventListener('click', () => {
      inviteForm.reset();
      inviteForm.classList.add('hidden');
    });
  }
  if (btnMembersClose) btnMembersClose.addEventListener('click', closeMembersPanel);
  if (acceptInviteForm) acceptInviteForm.addEventListener('submit', acceptInvite);

  // Buku Kas: diikat sekali di sini, bukan di dalam render, supaya tidak
  // menumpuk listener setiap kali daftar transaksi digambar ulang.
  if (btnFinanceClose) btnFinanceClose.addEventListener('click', closeFinancePanel);
  if (financeAccount) financeAccount.addEventListener('change', syncFinanceRestrictionField);
  if (financeFilterStatus) {
    financeFilterStatus.addEventListener('change', renderFinanceTransactions);
  }
  if (financeForm) financeForm.addEventListener('submit', submitFinanceTransaction);

  // Panel pengelola organisasi (ADR 0002 Fase 5). Satu-satunya tempat formulir
  // pemberian peran diikat, supaya tidak terpasang dua kali saat render.
  if (oaAssignForm) oaAssignForm.addEventListener('submit', submitOrganizationRole);
}

/* ------------------------------------------------------------ bahasa (i18n) */

/**
 * Isi dropdown bahasa dari daftar yang memang didukung (bukan diketik tangan),
 * tanda tangani perubahan, lalu terapkan bahasa awal. Semua label statis di
 * index.html ([data-i18n]) ikut diperbarui oleh I18n.apply().
 */
// Label pendek khusus dropdown (di layar ponsel "Bahasa Indonesia" tidak muat).
const SHORT_LANG_LABEL = {
  'id': 'Indonesia',
  'en': 'English',
  'ar': 'العربية',
  'zh-Hans': '简体中文'
};

function wireLanguage() {
  if (!I18n) return;
  const active = I18n.init(); // pilihan tersimpan pengguna -> Indonesia (default)

  if (langSelect) {
    langSelect.innerHTML = I18n.LANGUAGES
      .map(l => {
        const label = SHORT_LANG_LABEL[l.code] || l.name;
        return `<option value="${escapeAttr(l.code)}" title="${escapeAttr(l.name)}"${l.code === active ? ' selected' : ''}>${escapeHtml(label)}</option>`;
      })
      .join('');
    langSelect.value = active;
    langSelect.addEventListener('change', () => {
      I18n.setLanguage(langSelect.value);
      langSelect.value = I18n.getLanguage();
      // Dilukis ulang karena daftar (unit, notifikasi, anggota) dibuat di JS.
      renderView();
      if (state.user) {
        refreshNotifications().catch(() => {});
        refreshOrganizationNotifications().catch(() => {});
      }
    });
  }
}

async function init() {
  wireLanguage();
  wireMembersPanel();
  // Panel inventaris hidup di modulnya sendiri (public/src/inventory-ui.js).
  // Helper-nya disuntikkan sekali di sini, bukan diimpor modul: skripnya klasik
  // tanpa build. `wire()` juga hanya sekali, karena renderView() membangun ulang
  // kartu unit — pendengar yang dipasang ulang tiap render akan berlipat.
  if (window.AmanahInventory) {
    window.AmanahInventory.init({
      apiRequest,
      t,
      can,
      escapeHtml,
      escapeAttr,
      setPanelStatus,
      getUnits: () => state.units
    });
    window.AmanahInventory.wire();
  }
  // Modul panel memanggil `window.closeUnitPanels(...)` secara langsung tanpa
  // guard, jadi keberadaannya WAJIB dipastikan sebelum panel mana pun dibuka.
  // Tanpa pemeriksaan ini, kegagalannya muncul nanti sebagai galat yang
  // membingungkan di tengah klik pengguna.
  if (typeof window.closeUnitPanels !== 'function') {
    throw new Error('closeUnitPanels tidak tersedia: panel tingkat unit tidak dapat dibuka');
  }
  // Panel pendidikan juga hidup di modulnya sendiri, dengan pola yang sama
  // persis seperti inventaris: helper disuntikkan sekali, `wire()` sekali.
  if (window.AmanahEducation) {
    window.AmanahEducation.init({
      apiRequest,
      t,
      can,
      escapeHtml,
      escapeAttr,
      setPanelStatus,
      getUnits: () => state.units,
      // B6: sumber token yang sama dengan `apiRequest`. Modul pendidikan
      // menolak menyuntikkan dirinya tanpa ini (init() melempar galat), jadi
      // kelalaian di sini tidak bisa lewat diam-diam.
      getToken: () => state.token
    });
    window.AmanahEducation.wire();
  }
  // Bar organisasi/unit hanya bisa dipakai kalau event-nya terpasang sekali
  // di awal; tanpa ini memilih unit di layar tidak mengubah apa pun.
  wireContextBar();
  if (state.token) {
    try {
      await loadProfile();
    } catch (e) {
      // Beda antara sesi kedaluwarsa (401) dan sekadar tidak ada jaringan.
      // Saat offline, jangan hapus sesi: cukup beri tahu pengguna.
      if (isNetworkError(e)) {
        console.warn('Tidak ada koneksi, sesi dipertahankan', e);
        showOfflineNotice(true);
        renderView();
        return;
      }
      console.warn('Sesi tidak valid, reset ke form login', e);
      logout();
    }
  } else {
    renderView();
  }
}

/**
 * Panel pengelola organisasi hanya terlihat bila ada sesi DAN server sudah
 * mengonfirmasi izin `organization:notify`. Satu-satunya tempat yang
 * memutuskan tampil/tidaknya, supaya tidak tertinggal di layar login.
 */
function renderOrganizationPanel() {
  if (!orgNotifPanel) return;
  const boleh = Boolean(state.user) && state.orgAuthorized.length > 0;
  orgNotifPanel.classList.toggle('hidden', !boleh);
}

function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return err instanceof TypeError || /fetch|network|failed to load/i.test(err?.message || '');
}

function showOfflineNotice(active) {
  const el = document.getElementById('offline-notice');
  if (!el) return;
  el.classList.toggle('hidden', !active);
}

/* ==============================================================
 * PEMILIH KONTEKS (organisasi + unit aktif)
 *
 * Satu akun bisa menjadi anggota beberapa organisasi dan unit. Tanpa pemilih,
 * setiap layar memakai `units[0]` — unit pertama menurut abjad — sehingga
 * pengguna dengan dua unit selalu mengelola yang salah tanpa cara memperbaikinya.
 *
 * Pembagian tugas:
 *   - Klien hanya mengirim PREFERENSI (`organizationId`/`unitId`).
 *   - Server (`resolveContext`) memvalidasi terhadap keanggotaan AKTIF dan
 *     menolak dengan 403 bila id itu bukan milik pengguna. Jadi menyimpan id
 *     di localStorage tidak menambah wewenang apa pun.
 *   - Bila pilihan tersimpan sudah tidak sah (anggota keluar dari unit,
 *     unit dihapus), permintaan berikutnya dijawab 403; layar memuat ulang
 *     daftar dari `/user/organizations` dan jatuh ke pilihan pertama yang sah.
 * ============================================================== */

const CONTEXT_STORAGE_KEY = 'amanah_context';

/** Baca preferensi konteks dari localStorage; selalu berbentuk objek. */
function readStoredContext() {
  try {
    const raw = localStorage.getItem(CONTEXT_STORAGE_KEY);
    if (!raw) return { organizationId: null, unitId: null };
    const parsed = JSON.parse(raw);
    return {
      organizationId: typeof parsed?.organizationId === 'string' ? parsed.organizationId : null,
      unitId: typeof parsed?.unitId === 'string' ? parsed.unitId : null
    };
  } catch (err) {
    // Mode privat / JSON rusak: jalankan tanpa preferensi, bukan gagal total.
    return { organizationId: null, unitId: null };
  }
}

function saveStoredContext(context) {
  try {
    localStorage.setItem(CONTEXT_STORAGE_KEY, JSON.stringify(context));
  } catch (err) {
    /* penyimpanan penuh atau diblokir — pilihan tetap berlaku di sesi ini */
  }
}

function setContextStatus(message, kind) {
  if (!ctxStatus) return;
  if (!message) {
    ctxStatus.textContent = '';
    ctxStatus.className = 'panel-status hidden';
    return;
  }
  ctxStatus.textContent = message;
  ctxStatus.className = `panel-status ${kind || 'success'}`;
}

/**
 * Bangun daftar organisasi+unit yang boleh dipilih, dari data yang sudah
 * dimuat (`state.units`). Tidak ada permintaan tambahan ke server: `/auth/me`
 * sudah mengembalikan unit dengan `organization_id`/`organization_name`.
 * Hanya membership ACTIVE yang dipakai, sama seperti aturan server.
 */
function buildContextCatalog() {
  const units = (state.units || []).filter((u) => {
    const status = String(u.membership_status || u.membershipStatus || 'ACTIVE').toUpperCase();
    return status === 'ACTIVE';
  });
  const byOrg = new Map();
  for (const u of units) {
    const orgId = u.organization_id || u.organizationId;
    if (!orgId) continue;
    if (!byOrg.has(orgId)) {
      byOrg.set(orgId, {
        id: orgId,
        name: u.organization_name || u.organizationName || orgId,
        units: []
      });
    }
    // `/auth/me` dan `/units` mengirim kolom `unit_id`/`unit_name`; nama
    // cadangan dipakai supaya label tidak pernah kosong di layar.
    byOrg.get(orgId).units.push({
      id: u.unit_id || u.id,
      name: u.unit_name || u.name || u.unit_code || u.code || u.unit_id || u.id
    });
  }
  return Array.from(byOrg.values());
}

/**
 * Pilih konteks awal yang sah: pakai preferensi tersimpan bila masih ada di
 * katalog, kalau tidak jatuh ke organisasi/unit pertama. Mengembalikan juga
 * `repair` = true bila preferensi tersimpan ternyata sudah tidak berlaku.
 */
function pickInitialContext(catalog, stored) {
  if (!catalog.length) {
    return { organizationId: null, unitId: null, repair: false };
  }
  const org = catalog.find((o) => o.id === stored.organizationId) || catalog[0];
  const unit =
    org.units.find((u) => u.id === stored.unitId) ||
    org.units[0] ||
    null;
  const repair =
    Boolean(stored.organizationId) &&
    (stored.organizationId !== org.id || (stored.unitId && stored.unitId !== (unit && unit.id)));
  return { organizationId: org.id, unitId: unit ? unit.id : null, repair };
}

/** Satu-satunya tempat yang menulis state.currentContext. */
function applyContext(context, { persist = true } = {}) {
  state.currentContext = {
    organizationId: context.organizationId || null,
    unitId: context.unitId || null
  };
  if (persist) saveStoredContext(state.currentContext);
}

/**
 * Tampilkan bar pemilih. Kontrol disembunyikan bila tidak ada yang bisa
 * dipilih; akun satu organisasi + satu unit cukup melihat unit itu di daftar
 * unit dan tidak perlu kontrol tambahan yang membingungkan.
 */
function renderContextBar() {
  if (!contextBar) return;
  const catalog = buildContextCatalog();
  const show = Boolean(state.user) && catalog.length > 0;
  contextBar.classList.toggle('hidden', !show);
  if (!show) return;

  const active = state.currentContext;
  const org = catalog.find((o) => o.id === active.organizationId) || catalog[0];
  const single = catalog.length === 1 && org.units.length <= 1;

  if (ctxOrg) {
    ctxOrg.innerHTML = catalog
      .map((o) => `<option value="${escapeAttr(o.id)}">${escapeHtml(o.name)}</option>`)
      .join('');
    ctxOrg.value = org.id;
    // Satu organisasi: pemilihnya tidak berguna, tapi tetap dirender read-only
    // supaya nama organisasi aktif terbaca jelas.
    ctxOrg.disabled = catalog.length < 2;
  }

  if (ctxUnit && ctxUnitField) {
    const units = org.units;
    if (!units.length) {
      ctxUnit.innerHTML = '';
      ctxUnitField.classList.add('hidden');
    } else {
      ctxUnitField.classList.remove('hidden');
      ctxUnit.innerHTML = units
        .map((u) => `<option value="${escapeAttr(u.id)}">${escapeHtml(u.name)}</option>`)
        .join('');
      const chosen = units.find((u) => u.id === active.unitId) || units[0];
      ctxUnit.value = chosen.id;
      ctxUnit.disabled = units.length < 2;
    }
  }

  // Status hanya mengisi sesuatu bila benar-benar ada perubahan yang perlu
  // dijelaskan; bar tanpa status tetap rapi.
  if (single) setContextStatus('');
}

function wireContextBar() {
  if (ctxOrg) {
    ctxOrg.addEventListener('change', () => switchContext({ organizationId: ctxOrg.value, unitId: null }));
  }
  if (ctxUnit) {
    ctxUnit.addEventListener('change', () => {
      switchContext({ organizationId: state.currentContext.organizationId, unitId: ctxUnit.value });
    });
  }
}

/**
 * Ganti konteks aktif. Server memverifikasi lebih dulu; bila ditolak, pilihan
 * di layar dikembalikan ke konteks yang masih sah supaya status tidak berbohong.
 */
async function switchContext({ organizationId, unitId }) {
  const previous = { ...state.currentContext };
  try {
    const data = await apiRequest('/user/current-context', 'PUT', {
      organizationId: organizationId || null,
      unitId: unitId || null
    });
    const next = {
      organizationId: data?.organizationId || organizationId || null,
      unitId: data?.unitId || unitId || null
    };
    applyContext(next);
    renderContextBar();
    setContextStatus(t('ctx.switched'), 'success');
    // Data yang bergantung pada konteks dimuat ulang agar layar tidak
    // menampilkan isi unit lama setelah unit berganti.
    await refreshContextScopedData();
  } catch (err) {
    applyContext(previous);
    renderContextBar();
    setContextStatus(t('ctx.rejected'), 'error');
  }
}

/** Muat ulang bagian layar yang isinya mengikuti konteks aktif. */
async function refreshContextScopedData() {
  try {
    state.units = await apiRequest('/units');
  } catch (err) {
    console.warn('Gagal memuat ulang unit setelah konteks berganti', err);
  }
  // Panel organisasi memegang konteksnya sendiri; muat ulang supaya siaran
  // yang dikirim setelah ini masuk ke organisasi yang sedang dipilih.
  state.orgPanelLoaded = false;
  state.orgPanelLoadPromise = null;
  renderView();
  await refreshNotifications(true);
  await refreshOrganizationNotifications();
  await loadOrganizationPanel();
  // Panel pengelola organisasi ikut konteks: organisasi yang sedang dipilih
  // bisa berbeda dari yang sebelumnya, jadi pemeriksaannya diulang.
  state.orgAdminLoaded = false;
  state.orgAdminLoadPromise = null;
  await loadOrganizationAdminPanel();
}

/**
 * Parameter konteks untuk endpoint yang butuh `organization_id`/`unit_id`.
 * Hanya menambahkan yang ada, jadi endpoint tanpa dukungan konteks tidak
 * menerima parameter asing.
 */
function contextQuery() {
  const params = new URLSearchParams();
  const { organizationId, unitId } = state.currentContext || {};
  if (organizationId) params.set('organization_id', organizationId);
  if (unitId) params.set('unit_id', unitId);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

async function loadProfile() {
  const data = await apiRequest('/auth/me');
  state.user = data.user;
  state.units = data.units;
  state.memberProfile = data.memberProfile || null;
  state.canNotifyPlatform = Boolean(data.canNotifyPlatform);
  state.canMaintainPlatform = Boolean(data.canMaintainPlatform);
  state.isPlatformStaff = Boolean(data.isPlatformStaff);
  state.organizationPermissions = data.organizationPermissions || {};

  renderBirthDate();

  // Izin per unit (member:view, member:invite, role:assign, member:remove).
  // Dimuat sebelum renderView() supaya tombol anggota sudah tepat sejak awal.
  await loadUnitAccess();

  // Daftar organisasi induk yang bisa dipakai saat membuat unit baru
  try {
    state.organizations = await apiRequest('/orgs');
  } catch (e) {
    state.organizations = [];
  }

  // Kedua panel organisasi menyimpan hasil pemeriksaannya per sesi, dan
  // pemeriksaan itu bergantung pada daftar organisasi di atas. Tanpa
  // pengosongan di sini, organisasi yang BARU dibuat (alur «buat unit
  // pertama» memanggil loadProfile() lagi) tidak pernah diperiksa: panel
  // siaran dan panel pengelola tetap tertutup sampai halaman dimuat ulang.
  state.orgPanelLoaded = false;
  state.orgPanelLoadPromise = null;
  state.orgAdminLoaded = false;
  state.orgAdminLoadPromise = null;

  // Konteks aktif harus ditetapkan SEBELUM renderView(): beberapa bagian layar
  // memakai contextQuery(), dan preferensi tersimpan yang sudah tidak sah
  // (mis. anggota keluar dari unit) diperbaiki di sini, bukan dibiarkan
  // menghasilkan 403 pada tiap permintaan berikutnya.
  const catalog = buildContextCatalog();
  const picked = pickInitialContext(catalog, readStoredContext());
  applyContext(picked, { persist: picked.repair || !readStoredContext().organizationId });

  renderView();
  await refreshNotifications(true);
  // Pengumuman organisasi dimuat terpisah: kalau API-nya belum ada,
  // bagian notifikasi platform tetap berjalan seperti biasa.
  await refreshOrganizationNotifications();
  await loadOrganizationPanel();
  // Panel pengelola organisasi memakai endpoint organisasi sendiri, bukan
  // data yang sudah ada di layar: izinnya ditanyakan ke server sekali per sesi.
  await loadOrganizationAdminPanel();
  // Bantuan & Masukan: tersedia untuk setiap akun yang masuk, tidak butuh izin
  // tambahan. Panel laporan untuk staf dimuat terpisah oleh loadDeveloperPanel().
  renderSupportPanel();
  await loadMyReports(true);
}

function renderBirthDate() {
  const profile = state.memberProfile;
  if (userBirthDate) userBirthDate.value = profile?.birthDate || '';
  if (!birthDateInfo) return;
  if (profile?.birthDate && profile.age !== null && profile.age !== undefined) {
    // Usia tetap angka apa adanya; hanya kata satuannya yang diterjemahkan.
    birthDateInfo.textContent = t('settings.birthDateFilled', { age: I18n ? I18n.ageLabel(profile.age) : profile.age });
  } else {
    birthDateInfo.textContent = t('settings.birthDateEmpty');
  }
}

/**
 * Label jenis lembaga: kode kanonis (MASJID, TPQ, ...) tidak pernah diubah,
 * hanya tampilannya. Kode yang belum punya terjemahan ditampilkan apa adanya
 * dengan garis bawah diganti spasi.
 */
function institutionLabel(code) {
  if (!code) return '';
  const key = `institution.${code}`;
  if (I18n && I18n.has(key)) return t(key);
  return String(code).replace(/_/g, ' ');
}

function renderView() {
  if (state.user) {
    authView.classList.add('hidden');
    dashboardView.classList.remove('hidden');
    userBadge.textContent = t('dash.welcomeNamed', { name: state.user.fullName });
    welcomeMsg.textContent = t('dash.welcomeNamed', { name: state.user.fullName });
    userInfo.textContent = state.user.email || state.user.phone || '';
    btnBell.classList.remove('hidden');
    renderBell();
    // Panel pengelola organisasi ikut hidup/mati bersama dashboard: satu
    // tempat yang memutuskan, supaya tidak tertinggal setelah keluar akun.
    renderOrganizationPanel();

    // Bar pemilih konteks mengikuti daftar unit yang baru dimuat.
    renderContextBar();

    // Render daftar unit
    if (state.units.length === 0) {
      unitsList.innerHTML = `<p class="text-muted">${escapeHtml(t('units.empty'))}</p>`;
    } else {
      unitsList.innerHTML = state.units.map(u => `
        <div class="unit-card">
          <div class="unit-card-head">
            <h4>${escapeHtml(u.unit_name)}</h4>
            <span class="unit-type-tag">${escapeHtml(institutionLabel(u.institution_type))}</span>
          </div>
          <p class="unit-meta">${escapeHtml(u.organization_name || '')}${u.unit_code ? ' &bull; ' + escapeHtml(u.unit_code) : ''}</p>
          <span class="unit-role-tag">${escapeHtml(roleLabel(u.role_code) || u.role_name || '')}</span>
          ${can(u.unit_id, 'member:view') || can(u.unit_id, 'finance:view') || can(u.unit_id, 'inventory:view') || can(u.unit_id, 'student:view_all') || can(u.unit_id, 'class:view') ? `
            <div class="unit-card-actions">
              ${can(u.unit_id, 'member:view') ? `
                <button type="button" class="btn btn-secondary btn-sm unit-members-btn" data-unit="${escapeAttr(u.unit_id)}">${escapeHtml(t('units.manageMembers'))}</button>
              ` : ''}
              ${can(u.unit_id, 'finance:view') ? `
                <button type="button" class="btn btn-secondary btn-sm unit-finance-btn" data-unit="${escapeAttr(u.unit_id)}">${escapeHtml(t('units.openFinance'))}</button>
              ` : ''}
              ${can(u.unit_id, 'inventory:view') ? `
                <button type="button" class="btn btn-secondary btn-sm unit-inventory-btn" data-unit="${escapeAttr(u.unit_id)}">${escapeHtml(t('units.openInventory'))}</button>
              ` : ''}
              ${can(u.unit_id, 'student:view_all') || can(u.unit_id, 'class:view') ? `
                <button type="button" class="btn btn-secondary btn-sm unit-education-btn" data-unit="${escapeAttr(u.unit_id)}">${escapeHtml(t('units.openEducation'))}</button>
              ` : ''}
            </div>
          ` : ''}
        </div>
      `).join('');

      unitsList.querySelectorAll('.unit-members-btn').forEach(btn => {
        btn.addEventListener('click', () => openMembersPanel(btn.dataset.unit));
      });
      unitsList.querySelectorAll('.unit-finance-btn').forEach(btn => {
        btn.addEventListener('click', () => openFinancePanel(btn.dataset.unit));
      });
      unitsList.querySelectorAll('.unit-inventory-btn').forEach(btn => {
        btn.addEventListener('click', () => AmanahInventory.open(btn.dataset.unit));
      });
      // Panel pendidikan memakai pola yang sama persis dengan inventaris:
      // pendengar dipasang sekali saat kartu dirender, dan unit yang dibuka
      // adalah unit DARI KARTU ITU (btn.dataset.unit), bukan unit yang sedang
      // terpilih di bar konteks. state.currentContext tidak dibaca/diubah.
      unitsList.querySelectorAll('.unit-education-btn').forEach(btn => {
        btn.addEventListener('click', () => AmanahEducation.open(btn.dataset.unit));
      });
    }
  } else {
    authView.classList.remove('hidden');
    dashboardView.classList.add('hidden');
    userBadge.textContent = t('auth.guest');
    btnBell.classList.add('hidden');
    notifPanel.classList.add('hidden');
    platformPanel.classList.add('hidden');
    if (reportsPanel) reportsPanel.classList.add('hidden');
    if (supportPanel) supportPanel.classList.add('hidden');
  }

  // Aktifkan / nonaktifkan tombol backup sesuai sesi DAN izin organisasi.
  // Sejak ADR 0002 Fase 4 backup adalah tindakan tingkat organisasi yang hanya
  // dipegang pengelola organisasi (ORG_OWNER). Menyalakan tombol untuk semua
  // pengguna yang login hanya membuat mereka menabrak 403.
  try {
    const backupBtnExport = document.getElementById('btn-backup-export');
    const backupBtnImport = document.getElementById('btn-backup-import');
    const backupBtnShare = document.getElementById('btn-backup-share');
    if (backupBtnExport) {
      const canExport = canOrganization('organization:backup:export');
      const canImport = canOrganization('organization:backup:import');
      backupBtnExport.disabled = !canExport;
      backupBtnShare.disabled = !canExport;
      backupBtnImport.disabled = !canImport;
      // Tanpa izin ekspor, blok ekspor dijelaskan alasannya — bukan tombol mati
      // tanpa sebab yang terlihat.
      const exportHint = document.getElementById('backup-export-hint');
      if (exportHint) {
        // Hanya untuk akun yang SUDAH punya lembaga aktif tapi bukan
        // pengelolanya. Akun tanpa lembaga mendapat penjelasan lain
        // (#backup-blocked-reason): menyuruhnya "hubungi pengelola organisasi
        // Anda" saat dia belum punya organisasi adalah pesan yang menyesatkan.
        const punyaKonteks = Boolean(state.currentContext?.organizationId);
        const showHint = Boolean(state.token) && punyaKonteks && (!canExport || !canImport);
        exportHint.classList.toggle('hidden', !showHint);
        exportHint.textContent = showHint ? t('backup.noPermission') : '';
      }
      // Dua alasan berbeda kenapa Ekspor mati, dan obatnya juga berbeda:
      //  1) belum ada konteks lembaga aktif  -> buat/gabung lembaga dulu;
      //  2) sudah ada lembaga tapi bukan pengelola -> hubungi pengelola.
      // Tanpa pemisahan ini, akun baru membaca "hubungi pengelola organisasi
      // Anda" padahal dia belum punya organisasi sama sekali.
      const alasanBlokir = document.getElementById('backup-blocked-reason');
      if (alasanBlokir) {
        const tanpaKonteks = Boolean(state.token) && !state.currentContext?.organizationId;
        alasanBlokir.classList.toggle('hidden', !tanpaKonteks);
      }
      // Pengingat ikut dilukis ulang: teksnya bergantung pada bahasa aktif
      // (dan renderView dipanggil setiap kali bahasa diganti).
      renderBackupReminder();
    }
  } catch {}
}

function logout() {
  if (state.token) {
    apiRequest('/auth/logout', 'POST').catch(() => {});
  }
  state.token = null;
  state.user = null;
  state.units = [];
  state.notifications = [];
  state.unreadCount = 0;
  state.orgNotifications = [];
  state.orgUnreadCount = 0;
  state.orgAuthorized = [];
  state.orgPanelOrgId = null;
  state.orgPanelLoaded = false;
  state.orgPanelLoadPromise = null;
  state.isNotifier = false;
  // Izin organisasi ikut dihapus: kalau tidak, akun berikutnya di perangkat
  // yang sama bisa melihat tombol backup menyala dari sesi sebelumnya.
  state.organizationPermissions = {};
  // Panel pengelola organisasi ikut dimatikan: memuat daftar anggota milik
  // organisasi orang lain di perangkat yang sama adalah kebocoran, bukan sisa
  // tampilan.
  state.orgAdmin = null;
  state.orgAdminOrgId = null;
  state.orgAdminLoaded = false;
  state.orgAdminLoadPromise = null;
  // Izin dan daftar staf platform juga milik sesi ini saja: dibuang supaya
  // akun berikutnya di perangkat yang sama tidak mewarisi panel terbuka.
  state.platformMe = null;
  state.canGrantStaff = false;
  state.canRevokeStaff = false;
  state.platformRoles = [];
  state.platformStaffData = null;
  state.platformStaffLoaded = false;
  if (platformStaffPanel) platformStaffPanel.classList.add('hidden');
  // Panel inventaris memuat data milik unit lewat sesi ini. Dibiarkan terbuka,
  // akun berikutnya di perangkat yang sama akan melihat daftar barangnya.
  if (window.AmanahInventory) window.AmanahInventory.close();
  // Panel pendidikan sama persis: nama santri dan kelas milik sesi ini tidak
  // boleh tersisa untuk akun berikutnya di perangkat yang sama (B6).
  if (window.AmanahEducation) window.AmanahEducation.close();
  localStorage.removeItem('amanah_token');
  renderView();
}

// Event Listeners
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const identifier = document.getElementById('login-id').value;
  const password = document.getElementById('login-pwd').value;

  try {
    const res = await apiRequest('/auth/login', 'POST', { identifier, password });
    state.token = res.token;
    localStorage.setItem('amanah_token', res.token);
    state.user = res.user;
    await loadProfile();
  } catch (err) {
    // 429 (pembatas percobaan) mendapat kalimat yang menjelaskan sebab dan
    // sisa waktu tunggu, dalam bahasa antarmuka yang aktif. Galat lain tetap
    // memakai pesan server apa adanya.
    alert(err.status === 429 ? pesanTerlaluBanyakPercobaan(err) : err.message);
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fullName = document.getElementById('reg-name').value;
  const email = document.getElementById('reg-email').value || undefined;
  const phone = document.getElementById('reg-phone').value || undefined;
  const password = document.getElementById('reg-pwd').value;

  try {
    await apiRequest('/auth/register', 'POST', { fullName, email, phone, password });
    alert(t('msg.registerSuccess'));
    registerForm.reset();
  } catch (err) {
    alert(err.message);
  }
});

createUnitForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = document.getElementById('unit-code').value;
  const name = document.getElementById('unit-name').value;
  const institutionType = document.getElementById('unit-type').value;

  try {
    // Pakai organisasi induk yang sudah ada; buat baru hanya jika pengguna belum punya
    let organizationId = state.organizations?.[0]?.id;
    if (!organizationId) {
      const org = await apiRequest('/orgs', 'POST', {
        code: `ORG-${Date.now().toString(36).toUpperCase()}`,
        name: `Induk ${name}`,
        legalType: 'KOMUNITAS'
      });
      organizationId = org.id;
    }

    await apiRequest('/units', 'POST', {
      organizationId,
      code,
      name,
      institutionType
    });

    alert(t('msg.unitCreated'));
    createUnitForm.reset();
    await loadProfile();
  } catch (err) {
    alert(err.message);
  }
});

btnLogout.addEventListener('click', logout);

/* ==================================================================
 * NOTIFIKASI PLATFORM
 * ================================================================== */

function renderBell() {
  const count = state.unreadCount + state.orgUnreadCount;
  bellCount.textContent = count > 99 ? '99+' : String(count);
  bellCount.classList.toggle('hidden', count === 0);
  btnBell.setAttribute('aria-label', t('notif.bellAria', { count }));
}

/* ================================================================
 * SIARAN ORGANISASI (lonceng + panel pengelola)
 *
 * Server sudah menyaring: daftar ini hanya berisi pengumuman dari
 * organisasi tempat pengguna menjadi anggota aktif. Tidak ada penyaringan
 * tenant di sisi peramban — kalau ada, itu bisa dilewati dengan mengubah
 * state. Semua yang tampil di sini sudah lolos otorisasi di server.
 * ================================================================ */

async function refreshOrganizationNotifications() {
  if (!state.token) return;
  try {
    const data = await apiRequest('/user/organization-notifications');
    state.orgNotifications = data.notifications || [];
    state.orgUnreadCount = data.unreadCount || 0;
    if (data.preferences) {
      state.preferences = { ...state.preferences, ...data.preferences };
      if (prefOrgNotif) prefOrgNotif.checked = data.preferences.organizationNotifications !== false;
    }
    renderOrgInbox();
    renderBell();
  } catch (err) {
    if (isNetworkError(err)) {
      showOfflineNotice(true);
      return;
    }
    // Endpoint boleh belum ada di API lama: jangan ganggu layar.
    console.warn('Gagal memuat pengumuman organisasi', err);
  }
}

function renderOrgInbox() {
  if (!orgNotifBlock || !orgNotifInbox) return;

  const items = state.orgNotifications.filter(n => !n.is_read);
  const total = state.orgNotifications.length;
  if (total === 0) {
    orgNotifBlock.classList.add('hidden');
    return;
  }
  orgNotifBlock.classList.remove('hidden');

  orgNotifCount.textContent = String(items.length);
  orgNotifCount.classList.toggle('hidden', items.length === 0);
  btnOrgNotifReadAll.classList.toggle('hidden', items.length === 0);

  if (items.length === 0) {
    orgNotifInbox.innerHTML = `<p class="text-muted notif-empty">${escapeHtml(t('orgNotif.emptyUnread'))}</p>`;
    return;
  }

  orgNotifInbox.innerHTML = items.map(n => `
    <li class="notif-item org-notif-item" data-id="${escapeHtml(n.id)}">
      <div class="notif-item-head">
        <strong class="notif-item-title">${escapeHtml(n.title)}</strong>
        ${n.unit_name
          ? `<span class="notif-region-tag">${escapeHtml(n.unit_name)}</span>`
          : (n.organization_name ? `<span class="notif-region-tag">${escapeHtml(n.organization_name)}</span>` : '')}
      </div>
      <p class="notif-item-body">${escapeHtml(n.body)}</p>
      ${n.image_url ? `<img class="notif-item-image" src="${escapeAttr(n.image_url)}" alt="" loading="lazy">` : ''}
      <div class="notif-item-foot">
        <span class="text-muted small">${escapeHtml(formatDate(n.created_at))}</span>
        <span class="notif-item-actions">
          ${n.url ? `<a class="btn btn-ghost btn-sm notif-link" href="${escapeAttr(n.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('notif.open'))}</a>` : ''}
          <button class="btn btn-ghost btn-sm org-notif-read-btn" data-id="${escapeHtml(n.id)}">${escapeHtml(t('notif.markRead'))}</button>
        </span>
      </div>
    </li>
  `).join('');
}

async function markOrgNotificationRead(id) {
  try {
    await apiRequest(`/user/organization-notifications/${encodeURIComponent(id)}/read`, 'POST');
  } catch (err) {
    console.warn('Gagal menandai pengumuman', err);
  }
  await refreshOrganizationNotifications();
}

/**
 * Panel pengirim hanya muncul untuk peran yang benar-benar ber-izin
 * `organization:notify`. Kewenangannya ditanyakan ke server lewat riwayat
 * organisasi pertama; akun tanpa izin menerima 403 dan panel tetap tertutup.
 */
async function loadOrganizationPanel() {
  if (!orgNotifPanel) return;
  if (state.orgPanelLoaded) {
    renderOrganizationPanel();
    return;
  }
  // Satu pemeriksaan saja per sesi: renderView() bisa memanggil ini lebih
  // dari sekali, dan tidak ada gunanya menembak server berulang-ulang.
  if (state.orgPanelLoadPromise) return state.orgPanelLoadPromise;
  state.orgPanelLoadPromise = (async () => {
    const kandidat = state.organizations || [];
    if (!kandidat.length) {
      state.orgAuthorized = [];
      state.orgPanelLoaded = true;
      renderOrganizationPanel();
      return;
    }
    for (const org of kandidat) {
      try {
        const data = await apiRequest(
          `/organization/notifications?organization_id=${encodeURIComponent(org.id)}&limit=20`
        );
        state.orgAuthorized = [{
          id: org.id,
          name: org.name || org.organization_name || org.id,
          units: (state.units || []).filter(u => (u.organization_id || u.organizationId) === org.id)
        }];
        state.orgPanelOrgId = org.id;
        state.orgPanelLoaded = true;
        renderOrganizationPanel();
        renderOrgPanelSelectors();
        renderOrgHistory(data || []);
        return;
      } catch (err) {
        // 403 = bukan pengelola organisasi ini; lanjut memeriksa organisasi lain.
        if (err && err.status === 403) continue;
        if (err && err.status === 401) break;
        // Galat lain (jaringan/500) tidak boleh membuat panel salah tampil,
        // tetapi juga tidak boleh tersimpan di cache: coba lagi pada muat berikutnya.
        console.warn('Gagal memeriksa wewenang siaran organisasi', err);
        state.orgPanelLoaded = false;
        state.orgPanelLoadPromise = null;
        renderOrganizationPanel();
        return;
      }
    }
    state.orgPanelLoaded = true;
    renderOrganizationPanel();
  })();
  return state.orgPanelLoadPromise;
}

function renderOrgPanelSelectors() {
  const orgs = state.orgAuthorized;
  if (!orgs.length) return;
  onOrg.innerHTML = orgs
    .map(o => `<option value="${escapeAttr(o.id)}">${escapeHtml(o.name)}</option>`)
    .join('');
  onOrg.value = state.orgPanelOrgId || orgs[0].id;
  renderOrgUnitOptions();
}

function renderOrgUnitOptions() {
  const org = state.orgAuthorized.find(o => o.id === onOrg.value) || state.orgAuthorized[0];
  const units = (org && org.units) || [];
  onUnit.innerHTML = [`<option value="">${escapeHtml(t('orgNotif.unitAll'))}</option>`]
    .concat(units.map(u => `<option value="${escapeAttr(u.id)}">${escapeHtml(u.name || u.code || u.id)}</option>`))
    .join('');
  if (orgNotifRecipients && org) {
    orgNotifRecipients.textContent = t('orgNotif.reach', { org: org.name });
  }
}

function renderOrgHistory(list) {
  if (!orgNotifHistory) return;
  const rows = Array.isArray(list) ? list : [];
  if (rows.length === 0) {
    orgNotifHistory.innerHTML = `<p class="text-muted small">${escapeHtml(t('orgNotif.historyEmpty'))}</p>`;
    return;
  }
  orgNotifHistory.innerHTML = rows.map(n => `
    <div class="platform-item${n.status !== 'AKTIF' ? ' is-off' : ''}">
      <div class="notif-item-head">
        <strong>${escapeHtml(n.title)}</strong>
        <span class="notif-region-tag">${escapeHtml(String(n.recipient_count ?? 0))} ${escapeHtml(t('orgNotif.recipientsShort'))}</span>
      </div>
      <p class="text-muted small">${escapeHtml(formatDate(n.created_at))}
        ${n.push_sent ? ` &bull; ${escapeHtml(t('orgNotif.pushSent', { count: n.push_sent }))}` : ''}
        ${n.status !== 'AKTIF' ? ` &bull; ${escapeHtml(t('orgNotif.inactive'))}` : ''}
      </p>
      ${n.status === 'AKTIF'
        ? `<button class="btn btn-ghost btn-sm org-notif-stop" data-id="${escapeHtml(n.id)}">${escapeHtml(t('orgNotif.stop'))}</button>`
        : ''}
    </div>
  `).join('');
}

/* ==============================================================
 * PANEL PENGELOLA ORGANISASI (ADR 0002 Fase 5)
 *
 * Sumber kebenaran tetap server: klien hanya menanyakan `GET
 * /api/organization/me` dan `GET /api/organization/members`. Bila akun tidak
 * memegang `organization:member:view` pada organisasi mana pun, keduanya
 * menjawab 403 dan panel tetap tertutup — jadi panel ini tidak pernah menjadi
 * tombol yang berakhir dengan penolakan. Memegang peran OWNER di satu unit
 * sengaja TIDAK membuka panel ini (ADR 0002 Fase 2).
 * ============================================================== */

/** Nama yang enak dibaca untuk peran organisasi (kode apa adanya bila asing). */
const ORG_ROLE_LABEL_KEY = {
  ORG_OWNER: 'orgAdmin.roleOwner',
  ORG_TREASURER: 'orgAdmin.roleTreasurer',
  ORG_AUDITOR: 'orgAdmin.roleAuditor'
};

function orgRoleLabel(code) {
  const key = ORG_ROLE_LABEL_KEY[code];
  const label = key ? t(key) : '';
  return label && label !== key ? label : (code || '');
}

function renderOrganizationAdminPanel() {
  if (!orgAdminPanel) return;
  orgAdminPanel.classList.toggle('hidden', !state.orgAdmin);
}

/**
 * Muat ringkasan organisasi yang dikelola akun ini. Satu pemeriksaan per sesi:
 * kandidat diambil dari organisasi yang sudah dikenal klien (`state.organizations`
 * untuk pemilih unit dan `state.orgAuthorized` dari panel siaran), lalu yang
 * menjawab 200 dipakai. Tidak ada organisasi yang menjawab 200 → panel tertutup.
 */
async function loadOrganizationAdminPanel(force = false) {
  if (!orgAdminPanel) return;
  if (state.orgAdminLoaded && !force) {
    renderOrganizationAdminPanel();
    return;
  }
  // Janji lama hanya dipakai ulang bila pemuatannya belum selesai. Setelah
  // selesai janji itu tetap "resolved", dan dulu ia tidak pernah dikosongkan:
  // setiap `loadOrganizationAdminPanel(true)` (setelah memberi/mencabut peran)
  // langsung mengembalikan hasil lama, sehingga daftar pengelola tidak pernah
  // disegarkan sampai halaman dimuat ulang.
  if (state.orgAdminLoadPromise && !state.orgAdminLoaded) return state.orgAdminLoadPromise;
  if (state.orgAdminLoadPromise) state.orgAdminLoadPromise = null;

  state.orgAdminLoadPromise = (async () => {
    const kandidatIds = [
      ...(state.orgAdminOrgId ? [state.orgAdminOrgId] : []),
      ...(state.orgAuthorized || []).map(o => o.id),
      ...(state.organizations || []).map(o => o.id || o.organization_id)
    ].filter(Boolean);

    for (const orgId of [...new Set(kandidatIds)]) {
      try {
        const summary = await apiRequest(
          `/organization/me?organization_id=${encodeURIComponent(orgId)}`
        );
        const members = await apiRequest(
          `/organization/members?organization_id=${encodeURIComponent(orgId)}`
        );
        state.orgAdminOrgId = orgId;
        state.orgAdmin = { summary, members };
        state.orgAdminLoaded = true;
        renderOrganizationAdminPanel();
        renderOrgAdmin();
        return;
      } catch (err) {
        if (err && err.status === 403) continue; // bukan pengelola organisasi ini
        if (err && err.status === 401) break;    // sesi habis: jangan lanjut
        console.warn('Gagal memuat data pengelola organisasi', err);
        state.orgAdminLoaded = false;
        state.orgAdminLoadPromise = null;
        renderOrganizationAdminPanel();
        return;
      }
    }
    // Tidak ada satu pun organisasi yang boleh dikelola: pastikan panel mati,
    // termasuk bila sebelumnya sempat tampil di sesi lain.
    state.orgAdmin = null;
    state.orgAdminLoaded = true;
    renderOrganizationAdminPanel();
  })();
  return state.orgAdminLoadPromise;
}

function renderOrgAdmin() {
  const data = state.orgAdmin;
  if (!orgAdminPanel || !data) return;
  const { summary, members } = data;
  const org = summary.organization || {};
  const daftarPeran = summary.assignableRoles || [];

  // Pemilih organisasi menampilkan organisasi yang sedang dikelola. Panel ini
  // hanya memuat satu organisasi per sesi (yang pertama kali menjawab 200);
  // akun dengan beberapa organisasi menggantinya lewat pemilih konteks.
  if (oaOrg) {
    oaOrg.innerHTML = `<option value="${escapeAttr(org.id)}">${escapeHtml(org.name || org.code || org.id)}</option>`;
    oaOrg.value = org.id;
  }

  if (oaUnits) {
    const units = summary.units || [];
    oaUnits.innerHTML = units.length
      ? units.map(u => `<li>
          <span>${escapeHtml(u.name || u.code || u.id)}</span>
          <span class="org-admin-count">${escapeHtml(t('orgAdmin.unitMembers', { count: u.memberCount ?? 0 }))}</span>
        </li>`).join('')
      : `<li class="text-muted small">${escapeHtml(t('orgAdmin.noUnits'))}</li>`;
  }

  const baris = members?.members || [];
  if (oaManagers) {
    const pengelola = baris.filter(m => (m.organizationRoles || []).length > 0);
    oaManagers.innerHTML = pengelola.length
      ? pengelola.map(m => `<li>
          <span>${escapeHtml(m.fullName || m.email || m.userId)}</span>
          <span class="org-admin-count">${escapeHtml((m.organizationRoles || []).map(r => orgRoleLabel(r.roleCode || r.code)).join(', '))}</span>
        </li>`).join('')
      : `<li class="text-muted small">${escapeHtml(t('orgAdmin.noManagers'))}</li>`;
  }

  // Peran yang bisa diberikan datang dari server (`assignableRoles`), jadi
  // peran baru di seed langsung muncul tanpa mengubah JS.
  if (oaRole) {
    oaRole.innerHTML = daftarPeran
      .map(r => `<option value="${escapeAttr(r.code)}">${escapeHtml(orgRoleLabel(r.code) || r.name || r.code)}</option>`)
      .join('');
  }
  // Tanpa izin `organization:role:assign`, formulir pemberian peran disembunyikan
  // (pengelola dengan izin baca saja tetap bisa melihat daftar anggotanya).
  const bolehBeriPeran = Boolean(members?.canAssignRoles);
  if (oaAssignBlock) oaAssignBlock.classList.toggle('hidden', !bolehBeriPeran);

  if (oaMembers) {
    if (!baris.length) {
      oaMembers.innerHTML = `<p class="text-muted small">${escapeHtml(t('orgAdmin.membersEmpty'))}</p>`;
    } else {
      oaMembers.innerHTML = baris.map(m => {
        const peranOrg = (m.organizationRoles || []).map(r => r.roleCode || r.code).filter(Boolean);
        const unitTeks = (m.units || [])
          .map(u => `${u.unitName || u.unitCode || u.unitId}${u.roleCode ? ' · ' + roleLabel(u.roleCode) : ''}`)
          .join(', ');
        // Pencabutan hanya untuk peran organisasi, dan hanya bila ia punya
        // peran itu: tombol tanpa kemungkinan 404 lebih jujur.
        const tombolCabut = bolehBeriPeran && peranOrg.length
          ? peranOrg.map(kode => `<button type="button" class="btn btn-ghost btn-sm oa-revoke"
                data-user="${escapeAttr(m.userId)}"
                data-role="${escapeAttr(kode)}"
                data-label="${escapeAttr(m.fullName || m.email || m.userId)}">${escapeHtml(t('orgAdmin.revoke', { role: orgRoleLabel(kode) }))}</button>`).join('')
          : '';
        return `<div class="org-admin-member">
          <div class="notif-item-head">
            <strong>${escapeHtml(m.fullName || m.email || m.userId)}</strong>
            ${peranOrg.length
              ? `<span class="org-admin-badge">${escapeHtml(peranOrg.map(orgRoleLabel).join(', '))}</span>`
              : ''}
          </div>
          <p class="text-muted small">${escapeHtml(m.email || '')}${unitTeks ? ' &bull; ' + escapeHtml(unitTeks) : ''}</p>
          ${tombolCabut ? `<div class="org-admin-member-actions">${tombolCabut}</div>` : ''}
        </div>`;
      }).join('');

      oaMembers.querySelectorAll('.oa-revoke').forEach(btn => {
        btn.addEventListener('click', () => revokeOrganizationRole(btn));
      });
    }
  }
}

async function submitOrganizationRole(event) {
  event.preventDefault();
  const orgId = state.orgAdmin?.summary?.organization?.id || state.orgAdminOrgId;
  if (!orgId) return;
  const email = (oaEmail?.value || '').trim();
  const roleCode = oaRole?.value;
  if (!email || !roleCode) return;

  const submitBtn = oaAssignForm?.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  try {
    const hasil = await apiRequest('/organization/roles', 'POST', {
      organizationId: orgId,
      roleCode,
      email
    });
    setPanelStatus(
      oaStatus,
      hasil.status === 'EXISTS'
        ? t('orgAdmin.assignExists', { email, role: orgRoleLabel(roleCode) })
        : t('orgAdmin.assignOk', { email, role: orgRoleLabel(roleCode) }),
      'success'
    );
    if (oaAssignForm) oaAssignForm.reset();
    await loadOrganizationAdminPanel(true);
  } catch (err) {
    setPanelStatus(oaStatus, err.message, 'error');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function revokeOrganizationRole(btn) {
  const orgId = state.orgAdmin?.summary?.organization?.id || state.orgAdminOrgId;
  if (!orgId) return;
  const userId = btn.dataset.user;
  const roleCode = btn.dataset.role;
  const label = btn.dataset.label || userId;
  btn.disabled = true;
  try {
    await apiRequest('/organization/roles', 'DELETE', {
      organizationId: orgId,
      roleCode,
      userId
    });
    setPanelStatus(oaStatus, t('orgAdmin.revokeOk', { email: label, role: orgRoleLabel(roleCode) }), 'success');
    await loadOrganizationAdminPanel(true);
  } catch (err) {
    // 409 = ORG_OWNER terakhir; pesannya sudah menjelaskan dari server.
    setPanelStatus(oaStatus, err.message, 'error');
    btn.disabled = false;
  }
}

async function submitOrgNotification(event) {
  event.preventDefault();
  const orgId = onOrg.value;
  if (!orgId) return;
  const payload = {
    organizationId: orgId,
    unitId: onUnit.value || null,
    title: document.getElementById('on-title').value.trim(),
    body: document.getElementById('on-body').value.trim(),
    url: document.getElementById('on-url').value.trim() || null,
    expiresAt: document.getElementById('on-expires').value
      ? new Date(document.getElementById('on-expires').value).toISOString()
      : null
  };

  const submitBtn = orgNotifForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  orgNotifResult.classList.add('hidden');
  try {
    const data = await apiRequest('/organization/notifications', 'POST', payload);
    const delivery = data.delivery || {};
    orgNotifResult.textContent = t('orgNotif.sent', {
      count: data.notification ? data.notification.recipient_count : 0,
      push: delivery.sent ?? 0
    }) + (delivery.warning ? ` ${delivery.warning}` : '');
    orgNotifResult.classList.remove('hidden');
    orgNotifResult.classList.add('is-ok');
    orgNotifForm.reset();
    renderOrgUnitOptions();
    const history = await apiRequest(
      `/organization/notifications?organization_id=${encodeURIComponent(orgId)}&limit=20`
    );
    renderOrgHistory(history);
    await refreshOrganizationNotifications();
  } catch (err) {
    orgNotifResult.textContent = err.message || t('err.generic');
    orgNotifResult.classList.remove('hidden');
    orgNotifResult.classList.remove('is-ok');
  } finally {
    submitBtn.disabled = false;
  }
}

async function stopOrgNotification(id) {
  const orgId = onOrg.value || state.orgPanelOrgId;
  try {
    await apiRequest(`/organization/notifications/${encodeURIComponent(id)}`, 'DELETE');
    const history = await apiRequest(
      `/organization/notifications?organization_id=${encodeURIComponent(orgId)}&limit=20`
    );
    renderOrgHistory(history);
    await refreshOrganizationNotifications();
  } catch (err) {
    console.warn('Gagal menghentikan pengumuman', err);
  }
}

/**
 * Tanggal & jam mengikuti bahasa aktif, tetapi zona waktunya tetap zona
 * perangkat. Bila Intl tidak tersedia, jatuh ke format netral tanpa meledak.
 */
function formatDate(iso) {
  if (!iso) return '';
  if (I18n) return I18n.formatDate(iso);
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return String(iso);
  }
}

async function refreshNotifications(loadDeveloper = false) {
  if (!state.token) return;
  try {
    const data = await apiRequest('/user/notifications');
    state.notifications = data.notifications;
    state.unreadCount = data.unreadCount;
    state.preferences = data.preferences;
    prefPlatformNotif.checked = Boolean(data.preferences.platformNotifications);
    renderBell();
    renderNotificationList();

    // Hanya panggil panel developer kalau akun ini memang pemegang peran
    // platform; kalau tidak, permintaan berakhir 403 dan mengotori konsol.
    if (state.isPlatformStaff) {
      if (loadDeveloper && state.canNotifyPlatform) {
        await loadDeveloperPanel();
      }
      if (loadDeveloper && state.canMaintainPlatform) {
        await loadMaintenancePanel();
      }
    }
    // Panel laporan staf tidak bergantung pada izin notify/maintenance: ia
    // punya izin sendiri (`platform:reports`) dan gerbangnya ada di
    // initStaffReportsPanel().
    if (loadDeveloper) await initStaffReportsPanel();
    // Panel staf platform juga punya izin sendiri (`platform:staff:grant` /
    // `platform:staff:revoke`); gerbangnya di initPlatformStaffPanel().
    if (loadDeveloper) await initPlatformStaffPanel();
  } catch (err) {
    if (isNetworkError(err)) {
      showOfflineNotice(true);
      return;
    }
    console.warn('Gagal memuat notifikasi', err);
  }
}

function ageRangeLabel(n) {
  const min = n.min_age ?? null;
  const max = n.max_age ?? null;
  if (min === null && max === null) return '';
  if (min !== null && max !== null) return t('notif.ageRange', { min, max });
  if (min !== null) return t('notif.ageMin', { min });
  return t('notif.ageMax', { max });
}

/** Ringkasan jenis lembaga penerima untuk ditampilkan di daftar. */
function institutionTypesLabel(n) {
  const list = Array.isArray(n?.target_institution_types)
    ? n.target_institution_types
    : (typeof n?.target_institution_types === 'string' && n.target_institution_types.startsWith('[')
      ? JSON.parse(n.target_institution_types)
      : []);
  if (!list || !list.length) return '';
  const sep = t('common.listSeparator');
  if (list.length <= 2) return list.map(institutionLabel).join(sep);
  return `${list.slice(0, 2).map(institutionLabel).join(sep)} ${t('common.more', { count: list.length - 2 })}`;
}

function renderNotificationList() {
  const items = state.notifFilter === 'unread'
    ? state.notifications.filter(n => !n.is_read)
    : state.notifications;

  if (items.length === 0) {
    notifList.innerHTML = `<p class="text-muted notif-empty">${escapeHtml(
      state.notifFilter === 'unread' ? t('notif.emptyUnread') : t('notif.emptyAll')
    )}</p>`;
    return;
  }

  notifList.innerHTML = items.map(n => {
    const ageTag = ageRangeLabel(n);
    const pendingRead = !n.is_read;
    return `
    <li class="notif-item${n.is_read ? ' is-read' : ''}" data-id="${escapeHtml(n.id)}">
      <div class="notif-item-head">
        <strong class="notif-item-title">${escapeHtml(n.title)}</strong>
        ${n.target_region ? `<span class="notif-region-tag">${escapeHtml(n.target_region)}</span>` : ''}
        ${institutionTypesLabel(n) ? `<span class="notif-region-tag">${escapeHtml(institutionTypesLabel(n))}</span>` : ''}
        ${ageTag ? `<span class="notif-age-tag">${escapeHtml(ageTag)}</span>` : ''}
      </div>
      <p class="notif-item-body">${escapeHtml(n.body)}</p>
      ${n.image_url ? `<img class="notif-item-image" src="${escapeAttr(n.image_url)}" alt="" loading="lazy">` : ''}
      <div class="notif-item-foot">
        <span class="text-muted small">${escapeHtml(formatDate(n.created_at))}</span>
        <span class="notif-item-actions">
          ${n.url ? `<a class="btn btn-ghost btn-sm notif-link" href="${escapeAttr(n.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('notif.open'))}</a>` : ''}
          ${pendingRead
            ? `<button class="btn btn-ghost btn-sm notif-read-btn" data-id="${escapeHtml(n.id)}">${escapeHtml(t('notif.markRead'))}</button>`
            : `<span class="notif-countdown text-muted small" data-id="${escapeHtml(n.id)}" data-hide-at="${escapeAttr(n.hide_at || '')}">${countdownLabel(n.hide_at)}</span>`}
        </span>
      </div>
    </li>
  `;
  }).join('');

  scheduleHideTimers();
}

function countdownLabel(hideAt) {
  if (!hideAt) return t('notif.read');
  const ms = new Date(hideAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return t('notif.hideSoon');
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  return mins > 0 ? t('notif.hideIn', { time: I18n ? I18n.minutesLabel(mins) : `${mins} m` }) : t('notif.hideIn', { time: I18n ? I18n.secondsLabel(secs) : `${secs} s` });
}

/**
 * Notifikasi yang sudah dibaca hilang sendiri setelah `hide_after_minutes`.
 * Timer lokal hanya untuk tampilan; penentu akhirnya tetap server (listForUser),
 * jadi menghapus data lokal tidak menghidupkan kembali notifikasi.
 */
function scheduleHideTimers() {
  state.hideTimers.forEach(timer => clearInterval(timer));
  state.hideTimers.clear();

  const readItems = state.notifications.filter(n => n.is_read && n.hide_at);
  if (readItems.length === 0) return;

  // Detak tiap detik: perbarui label dan buang yang sudah lewat batas.
  const timer = setInterval(() => {
    let changed = false;
    for (const n of readItems) {
      const node = notifList.querySelector(`.notif-countdown[data-id="${CSS.escape(n.id)}"]`);
      if (node) node.textContent = countdownLabel(n.hide_at);
      if (new Date(n.hide_at).getTime() <= Date.now()) changed = true;
    }
    if (changed) {
      state.notifications = state.notifications.filter(
        n => !n.is_read || !n.hide_at || new Date(n.hide_at).getTime() > Date.now()
      );
      renderNotificationList();
      renderBell();
    }
  }, 1000);

  state.hideTimers.set('tick', timer);
}

async function markNotificationRead(id) {
  try {
    const result = await apiRequest(`/user/notifications/${encodeURIComponent(id)}/read`, 'POST');
    const item = state.notifications.find(n => n.id === id);
    if (item) {
      item.is_read = 1;
      item.read_at = result?.readAt || new Date().toISOString();
      item.hide_at = result?.hideAt || null;
      item.hide_after_minutes = result?.hideAfterMinutes ?? item.hide_after_minutes;
    }
    state.unreadCount = Math.max(0, state.unreadCount - 1);
    renderBell();
    renderNotificationList();
  } catch (err) {
    alert(err.message);
  }
}

/* ------------------------------------------------------------ Panel developer */

/**
 * Pilihan jenis lembaga untuk menargetkan notifikasi.
 * Daftar kodenya datang dari server (INSTITUTION_TYPES) supaya tidak pernah
 * berbeda dengan yang diterima validasi di backend.
 */
function renderInstitutionTypeOptions(codes) {
  if (!pnInstitutionOptions) return;
  if (!codes.length) {
    pnInstitutionOptions.innerHTML = `<span class="text-muted small">${escapeHtml(t('maint.noInstitutions'))}</span>`;
    return;
  }
  pnInstitutionOptions.innerHTML = codes.map(code => `
    <label class="pn-chip">
      <input type="checkbox" name="pn-institution" value="${escapeAttr(code)}">
      <span>${escapeHtml(institutionLabel(code))}</span>
    </label>
  `).join('');
}

function selectedInstitutionTypes() {
  if (!pnInstitutionOptions) return [];
  return Array.from(pnInstitutionOptions.querySelectorAll('input[name="pn-institution"]:checked'))
    .map(input => input.value);
}

async function loadDeveloperPanel() {
  try {
    const res = await fetch(`${API_BASE}/platform/notifications`, {
      headers: { Authorization: `Bearer ${state.token}` }
    });
    if (!res.ok) {
      // Bukan developer/pengelola platform: panel tetap tersembunyi.
      state.isNotifier = false;
      platformPanel.classList.add('hidden');
      return;
    }
    const json = await res.json();
    state.isNotifier = true;
    platformPanel.classList.remove('hidden');

    const regions = json.regions || [];
    regionOptions.innerHTML = regions.map(r => `<option value="${escapeAttr(r)}"></option>`).join('');
    pnRegion.innerHTML = [`<option value="">${escapeHtml(t('platform.regionAll'))}</option>`]
      .concat(regions.map(r => `<option value="${escapeAttr(r)}">${escapeHtml(r)}</option>`))
      .join('');

    renderInstitutionTypeOptions(json.institutionTypes || []);

    platformList.innerHTML = (json.data || []).map(n => `
      <div class="platform-item${n.status !== 'AKTIF' ? ' is-off' : ''}">
        <div class="notif-item-head">
          <strong>${escapeHtml(n.title)}</strong>
          <span class="notif-region-tag">${escapeHtml(n.target_region || t('maint.allRegions'))}</span>
          ${institutionTypesLabel(n) ? `<span class="notif-region-tag">${escapeHtml(institutionTypesLabel(n))}</span>` : ''}
        </div>
        <p class="text-muted small">${escapeHtml(formatDate(n.created_at))} &bull; ${escapeHtml(t('maint.auditCounts', {
          sent: n.sent_count, failed: n.failed_count, skipped: n.skipped_count ?? 0, invalidated: n.invalidated_count ?? 0
        }))} &bull; ${escapeHtml(n.status)}</p>
      </div>
    `).join('');
  } catch (err) {
    console.warn('Panel developer tidak dimuat', err);
  }
}

/* ------------------------------------ Bantuan & Masukan (pelapor) */

/** Tampilkan panel Bantuan & Masukan hanya saat ada sesi. */
function renderSupportPanel() {
  if (!supportPanel) return;
  const boleh = Boolean(state.user) && Boolean(state.token);
  supportPanel.classList.toggle('hidden', !boleh);
  if (!boleh) {
    // Data laporan tetap di memori untuk sesi berikutnya? Tidak: milik akun
    // lain tidak boleh tersisa di layar setelah keluar.
    state.reports = [];
    state.reportsLoaded = false;
    state.reportsOpenId = null;
    supportList.innerHTML = '';
    supportDetail.classList.add('hidden');
    supportDetail.innerHTML = '';
    setPanelStatus(supportStatus, '', 'info');
  }
}

/**
 * Label status laporan; kode kanonis tidak diterjemahkan, labelnya iya.
 * Kuncinya dirakit dengan template literal, bukan dengan penggabungan string
 * di dalam pemanggilan i18n, supaya pemindai kunci tidak mencatat potongan
 * kunci sebagai kunci harfiah yang tidak pernah ada di kamus.
 */
function reportStatusLabel(status) {
  return t(`reports.status${status}`);
}

function reportKindLabel(kind) {
  if (kind === 'MASALAH') return t('support.kindMasalah');
  if (kind === 'SARAN') return t('support.kindSaran');
  return t('support.kindLainnya');
}

/** Kelas warna kecil untuk status supaya terbaca sekilas. */
function reportStatusClass(status) {
  if (status === 'SELESAI') return 'is-done';
  if (status === 'DITUTUP') return 'is-closed';
  if (status === 'PERLU_INFO') return 'is-wait';
  if (status === 'DIPERIKSA') return 'is-progress';
  return 'is-new';
}

async function loadMyReports(force = false) {
  if (!state.token) return;
  if (state.reportsLoading) return;
  if (state.reportsLoaded && !force) return;
  state.reportsLoading = true;
  try {
    const data = await apiRequest('/reports?perPage=20');
    state.reports = data.items || [];
    state.reportsLoaded = true;
    renderMyReports();
    // Detail yang sedang terbuka ikut disegarkan supaya balasan baru terlihat.
    if (state.reportsOpenId) await openMyReport(state.reportsOpenId, false);
  } catch (err) {
    if (isNetworkError(err)) {
      showOfflineNotice(true);
    } else {
      setPanelStatus(supportStatus, t('support.loadFailed', { error: err.message }), 'error');
    }
  } finally {
    state.reportsLoading = false;
  }
}

function renderMyReports() {
  if (!supportList) return;
  if (!state.reports.length) {
    supportList.innerHTML = `<p class="text-muted small">${escapeHtml(t('support.empty'))}</p>`;
    return;
  }
  supportList.innerHTML = state.reports.map(r => `
    <div class="platform-item support-item">
      <div class="notif-item-head">
        <strong>${escapeHtml(r.reportNo || '')}</strong>
        <span class="report-tag ${reportStatusClass(r.status)}">${escapeHtml(reportStatusLabel(r.status))}</span>
      </div>
      <p class="text-muted small">
        ${escapeHtml(reportKindLabel(r.kind))} &bull; ${escapeHtml(formatDate(r.createdAt))}
        &bull; ${escapeHtml(t('support.replies'))}: ${(r.replies || []).length}
      </p>
      <p class="support-snippet">${escapeHtml(r.body || '')}</p>
      <button type="button" class="btn btn-secondary btn-sm support-open-btn" data-report="${escapeAttr(r.id)}">
        ${escapeHtml(t('support.open'))}
      </button>
    </div>
  `).join('');

  supportList.querySelectorAll('.support-open-btn').forEach(btn => {
    btn.addEventListener('click', () => openMyReport(btn.dataset.report));
  });
}

/**
 * Buka satu laporan milik sendiri (server menjawab 404 untuk laporan orang
 * lain, jadi tidak ada jalan membaca milik orang lain dari sini).
 * `toggle = true` menutup bila laporan yang sama diklik lagi.
 */
async function openMyReport(reportId, toggle = true) {
  if (!supportDetail) return;
  if (toggle && state.reportsOpenId === reportId) {
    state.reportsOpenId = null;
    supportDetail.classList.add('hidden');
    supportDetail.innerHTML = '';
    return;
  }
  try {
    const r = await apiRequest(`/reports/${encodeURIComponent(reportId)}`);
    state.reportsOpenId = r.id;
    const balasan = (r.replies || []).length
      ? r.replies.map(x => `
          <li class="report-reply">
            <p>${escapeHtml(x.body)}</p>
            <p class="text-muted small">${escapeHtml(formatDate(x.createdAt))}</p>
          </li>
        `).join('')
      : `<li class="text-muted small">${escapeHtml(t('support.noReplies'))}</li>`;

    supportDetail.innerHTML = `
      <div class="support-detail-head">
        <h4><span class="report-no" dir="ltr">${escapeHtml(r.reportNo || '')}</span></h4>
        <span class="report-tag ${reportStatusClass(r.status)}">${escapeHtml(reportStatusLabel(r.status))}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-support-detail-close">${escapeHtml(t('support.close'))}</button>
      </div>
      <dl class="maint-dl">
        <dt>${escapeHtml(t('support.reportNo'))}</dt><dd><span class="report-no" dir="ltr">${escapeHtml(r.reportNo || '')}</span></dd>
        <dt>${escapeHtml(t('support.kindLabel'))}</dt><dd>${escapeHtml(reportKindLabel(r.kind))}</dd>
        <dt>${escapeHtml(t('reports.createdAt'))}</dt><dd>${escapeHtml(formatDate(r.createdAt))}</dd>
      </dl>
      <p class="support-body">${escapeHtml(r.body || '')}</p>
      ${r.expected ? `<p class="text-muted small"><strong>${escapeHtml(t('support.expectedLabel'))}</strong> ${escapeHtml(r.expected)}</p>` : ''}
      <h5>${escapeHtml(t('support.replies'))}</h5>
      <ul class="report-reply-list">${balasan}</ul>
    `;
    supportDetail.classList.remove('hidden');
    const close = document.getElementById('btn-support-detail-close');
    if (close) {
      close.addEventListener('click', () => {
        state.reportsOpenId = null;
        supportDetail.classList.add('hidden');
        supportDetail.innerHTML = '';
      });
    }
  } catch (err) {
    setPanelStatus(supportStatus, t('support.loadFailed', { error: err.message }), 'error');
  }
}

/**
 * Kirim laporan baru.
 *
 * `clientKey` dibuat sekali per percobaan kirim dan dipakai ulang bila tombol
 * ditekan lagi setelah gagal: server mengembalikan laporan yang sama
 * alih-alih membuat laporan kedua.
 */
async function submitSupportReport(e) {
  if (e) e.preventDefault();
  if (!state.token) return;
  const body = (spBody.value || '').trim();
  if (body.length < 10) {
    setPanelStatus(supportStatus, t('support.minLength'), 'error');
    spBody.focus();
    return;
  }

  const btn = document.getElementById('btn-support-send');

  // Nomor telepon diperiksa di klien lebih dulu supaya pelapor tidak menunggu
  // perjalanan ke server hanya untuk tahu bahwa kodenya kurang. Aturannya
  // SAMA dengan server (E.164): hanya `+`, digit, dan pemisah yang dibuang.
  // Nomor lokal seperti 0812… sengaja TIDAK ditebak negaranya — kita tidak
  // tahu pelapor ada di mana, jadi lebih baik bertanya daripada mengarang.
  const phoneRaw = (spContactPhone?.value || '').trim();
  let contactPhone = null;
  if (phoneRaw) {
    const bersih = (phoneRaw.startsWith('00') ? '+' + phoneRaw.slice(2) : phoneRaw)
      .replace(/[\s\-.()]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(bersih)) {
      setPanelStatus(supportStatus, t('support.phoneInvalid'), 'error');
      spContactPhone.focus();
      return;
    }
    contactPhone = bersih;
  }

  const emailRaw = (spContactEmail?.value || '').trim();
  if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailRaw)) {
    setPanelStatus(supportStatus, t('support.emailInvalid'), 'error');
    spContactEmail.focus();
    return;
  }

  if (btn) btn.disabled = true;
  setPanelStatus(supportStatus, t('common.loading'), 'info');

  if (!submitSupportReport.pendingKey) {
    submitSupportReport.pendingKey = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '')
      : 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  try {
    const data = await apiRequest('/reports', 'POST', {
      kind: spKind.value,
      body,
      expected: (spExpected.value || '').trim() || null,
      contactPhone,
      contactEmail: emailRaw || null,
      clientKey: submitSupportReport.pendingKey,
      techContext: {
        appVersion: state.appVersion || undefined,
        page: location.pathname,
        lang: I18n ? I18n.getLanguage() : undefined,
        online: typeof navigator !== 'undefined' ? navigator.onLine !== false : undefined
      }
    });

    submitSupportReport.pendingKey = null;
    supportForm.reset();
    setPanelStatus(supportStatus, t('support.sent', { no: data.reportNo || '' }), 'success');
    state.reportsLoaded = false;
    await loadMyReports(true);
  } catch (err) {
    setPanelStatus(supportStatus, t('support.sendFailed', { error: err.message }), 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* --------------------------- Laporan Pengguna (staf platform) */

function renderReportsSummary(summary) {
  if (!reportsSummary) return;
  const s = summary || { perStatus: {}, newCount: 0 };
  const chips = ['DITERIMA', 'DIPERIKSA', 'PERLU_INFO', 'SELESAI', 'DITUTUP']
    .map(st => `<span class="report-tag ${reportStatusClass(st)}">${escapeHtml(reportStatusLabel(st))} ${Number(s.perStatus?.[st] || 0)}</span>`)
    .join('');
  reportsSummary.innerHTML = `
    <p class="text-muted small">${escapeHtml(t('reports.newCount', { count: Number(s.newCount || 0) }))}</p>
    <div class="report-chip-row">${chips}</div>
  `;
}

/**
 * `/platform/me` sekali per sesi, dipakai bersama oleh panel «Laporan
 * Pengguna» dan «Staf Platform». Izin TIDAK bisa ditebak dari nama peran: satu
 * permintaan, lalu masing-masing panel memutuskan sendiri.
 *
 * Hasilnya disimpan (`state.platformMe`) hanya bila server menjawab; kalau
 * gagal, `null` dan `force` memaksa percobaan ulang.
 */
async function loadPlatformMe(force = false) {
  if (!force && state.platformMe) return state.platformMe;
  if (!state.token || !state.isPlatformStaff) {
    state.platformMe = null;
    return null;
  }
  try {
    state.platformMe = await apiRequest('/platform/me');
  } catch {
    state.platformMe = null;
  }
  return state.platformMe;
}

/**
 * Pintu masuk panel «Laporan Pengguna». Izin `platform:reports` TIDAK bisa
 * ditebak dari nama peran atau dari izin notify/maintenance: ditanyakan ke
 * /platform/me sekali per sesi, lalu panel dimuat hanya bila memang berhak.
 */
async function initStaffReportsPanel() {
  if (!state.token || !state.isPlatformStaff) {
    state.canHandleReports = false;
    if (reportsPanel) reportsPanel.classList.add('hidden');
    return;
  }
  const me = await loadPlatformMe();
  state.canHandleReports = Boolean(me && me.canHandleReports);
  if (!state.canHandleReports) {
    if (reportsPanel) reportsPanel.classList.add('hidden');
    return;
  }
  if (reportsPanel) reportsPanel.classList.remove('hidden');
  await loadStaffReports(true);
}

/** Label peran platform dari kamus bahasa aktif, dengan cadangan kode mentah. */
function platformRoleLabel(code) {
  if (!code) return '';
  return t(`pstaff.role${code}`);
}

function setPstaffStatus(message, kind) {
  if (!pstaffStatus) return;
  if (!message) {
    pstaffStatus.textContent = '';
    pstaffStatus.className = 'panel-status hidden';
    return;
  }
  pstaffStatus.textContent = message;
  pstaffStatus.className = `panel-status ${kind || 'success'}`;
}

/**
 * Pintu masuk panel «Staf Platform». Dua izin terpisah:
 * `platform:staff:grant` (memberi) dan `platform:staff:revoke` (mencabut).
 * Memegang salah satunya sudah cukup untuk MELIHAT daftar (sama dengan aturan
 * server di GET /platform/staff), tetapi formulir memberi peran hanya muncul
 * bila benar-benar boleh memberi.
 */
async function initPlatformStaffPanel() {
  if (!platformStaffPanel) return;
  if (!state.token || !state.isPlatformStaff) {
    state.canGrantStaff = false;
    state.canRevokeStaff = false;
    platformStaffPanel.classList.add('hidden');
    return;
  }
  const me = await loadPlatformMe();
  state.canGrantStaff = Boolean(me && me.canGrantStaff);
  state.canRevokeStaff = Boolean(me && me.canRevokeStaff);
  state.platformRoles = Array.isArray(me && me.platformRoles) ? me.platformRoles : [];

  const canList = Boolean(me && (me.canGrantStaff || me.canRevokeStaff));
  if (!canList) {
    platformStaffPanel.classList.add('hidden');
    return;
  }

  platformStaffPanel.classList.remove('hidden');
  renderPstaffRoleOptions();
  // Kotak formulir hanya untuk yang boleh memberi; pemegang izin revoke saja
  // tidak pernah melihat formulir yang pasti ditolak server, tetapi tetap
  // mendapat penjelasan mengapa formulirnya tidak ada.
  if (pstaffGrantBox) pstaffGrantBox.classList.remove('hidden');
  if (pstaffGrantForm) pstaffGrantForm.classList.toggle('hidden', !state.canGrantStaff);
  if (pstaffGrantNote) pstaffGrantNote.classList.toggle('hidden', state.canGrantStaff);
  await loadPlatformStaff();
}

/** Isi <select> peran dari daftar server, sekali saja. */
function renderPstaffRoleOptions() {
  if (!pstaffRole) return;
  const codes = state.platformRoles.length
    ? state.platformRoles
    : ['PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_FINANCE', 'PLATFORM_AUDITOR'];
  const current = pstaffRole.value;
  pstaffRole.innerHTML =
    `<option value="">${escapeHtml(t('pstaff.chooseRole'))}</option>` +
    codes
      .map(
        (code) =>
          `<option value="${escapeAttr(code)}">${escapeHtml(platformRoleLabel(code))}</option>`
      )
      .join('');
  if (current && codes.includes(current)) pstaffRole.value = current;
}

async function loadPlatformStaff(force = false) {
  if (!state.token || !platformStaffPanel) return;
  if (!force && state.platformStaffLoaded && state.platformStaffData) {
    renderPlatformStaff();
    return;
  }
  try {
    const data = await apiRequest('/platform/staff');
    state.platformStaffData = data;
    state.platformStaffLoaded = true;
    platformStaffPanel.classList.remove('hidden');
    renderPlatformStaff();
  } catch (err) {
    if (err.status === 403) {
      // Izin dicabut atau peran berubah: sembunyikan panel, jangan retry.
      platformStaffPanel.classList.add('hidden');
      state.canGrantStaff = false;
      state.canRevokeStaff = false;
      return;
    }
    console.warn('Panel staf platform tidak dimuat', err);
    setPstaffStatus(t('pstaff.failed', { error: err.message }), 'error');
  }
}

function renderPlatformStaff() {
  const data = state.platformStaffData;
  if (!pstaffList) return;

  if (pstaffSummary) {
    pstaffSummary.textContent = data
      ? t('pstaff.ownerCount', { count: Number(data.ownerCount || 0) })
      : '';
    pstaffSummary.className = data ? 'pstaff-summary' : 'pstaff-summary hidden';
  }

  const staff = (data && data.staff) || [];
  if (!staff.length) {
    pstaffList.innerHTML = `<p class="text-muted small">${escapeHtml(t('pstaff.empty'))}</p>`;
    return;
  }

  const myId = state.user ? state.user.id : null;
  const ownerCount = Number((data && data.ownerCount) || 0);

  // Pemberi peran diambil dari daftar yang sama (bukan permintaan tambahan).
  const nameById = new Map(staff.map((s) => [s.userId, s.fullName || s.email || s.userId]));

  pstaffList.innerHTML = staff
    .map((s) => {
      const isSelf = myId && s.userId === myId;
      // Aturan server yang dicerminkan di sini (bukan pengganti): pemilik
      // terakhir tidak bisa dicabut, dan siapa pun tidak bisa mencabut dirinya.
      const isLastOwner = s.roleCode === 'PLATFORM_OWNER' && ownerCount <= 1;
      const canRevoke = state.canRevokeStaff && !isSelf && !isLastOwner;
      const giverName = s.grantedBy ? nameById.get(s.grantedBy) || s.grantedBy : null;
      const meta = [
        giverName ? t('pstaff.grantedBy', { name: giverName }) : null,
        s.createdAt ? t('pstaff.since', { date: formatDate(s.createdAt) }) : null,
        isSelf ? t('pstaff.self') : null
      ]
        .filter(Boolean)
        .map((part) => escapeHtml(part))
        .join(' &bull; ');

      return `
    <div class="platform-item">
      <div class="notif-item-head">
        <strong>${escapeHtml(s.fullName || s.email || s.userId)}</strong>
        <span class="pstaff-role">${escapeHtml(platformRoleLabel(s.roleCode))}</span>
      </div>
      <p class="text-muted small">${escapeHtml(s.email || '')}</p>
      <p class="text-muted small">${meta}</p>
      ${
        canRevoke
          ? `<button type="button" class="btn btn-secondary btn-sm pstaff-revoke"
               data-user="${escapeAttr(s.userId)}"
               data-role="${escapeAttr(s.roleCode)}"
               data-email="${escapeAttr(s.email || '')}">${escapeHtml(t('pstaff.revoke'))}</button>`
          : isLastOwner
            ? `<p class="text-muted small">${escapeHtml(t('pstaff.lastOwner'))}</p>`
            : ''
      }
    </div>`;
    })
    .join('');

  pstaffList.querySelectorAll('.pstaff-revoke').forEach((btn) => {
    btn.addEventListener('click', () =>
      revokePlatformRole(btn.dataset.user, btn.dataset.role, btn.dataset.email)
    );
  });
}

/** Cabut peran: alasan diminta lebih dulu, karena server menolak tanpa itu. */
async function revokePlatformRole(userId, roleCode, email) {
  if (!userId || !roleCode) return;
  const reason = window.prompt(
    t('pstaff.revokeAsk', { role: platformRoleLabel(roleCode), email: email || userId }),
    ''
  );
  if (reason === null) return;
  const trimmed = reason.trim();
  if (trimmed.length < 10) {
    setPstaffStatus(t('pstaff.failed', { error: t('pstaff.reasonLabel') }), 'error');
    return;
  }
  try {
    await apiRequest(`/platform/staff/${encodeURIComponent(userId)}`, 'DELETE', {
      roleCode,
      reason: trimmed
    });
    setPstaffStatus(
      t('pstaff.revoked', { role: platformRoleLabel(roleCode), email: email || userId }),
      'success'
    );
    state.platformStaffLoaded = false;
    await loadPlatformStaff(true);
  } catch (err) {
    if (err.status === 403) {
      state.canRevokeStaff = false;
      setPstaffStatus(t('pstaff.failed', { error: err.message }), 'error');
      return;
    }
    setPstaffStatus(t('pstaff.failed', { error: err.message }), 'error');
  }
}

/**
 * Beri atau ubah peran. Alurnya meniru aturan server, bukan menggantikannya:
 * server tetap memeriksa izin, kecocokan `confirmEmail`, panjang `reason`, dan
 * larangan memberi peran kepada diri sendiri. Di sini hanya dicegah agar
 * pengguna tidak mengirim formulir yang pasti ditolak.
 */
async function submitPlatformGrant(event) {
  if (event) event.preventDefault();
  if (!state.canGrantStaff) {
    setPstaffStatus(t('pstaff.onlyRevoke'), 'error');
    return;
  }
  const email = (pstaffEmail && pstaffEmail.value ? pstaffEmail.value : '').trim();
  const confirmEmail = (pstaffConfirm && pstaffConfirm.value ? pstaffConfirm.value : '').trim();
  const roleCode = pstaffRole ? pstaffRole.value : '';
  const reason = (pstaffReason && pstaffReason.value ? pstaffReason.value : '').trim();

  if (!email || !roleCode) {
    setPstaffStatus(t('pstaff.failed', { error: t('pstaff.chooseRole') }), 'error');
    return;
  }
  if (email.toLowerCase() !== confirmEmail.toLowerCase()) {
    setPstaffStatus(t('pstaff.failed', { error: t('pstaff.confirmLabel') }), 'error');
    return;
  }
  if (reason.length < 10) {
    setPstaffStatus(t('pstaff.failed', { error: t('pstaff.reasonLabel') }), 'error');
    return;
  }

  try {
    // `userId` tidak diketik manusia: dicari lewat email ke endpoint khusus,
    // yang hanya mengembalikan id/nama/peran — bukan hash atau token.
    const found = await apiRequest(`/platform/staff/search?email=${encodeURIComponent(email)}`);
    await apiRequest('/platform/staff', 'POST', {
      userId: found.userId,
      roleCode,
      confirmEmail,
      reason
    });
    setPstaffStatus(t('pstaff.granted', { role: platformRoleLabel(roleCode), email }), 'success');
    if (pstaffGrantForm) pstaffGrantForm.reset();
    renderPstaffRoleOptions();
    state.platformStaffLoaded = false;
    await loadPlatformStaff(true);
  } catch (err) {
    setPstaffStatus(t('pstaff.failed', { error: err.message }), 'error');
  }
}

async function loadStaffReports(force = false) {
  if (!state.token || !state.canHandleReports) {
    if (reportsPanel) reportsPanel.classList.add('hidden');
    return;
  }
  if (!force && state.staffReportsLoaded) {
    renderStaffReports();
    renderReportsSummary(state.staffReportsSummary);
    return;
  }
  try {
    const params = new URLSearchParams({ perPage: '20' });
    if (state.staffReportsFilters.status) params.set('status', state.staffReportsFilters.status);
    if (state.staffReportsFilters.kind) params.set('kind', state.staffReportsFilters.kind);

    const res = await fetch(`${API_BASE}/platform/reports?${params.toString()}`, {
      headers: { Authorization: `Bearer ${state.token}` }
    });
    if (res.status === 403) {
      // Izin dicabut atau peran berubah: sembunyikan panel, jangan retry.
      state.canHandleReports = false;
      reportsPanel.classList.add('hidden');
      return;
    }
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || t('err.generic'));

    state.staffReports = json.data.items || [];
    state.staffReportsSummary = json.summary || null;
    state.staffReportsLoaded = true;
    reportsPanel.classList.remove('hidden');
    renderReportsSummary(state.staffReportsSummary);
    renderStaffReports();
  } catch (err) {
    console.warn('Panel laporan tidak dimuat', err);
  }
}

function renderStaffReports() {
  if (!reportsList) return;
  if (!state.staffReports.length) {
    reportsList.innerHTML = `<p class="text-muted small">${escapeHtml(t('reports.empty'))}</p>`;
    return;
  }
  reportsList.innerHTML = state.staffReports.map(r => `
    <div class="platform-item">
      <div class="notif-item-head">
        <strong>${escapeHtml(r.reportNo || '')}</strong>
        <span class="report-tag ${reportStatusClass(r.status)}">${escapeHtml(reportStatusLabel(r.status))}</span>
      </div>
      <p class="text-muted small">
        ${escapeHtml(reportKindLabel(r.kind))} &bull; ${escapeHtml(formatDate(r.createdAt))}
        &bull; ${escapeHtml(t('support.replies'))}: ${r.replyCount}
        ${r.internalNoteCount ? `&bull; ${escapeHtml(t('reports.replyInternal'))}: ${r.internalNoteCount}` : ''}
      </p>
      <button type="button" class="btn btn-secondary btn-sm staff-report-open" data-report="${escapeAttr(r.id)}">
        ${escapeHtml(t('reports.open'))}
      </button>
    </div>
  `).join('');

  reportsList.querySelectorAll('.staff-report-open').forEach(btn => {
    btn.addEventListener('click', () => openStaffReport(btn.dataset.report));
  });
}

/** Detalle de un tique con conversación, cambio de estado y notas internas. */
async function openStaffReport(reportId) {
  if (!reportsDetail) return;
  try {
    const data = await apiRequest(`/platform/reports/${encodeURIComponent(reportId)}`);
    const r = data.report;
    const allowed = data.allowedNextStatuses || [];
    state.staffReportsOpenId = r.id;

    const balasan = (data.replies || []).length
      ? data.replies.map(x => `
          <li class="report-reply${x.visibility === 'INTERNAL' ? ' is-internal' : ''}">
            <p class="report-reply-tag">${escapeHtml(x.visibility === 'INTERNAL' ? t('reports.replyInternal') : t('reports.replyPublic'))}</p>
            <p>${escapeHtml(x.body)}</p>
            <p class="text-muted small">${escapeHtml(formatDate(x.createdAt))}</p>
          </li>
        `).join('')
      : `<li class="text-muted small">${escapeHtml(t('reports.noReplies'))}</li>`;

    const jejak = (data.audit || []).map(a => `
      <li class="text-muted small">
        ${escapeHtml(t('reports.auditLine', { action: t(`reports.action${a.action}`), date: formatDate(a.createdAt) }))}
        ${a.toStatus ? ' &bull; ' + escapeHtml(t('reports.auditStatus', { from: a.fromStatus || '-', to: a.toStatus })) : ''}
      </li>
    `).join('');

    const opsiStatus = allowed.length
      ? `<label for="sd-status">${escapeHtml(t('reports.statusLabel'))}</label>
         <select id="sd-status">
           ${allowed.map(st => `<option value="${escapeAttr(st)}">${escapeHtml(reportStatusLabel(st))}</option>`).join('')}
         </select>
         <button type="button" class="btn btn-secondary btn-sm" id="btn-sd-status">${escapeHtml(t('reports.changeStatus'))}</button>`
      : '';

    // Kontak pelapor. Nomor hanya menjadi tautan bila server sudah memastikan
    // bentuknya E.164 (`whatsappUrl` null berarti nomornya tidak sah, jadi teks
    // biasa). Email memakai mailto dengan subjek nomor tiket supaya staf yang
    // membalas tidak kehilangan konteks laporan mana yang sedang dibahas.
    // Server menaruhnya di `report.contact`; tingkat atas tetap dibaca sebagai
    // cadangan kalau bentuk responsnya berubah.
    const kontak = r.contact || data.contact || {};
    const barisKontak = [];
    if (kontak.phone) {
      const nomor = escapeHtml(kontak.phone);
      const wa = kontak.whatsappUrl
        ? ` <a href="${escapeAttr(kontak.whatsappUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('reports.contactWhatsapp'))}</a>`
        : '';
      barisKontak.push(
        `<dt>${escapeHtml(t('reports.contactPhone'))}</dt><dd><a href="tel:${escapeAttr(kontak.phone)}" dir="ltr">${nomor}</a>${wa}</dd>`
      );
    }
    if (kontak.email) {
      const subjek = encodeURIComponent(`${t('support.reportNo')} ${r.reportNo || ''}`.trim());
      barisKontak.push(
        `<dt>${escapeHtml(t('reports.contactEmail'))}</dt><dd><a href="mailto:${escapeAttr(kontak.email)}?subject=${escapeAttr(subjek)}" dir="ltr">${escapeHtml(kontak.email)}</a></dd>`
      );
    }
    const contactBlock = barisKontak.length
      ? `<dl class="maint-dl report-contact">${barisKontak.join('')}</dl>`
      : `<p class="text-muted small">${escapeHtml(t('reports.contactNone'))}</p>`;

    reportsDetail.innerHTML = `
      <div class="support-detail-head">
        <h4><span class="report-no" dir="ltr">${escapeHtml(r.reportNo || '')}</span></h4>
        <span class="report-tag ${reportStatusClass(r.status)}">${escapeHtml(reportStatusLabel(r.status))}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-sd-close">${escapeHtml(t('reports.close'))}</button>
      </div>

      <dl class="maint-dl">
        <dt>${escapeHtml(t('support.reportNo'))}</dt><dd><span class="report-no" dir="ltr">${escapeHtml(r.reportNo || '')}</span></dd>
        <dt>${escapeHtml(t('reports.reporter'))}</dt>
        <dd>${escapeHtml(r.reporter?.fullName || '-')}${r.reporter?.email ? ' &bull; ' + escapeHtml(r.reporter.email) : ''}</dd>
        <dt>${escapeHtml(t('reports.createdAt'))}</dt><dd>${escapeHtml(formatDate(r.createdAt))}</dd>
      </dl>

      ${contactBlock}

      <p class="support-body">${escapeHtml(r.body || '')}</p>
      ${r.expected ? `<p class="text-muted small"><strong>${escapeHtml(t('reports.expected'))}:</strong> ${escapeHtml(r.expected)}</p>` : ''}
      ${r.techContext ? `<p class="text-muted small"><strong>${escapeHtml(t('reports.techContext'))}:</strong> ${escapeHtml(Object.entries(r.techContext).map(([k, v]) => `${k}=${v}`).join(' · '))}</p>` : ''}

      <h5>${escapeHtml(t('reports.repliesTitle'))}</h5>
      <ul class="report-reply-list">${balasan}</ul>

      <div class="form-group">
        <label for="sd-reply">${escapeHtml(t('reports.replyPublic'))}</label>
        <textarea id="sd-reply" rows="3" maxlength="2000" placeholder="${escapeAttr(t('reports.replyPlaceholder'))}"></textarea>
        <p id="sd-reply-status" class="panel-status hidden" role="status" aria-live="polite"></p>
        <div class="backup-btn-row">
          <button type="button" class="btn btn-primary btn-sm" id="btn-sd-reply-public">${escapeHtml(t('reports.sendReply'))}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-sd-reply-internal">${escapeHtml(t('reports.sendInternal'))}</button>
        </div>
        <p class="text-muted small">${escapeHtml(t('reports.replyInternal'))}</p>
        ${opsiStatus}
      </div>

      <h5>${escapeHtml(t('reports.auditTitle'))}</h5>
      <ul class="report-audit-list">${jejak}</ul>
    `;
    reportsDetail.classList.remove('hidden');

    document.getElementById('btn-sd-close').addEventListener('click', () => {
      state.staffReportsOpenId = null;
      reportsDetail.classList.add('hidden');
      reportsDetail.innerHTML = '';
    });
    document.getElementById('btn-sd-reply-public').addEventListener('click', () => sendStaffReply(r.id, 'PUBLIK'));
    document.getElementById('btn-sd-reply-internal').addEventListener('click', () => sendStaffReply(r.id, 'INTERNAL'));
    const btnStatus = document.getElementById('btn-sd-status');
    if (btnStatus) {
      btnStatus.addEventListener('click', () => changeStaffReportStatus(r.id, document.getElementById('sd-status').value));
    }
  } catch (err) {
    if (reportsDetail) {
      reportsDetail.classList.remove('hidden');
      reportsDetail.innerHTML = `<p class="panel-status error">${escapeHtml(t('reports.detailFailed', { error: err.message }))}</p>`;
    }
  }
}

async function sendStaffReply(reportId, visibility) {
  const area = document.getElementById('sd-reply');
  const statusEl = document.getElementById('sd-reply-status');
  const body = (area?.value || '').trim();
  if (body.length < 2) {
    setPanelStatus(statusEl, t('reports.replyTooShort'), 'error');
    return;
  }
  try {
    await apiRequest(
      `/platform/reports/${encodeURIComponent(reportId)}/replies`,
      'POST',
      { body, visibility }
    );
    state.staffReportsLoaded = false;
    await loadStaffReports(true);
    await openStaffReport(reportId);
  } catch (err) {
    setPanelStatus(statusEl, t('reports.replyFailed', { error: err.message }), 'error');
  }
}

async function changeStaffReportStatus(reportId, status) {
  if (!status) return;
  try {
    await apiRequest(
      `/platform/reports/${encodeURIComponent(reportId)}/status`,
      'POST',
      { status }
    );
    state.staffReportsLoaded = false;
    await loadStaffReports(true);
    await openStaffReport(reportId);
  } catch (err) {
    const statusEl = document.getElementById('sd-reply-status');
    setPanelStatus(statusEl, t('reports.replyFailed', { error: err.message }), 'error');
  }
}

/* ------------------------------------------------ Panel Pemeliharaan */

/** Tab Pemeliharaan hanya muncul bila akun punya izin platform:maintenance. */
function setMaintenanceTab(tab) {
  state.maintenanceTab = tab;
  maintenancePanel.querySelectorAll('.maint-tab').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.tab === tab);
  });
  maintenancePanel.querySelectorAll('.maint-view').forEach(view => {
    view.classList.toggle('hidden', view.dataset.view !== tab);
  });
  if (tab === 'riwayat') loadMaintenanceAudit();
}

function renderMaintenanceWarnings(warnings) {
  if (!warnings.length) {
    maintenanceWarnings.innerHTML = '';
    return;
  }
  maintenanceWarnings.innerHTML = warnings
    .map(w => `<p class="maint-warning">${escapeHtml(w)}</p>`)
    .join('');
}

function renderMaintenanceDiagnostics(s) {
  const view = maintenancePanel.querySelector('[data-view="diagnostik"]');
  if (!view) return;
  const server = s.server || {};
  const push = s.push || {};
  const data = s.data || {};
  const cov = s.coverage || {};
  const ok = (b) => (b ? `<span class="maint-ok">${escapeHtml(t('maint.ready'))}</span>` : `<span class="maint-bad">${escapeHtml(t('maint.notReady'))}</span>`);

  view.innerHTML = `
    <div class="maint-grid">
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.cardServer'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.environment'))}</dt><dd>${escapeHtml(server.environment || '-')}</dd>
          <dt>${escapeHtml(t('maint.serverTime'))}</dt><dd>${escapeHtml(formatDate(server.now))}</dd>
        </dl>
      </div>
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.cardPush'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.vapidKeys'))}</dt><dd>${ok(push.configured)}</dd>
          <dt>${escapeHtml(t('maint.fingerprint'))}</dt><dd><code>${escapeHtml(push.publicKeyFingerprint || '-')}</code></dd>
          <dt>${escapeHtml(t('maint.subsActive'))}</dt><dd>${push.subscriptionsActive ?? 0}</dd>
          <dt>${escapeHtml(t('maint.subsInactive'))}</dt><dd>${push.subscriptionsInactive ?? 0}</dd>
          <dt>${escapeHtml(t('maint.subsFailed'))}</dt><dd>${push.subscriptionsWithFailures ?? 0}</dd>
          <dt>${escapeHtml(t('maint.lastSuccess'))}</dt><dd>${push.lastSuccessAt ? escapeHtml(formatDate(push.lastSuccessAt)) : escapeHtml(t('maint.noneYet'))}</dd>
        </dl>
      </div>
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.cardData'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.users'))}</dt><dd>${data.users ?? 0} <span class="text-muted small">(${escapeHtml(t('maint.usersActive', { count: data.usersActive ?? 0 }))})</span></dd>
          <dt>${escapeHtml(t('maint.units'))}</dt><dd>${data.units ?? 0}</dd>
          <dt>${escapeHtml(t('maint.unitsRegion'))}</dt><dd>${data.unitsWithRegion ?? 0}</dd>
          <dt>${escapeHtml(t('maint.notifActive'))}</dt><dd>${data.notificationsActive ?? 0} <span class="text-muted small">/ ${data.notificationsTotal ?? 0}</span></dd>
          <dt>${escapeHtml(t('maint.sent24h'))}</dt><dd>${data.sentLast24h ?? 0}</dd>
          <dt>${escapeHtml(t('maint.failed24h'))}</dt><dd>${data.failedLast24h ?? 0}</dd>
        </dl>
      </div>
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.cardLogin'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.loginTracked'))}</dt><dd>${data.loginAttemptsTracked ?? 0}</dd>
          <dt>${escapeHtml(t('maint.loginBlocked'))}</dt><dd>${data.loginAttemptsBlocked ?? 0}</dd>
        </dl>
        <p class="text-muted small">${escapeHtml(t('maint.loginHint'))}</p>
      </div>
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.cardReach'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.viaPush'))}</dt><dd>${cov.pushRecipients ?? 0}</dd>
          <dt>${escapeHtml(t('maint.viaApp'))}</dt><dd>${cov.appRecipients ?? 0}</dd>
          <dt>${escapeHtml(t('maint.optedOut'))}</dt><dd>${cov.optedOut ?? 0}</dd>
          <dt>${escapeHtml(t('maint.noBirthDate'))}</dt><dd>${cov.usersWithoutBirthDate ?? 0}</dd>
        </dl>
      </div>
    </div>
    <p class="text-muted small">${escapeHtml(t('maint.migrations', { count: (s.migrations?.applied || []).length }))}</p>
  `;
}

function renderPreviewInstitutionOptions(codes) {
  if (!mpInstitutionOptions) return;
  if (!codes.length) {
    mpInstitutionOptions.innerHTML = `<span class="text-muted small">${escapeHtml(t('maint.noInstitutions'))}</span>`;
    return;
  }
  mpInstitutionOptions.innerHTML = codes.map(code => `
    <label class="pn-chip">
      <input type="checkbox" name="mp-institution" value="${escapeAttr(code)}">
      <span>${escapeHtml(institutionLabel(code))}</span>
    </label>
  `).join('');
}

function selectedPreviewInstitutionTypes() {
  if (!mpInstitutionOptions) return [];
  return Array.from(mpInstitutionOptions.querySelectorAll('input[name="mp-institution"]:checked'))
    .map(input => input.value);
}

async function loadMaintenancePanel() {
  if (!state.canMaintainPlatform) {
    maintenancePanel.classList.add('hidden');
    return;
  }
  try {
    const res = await fetch(`${API_BASE}/platform/maintenance`, {
      headers: { Authorization: `Bearer ${state.token}` }
    });
    if (!res.ok) {
      state.canMaintainPlatform = false;
      maintenancePanel.classList.add('hidden');
      return;
    }
    const json = await res.json();
    const s = json.data;
    state.maintenance = s;
    maintenancePanel.classList.remove('hidden');
    renderMaintenanceWarnings(s.warnings || []);
    renderMaintenanceDiagnostics(s);

    // Daftar wilayah & jenis lembaga datang dari /platform/me (sumber yang sama
    // dengan panel kirim), supaya kedua panel tidak pernah berbeda pilihan.
    let regions = [];
    let institutionTypes = [];
    try {
      const me = await apiRequest('/platform/me');
      regions = me.regions || [];
      institutionTypes = me.institutionTypes || [];
    } catch {
      regions = [];
    }
    mpRegion.innerHTML = ['<option value="">Semua pengguna</option>']
      .concat(regions.map(r => `<option value="${escapeAttr(r)}">${escapeHtml(r)}</option>`))
      .join('');
    renderPreviewInstitutionOptions(institutionTypes);
    setMaintenanceTab(state.maintenanceTab || 'diagnostik');
  } catch (err) {
    console.warn('Panel pemeliharaan tidak dimuat', err);
  }
}

async function runMaintenancePreview(e) {
  if (e) e.preventDefault();
  const payload = {};
  if (mpRegion.value) payload.target_region = mpRegion.value;
  const types = selectedPreviewInstitutionTypes();
  if (types.length) payload.target_institution_types = types;
  const minRaw = mpMinAge.value.trim();
  const maxRaw = mpMaxAge.value.trim();
  if (minRaw) payload.min_age = Number(minRaw);
  if (maxRaw) payload.max_age = Number(maxRaw);

  maintenancePreviewResult.innerHTML = `<p class="text-muted small">${escapeHtml(t('maint.calculating'))}</p>`;
  try {
    const res = await fetch(`${API_BASE}/platform/maintenance/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || t('msg.recipientsFailed'));
    const d = json.data;
    const f = d.filters || {};
    const ageText = f.ageFiltered
      ? `${f.minAge ?? 0}–${f.maxAge ?? t('platform.agePlaceholder')}`
      : t('maint.allAges');
    maintenancePreviewResult.innerHTML = `
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.previewTitle'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.viaPush'))}</dt><dd>${d.pushRecipients}</dd>
          <dt>${escapeHtml(t('maint.viaApp'))}</dt><dd>${d.appRecipients}</dd>
          <dt>${escapeHtml(t('maint.region'))}</dt><dd>${escapeHtml(f.targetRegion || t('maint.allRegions'))}</dd>
          <dt>${escapeHtml(t('maint.age'))}</dt><dd>${escapeHtml(ageText)}</dd>
          <dt>${escapeHtml(t('maint.institutionTypes'))}</dt><dd>${escapeHtml((f.targetInstitutionTypes || []).map(institutionLabel).join(t('common.listSeparator')) || t('maint.allRegions'))}</dd>
        </dl>
        ${d.note ? `<p class="maint-warning">${escapeHtml(d.note)}</p>` : ''}
      </div>
    `;
  } catch (err) {
    maintenancePreviewResult.innerHTML = `<p class="maint-bad">${escapeHtml(err.message)}</p>`;
  }
}

async function loadMaintenanceAudit() {
  maintenanceAudit.innerHTML = `<p class="text-muted small">${escapeHtml(t('maint.historyLoading'))}</p>`;
  try {
    const rows = await apiRequest('/platform/maintenance/audit?limit=30');
    if (!rows.length) {
      maintenanceAudit.innerHTML = `<p class="text-muted small">${escapeHtml(t('maint.historyEmpty'))}</p>`;
      return;
    }
    maintenanceAudit.innerHTML = rows.map(r => `
      <div class="platform-item">
        <div class="notif-item-head">
          <strong>${escapeHtml(r.action)}</strong>
          <span class="notif-region-tag">${escapeHtml(r.actor_role || '-')}</span>
        </div>
        <p class="text-muted small">
          ${escapeHtml(t('maint.auditBy', { date: formatDate(r.created_at), name: r.actor_name || t('maint.system') }))}
          ${r.summary ? ' &bull; ' + escapeHtml(r.summary) : ''}
        </p>
        <p class="text-muted small">${escapeHtml(t('maint.auditCounts', {
          sent: r.result_sent, failed: r.result_failed, skipped: r.result_skipped, invalidated: r.result_invalidated
        }))}</p>
      </div>
    `).join('');
  } catch (err) {
    maintenanceAudit.innerHTML = `<p class="maint-bad">${escapeHtml(err.message)}</p>`;
  }
}

async function sendMaintenanceTestPush() {
  btnTestPush.disabled = true;
  maintenanceTestResult.innerHTML = `<p class="text-muted small">${escapeHtml(t('maint.testPushSending'))}</p>`;
  try {
    const res = await fetch(`${API_BASE}/platform/maintenance/test-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
      body: JSON.stringify({})
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || t('msg.pushTestFailed'));
    const d = json.data;
    maintenanceTestResult.innerHTML = `
      <div class="maint-card">
        <h4>${escapeHtml(t('maint.testPushResult'))}</h4>
        <dl class="maint-dl">
          <dt>${escapeHtml(t('maint.devices'))}</dt><dd>${d.targeted}</dd>
          <dt>${escapeHtml(t('maint.sent'))}</dt><dd>${d.sent}</dd>
          <dt>${escapeHtml(t('maint.failed'))}</dt><dd>${d.failed}</dd>
          <dt>${escapeHtml(t('maint.invalidated'))}</dt><dd>${d.invalidated}</dd>
        </dl>
        ${d.warning ? `<p class="maint-warning">${escapeHtml(d.warning)}</p>` : ''}
        ${(d.errors || []).map(e => `<p class="maint-bad small">${escapeHtml(e)}</p>`).join('')}
      </div>
    `;
  } catch (err) {
    maintenanceTestResult.innerHTML = `<p class="maint-bad">${escapeHtml(err.message)}</p>`;
  } finally {
    btnTestPush.disabled = false;
  }
}

/* ------------------------------------------------------------ Web Push */

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function refreshPushState() {
  if (!pushSupported()) {
    btnPushEnable.classList.add('hidden');
    btnPushDisable.classList.add('hidden');
    notifPushText.textContent = t('push.unsupported');
    return;
  }

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  state.pushSubscription = subscription;

  const blocked = Notification.permission === 'denied';
  btnPushEnable.classList.toggle('hidden', Boolean(subscription) || blocked);
  btnPushDisable.classList.toggle('hidden', !subscription);

  if (blocked) {
    notifPushText.textContent = t('push.blocked');
  } else if (subscription) {
    notifPushText.textContent = t('push.active');
  } else {
    notifPushText.textContent = t('push.enableHint');
  }
}

async function enablePush() {
  try {
    if (!pushSupported()) throw new Error(t('push.unsupported'));

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error(t('push.permissionDenied'));
    }

    // Kunci publik VAPID: dari server, atau dari <meta> bila disediakan saat build.
    let publicKey = null;
    try {
      const keyData = await apiRequest('/push/public-key');
      publicKey = keyData.publicKey;
    } catch {
      publicKey = null;
    }
    if (!publicKey) {
      publicKey = document.querySelector('meta[name="vapid-public-key"]')?.content || null;
    }
    if (!publicKey) throw new Error(t('msg.vapidMissing'));

    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }

    await apiRequest('/push/subscribe', 'POST', subscription.toJSON());
    state.pushSubscription = subscription;
    await refreshPushState();
  } catch (err) {
    alert(t('msg.pushEnableFailed', { error: err.message }));
    await refreshPushState();
  }
}

async function disablePush() {
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      await refreshPushState();
      return;
    }
    const payload = subscription.toJSON();
    await apiRequest('/push/subscribe', 'DELETE', { endpoint: payload.endpoint });
    await subscription.unsubscribe();
    state.pushSubscription = null;
    await refreshPushState();
  } catch (err) {
    alert(t('msg.pushDisableFailed', { error: err.message }));
  }
}

/* ------------------------------------------------------------- Event UI */

btnBell.addEventListener('click', async () => {
  const opening = notifPanel.classList.contains('hidden');
  notifPanel.classList.toggle('hidden', !opening);
  if (opening) {
    await refreshNotifications();
    await refreshPushState();
  }
});

btnNotifClose.addEventListener('click', () => notifPanel.classList.add('hidden'));

notifList.addEventListener('click', async (e) => {
  const readBtn = e.target.closest('.notif-read-btn');
  if (readBtn) {
    await markNotificationRead(readBtn.dataset.id);
    return;
  }
  const link = e.target.closest('.notif-link');
  if (link) {
    const item = link.closest('.notif-item');
    if (item) await markNotificationRead(item.dataset.id);
  }
});

document.querySelectorAll('.notif-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.notif-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    state.notifFilter = tab.dataset.filter;
    renderNotificationList();
  });
});

btnPushEnable.addEventListener('click', enablePush);
btnPushDisable.addEventListener('click', disablePush);

prefPlatformNotif.addEventListener('change', async () => {
  try {
    const data = await apiRequest('/user/notification-preferences', 'PUT', {
      platformNotifications: prefPlatformNotif.checked
    });
    state.preferences = data;
    alert(prefPlatformNotif.checked ? t('msg.prefOn') : t('msg.prefOff'));
  } catch (err) {
    prefPlatformNotif.checked = !prefPlatformNotif.checked;
    alert(err.message);
  }
});

// Preferensi pengumuman organisasi. Hanya mengirim kunci ini; preferensi
// platform dibiarkan apa adanya karena server mempertahankan nilai lama.
if (prefOrgNotif) {
  prefOrgNotif.addEventListener('change', async () => {
    try {
      const data = await apiRequest('/user/notification-preferences', 'PUT', {
        organizationNotifications: prefOrgNotif.checked
      });
      state.preferences = { ...state.preferences, ...data };
      await refreshOrganizationNotifications();
      alert(prefOrgNotif.checked ? t('orgNotif.prefOn') : t('orgNotif.prefOff'));
    } catch (err) {
      prefOrgNotif.checked = !prefOrgNotif.checked;
      alert(err.message);
    }
  });
}

// Lonceng: tandai satu pengumuman organisasi dibaca (delegasi event).
if (orgNotifInbox) {
  orgNotifInbox.addEventListener('click', (event) => {
    const btn = event.target.closest('.org-notif-read-btn');
    if (!btn) return;
    markOrgNotificationRead(btn.dataset.id);
  });
}
if (btnOrgNotifReadAll) {
  btnOrgNotifReadAll.addEventListener('click', async () => {
    try {
      await apiRequest('/user/organization-notifications/read-all', 'POST');
      await refreshOrganizationNotifications();
    } catch (err) {
      alert(err.message);
    }
  });
}

// Panel pengelola organisasi.
if (orgNotifForm) orgNotifForm.addEventListener('submit', submitOrgNotification);
if (onOrg) onOrg.addEventListener('change', () => {
  state.orgPanelOrgId = onOrg.value;
  renderOrgUnitOptions();
  apiRequest(`/organization/notifications?organization_id=${encodeURIComponent(onOrg.value)}&limit=20`)
    .then(renderOrgHistory)
    .catch(() => renderOrgHistory([]));
});
if (orgNotifHistory) {
  orgNotifHistory.addEventListener('click', (event) => {
    const btn = event.target.closest('.org-notif-stop');
    if (btn) stopOrgNotification(btn.dataset.id);
  });
}

platformForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('pn-title').value.trim();
  const body = document.getElementById('pn-body').value.trim();
  const urlValue = document.getElementById('pn-url').value.trim();
  const imageValue = document.getElementById('pn-image').value.trim();
  const region = pnRegion.value;
  const expiresRaw = document.getElementById('pn-expires').value;
  const minAgeRaw = pnMinAge.value.trim();
  const maxAgeRaw = pnMaxAge.value.trim();
  const hideRaw = pnHide.value.trim();

  if (minAgeRaw && maxAgeRaw && Number(minAgeRaw) > Number(maxAgeRaw)) {
    alert(t('msg.ageMinGreater'));
    return;
  }

  const payload = { title, body };
  if (urlValue) payload.url = urlValue;
  if (imageValue) payload.image_url = imageValue;
  if (region) payload.target_region = region;
  const institutionTypes = selectedInstitutionTypes();
  if (institutionTypes.length) payload.target_institution_types = institutionTypes;
  if (expiresRaw) payload.expires_at = new Date(expiresRaw).toISOString();
  if (minAgeRaw) payload.min_age = Number(minAgeRaw);
  if (maxAgeRaw) payload.max_age = Number(maxAgeRaw);
  if (hideRaw) payload.hide_after_minutes = Number(hideRaw);

  try {
    const res = await fetch(`${API_BASE}/platform/notifications`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.token}`
      },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || t('msg.notifSendFailed'));

    const d = json.delivery || {};
    const ageInfo = (d.minAge !== null && d.minAge !== undefined) || (d.maxAge !== null && d.maxAge !== undefined)
      ? t('msg.platformAgesRange', { min: d.minAge ?? 0, max: d.maxAge ?? t('msg.platformAgesOpen') })
      : t('msg.platformAgesAll');
    alert(
      t('msg.platformSent', {
        targeted: d.targeted ?? 0,
        ages: ageInfo,
        sent: d.sent ?? 0,
        failed: d.failed ?? 0,
        skipped: d.skipped ?? 0
      }) + (d.warning ? `\n\n${d.warning}` : '')
    );
    platformForm.reset();
    pnHide.value = '5';
    await refreshNotifications(true);
  } catch (err) {
    alert(err.message);
  }
});

// Panel Pemeliharaan: tab, pratinjau penerima, riwayat, dan push uji.
if (maintenancePanel) {
  maintenancePanel.querySelectorAll('.maint-tab').forEach(btn => {
    btn.addEventListener('click', () => setMaintenanceTab(btn.dataset.tab));
  });
}
if (maintenancePreviewForm) {
  maintenancePreviewForm.addEventListener('submit', runMaintenancePreview);
}
if (btnRefreshAudit) {
  btnRefreshAudit.addEventListener('click', loadMaintenanceAudit);
}
if (btnTestPush) {
  btnTestPush.addEventListener('click', sendMaintenanceTestPush);
}

// Bantuan & Masukan (pelapor) dan Laporan Pengguna (staf platform).
if (supportForm) {
  supportForm.addEventListener('submit', submitSupportReport);
}
if (btnSupportRefresh) {
  btnSupportRefresh.addEventListener('click', () => loadMyReports(true));
}
if (btnReportsRefresh) {
  btnReportsRefresh.addEventListener('click', () => loadStaffReports(true));
}
if (rpStatus) {
  rpStatus.addEventListener('change', () => {
    state.staffReportsFilters.status = rpStatus.value;
    loadStaffReports(true);
  });
}
if (rpKind) {
  rpKind.addEventListener('change', () => {
    state.staffReportsFilters.kind = rpKind.value;
    loadStaffReports(true);
  });
}

// Staf Platform: formulir memberi peran dan tombol muat ulang. Panelnya
// sendiri dibuka dari initPlatformStaffPanel() setelah izin diketahui.
if (pstaffGrantForm) {
  pstaffGrantForm.addEventListener('submit', submitPlatformGrant);
}
if (btnPstaffRefresh) {
  btnPstaffRefresh.addEventListener('click', async () => {
    setPstaffStatus('', null);
    // Segarkan izin juga: peran bisa saja baru dicabut dari akun ini.
    state.platformMe = null;
    await initPlatformStaffPanel();
  });
}

// Pesan dari service worker saat notifikasi push diklik / diterima.
// Jenis push menentukan lonceng mana yang disegarkan: pengumuman organisasi
// tidak boleh memicu permintaan /user/notifications dan sebaliknya.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type !== 'notification-received' && data.type !== 'push') return;
    if (data.notificationType === 'organization') {
      refreshOrganizationNotifications();
      return;
    }
    refreshNotifications();
  });
}

// Segarkan jumlah belum dibaca saat aplikasi kembali aktif. Kedua lonceng
// (platform dan organisasi) dimuat, karena keduanya berbagi satu angka di kepala.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.token) return;
  refreshNotifications();
  refreshOrganizationNotifications();
});

/* ------------------------------------------------- Panel Anggota Unit */

/**
 * Peran yang boleh diundang — cermin dari INVITABLE_ROLE_CODES di
 * src/modules/members/memberService.js. OWNER sengaja tidak ada: pemilik unit
 * hanya berpindah lewat serah terima, bukan undangan.
 */
const INVITABLE_ROLES = [
  'KETUA',
  'PENGURUS',
  'BENDAHARA',
  'SEKRETARIS',
  'AUDITOR',
  'GURU_USTAZ',
  'WALI',
  'ANGGOTA'
].map(code => ({ code, get label() { return roleLabel(code); } }));

/**
 * Label peran untuk tampilan. Kode peran (KETUA, OWNER, ...) adalah nilai
 * kanonis yang dipakai server: tidak pernah diterjemahkan, hanya namanya.
 * Kode yang belum ada di kamus ditampilkan apa adanya, bukan kosong.
 */
function roleLabel(code) {
  if (!code) return '';
  const key = `role.${code}`;
  if (I18n && I18n.has(key)) return t(key);
  return String(code).replace(/_/g, ' ');
}

/**
 * Label status keanggotaan/undangan. Kode status (ACTIVE, PENDING, RESIGNED)
 * tetap nilai kanonis di server; hanya tampilannya yang diterjemahkan.
 */
function statusLabel(code) {
  if (!code) return '';
  if (code === 'ACTIVE') return t('members.statusActive');
  if (code === 'PENDING') return t('members.statusPending');
  if (code === 'RESIGNED') return t('members.statusResigned');
  return String(code);
}

function unitPermissions(unitId) {
  return state.unitAccess?.[unitId] || [];
}

function can(unitId, permission) {
  return unitPermissions(unitId).includes(permission);
}

/**
 * Izin tingkat ORGANISASI pada konteks aktif (ADR 0002 Fase 4). Sumbernya
 * `organizationPermissions` dari `/auth/me`, jadi ini cermin dari keputusan
 * server — bukan tebakan dari nama peran. Hanya berlaku bila ada organisasi
 * aktif; endpoint per unit tidak boleh memakainya.
 */
function canOrganization(permission) {
  const { organizationId } = state.currentContext || {};
  if (!organizationId) return false;
  const list = state.organizationPermissions?.[organizationId];
  return Array.isArray(list) && list.includes(permission);
}

/**
 * Izin per unit dimuat sekali saat login supaya tombol yang tampil sama
 * persis dengan yang akan diizinkan server (bukan tebakan dari nama peran).
 */
async function loadUnitAccess() {
  state.unitAccess = {};
  await Promise.all((state.units || []).map(async (u) => {
    try {
      const data = await apiRequest(`/units/${encodeURIComponent(u.unit_id)}`);
      state.unitAccess[u.unit_id] = data?.userAccess?.permissions || [];
    } catch (err) {
      // F22: `catch` tanpa jejak membuat tiga keadaan TAMPAK IDENTIK — izin
      // ditolak (403), unit tidak ditemukan (404), dan jaringan putus semuanya
      // berakhir sebagai "tombol tidak muncul", tanpa satu pun petunjuk sebab.
      // Jejak ini SENGAJA hanya menulis ke konsol: ia tidak mengubah tampilan
      // (itu pekerjaan terpisah). Izin tetap dikosongkan seperti sebelumnya,
      // karena arah gagal yang aman adalah "tidak menampilkan tombol".
      state.unitAccess[u.unit_id] = [];
      console.error(
        `loadUnitAccess: izin unit ${u.unit_id} gagal dimuat:`,
        err
      );
    }
  }));
}

function setPanelStatus(el, message, kind = 'info') {
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.classList.remove('hidden');
  el.className = `panel-status ${kind}`;
  el.textContent = message;
}

/**
 * Tutup semua panel tingkat unit.
 *
 * Setiap panel punya fungsi tutupnya sendiri dan rutin ini WAJIB memakai
 * fungsi itu, bukan `classList.add('hidden')` langsung. Alasannya: panel
 * keuangan dan inventaris memuat formulir; penutupan resmi membersihkan state
 * modul beserta isian formulirnya dengan cara yang sudah ditentukan modul itu
 * sendiri, sehingga tidak ada jalur tutup kedua yang berperilaku berbeda.
 *
 * Panel yang sedang tertutup tetap dipanggil: fungsi tutup resmi aman
 * dijalankan berulang (hanya menambah kelas yang sudah ada dan mengosongkan
 * state).
 *
 * Diletakkan di app.js, bukan di modul panel, karena keempat pembuka panel
 * sudah hidup di sini atau dipanggil dari sini — jadi tidak perlu mekanisme
 * baru (registry/event bus) untuk saling mengenal.
 */
function closeUnitPanels(exceptPanelId) {
  // `exceptPanelId` adalah id panel yang SEDANG dibuka oleh pemanggil. Tanpa
  // pengecualian ini, mengklik ulang tombol unit yang sama akan menutup panel
  // itu sendiri lewat fungsi tutup resminya — dan fungsi itu mengosongkan
  // formulir, jadi isian setengah jadi pengguna hilang karena rutin ini.
  //
  // Pemanggilnya sengaja memakai panggilan LANGSUNG tanpa guard
  // (`window.closeUnitPanels('...')`, bukan `if (typeof ... === 'function')`).
  // Guard semacam itu adalah kegagalan senyap: bila rutin ini hilang, panel
  // lain tidak tertutup dan tidak ada yang tahu. Panggilan langsung membuat
  // kegagalan itu terlihat sebagai galat. Sebagai gantinya, keberadaan rutin
  // ini diperiksa sekali saat init di bawah, dengan pesan yang jelas.
  if (exceptPanelId !== 'members-panel' && typeof closeMembersPanel === 'function') {
    closeMembersPanel();
  }
  if (exceptPanelId !== 'finance-panel' && typeof closeFinancePanel === 'function') {
    closeFinancePanel();
  }
  if (exceptPanelId !== 'inventory-panel' && window.AmanahInventory) {
    window.AmanahInventory.close();
  }
  if (exceptPanelId !== 'education-panel' && window.AmanahEducation) {
    window.AmanahEducation.close();
  }
}
window.closeUnitPanels = closeUnitPanels;

async function openMembersPanel(unitId) {
  const unit = state.units.find(u => u.unit_id === unitId);
  if (!unit) return;
  closeUnitPanels('members-panel');
  state.membersUnitId = unitId;
  membersPanel.classList.remove('hidden');
  membersTitle.textContent = t('members.titleNamed', { unit: unit.unit_name });
  setPanelStatus(membersStatus, '');
  setPanelStatus(inviteResult, '');
  inviteForm.classList.add('hidden');
  membersToolbar.classList.toggle('hidden', !can(unitId, 'member:invite'));
  membersList.innerHTML = `<p class="text-muted small">${escapeHtml(t('members.loading'))}</p>`;
  invitationsList.innerHTML = '';
  membersPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  await loadMembersPanel(unitId);
}

function closeMembersPanel() {
  state.membersUnitId = null;
  membersPanel.classList.add('hidden');
}

async function loadMembersPanel(unitId) {
  const isMemberAdmin = can(unitId, 'role:assign') || can(unitId, 'member:remove');
  try {
    const [members, invitations] = await Promise.all([
      apiRequest(`/units/${encodeURIComponent(unitId)}/members`),
      isMemberAdmin
        ? apiRequest(`/units/${encodeURIComponent(unitId)}/invitations`).catch(() => [])
        : Promise.resolve([])
    ]);
    state.membersData = members || [];
    state.invitationsData = invitations || [];
    renderMembers(unitId);
    renderInvitations(unitId);
  } catch (err) {
    membersList.innerHTML = '';
    invitationsList.innerHTML = '';
    setPanelStatus(membersStatus, t('msg.membersLoadFailed', { error: err.message }), 'error');
  }
}

function memberActionsHtml(unitId, m) {
  const canAssign = can(unitId, 'role:assign');
  const canRemove = can(unitId, 'member:remove');
  const isOwner = m.roleCode === 'OWNER';
  if (isOwner || (!canAssign && !canRemove)) return '';

  const options = INVITABLE_ROLES
    .map(r => `<option value="${escapeAttr(r.code)}"${r.code === m.roleCode ? ' selected' : ''}>${escapeHtml(r.label)}</option>`)
    .join('');

  return `
    <div class="member-item-actions">
      ${canAssign ? `
        <select class="member-role-select" data-membership="${escapeAttr(m.id)}" aria-label="${escapeAttr(t('members.roleChangeAria', { name: m.fullName }))}">
          ${options}
        </select>
      ` : ''}
      ${canRemove ? `<button type="button" class="btn-danger-sm member-remove-btn" data-membership="${escapeAttr(m.id)}" data-name="${escapeAttr(m.fullName)}">${escapeHtml(t('members.remove'))}</button>` : ''}
    </div>
  `;
}

function renderMembers(unitId) {
  if (!state.membersData.length) {
    membersList.innerHTML = `<p class="text-muted small">${escapeHtml(t('members.empty'))}</p>`;
    return;
  }
  membersList.innerHTML = state.membersData.map(m => `
    <div class="member-item">
      <div class="member-item-head">
        <strong>${escapeHtml(m.fullName || t('members.noName'))}</strong>
        <span class="member-role-tag${m.status !== 'ACTIVE' ? ' is-off' : ''}">${escapeHtml(roleLabel(m.roleCode))}</span>
      </div>
      <p class="text-muted small">${escapeHtml(statusLabel(m.status || 'ACTIVE'))}${m.joinedAt ? ' &bull; ' + escapeHtml(t('members.joined', { date: formatDate(m.joinedAt) })) : ''}</p>
      ${memberActionsHtml(unitId, m)}
    </div>
  `).join('');

  membersList.querySelectorAll('.member-role-select').forEach(sel => {
    sel.addEventListener('change', () => changeMemberRole(unitId, sel.dataset.membership, sel.value, sel));
  });
  membersList.querySelectorAll('.member-remove-btn').forEach(btn => {
    btn.addEventListener('click', () => removeMember(unitId, btn.dataset.membership, btn.dataset.name));
  });
}

function renderInvitations(unitId) {
  const canRevoke = can(unitId, 'member:invite');
  if (!state.invitationsData.length) {
    invitationsList.innerHTML = `<p class="text-muted small">${escapeHtml(t('members.invitationsEmpty'))}</p>`;
    return;
  }
  invitationsList.innerHTML = state.invitationsData.map(i => {
    const pending = i.status === 'PENDING';
    return `
      <div class="member-item">
        <div class="member-item-head">
          <strong>${escapeHtml(i.email_normalized || '-')}</strong>
          <span class="member-role-tag ${pending ? 'is-pending' : 'is-off'}">${escapeHtml(roleLabel(i.role_code))} &bull; ${escapeHtml(statusLabel(i.status))}</span>
        </div>
        <p class="text-muted small">
          ${escapeHtml(formatDate(i.created_at))} &bull; ${escapeHtml(t('members.expires', { date: formatDate(i.expires_at) }))}
          ${i.inviter_name ? ' &bull; ' + escapeHtml(t('members.by', { name: i.inviter_name })) : ''}
        </p>
        ${pending && canRevoke ? `<div class="member-item-actions"><button type="button" class="btn-danger-sm invite-revoke-btn" data-invitation="${escapeAttr(i.id)}">${escapeHtml(t('members.removeInvite'))}</button></div>` : ''}
      </div>
    `;
  }).join('');

  invitationsList.querySelectorAll('.invite-revoke-btn').forEach(btn => {
    btn.addEventListener('click', () => revokeInvitation(unitId, btn.dataset.invitation));
  });
}

async function submitInvite(e) {
  e.preventDefault();
  const unitId = state.membersUnitId;
  if (!unitId) return;
  const email = document.getElementById('invite-email').value.trim();
  const roleCode = inviteRole.value;

  try {
    const result = await apiRequest('/units/invite', 'POST', { unitId, roleCode, email });
    // Formulir ditutup setelah berhasil: hasilnya tampil di #invite-result dan
    // tombol "+ Undang Anggota" membukanya lagi bila perlu. Saat gagal, isinya
    // dibiarkan supaya pengguna bisa memperbaiki tanpa mengetik ulang.
    inviteForm.reset();
    // reset() mengembalikan pilihan peran ke opsi pertama (KETUA); undangan
    // berikutnya tidak boleh diam-diam memberi peran sekuat itu.
    if (inviteRole) inviteRole.value = 'ANGGOTA';
    inviteForm.classList.add('hidden');

    let message;
    if (result.alreadyMember) {
      message = t('msg.inviteAlreadyMember', { email });
      setPanelStatus(inviteResult, message, 'info');
    } else if (result.alreadyPending) {
      message = t('msg.inviteAlreadyPending', { email });
      setPanelStatus(inviteResult, message, 'info');
    } else {
      message = t('msg.inviteCreated', { email, date: formatDate(result.expiresAt) });
      setPanelStatus(inviteResult, message, 'success');
      if (result.token) {
        // Token mentah hanya dikirim server di lingkungan development.
        const code = document.createElement('code');
        code.className = 'invite-token';
        code.textContent = result.token;
        code.title = t('members.copyHint');
        code.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(result.token);
            code.textContent = t('members.copied');
          } catch {
            /* Clipboard bisa diblokir; kodenya tetap bisa disalin manual. */
          }
        });
        inviteResult.appendChild(code);
      }
    }
    await loadMembersPanel(unitId);
  } catch (err) {
    setPanelStatus(inviteResult, t('msg.inviteFailed', { error: err.message }), 'error');
  }
}

async function changeMemberRole(unitId, membershipId, newRoleCode, selectEl) {
  try {
    await apiRequest(`/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(membershipId)}/role`, 'PUT', {
      roleCode: newRoleCode
    });
    setPanelStatus(membersStatus, t('msg.roleChanged', { role: roleLabel(newRoleCode) }), 'success');
  } catch (err) {
    setPanelStatus(membersStatus, t('msg.roleChangeFailed', { error: err.message }), 'error');
  }
  // Muat ulang selalu: server bisa menolak sebagian dan kita tidak menebak.
  await loadMembersPanel(unitId);
}

async function removeMember(unitId, membershipId, name) {
  const ok = confirm(t('msg.membersRemoveConfirm', { name }));
  if (!ok) return;
  try {
    await apiRequest(`/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(membershipId)}`, 'DELETE');
    setPanelStatus(membersStatus, t('msg.membersRemoved', { name }), 'success');
    await loadMembersPanel(unitId);
  } catch (err) {
    setPanelStatus(membersStatus, t('msg.membersRemoveFailed', { error: err.message }), 'error');
  }
}

async function revokeInvitation(unitId, invitationId) {
  const ok = confirm(t('msg.inviteRevokeConfirm'));
  if (!ok) return;
  try {
    await apiRequest(`/invitations/${encodeURIComponent(invitationId)}/revoke`, 'POST');
    setPanelStatus(membersStatus, t('msg.inviteRevoked'), 'success');
    await loadMembersPanel(unitId);
  } catch (err) {
    setPanelStatus(membersStatus, t('msg.inviteRevokeFailed', { error: err.message }), 'error');
  }
}

/* ------------------------------------------------------------- Buku Kas (UI) */

/**
 * Panel keuangan tingkat unit. Semua angka uang disimpan sebagai bilangan
 * bulat rupiah di server, jadi di layar tidak ada pembulatan: yang tampil
 * adalah nilai yang tersimpan. Izin menentukan apa yang terlihat:
 * `finance:view` membuka panel, `finance:record` memunculkan formulir,
 * `finance:approve` memberi tombol setujui/tolak/batalkan.
 */
function formatRupiah(nilai) {
  const angka = Number(nilai) || 0;
  const lang = (I18n && typeof I18n.getLanguage === 'function' && I18n.getLanguage()) || 'id';
  try {
    // `maximumFractionDigits` dikunci di 0 karena transaksi tidak mengenal sen.
    return new Intl.NumberFormat(lang, {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0
    }).format(angka);
  } catch {
    return `Rp ${angka.toLocaleString()}`;
  }
}

function financeStatusLabel(code) {
  const key = `finance.status.${code || 'DRAFT'}`;
  if (I18n && I18n.has(key)) return t(key);
  return code || '';
}

function financeDirectionLabel(code) {
  const key = `finance.direction.${code}`;
  if (I18n && I18n.has(key)) return t(key);
  return code || '';
}

function financeToday() {
  const d = new Date();
  const bulan = String(d.getMonth() + 1).padStart(2, '0');
  const hari = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${bulan}-${hari}`;
}

async function openFinancePanel(unitId) {
  const unit = state.units.find(u => u.unit_id === unitId);
  if (!unit || !financePanel) return;
  closeUnitPanels('finance-panel');
  state.financeUnitId = unitId;
  financePanel.classList.remove('hidden');
  if (financeTitle) financeTitle.textContent = t('finance.titleNamed', { unit: unit.unit_name });
  setPanelStatus(financeStatus, '');
  state.financeAccountsData = [];
  state.financeTransactionsData = [];
  financeAccounts.innerHTML = `<p class="text-muted small">${escapeHtml(t('finance.loading'))}</p>`;
  financeTransactions.innerHTML = '';
  // Formulir hanya untuk pencatat. Anggota yang cuma boleh melihat tetap
  // mendapat daftar transaksi, tanpa formulir — server memang menolaknya.
  if (financeForm) {
    financeForm.classList.toggle('hidden', !can(unitId, 'finance:record'));
    financeForm.reset();
    if (financeDate) financeDate.value = financeToday();
  }
  financePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  await loadFinancePanel(unitId);
}

function closeFinancePanel() {
  state.financeUnitId = null;
  state.financeAccountsData = [];
  state.financeTransactionsData = [];
  if (financePanel) financePanel.classList.add('hidden');
}

async function loadFinancePanel(unitId) {
  const q = `unit_id=${encodeURIComponent(unitId)}`;
  try {
    const [akun, daftar] = await Promise.all([
      apiRequest(`/finance/accounts?${q}`),
      apiRequest(`/finance/transactions?${q}`)
    ]);
    state.financeAccountsData = akun?.accounts || akun || [];
    state.financeTransactionsData = daftar?.transactions || daftar || [];
    renderFinanceAccounts();
    renderFinanceTransactions();
  } catch (err) {
    financeAccounts.innerHTML = '';
    financeTransactions.innerHTML = '';
    setPanelStatus(financeStatus, t('finance.loadFailed', { error: err.message }), 'error');
  }
}

function renderFinanceAccounts() {
  if (!financeAccounts) return;
  const accounts = state.financeAccountsData;
  if (!accounts.length) {
    financeAccounts.innerHTML = `<p class="text-muted small">${escapeHtml(t('finance.accountsEmpty'))}</p>`;
  } else {
    financeAccounts.innerHTML = accounts.map((a) => `
      <div class="finance-account-item">
        <div class="finance-account-head">
          <strong>${escapeHtml(a.name)}</strong>
          ${a.code ? `<span class="finance-account-code">${escapeHtml(a.code)}</span>` : ''}
        </div>
        <p class="text-muted small">
          ${escapeHtml(a.fundRestriction === 'RESTRICTED'
            ? t('finance.restrictedTag', { purpose: a.fundPurpose || '' })
            : t('finance.unrestrictedTag'))}
          ${a.bankName ? ' &bull; ' + escapeHtml(a.bankName) : ''}
        </p>
      </div>
    `).join('');
  }

  // Pilihan akun pada formulir pencatatan.
  if (financeAccount) {
    if (!accounts.length) {
      financeAccount.innerHTML = `<option value="">${escapeHtml(t('finance.accountsEmpty'))}</option>`;
    } else {
      financeAccount.innerHTML = accounts.map((a) => `
        <option value="${escapeAttr(a.id)}" data-restricted="${a.fundRestriction === 'RESTRICTED' ? '1' : '0'}">
          ${escapeHtml(`${a.code ? a.code + ' — ' : ''}${a.name}`)}
        </option>
      `).join('');
    }
    syncFinanceRestrictionField();
  }
}

/**
 * Akun dana terikat (RESTRICTED) mewajibkan tujuan penggunaan; server
 * menolak dengan `RESTRICTION_PURPOSE_REQUIRED` bila kosong. Kolomnya
 * dimatikan untuk akun biasa supaya tidak jadi jebakan yang tak perlu diisi.
 */
function syncFinanceRestrictionField() {
  if (!financeAccount || !financeRestriction) return;
  const opt = financeAccount.selectedOptions?.[0];
  const locked = opt?.dataset.restricted === '1';
  state.financeLocked = locked;
  financeRestriction.disabled = !locked;
  financeRestriction.required = locked;
  // Kolomnya benar-benar disembunyikan untuk akun biasa: menyisakan kolom
  // mati yang tak pernah dipakai hanya membingungkan pencatat.
  financeRestriction.classList.toggle('hidden', !locked);
  if (!locked) financeRestriction.value = '';
  if (financeRestrictionHint) financeRestrictionHint.classList.toggle('hidden', !locked);
  if (financeRestrictionLabel) {
    financeRestrictionLabel.classList.toggle('hidden', !locked);
    financeRestrictionLabel.classList.toggle('is-required', locked);
  }
}

function renderFinanceTransactions() {
  if (!financeTransactions) return;
  const filter = financeFilterStatus?.value || '';
  const all = state.financeTransactionsData;
  const rows = filter ? all.filter((tr) => tr.status === filter) : all;
  if (!rows.length) {
    financeTransactions.innerHTML = `<p class="text-muted small">${escapeHtml(
      all.length ? t('finance.filterEmpty') : t('finance.transactionsEmpty')
    )}</p>`;
    return;
  }
  const bolehSetujui = can(state.financeUnitId, 'finance:approve');
  financeTransactions.innerHTML = rows.map((tr) => {
    const masuk = tr.direction === 'IN';
    const kelas = masuk ? 'is-in' : (tr.direction === 'OUT' ? 'is-out' : 'is-transfer');
    const tanda = masuk ? '+' : (tr.direction === 'OUT' ? '−' : '±');
    const aksi = [];
    if (bolehSetujui && tr.status === 'PENDING') {
      aksi.push(`<button type="button" class="btn btn-primary btn-sm fx-approve" data-id="${escapeAttr(tr.id)}">${escapeHtml(t('finance.approve'))}</button>`);
      aksi.push(`<button type="button" class="btn btn-ghost btn-sm fx-reject" data-id="${escapeAttr(tr.id)}">${escapeHtml(t('finance.reject'))}</button>`);
    }
    if (bolehSetujui && tr.status === 'APPROVED' && !tr.reversesId) {
      aksi.push(`<button type="button" class="btn btn-ghost btn-sm fx-void" data-id="${escapeAttr(tr.id)}">${escapeHtml(t('finance.void'))}</button>`);
    }
    return `
      <div class="finance-tx ${kelas}">
        <div class="finance-tx-head">
          <strong class="finance-tx-amount">${escapeHtml(tanda + ' ' + formatRupiah(tr.amount))}</strong>
          <span class="finance-tx-status st-${escapeAttr(tr.status || 'DRAFT')}">${escapeHtml(financeStatusLabel(tr.status))}</span>
        </div>
        <p class="finance-tx-desc">${escapeHtml(tr.description || t('finance.noDescription'))}</p>
        <p class="text-muted small">
          ${escapeHtml(tr.occurredOn ? formatDate(tr.occurredOn) : '')}
          ${tr.accountName ? ' &bull; ' + escapeHtml(tr.accountName) : ''}
          ${tr.counterparty ? ' &bull; ' + escapeHtml(tr.counterparty) : ''}
        </p>
        <p class="text-muted small">${escapeHtml(financeDirectionLabel(tr.direction))}${tr.approvalMode === 'STRICT' ? ' &bull; ' + escapeHtml(t('finance.strictTag')) : ''}</p>
        ${aksi.length ? `<div class="finance-tx-actions">${aksi.join('')}</div>` : ''}
      </div>
    `;
  }).join('');

  financeTransactions.querySelectorAll('.fx-approve').forEach((btn) => {
    btn.addEventListener('click', () => decideFinanceTransaction(btn.dataset.id, 'approve'));
  });
  financeTransactions.querySelectorAll('.fx-reject').forEach((btn) => {
    btn.addEventListener('click', () => decideFinanceTransaction(btn.dataset.id, 'reject'));
  });
  financeTransactions.querySelectorAll('.fx-void').forEach((btn) => {
    btn.addEventListener('click', () => decideFinanceTransaction(btn.dataset.id, 'void'));
  });
}

async function submitFinanceTransaction(e) {
  e.preventDefault();
  const unitId = state.financeUnitId;
  if (!unitId) return;
  const amountRaw = (financeAmount?.value || '').trim();
  const amount = Number(amountRaw.replace(/[^\d]/g, ''));
  if (!Number.isInteger(amount) || amount <= 0) {
    setPanelStatus(financeStatus, t('finance.invalidAmount'), 'error');
    return;
  }
  const description = (financeDescription?.value || '').trim();
  if (!description) {
    setPanelStatus(financeStatus, t('finance.descriptionRequired'), 'error');
    return;
  }
  const restricted = financeRestriction && !financeRestriction.disabled
    ? (financeRestriction.value || '').trim()
    : '';
  if (restricted && restricted.length === 0 && state.financeLocked) {
    setPanelStatus(financeStatus, t('finance.restrictionRequired'), 'error');
    return;
  }

  if (financeSubmitBtn) financeSubmitBtn.disabled = true;
  try {
    await apiRequest('/finance/transactions', 'POST', {
      unitId,
      organizationId: state.currentContext?.organizationId || undefined,
      accountId: financeAccount?.value || null,
      direction: financeDirection?.value || 'IN',
      // Nominal dikirim sebagai string: server yang mengubahnya menjadi
      // bilangan dan menolak bila tidak sah, jadi klien tidak menebak.
      amount: String(amount),
      occurredOn: financeDate?.value || financeToday(),
      description,
      counterparty: (financeCounterparty?.value || '').trim() || null,
      restrictionPurpose: restricted || null,
      // Kunci idempoten sederhana: menekan kirim dua kali tidak membuat
      // dua transaksi. Nilainya unik per unit, waktu, dan nominal.
      clientKey: `ui-${unitId}-${Date.now()}-${amount}`
    });
    financeForm.reset();
    if (financeDate) financeDate.value = financeToday();
    syncFinanceRestrictionField();
    setPanelStatus(financeStatus, t('finance.saved'), 'success');
    await loadFinancePanel(unitId);
  } catch (err) {
    setPanelStatus(financeStatus, t('finance.saveFailed', { error: err.message }), 'error');
  } finally {
    if (financeSubmitBtn) financeSubmitBtn.disabled = false;
  }
}

async function decideFinanceTransaction(transactionId, action) {
  const unitId = state.financeUnitId;
  if (!unitId) return;
  let reason = null;
  if (action === 'reject' || action === 'void') {
    const pesan = action === 'void' ? t('finance.voidReasonPrompt') : t('finance.rejectReasonPrompt');
    const jawab = prompt(pesan);
    // Batal di dialog bukan kesalahan: tidak ada yang dikirim.
    if (jawab === null) return;
    reason = (jawab || '').trim();
    if (!reason) {
      setPanelStatus(financeStatus, t('finance.reasonRequired'), 'error');
      return;
    }
  }
  try {
    await apiRequest(
      `/finance/transactions/${encodeURIComponent(transactionId)}/${action}`,
      'POST',
      reason ? { unitId, reason } : { unitId }
    );
    setPanelStatus(financeStatus, t(`finance.done.${action}`), 'success');
  } catch (err) {
    setPanelStatus(financeStatus, t('finance.actionFailed', { error: err.message }), 'error');
  }
  await loadFinancePanel(unitId);
}

async function acceptInvite(e) {
  e.preventDefault();
  const el = document.getElementById('accept-invite-token');
  const token = el.value.trim();
  if (!token) return;
  try {
    const result = await apiRequest('/invitations/accept', 'POST', { token });
    el.value = '';
    setPanelStatus(acceptInviteStatus, result?.unitName
      ? t('msg.inviteAccepted', { unit: result.unitName })
      : t('msg.inviteAcceptedGeneric'), 'success');
    await loadProfile();
  } catch (err) {
    setPanelStatus(acceptInviteStatus, t('msg.inviteAcceptFailed', { error: err.message }), 'error');
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[m]);
}

function escapeAttr(str) {
  return escapeHtml(str);
}

// Registrasi Service Worker (CSP: skrip eksternal, tanpa inline)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service worker gagal didaftarkan:', err);
    });
  });
}

// --- Peringatan & pengingat backup manual ---
//
// Aplikasi TIDAK menyimpan salinan backup otomatis dan TIDAK punya integrasi
// OAuth ke Google Drive. Tombol "Buka Google Drive" hanya membuka drive.google.com
// di tab baru; berkas diunggah oleh pengguna sendiri lewat peramban.
// Karena itu semua pesan di sini sengaja tidak pernah berbunyi "aman" atau
// "tersimpan di Google Drive": yang kita tahu hanyalah bahwa sebuah berkas
// sudah dibuat di perangkat — bukan bahwa berkas itu sudah tersimpan di tempat lain.
const BACKUP_LAST_KEY = 'amanah_backup_last_at';
const BACKUP_STALE_DAYS = 7;

/** Waktu (ms) backup terakhir yang diketahui perangkat ini, atau null. */
function bacaWaktuBackupTerakhir() {
  try {
    const raw = localStorage.getItem(BACKUP_LAST_KEY);
    const angka = Number(raw);
    return Number.isFinite(angka) && angka > 0 ? angka : null;
  } catch {
    // localStorage mati (mode privat): jangan sampai panel ikut rusak.
    return null;
  }
}

function simpanWaktuBackupTerakhir(waktu = Date.now()) {
  try {
    localStorage.setItem(BACKUP_LAST_KEY, String(waktu));
  } catch {
    /* diabaikan: pengingat saja, bukan data organisasi */
  }
}

/**
 * Tulis pengingat backup ke #backup-reminder.
 *
 * jenis:
 *  - 'unverified' : berkas sudah dibuat tetapi TIDAK dipastikan tersimpan
 *                   di tempat lain (unduhan dibatalkan / tidak bisa dipastikan).
 *  - undefined    : hitung sendiri dari waktu backup terakhir.
 */
function renderBackupReminder(jenis) {
  const el = document.getElementById('backup-reminder');
  if (!el) return;

  let teks = '';
  let kelas = '';

  if (jenis === 'unverified') {
    teks = t('backup.reminderUnverified');
    kelas = 'unverified';
  } else {
    const terakhir = bacaWaktuBackupTerakhir();
    if (terakhir === null) {
      teks = t('backup.reminderNever');
    } else {
      const hari = Math.floor((Date.now() - terakhir) / 86400000);
      if (hari >= BACKUP_STALE_DAYS) {
        teks = t('backup.reminderStale', { days: hari });
      } else if (hari >= 1) {
        teks = t('backup.reminderRecent', { days: hari });
      } else {
        teks = t('backup.reminderToday');
      }
    }
  }

  el.textContent = teks;
  el.className = 'backup-reminder ' + kelas;
  el.classList.toggle('hidden', !teks);
}

// --- Backup & Restore handlers ---
async function handleBackupExport() {
  const pwEl = document.getElementById('backup-export-password');
  const pw = pwEl.value.trim();
  const statusEl = document.getElementById('backup-status');
  if (!pw || pw.length < 4) {
    statusEl.textContent = t('msg.backupPasswordTooShort');
    statusEl.className = 'backup-status error';
    return;
  }
  try {
    // Sejak ADR 0002 Fase 4 backup adalah tindakan TINGKAT ORGANISASI, jadi
    // organisasi aktif harus ikut dikirim secara eksplisit. Tanpa ini server
    // tidak tahu organisasi mana yang dimaksud dan menolak dengan 403 —
    // terutama untuk pengelola organisasi yang bukan anggota unit mana pun,
    // yang tidak punya unit bawaan untuk ditebak.
    const { organizationId, unitId } = state.currentContext || {};
    const backup = await apiRequest('/user/backup/export', 'POST', {
      password: pw,
      ...(organizationId ? { organizationId } : {}),
      ...(unitId ? { unitId } : {})
    });
    const blob = new Blob([backup], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `amanah-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    statusEl.textContent = t('msg.backupExported');
    statusEl.className = 'backup-status success';
    // Berkas sudah dibuat di perangkat ini, jadi waktunya dicatat — tetapi
    // pengingatnya tetap memakai pesan "belum dipastikan tersimpan": unduhan
    // bisa saja dibatalkan dan kita tidak punya cara mengetahuinya.
    simpanWaktuBackupTerakhir();
    renderBackupReminder('unverified');
    pwEl.value = '';
  } catch (err) {
    statusEl.textContent = t('msg.failed', { error: err.message });
    statusEl.className = 'backup-status error';
  }
}

async function handleBackupImport() {
  const fileEl = document.getElementById('backup-import-file');
  const pwEl = document.getElementById('backup-import-password');
  const statusEl = document.getElementById('backup-status');
  if (fileEl.files.length === 0) {
    statusEl.textContent = t('msg.backupPickFile');
    statusEl.className = 'backup-status error';
    return;
  }
  const file = fileEl.files[0];
  const reader = new FileReader();
  reader.onloadend = async () => {
    const payload = reader.result;
    const pw = pwEl.value.trim();
    if (!pw) {
      statusEl.textContent = t('msg.backupPasswordRequired');
      statusEl.className = 'backup-status error';
      return;
    }
    try {
      // Impor menggantikan data SELURUH organisasi (ADR 0002 Fase 4), jadi
      // organisasi aktif ikut dikirim seperti pada ekspor.
      const { organizationId, unitId } = state.currentContext || {};
      const result = await apiRequest('/user/backup/import', 'POST', {
        backup: payload,
        password: pw,
        ...(organizationId ? { organizationId } : {}),
        ...(unitId ? { unitId } : {})
      });
      const jumlahBaris = result?.imported ?? 0;
      const jumlahTabel = result?.tables?.length ?? 0;
      // Mode merge tidak menimpa baris yang sudah ada. Bila ada yang dilewati,
      // pengguna harus tahu: tanpa kalimat ini, "Impor selesai" terbaca seolah
      // seluruh isi file sudah masuk.
      const dilewati = result?.skippedRows ?? 0;
      // Pemilik hasil restore bisa berupa akun terkunci (backup dipulihkan di HP
      // lain, pemiliknya belum masuk di sini). Tanpa peringatan ini pengguna
      // mengira bisa mengelola organisasi padahal belum ada pemilik aktif.
      const ownerLocked = result?.ownerLockedIds?.length ?? 0;
      let pesanImpor = t('msg.backupImported', { rows: jumlahBaris, tables: jumlahTabel });
      if (dilewati > 0) {
        pesanImpor += ' ' + t('msg.backupImportedSkipped', { rows: dilewati });
      }
      if (ownerLocked > 0) {
        pesanImpor += ' ' + t('msg.backupOwnerLocked');
      }
      statusEl.textContent = pesanImpor;
      statusEl.className = ownerLocked > 0 ? 'backup-status warning' : 'backup-status success';
      // Reset form
      fileEl.value = '';
      pwEl.value = '';
    } catch (err) {
      statusEl.textContent = t('msg.failed', { error: err.message });
      statusEl.className = 'backup-status error';
    }
  };
  reader.readAsText(file);
}

async function handleBackupShare() {
  // Perhatikan: fitur ini membutuhkan Web Share API yang berjalan di HTTPS/localhost.
  if (!navigator.share) {
    alert(t('msg.backupShareUnsupported'));
    return;
  }
  const pwEl = document.getElementById('backup-export-password');
  const pw = pwEl.value.trim();
  if (!pw || pw.length < 4) {
    alert(t('msg.backupPasswordNeeded'));
    return;
  }
  try {
    // Jalur ini dulu memakai '/api/user/backup/export' padahal `apiRequest()`
    // sudah menambahkan `API_BASE` ('/api'), jadi permintaannya jatuh ke
    // /api/api/user/backup/export dan selalu 404. Sekarang sama dengan ekspor:
    // jalur relatif + konteks organisasi (ADR 0002 Fase 4).
    const { organizationId, unitId } = state.currentContext || {};
    const backup = await apiRequest('/user/backup/export', 'POST', {
      password: pw,
      ...(organizationId ? { organizationId } : {}),
      ...(unitId ? { unitId } : {})
    });
    const blob = new Blob([backup], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      await navigator.share({
        title: 'Backup Amanah Community',
        text: t('msg.backupShareText'),
        files: [new File([blob], `amanah-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' })]
      });
    } finally {
      URL.revokeObjectURL(url);
    }
    const statusEl = document.getElementById('backup-status');
    statusEl.textContent = t('msg.backupShared');
    statusEl.className = 'backup-status success';
    // Dibagikan BUKAN berarti tersimpan: pengguna bisa saja menutup lembar
    // berbagi. Sama seperti ekspor, pesannya tetap "belum dipastikan".
    simpanWaktuBackupTerakhir();
    renderBackupReminder('unverified');
    pwEl.value = '';
  } catch (err) {
    // AbortError = pengguna menutup lembar berbagi. Itu bukan kegagalan sistem,
    // tetapi juga TIDAK boleh dihitung sebagai "sudah aman".
    if (err && err.name === 'AbortError') {
      const statusEl = document.getElementById('backup-status');
      if (statusEl) {
        statusEl.textContent = t('backup.reminderUnverified');
        statusEl.className = 'backup-status warning';
      }
      renderBackupReminder('unverified');
      return;
    }
    alert(t('msg.backupShareFailed', { error: err.message }));
  }
}

// Tombol backup tidak lagi dinyalakan hanya karena ada token: sejak ADR 0002
// Fase 4 izinnya tingkat organisasi, jadi keadaannya ditetapkan renderView()
// lewat canOrganization(). Di sini cukup memasang listener-nya.
document.addEventListener('DOMContentLoaded', () => {
  const backupBtnExport = document.getElementById('btn-backup-export');
  const backupBtnImport = document.getElementById('btn-backup-import');
  const backupBtnShare = document.getElementById('btn-backup-share');

  if (backupBtnExport) backupBtnExport.addEventListener('click', handleBackupExport);
  if (backupBtnImport) backupBtnImport.addEventListener('click', handleBackupImport);
  if (backupBtnShare) backupBtnShare.addEventListener('click', handleBackupShare);

  // Tautan alasan "belum punya lembaga": gulir ke formulir yang benar lalu
  // sorot sebentar. Tanpa ini, `#anchor` biasa tidak melakukan apa-apa karena
  // panel pengaturan dan dashboard berbagi satu halaman tanpa router.
  for (const [id, targetId] of [
    ['link-backup-create-unit', 'create-unit-box'],
    ['link-backup-join-unit', 'invite-accept-box']
  ]) {
    const link = document.getElementById(id);
    if (!link) continue;
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      const target = document.getElementById(targetId);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('lembaga-focus');
      setTimeout(() => target.classList.remove('lembaga-focus'), 2200);
      // Fokus ke kolom pertama supaya pengguna papan ketik langsung bisa menulis.
      const field = target.querySelector('input, select, textarea');
      if (field) field.focus({ preventScroll: true });
    });
  }
});

// Inisialisasi awal
btnSaveBirthDate.addEventListener('click', async () => {
  try {
    const result = await apiRequest('/user/profile', 'PUT', { birthDate: userBirthDate.value || null });
    state.memberProfile = {
      userId: state.user?.id,
      birthDate: result.birthDate,
      age: result.age
    };
    renderBirthDate();
    // Daftar notifikasi bisa berubah karena filter usia ikut dihitung ulang.
    await refreshNotifications();
    alert(result.birthDate ? t('msg.birthSaved', { age: result.age }) : t('msg.birthCleared'));
  } catch (err) {
    alert(err.message);
  }
});

/**
 * Tampilkan hasil ubah kata sandi di dalam panel, bukan lewat alert, supaya
 * pesan tidak hilang dan pembaca layar tetap mendapat kabar (aria-live).
 */
function renderChangePasswordStatus(kind, text) {
  if (!changePasswordStatus) return;
  changePasswordStatus.className = `panel-status ${kind}`;
  changePasswordStatus.textContent = text;
  changePasswordStatus.classList.remove('hidden');
}

function clearChangePasswordStatus() {
  if (!changePasswordStatus) return;
  changePasswordStatus.className = 'panel-status hidden';
  changePasswordStatus.textContent = '';
}

if (changePasswordForm) {
  changePasswordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearChangePasswordStatus();

    // Perbandingan ini juga dilakukan server; di sini hanya untuk menolak lebih
    // awal tanpa menembak jaringan.
    if (cpNew.value !== cpConfirm.value) {
      renderChangePasswordStatus('error', t('msg.passwordMismatch'));
      cpConfirm.focus();
      return;
    }

    btnChangePassword.disabled = true;
    try {
      const result = await apiRequest('/auth/change-password', 'POST', {
        currentPassword: cpCurrent.value,
        newPassword: cpNew.value,
        confirmPassword: cpConfirm.value
      });
      changePasswordForm.reset();
      const revoked = Number(result?.revokedSessions) || 0;
      renderChangePasswordStatus(
        'success',
        revoked > 0 ? t('msg.passwordChangedRevoked', { count: revoked }) : t('msg.passwordChanged')
      );
    } catch (err) {
      renderChangePasswordStatus('error', err.message);
    } finally {
      btnChangePassword.disabled = false;
    }
  });
}

init();
