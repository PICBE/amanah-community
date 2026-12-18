// Frontend SPA Controller untuk Sprint 1
const API_BASE = '/api';

const state = {
  token: localStorage.getItem('amanah_token') || null,
  user: null,
  units: [],
  organizations: [],
  notifications: [],
  history: [],
  unreadCount: 0,
  notifFilter: 'unread',
  preferences: { platformNotifications: true, prayerReminders: true },
  memberProfile: null,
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
  invitationsData: []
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
const acceptInviteForm = document.getElementById('accept-invite-form');
const acceptInviteStatus = document.getElementById('accept-invite-status');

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
    throw new Error(json.error || 'Terjadi kesalahan sistem');
  }
  return json.data;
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
}

async function init() {
  wireMembersPanel();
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

function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return err instanceof TypeError || /fetch|network|failed to load/i.test(err?.message || '');
}

function showOfflineNotice(active) {
  const el = document.getElementById('offline-notice');
  if (!el) return;
  el.classList.toggle('hidden', !active);
}

async function loadProfile() {
  const data = await apiRequest('/auth/me');
  state.user = data.user;
  state.units = data.units;
  state.memberProfile = data.memberProfile || null;
  state.canNotifyPlatform = Boolean(data.canNotifyPlatform);
  state.canMaintainPlatform = Boolean(data.canMaintainPlatform);
  state.isPlatformStaff = Boolean(data.isPlatformStaff);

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

  renderView();
  await refreshNotifications(true);
}

function renderBirthDate() {
  const profile = state.memberProfile;
  if (userBirthDate) userBirthDate.value = profile?.birthDate || '';
  if (!birthDateInfo) return;
  if (profile?.birthDate && profile.age !== null && profile.age !== undefined) {
    birthDateInfo.textContent = `Usia Anda saat ini ${profile.age} tahun. Notifikasi dengan rentang usia yang cocok akan tampil.`;
  } else {
    birthDateInfo.textContent =
      'Belum diisi: notifikasi yang ditujukan ke rentang usia tertentu tidak akan tampil untuk akun ini.';
  }
}

const INSTITUTION_LABELS = {
  MASJID: 'Masjid',
  MUSHOLA: 'Mushola',
  TPQ: 'TPQ / TPA',
  TPA: 'TPA',
  LPQ_OTHER: 'LPQ',
  MADRASAH_FORMAL_MI: 'Madrasah MI',
  MADRASAH_FORMAL_MTS: 'Madrasah MTs',
  MADRASAH_FORMAL_MA: 'Madrasah MA',
  MADRASAH_DINIYAH_ULA: 'Madrasah Diniyah Ula',
  MADRASAH_DINIYAH_WUSTHA: 'Madrasah Diniyah Wustha',
  MADRASAH_DINIYAH_ULYA: 'Madrasah Diniyah Ulya',
  PESANTREN: 'Pondok Pesantren',
  COMMUNITY: 'Komunitas Warga',
  RT_RW: 'RT / RW',
  SOCIAL_ORGANIZATION: 'Organisasi Sosial',
  OTHER: 'Lainnya'
};

function institutionLabel(code) {
  if (!code) return '';
  return INSTITUTION_LABELS[code] || code.replace(/_/g, ' ');
}

function renderView() {
  if (state.user) {
    authView.classList.add('hidden');
    dashboardView.classList.remove('hidden');
    userBadge.textContent = state.user.fullName;
    welcomeMsg.textContent = `Ahlan, ${state.user.fullName}`;
    userInfo.textContent = state.user.email || state.user.phone || '';
    btnBell.classList.remove('hidden');
    renderBell();

    // Render daftar unit
    if (state.units.length === 0) {
      unitsList.innerHTML = `<p class="text-muted">Belum terdaftar di unit lembaga manapun. Daftarkan unit pertama Anda di bawah.</p>`;
    } else {
      unitsList.innerHTML = state.units.map(u => `
        <div class="unit-card">
          <div class="unit-card-head">
            <h4>${escapeHtml(u.unit_name)}</h4>
            <span class="unit-type-tag">${escapeHtml(institutionLabel(u.institution_type))}</span>
          </div>
          <p class="unit-meta">${escapeHtml(u.organization_name || '')}${u.unit_code ? ' &bull; ' + escapeHtml(u.unit_code) : ''}</p>
          <span class="unit-role-tag">${escapeHtml(u.role_name || u.role_code)}</span>
          ${can(u.unit_id, 'member:view') ? `
            <div class="unit-card-actions">
              <button type="button" class="btn btn-secondary btn-sm unit-members-btn" data-unit="${escapeAttr(u.unit_id)}">Kelola Anggota</button>
            </div>
          ` : ''}
        </div>
      `).join('');

      unitsList.querySelectorAll('.unit-members-btn').forEach(btn => {
        btn.addEventListener('click', () => openMembersPanel(btn.dataset.unit));
      });
    }
  } else {
    authView.classList.remove('hidden');
    dashboardView.classList.add('hidden');
    userBadge.textContent = 'Tamu';
    btnBell.classList.add('hidden');
    notifPanel.classList.add('hidden');
    platformPanel.classList.add('hidden');
  }

  // Aktifkan / nonaktifkan tombol backup sesuai sesi saat ini
  try {
    const backupBtnExport = document.getElementById('btn-backup-export');
    const backupBtnImport = document.getElementById('btn-backup-import');
    const backupBtnShare = document.getElementById('btn-backup-share');
    if (backupBtnExport) {
      const enabled = !!state.token;
      backupBtnExport.disabled = !enabled;
      backupBtnImport.disabled = !enabled;
      backupBtnShare.disabled = !enabled;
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
  state.isNotifier = false;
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
    alert(err.message);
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
    alert('Registrasi berhasil! Silakan masuk.');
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

    alert('Unit berhasil dibuat!');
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
  const count = state.unreadCount;
  bellCount.textContent = count > 99 ? '99+' : String(count);
  bellCount.classList.toggle('hidden', count === 0);
  btnBell.setAttribute('aria-label', `Notifikasi, ${count} belum dibaca`);
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  } catch {
    return iso;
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
  if (min !== null && max !== null) return `${min}–${max} th`;
  if (min !== null) return `${min}+ th`;
  return `≤ ${max} th`;
}

/** Ringkasan jenis lembaga penerima untuk ditampilkan di daftar. */
function institutionTypesLabel(n) {
  const list = Array.isArray(n?.target_institution_types)
    ? n.target_institution_types
    : (typeof n?.target_institution_types === 'string' && n.target_institution_types.startsWith('[')
      ? JSON.parse(n.target_institution_types)
      : []);
  if (!list || !list.length) return '';
  if (list.length <= 2) return list.map(institutionLabel).join(', ');
  return `${list.slice(0, 2).map(institutionLabel).join(', ')} +${list.length - 2}`;
}

function renderNotificationList() {
  const items = state.notifFilter === 'unread'
    ? state.notifications.filter(n => !n.is_read)
    : state.notifications;

  if (items.length === 0) {
    notifList.innerHTML = `<p class="text-muted notif-empty">${
      state.notifFilter === 'unread' ? 'Tidak ada notifikasi baru.' : 'Belum ada riwayat notifikasi.'
    }</p>`;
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
          ${n.url ? `<a class="btn btn-ghost btn-sm notif-link" href="${escapeAttr(n.url)}" target="_blank" rel="noopener noreferrer">Buka</a>` : ''}
          ${pendingRead
            ? `<button class="btn btn-ghost btn-sm notif-read-btn" data-id="${escapeHtml(n.id)}">Tandai dibaca</button>`
            : `<span class="notif-countdown text-muted small" data-id="${escapeHtml(n.id)}" data-hide-at="${escapeAttr(n.hide_at || '')}">${countdownLabel(n.hide_at)}</span>`}
        </span>
      </div>
    </li>
  `;
  }).join('');

  scheduleHideTimers();
}

function countdownLabel(hideAt) {
  if (!hideAt) return 'Sudah dibaca';
  const ms = new Date(hideAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return 'Menghilang…';
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  return mins > 0 ? `Hilang dalam ${mins} menit` : `Hilang dalam ${secs} detik`;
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
    pnInstitutionOptions.innerHTML = '<span class="text-muted small">Tidak ada pilihan jenis lembaga.</span>';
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
    pnRegion.innerHTML = ['<option value="">Semua pengguna</option>']
      .concat(regions.map(r => `<option value="${escapeAttr(r)}">${escapeHtml(r)}</option>`))
      .join('');

    renderInstitutionTypeOptions(json.institutionTypes || []);

    platformList.innerHTML = (json.data || []).map(n => `
      <div class="platform-item${n.status !== 'AKTIF' ? ' is-off' : ''}">
        <div class="notif-item-head">
          <strong>${escapeHtml(n.title)}</strong>
          <span class="notif-region-tag">${escapeHtml(n.target_region || 'Semua')}</span>
          ${institutionTypesLabel(n) ? `<span class="notif-region-tag">${escapeHtml(institutionTypesLabel(n))}</span>` : ''}
        </div>
        <p class="text-muted small">${escapeHtml(formatDate(n.created_at))} &bull; terkirim ${n.sent_count} &bull; gagal ${n.failed_count} &bull; ${escapeHtml(n.status)}</p>
      </div>
    `).join('');
  } catch (err) {
    console.warn('Panel developer tidak dimuat', err);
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
  const ok = (b) => (b ? '<span class="maint-ok">siap</span>' : '<span class="maint-bad">belum</span>');

  view.innerHTML = `
    <div class="maint-grid">
      <div class="maint-card">
        <h4>Server</h4>
        <dl class="maint-dl">
          <dt>Lingkungan</dt><dd>${escapeHtml(server.environment || '-')}</dd>
          <dt>Waktu server</dt><dd>${escapeHtml(formatDate(server.now))}</dd>
        </dl>
      </div>
      <div class="maint-card">
        <h4>Saluran Push</h4>
        <dl class="maint-dl">
          <dt>Kunci VAPID</dt><dd>${ok(push.configured)}</dd>
          <dt>Sidik jari</dt><dd><code>${escapeHtml(push.publicKeyFingerprint || '-')}</code></dd>
          <dt>Langganan aktif</dt><dd>${push.subscriptionsActive ?? 0}</dd>
          <dt>Langganan mati</dt><dd>${push.subscriptionsInactive ?? 0}</dd>
          <dt>Pernah gagal</dt><dd>${push.subscriptionsWithFailures ?? 0}</dd>
          <dt>Sukses terakhir</dt><dd>${push.lastSuccessAt ? escapeHtml(formatDate(push.lastSuccessAt)) : 'belum ada'}</dd>
        </dl>
      </div>
      <div class="maint-card">
        <h4>Data</h4>
        <dl class="maint-dl">
          <dt>Pengguna</dt><dd>${data.users ?? 0} <span class="text-muted small">(${data.usersActive ?? 0} aktif)</span></dd>
          <dt>Unit</dt><dd>${data.units ?? 0}</dd>
          <dt>Unit berwilayah</dt><dd>${data.unitsWithRegion ?? 0}</dd>
          <dt>Notifikasi aktif</dt><dd>${data.notificationsActive ?? 0} <span class="text-muted small">/ ${data.notificationsTotal ?? 0}</span></dd>
          <dt>Terkirim 24 jam</dt><dd>${data.sentLast24h ?? 0}</dd>
          <dt>Gagal 24 jam</dt><dd>${data.failedLast24h ?? 0}</dd>
        </dl>
      </div>
      <div class="maint-card">
        <h4>Jangkauan</h4>
        <dl class="maint-dl">
          <dt>Lewat push</dt><dd>${cov.pushRecipients ?? 0}</dd>
          <dt>Lewat daftar app</dt><dd>${cov.appRecipients ?? 0}</dd>
          <dt>Mematikan notifikasi</dt><dd>${cov.optedOut ?? 0}</dd>
          <dt>Tanpa tanggal lahir</dt><dd>${cov.usersWithoutBirthDate ?? 0}</dd>
        </dl>
      </div>
    </div>
    <p class="text-muted small">Migrasi terpasang: ${(s.migrations?.applied || []).length} berkas.</p>
  `;
}

function renderPreviewInstitutionOptions(codes) {
  if (!mpInstitutionOptions) return;
  if (!codes.length) {
    mpInstitutionOptions.innerHTML = '<span class="text-muted small">Tidak ada pilihan jenis lembaga.</span>';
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

  maintenancePreviewResult.innerHTML = '<p class="text-muted small">Menghitung...</p>';
  try {
    const res = await fetch(`${API_BASE}/platform/maintenance/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Gagal menghitung penerima');
    const d = json.data;
    const f = d.filters || {};
    const ageText = f.ageFiltered
      ? `${f.minAge ?? 0}–${f.maxAge ?? 'tanpa batas'} tahun`
      : 'semua usia';
    maintenancePreviewResult.innerHTML = `
      <div class="maint-card">
        <h4>Perkiraan Penerima</h4>
        <dl class="maint-dl">
          <dt>Lewat push</dt><dd>${d.pushRecipients}</dd>
          <dt>Lewat daftar app</dt><dd>${d.appRecipients}</dd>
          <dt>Wilayah</dt><dd>${escapeHtml(f.targetRegion || 'Semua')}</dd>
          <dt>Usia</dt><dd>${escapeHtml(ageText)}</dd>
          <dt>Jenis lembaga</dt><dd>${escapeHtml((f.targetInstitutionTypes || []).join(', ') || 'Semua')}</dd>
        </dl>
        ${d.note ? `<p class="maint-warning">${escapeHtml(d.note)}</p>` : ''}
      </div>
    `;
  } catch (err) {
    maintenancePreviewResult.innerHTML = `<p class="maint-bad">${escapeHtml(err.message)}</p>`;
  }
}

async function loadMaintenanceAudit() {
  maintenanceAudit.innerHTML = '<p class="text-muted small">Memuat riwayat...</p>';
  try {
    const rows = await apiRequest('/platform/maintenance/audit?limit=30');
    if (!rows.length) {
      maintenanceAudit.innerHTML = '<p class="text-muted small">Belum ada tindakan yang tercatat.</p>';
      return;
    }
    maintenanceAudit.innerHTML = rows.map(r => `
      <div class="platform-item">
        <div class="notif-item-head">
          <strong>${escapeHtml(r.action)}</strong>
          <span class="notif-region-tag">${escapeHtml(r.actor_role || '-')}</span>
        </div>
        <p class="text-muted small">
          ${escapeHtml(formatDate(r.created_at))} &bull; ${escapeHtml(r.actor_name || 'sistem')}
          ${r.summary ? ' &bull; ' + escapeHtml(r.summary) : ''}
        </p>
        <p class="text-muted small">
          terkirim ${r.result_sent} &bull; gagal ${r.result_failed} &bull; dilewati ${r.result_skipped} &bull; dibatalkan ${r.result_invalidated}
        </p>
      </div>
    `).join('');
  } catch (err) {
    maintenanceAudit.innerHTML = `<p class="maint-bad">${escapeHtml(err.message)}</p>`;
  }
}

async function sendMaintenanceTestPush() {
  btnTestPush.disabled = true;
  maintenanceTestResult.innerHTML = '<p class="text-muted small">Mengirim push uji...</p>';
  try {
    const res = await fetch(`${API_BASE}/platform/maintenance/test-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
      body: JSON.stringify({})
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Push uji gagal dikirim');
    const d = json.data;
    maintenanceTestResult.innerHTML = `
      <div class="maint-card">
        <h4>Hasil Push Uji</h4>
        <dl class="maint-dl">
          <dt>Perangkat</dt><dd>${d.targeted}</dd>
          <dt>Berhasil</dt><dd>${d.sent}</dd>
          <dt>Gagal</dt><dd>${d.failed}</dd>
          <dt>Dibatalkan</dt><dd>${d.invalidated}</dd>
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
    notifPushText.textContent = 'Peramban ini belum mendukung notifikasi push. Notifikasi tetap bisa dibaca di panel ini.';
    return;
  }

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  state.pushSubscription = subscription;

  const blocked = Notification.permission === 'denied';
  btnPushEnable.classList.toggle('hidden', Boolean(subscription) || blocked);
  btnPushDisable.classList.toggle('hidden', !subscription);

  if (blocked) {
    notifPushText.textContent = 'Izin notifikasi diblokir. Aktifkan kembali lewat pengaturan situs di peramban.';
  } else if (subscription) {
    notifPushText.textContent = 'Push aktif di perangkat ini. Pesan platform akan muncul sebagai notifikasi sistem.';
  } else {
    notifPushText.textContent = 'Aktifkan notifikasi push agar pesan dari pengelola platform langsung sampai ke perangkat ini.';
  }
}

async function enablePush() {
  try {
    if (!pushSupported()) throw new Error('Peramban tidak mendukung Web Push');

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('Izin notifikasi tidak diberikan');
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
    if (!publicKey) throw new Error('Kunci VAPID belum disetel di server');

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
    alert(`Gagal mengaktifkan push: ${err.message}`);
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
    alert(`Gagal mematikan push: ${err.message}`);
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
    alert(prefPlatformNotif.checked
      ? 'Anda akan menerima notifikasi platform.'
      : 'Notifikasi platform dimatikan untuk akun ini.');
  } catch (err) {
    prefPlatformNotif.checked = !prefPlatformNotif.checked;
    alert(err.message);
  }
});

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
    alert('Usia minimum tidak boleh lebih besar dari usia maksimum.');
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
    if (!res.ok || !json.success) throw new Error(json.error || 'Gagal mengirim notifikasi');

    const d = json.delivery || {};
    const ageInfo = (d.minAge !== null && d.minAge !== undefined) || (d.maxAge !== null && d.maxAge !== undefined)
      ? `\nRentang usia: ${d.minAge ?? 0}–${d.maxAge ?? 'tanpa batas'} tahun`
      : '\nRentang usia: semua usia';
    alert(
      `Notifikasi terkirim.\nSasaran: ${d.targeted ?? 0} perangkat${ageInfo}\nBerhasil: ${d.sent ?? 0} | Gagal: ${d.failed ?? 0} | Dilewati: ${d.skipped ?? 0}` +
      (d.warning ? `\n\n${d.warning}` : '')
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

// Pesan dari service worker saat notifikasi push diklik / diterima.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'notification-received' || event.data?.type === 'push') {
      refreshNotifications();
    }
  });
}

// Segarkan jumlah belum dibaca saat aplikasi kembali aktif.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.token) {
    refreshNotifications();
  }
});

/* ------------------------------------------------- Panel Anggota Unit */

/**
 * Peran yang boleh diundang — cermin dari INVITABLE_ROLE_CODES di
 * src/modules/members/memberService.js. OWNER sengaja tidak ada: pemilik unit
 * hanya berpindah lewat serah terima, bukan undangan.
 */
const INVITABLE_ROLES = [
  { code: 'KETUA', label: 'Ketua / Kepala' },
  { code: 'PENGURUS', label: 'Pengurus' },
  { code: 'BENDAHARA', label: 'Bendahara' },
  { code: 'SEKRETARIS', label: 'Sekretaris' },
  { code: 'AUDITOR', label: 'Auditor Unit' },
  { code: 'GURU_USTAZ', label: 'Guru / Ustaz' },
  { code: 'WALI', label: 'Wali Murid / Santri' },
  { code: 'ANGGOTA', label: 'Anggota / Jamaah' }
];

function roleLabel(code) {
  const found = INVITABLE_ROLES.find(r => r.code === code);
  if (found) return found.label;
  if (code === 'OWNER') return 'Penanggung Jawab';
  return code || 'Anggota';
}

function unitPermissions(unitId) {
  return state.unitAccess?.[unitId] || [];
}

function can(unitId, permission) {
  return unitPermissions(unitId).includes(permission);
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
    } catch {
      state.unitAccess[u.unit_id] = [];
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

async function openMembersPanel(unitId) {
  const unit = state.units.find(u => u.unit_id === unitId);
  if (!unit) return;
  state.membersUnitId = unitId;
  membersPanel.classList.remove('hidden');
  membersTitle.textContent = `Anggota ${unit.unit_name}`;
  setPanelStatus(membersStatus, '');
  setPanelStatus(inviteResult, '');
  inviteForm.classList.add('hidden');
  membersToolbar.classList.toggle('hidden', !can(unitId, 'member:invite'));
  membersList.innerHTML = '<p class="text-muted small">Memuat anggota...</p>';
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
    setPanelStatus(membersStatus, `Gagal memuat anggota: ${err.message}`, 'error');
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
        <select class="member-role-select" data-membership="${escapeAttr(m.id)}" aria-label="Ubah peran ${escapeAttr(m.fullName)}">
          ${options}
        </select>
      ` : ''}
      ${canRemove ? `<button type="button" class="btn-danger-sm member-remove-btn" data-membership="${escapeAttr(m.id)}" data-name="${escapeAttr(m.fullName)}">Cabut</button>` : ''}
    </div>
  `;
}

function renderMembers(unitId) {
  if (!state.membersData.length) {
    membersList.innerHTML = '<p class="text-muted small">Belum ada anggota lain di unit ini.</p>';
    return;
  }
  membersList.innerHTML = state.membersData.map(m => `
    <div class="member-item">
      <div class="member-item-head">
        <strong>${escapeHtml(m.fullName || 'Tanpa nama')}</strong>
        <span class="member-role-tag${m.status !== 'ACTIVE' ? ' is-off' : ''}">${escapeHtml(roleLabel(m.roleCode))}</span>
      </div>
      <p class="text-muted small">${escapeHtml(m.status || 'ACTIVE')}${m.joinedAt ? ' &bull; bergabung ' + escapeHtml(formatDate(m.joinedAt)) : ''}</p>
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
    invitationsList.innerHTML = '<p class="text-muted small">Belum ada undangan.</p>';
    return;
  }
  invitationsList.innerHTML = state.invitationsData.map(i => {
    const pending = i.status === 'PENDING';
    return `
      <div class="member-item">
        <div class="member-item-head">
          <strong>${escapeHtml(i.email_normalized || '-')}</strong>
          <span class="member-role-tag ${pending ? 'is-pending' : 'is-off'}">${escapeHtml(roleLabel(i.role_code))} &bull; ${escapeHtml(i.status)}</span>
        </div>
        <p class="text-muted small">
          ${escapeHtml(formatDate(i.created_at))} &bull; kedaluwarsa ${escapeHtml(formatDate(i.expires_at))}
          ${i.inviter_name ? ' &bull; oleh ' + escapeHtml(i.inviter_name) : ''}
        </p>
        ${pending && canRevoke ? `<div class="member-item-actions"><button type="button" class="btn-danger-sm invite-revoke-btn" data-invitation="${escapeAttr(i.id)}">Cabut undangan</button></div>` : ''}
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
      message = `${email} sudah menjadi anggota unit ini.`;
      setPanelStatus(inviteResult, message, 'info');
    } else if (result.alreadyPending) {
      message = `Sudah ada undangan menunggu untuk ${email}. Cabut dulu bila ingin mengirim ulang.`;
      setPanelStatus(inviteResult, message, 'info');
    } else {
      message = `Undangan untuk ${email} dibuat, berlaku sampai ${formatDate(result.expiresAt)}.`;
      setPanelStatus(inviteResult, message, 'success');
      if (result.token) {
        // Token mentah hanya dikirim server di lingkungan development.
        const code = document.createElement('code');
        code.className = 'invite-token';
        code.textContent = result.token;
        code.title = 'Ketuk untuk menyalin';
        code.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(result.token);
            code.textContent = 'Tersalin ✓';
          } catch {
            /* Clipboard bisa diblokir; kodenya tetap bisa disalin manual. */
          }
        });
        inviteResult.appendChild(code);
      }
    }
    await loadMembersPanel(unitId);
  } catch (err) {
    setPanelStatus(inviteResult, `Gagal mengundang: ${err.message}`, 'error');
  }
}

async function changeMemberRole(unitId, membershipId, newRoleCode, selectEl) {
  try {
    await apiRequest(`/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(membershipId)}/role`, 'PUT', {
      roleCode: newRoleCode
    });
    setPanelStatus(membersStatus, `Peran diubah menjadi ${roleLabel(newRoleCode)}.`, 'success');
  } catch (err) {
    setPanelStatus(membersStatus, `Gagal mengubah peran: ${err.message}`, 'error');
  }
  // Muat ulang selalu: server bisa menolak sebagian dan kita tidak menebak.
  await loadMembersPanel(unitId);
}

async function removeMember(unitId, membershipId, name) {
  const ok = confirm(`Cabut ${name} dari unit ini? Semua sesinya akan diakhiri dan aksesnya hilang seketika.`);
  if (!ok) return;
  try {
    await apiRequest(`/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(membershipId)}`, 'DELETE');
    setPanelStatus(membersStatus, `${name} dicabut dari unit ini.`, 'success');
    await loadMembersPanel(unitId);
  } catch (err) {
    setPanelStatus(membersStatus, `Gagal mencabut anggota: ${err.message}`, 'error');
  }
}

async function revokeInvitation(unitId, invitationId) {
  const ok = confirm('Cabut undangan ini? Kode yang sudah dibagikan tidak bisa dipakai lagi.');
  if (!ok) return;
  try {
    await apiRequest(`/invitations/${encodeURIComponent(invitationId)}/revoke`, 'POST');
    setPanelStatus(membersStatus, 'Undangan dicabut.', 'success');
    await loadMembersPanel(unitId);
  } catch (err) {
    setPanelStatus(membersStatus, `Gagal mencabut undangan: ${err.message}`, 'error');
  }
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
      ? `Undangan diterima. Anda kini anggota ${result.unitName}.`
      : 'Undangan diterima.', 'success');
    await loadProfile();
  } catch (err) {
    setPanelStatus(acceptInviteStatus, `Gagal menerima undangan: ${err.message}`, 'error');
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

// --- Backup & Restore handlers ---
async function handleBackupExport() {
  const pwEl = document.getElementById('backup-export-password');
  const pw = pwEl.value.trim();
  const statusEl = document.getElementById('backup-status');
  if (!pw || pw.length < 4) {
    statusEl.textContent = 'Password minimal 4 karakter';
    statusEl.className = 'backup-status error';
    return;
  }
  try {
    const backup = await apiRequest('/user/backup/export', 'POST', { password: pw });
    const blob = new Blob([backup], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `amanah-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    statusEl.textContent = 'Ekspor selesai';
    statusEl.className = 'backup-status success';
    pwEl.value = '';
  } catch (err) {
    statusEl.textContent = `Gagal: ${err.message}`;
    statusEl.className = 'backup-status error';
  }
}

async function handleBackupImport() {
  const fileEl = document.getElementById('backup-import-file');
  const pwEl = document.getElementById('backup-import-password');
  const statusEl = document.getElementById('backup-status');
  if (fileEl.files.length === 0) {
    statusEl.textContent = 'Pilih file backup terlebih dahulu';
    statusEl.className = 'backup-status error';
    return;
  }
  const file = fileEl.files[0];
  const reader = new FileReader();
  reader.onloadend = async () => {
    const payload = reader.result;
    const pw = pwEl.value.trim();
    if (!pw) {
      statusEl.textContent = 'Password backup wajib diisi';
      statusEl.className = 'backup-status error';
      return;
    }
    try {
      const result = await apiRequest('/user/backup/import', 'POST', { backup: payload, password: pw });
      const jumlahBaris = result?.imported ?? 0;
      const jumlahTabel = result?.tables?.length ?? 0;
      statusEl.textContent = `Impor selesai: ${jumlahBaris} baris di ${jumlahTabel} tabel`;
      statusEl.className = 'backup-status success';
      // Reset form
      fileEl.value = '';
      pwEl.value = '';
    } catch (err) {
      statusEl.textContent = `Gagal: ${err.message}`;
      statusEl.className = 'backup-status error';
    }
  };
  reader.readAsText(file);
}

async function handleBackupShare() {
  // Perhatikan: fitur ini membutuhkan Web Share API yang berjalan di HTTPS/localhost.
  if (!navigator.share) {
    alert('API berbagi tidak didukung di browser ini.');
    return;
  }
  const pwEl = document.getElementById('backup-export-password');
  const pw = pwEl.value.trim();
  if (!pw || pw.length < 4) {
    alert('Buat password backup terlebih dahulu sebelum membagikan.');
    return;
  }
  try {
    const backup = await apiRequest('/api/user/backup/export', 'POST', { password: pw });
    const blob = new Blob([backup], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    await navigator.share({
      title: 'Backup Amanah Community',
      text: 'File backup data organisasi. Simpan di tempat aman.',
      files: [new File([blob], `amanah-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' })]
    });
    URL.revokeObjectURL(url);
    const statusEl = document.getElementById('backup-status');
    statusEl.textContent = 'Dibagikan';
    statusEl.className = 'backup-status success';
    pwEl.value = '';
  } catch (err) {
    alert(`Gagal membagikan: ${err.message}`);
  }
}

// Tunggu login sebelum tombol aktif
document.addEventListener('DOMContentLoaded', () => {
  const backupBtnExport = document.getElementById('btn-backup-export');
  const backupBtnImport = document.getElementById('btn-backup-import');
  const backupBtnShare = document.getElementById('btn-backup-share');

  // Enable tombol backup saat pengguna sudah login (ada token)
  function toggleBackupButtons(enabled) {
    backupBtnExport.disabled = !enabled;
    backupBtnImport.disabled = !enabled;
    backupBtnShare.disabled = !enabled;
  }

  // Terapkan saat token berubah
  function checkAuth() {
    toggleBackupButtons(!!state.token);
  }

  // Register listener dari state manager (jika ada) atau cek langsung
  checkAuth();

  backupBtnExport.addEventListener('click', handleBackupExport);
  backupBtnImport.addEventListener('click', handleBackupImport);
  backupBtnShare.addEventListener('click', handleBackupShare);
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
    alert(
      result.birthDate
        ? `Tanggal lahir disimpan. Usia Anda ${result.age} tahun.`
        : 'Tanggal lahir dikosongkan. Notifikasi berfilter usia tidak akan tampil untuk akun ini.'
    );
  } catch (err) {
    alert(err.message);
  }
});

init();
