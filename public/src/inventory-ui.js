/* Panel Inventaris — modul antarmuka.
 *
 * Dipisahkan dari app.js supaya aturan yang mudah salah bisa diuji tanpa
 * menjalankan seluruh aplikasi:
 *   1. bentuk permintaan ke server (`unit_id` di query, `unitId` di body),
 *   2. gerbang izin tiap aksi (lihat matriks di bawah),
 *   3. validasi alasan selisih yang harus sama persis dengan aturan server.
 *
 * Aturan alasan (salinan `addLine`/`completeStocktake` di inventoryService.js):
 * selisih selain nol WAJIB punya alasan, dan alasan di-trim minimal 3 huruf.
 * Kalau aturan ini berbeda sedikit saja, tombol «Simpan Hitung» akan mengirim
 * permintaan yang pasti ditolak server — jadi ia ditulis sekali di sini dan
 * diuji lewat `__internals`.
 *
 * Ketergantungan dari app.js TIDAK diimpor: modul ini skrip klasik tanpa build,
 * jadi helper disuntikkan lewat `init()` (apiRequest, t, can, escapeHtml, dll).
 * Dengan begitu modul bisa dimuat di tes vm dengan helper tiruan.
 */
(function (global) {
  'use strict';

  /* --------------------------------------------------------------- izin */

  // Matriks izin mengikuti kontrak server (workers/index.js):
  //   GET  /inventory/items            → inventory:view
  //   POST/PUT /inventory/items        → inventory:manage
  //   GET  /inventory/stocktakes       → inventory:view
  //   POST /inventory/stocktakes       → inventory:stocktake
  //   POST /inventory/stocktakes/:id/lines     → inventory:stocktake
  //   POST /inventory/stocktakes/:id/complete  → inventory:stocktake:approve
  //
  // `inventory:stocktake:approve` SENGAJA tidak dipegang BENDAHARA (migrasi
  // 0036): orang yang menghitung fisik tidak boleh mengesahkan angkanya. Karena
  // itu tombol «Selesaikan» tidak dirender sama sekali untuk mereka — bukan
  // disembunyikan lewat CSS, supaya tidak bisa dimunculkan dari devtools.
  const PERMISSIONS = {
    view: 'inventory:view',
    manage: 'inventory:manage',
    stocktake: 'inventory:stocktake',
    approve: 'inventory:stocktake:approve'
  };

  const REASON_MIN_LENGTH = 3;
  const KINDS = ['WAKAF', 'ASET', 'HABIS_PAKAI'];

  /* ------------------------------------------------------------- helper */

  let deps = {
    apiRequest: null,
    t: (key, params) => key,
    can: () => false,
    escapeHtml: (s) => (s == null ? '' : String(s)),
    escapeAttr: (s) => (s == null ? '' : String(s)),
    setPanelStatus: () => {},
    getUnits: () => []
  };

  function init(injected) {
    if (!injected) return;
    deps = Object.assign({}, deps, injected);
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

  /* ------------------------------------------------------------ format */

  /** Angka stok selalu bilangan bulat; pemisah ribuan mengikuti bahasa aktif. */
  function formatQty(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0';
    try {
      return new Intl.NumberFormat(document.documentElement.lang || 'id').format(n);
    } catch {
      return String(n);
    }
  }

  /** Selisih selalu bertanda, supaya arah koreksi terbaca tanpa membaca judul. */
  function formatSigned(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n === 0) return formatQty(0);
    return (n > 0 ? '+' : '−') + formatQty(Math.abs(n));
  }

  function kindLabel(kind) {
    const key = `inventory.kind.${kind}`;
    const label = tt(key);
    return label === key ? String(kind || '') : label;
  }

  function statusLabel(status) {
    const key = `inventory.status.${status}`;
    const label = tt(key);
    return label === key ? String(status || '') : label;
  }

  /* -------------------------------------------------------- permintaan */

  /**
   * Query string untuk GET. `unit_id` (bukan camelCase) dipakai karena
   * `invUnitId()` di server membaca nama itu lebih dulu — keduanya diterima,
   * tetapi satu bentuk saja yang dikirim supaya tidak ada dua sumber kebenaran.
   */
  function buildListQuery(filters) {
    const f = filters || {};
    const parts = [];
    if (f.unitId) parts.push(`unit_id=${encodeURIComponent(f.unitId)}`);
    if (f.kind) parts.push(`kind=${encodeURIComponent(f.kind)}`);
    if (f.lowStockOnly) parts.push('low_stock=1');
    if (f.includeInactive) parts.push('include_inactive=1');
    const q = (f.search || '').trim();
    if (q) parts.push(`q=${encodeURIComponent(q)}`);
    return parts.length ? `?${parts.join('&')}` : '';
  }

  /**
   * Unit dikirim di BODY sebagai `unitId` untuk POST/PUT.
   *
   * Untuk POST barang dan POST stok opname server mengambil unit dari KONTEKS
   * sesi, bukan dari body (supaya barang tidak bisa diselundupkan ke unit lain);
   * mengirim `unitId` tetap benar karena hanya dipakai sebagai penentu konteks
   * oleh `inventoryGuard`. Untuk `complete` unit WAJIB ada — rutenya memakai
   * `requireUnit: true` dan menolak permintaan tanpa unit.
   */
  function withUnit(unitId, body) {
    const out = Object.assign({}, body || {});
    if (unitId) out.unitId = unitId;
    return out;
  }

  const endpoints = {
    listItems: (filters) => `/inventory/items${buildListQuery(filters)}`,
    createItem: () => '/inventory/items',
    updateItem: (itemId) => `/inventory/items/${encodeURIComponent(itemId)}`,
    getItem: (itemId) => `/inventory/items/${encodeURIComponent(itemId)}`,
    listStocktakes: (filters) => `/inventory/stocktakes${buildListQuery({ unitId: (filters || {}).unitId })}`,
    createStocktake: () => '/inventory/stocktakes',
    getStocktake: (id) => `/inventory/stocktakes/${encodeURIComponent(id)}`,
    addLine: (id) => `/inventory/stocktakes/${encodeURIComponent(id)}/lines`,
    completeStocktake: (id) => `/inventory/stocktakes/${encodeURIComponent(id)}/complete`
  };

  /** Body POST/PUT barang: hanya bidang yang dikirim, tanpa nilai kosong. */
  function buildItemPayload(unitId, form) {
    const f = form || {};
    const payload = withUnit(unitId, {
      name: String(f.name || '').trim(),
      kind: KINDS.includes(f.kind) ? f.kind : 'WAKAF'
    });
    // `sku` dan `category` boleh dikosongkan: server memperlakukan string
    // kosong sebagai null, tetapi mengirim null eksplisit lebih jelas niatnya.
    payload.sku = (f.sku || '').trim() || null;
    payload.category = (f.category || '').trim() || null;
    payload.uom = (f.uom || '').trim() || 'pcs';
    const min = Number(f.minStock);
    payload.minStock = Number.isFinite(min) && min >= 0 ? Math.trunc(min) : 0;
    payload.isRestricted = Boolean(f.isRestricted);
    if (f.isActive !== undefined && f.isActive !== null) {
      payload.isActive = Boolean(f.isActive);
    }
    return payload;
  }

  /**
   * Periksa alasan selisih — salinan aturan `addLine`.
   *
   * Mengembalikan `{ ok: true }` atau `{ ok: false, code, message }`. `code`
   * dipakai tes dan pemanggil; `message` sudah dalam bahasa aktif.
   */
  function validateLineReason({ recordedQty, physicalQty, reason }) {
    const recorded = Number(recordedQty);
    const physical = Number(physicalQty);
    if (!Number.isInteger(physical) || physical < 0) {
      return { ok: false, code: 'INVALID_QUANTITY', message: tt('inventory.qtyInvalid') };
    }
    const difference = physical - (Number.isFinite(recorded) ? recorded : 0);
    if (difference === 0) {
      // Tanpa selisih, alasan tidak diperlukan dan server menyimpannya null.
      return { ok: true, difference, reason: null };
    }
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length < REASON_MIN_LENGTH) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        difference,
        message: tt('inventory.reasonRequired')
      };
    }
    return { ok: true, difference, reason: trimmed };
  }

  /* -------------------------------------------------------------- state */

  const state = {
    loaded: false,
    loading: false,
    unitId: null,
    organizationName: '',
    unitName: '',
    items: [],
    stocktakes: [],
    editingItemId: null,
    openStocktakeId: null,
    openStocktake: null,
    filters: { kind: '', search: '', lowStockOnly: false, includeInactive: false }
  };

  function resetState() {
    state.loaded = false;
    state.loading = false;
    state.items = [];
    state.stocktakes = [];
    state.editingItemId = null;
    state.openStocktakeId = null;
    state.openStocktake = null;
  }

  /* --------------------------------------------------------------- DOM */

  function el(id) {
    return typeof document === 'undefined' ? null : document.getElementById(id);
  }

  /* ------------------------------------------------------------ render */

  function renderItems() {
    const box = el('inventory-items');
    if (!box) return;

    if (state.loading) {
      box.innerHTML = `<p class="text-muted small inventory-empty">${esc(tt('inventory.loading'))}</p>`;
      return;
    }
    if (!state.items.length) {
      const filtered = state.filters.kind || state.filters.search
        || state.filters.lowStockOnly || state.filters.includeInactive;
      box.innerHTML = `<p class="text-muted small inventory-empty">${
        esc(tt(filtered ? 'inventory.itemsEmptyFiltered' : 'inventory.itemsEmpty'))
      }</p>`;
      return;
    }

    box.innerHTML = state.items.map((item) => {
      // Kontrak publik `/api/inventory/items` memakai camelCase (dikunci
      // `tests/integration/rute-inventaris.test.js`): `stockQty`, `minStock`,
      // `isActive`, `isRestricted`. Membaca nama snake_case membuat kartu
      // selalu menampilkan stok 0 dan tag "menipis" tak pernah muncul.
      const stock = Number(item.stockQty || 0);
      const min = Number(item.minStock || 0);
      const low = min > 0 && stock <= min;
      const inactive = item.isActive === 0 || item.isActive === false;
      return `
        <div class="member-item inventory-item${inactive ? ' is-inactive' : ''}">
          <div class="inventory-item-head">
            <span class="inventory-item-name">${esc(item.name)}</span>
            ${item.sku ? `<span class="inventory-item-sku">${esc(item.sku)}</span>` : ''}
          </div>
          <div class="inventory-item-meta">
            <span class="inventory-item-kind">${esc(kindLabel(item.kind))}</span>
            <span class="inventory-item-stock" dir="ltr">${esc(formatQty(stock))} ${esc(item.uom || '')}</span>
          </div>
          <div class="inventory-item-tags">
            ${low ? `<span class="inventory-tag is-low">${esc(tt('inventory.lowStockTag'))}</span>` : ''}
            ${inactive ? `<span class="inventory-tag">${esc(tt('inventory.inactiveTag'))}</span>` : ''}
            ${item.isRestricted ? `<span class="inventory-tag">${esc(tt('inventory.restrictedTag'))}</span>` : ''}
          </div>
          <div class="inventory-item-actions">
            <button type="button" class="btn btn-ghost btn-sm inventory-item-detail-btn"
              data-item="${escAttr(item.id)}">${esc(tt('inventory.detailTitle'))}</button>
            ${can(state.unitId, PERMISSIONS.manage) ? `
              <button type="button" class="btn btn-secondary btn-sm inventory-item-edit-btn"
                data-item="${escAttr(item.id)}">${esc(tt('inventory.edit'))}</button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.inventory-item-detail-btn').forEach((btn) => {
      btn.addEventListener('click', () => showItemDetail(btn.dataset.item));
    });
    box.querySelectorAll('.inventory-item-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => startEditItem(btn.dataset.item));
    });
  }

  function showItemDetail(itemId) {
    const box = el('inventory-detail');
    if (!box) return;
    const item = state.items.find((i) => i.id === itemId);
    if (!item) {
      box.classList.add('hidden');
      return;
    }
    const none = tt('inventory.detailNone');
    box.innerHTML = `
      <h4 class="members-subtitle">${esc(tt('inventory.detailTitle'))}</h4>
      <dl class="inventory-detail-list">
        <dt>${esc(tt('inventory.nameLabel'))}</dt><dd>${esc(item.name)}</dd>
        <dt>${esc(tt('inventory.detailSku'))}</dt><dd>${esc(item.sku || none)}</dd>
        <dt>${esc(tt('inventory.detailKind'))}</dt><dd>${esc(kindLabel(item.kind))}</dd>
        <dt>${esc(tt('inventory.detailCategory'))}</dt><dd>${esc(item.category || none)}</dd>
        <dt>${esc(tt('inventory.detailStock'))}</dt>
        <dd class="inventory-amount" dir="ltr">${esc(formatQty(item.stockQty))} ${esc(item.uom || '')}</dd>
        <dt>${esc(tt('inventory.detailMinStock'))}</dt>
        <dd class="inventory-amount" dir="ltr">${esc(formatQty(item.minStock))}</dd>
        <dt>${esc(tt('inventory.detailUnit'))}</dt><dd>${esc(item.unitName || none)}</dd>
      </dl>
    `;
    box.classList.remove('hidden');
  }

  function renderStocktakes() {
    const box = el('inventory-stocktakes');
    if (!box) return;
    if (!state.stocktakes.length) {
      box.innerHTML = `<p class="text-muted small inventory-empty">${esc(tt('inventory.stocktakeEmpty'))}</p>`;
      return;
    }
    box.innerHTML = state.stocktakes.map((st) => `
      <div class="member-item inventory-stocktake${st.id === state.openStocktakeId ? ' is-open' : ''}">
        <div class="inventory-stocktake-head">
          <span class="inventory-stocktake-no" dir="ltr">${esc(st.stocktakeNo)}</span>
          <span class="inventory-tx-status st-${escAttr(st.status)}">${esc(statusLabel(st.status))}</span>
        </div>
        <div class="inventory-stocktake-meta">
          <span>${esc(st.periodLabel || '')}</span>
          <span class="inventory-amount" dir="ltr">${esc(formatSigned(st.totalDifference))}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm inventory-stocktake-open-btn"
          data-stocktake="${escAttr(st.id)}">${esc(tt('inventory.stocktakeOpen'))}</button>
      </div>
    `).join('');

    box.querySelectorAll('.inventory-stocktake-open-btn').forEach((btn) => {
      btn.addEventListener('click', () => openStocktake(btn.dataset.stocktake));
    });
  }

  /**
   * Detail opname + formulir hitung fisik.
   *
   * Tombol «Selesaikan» ikut DIRENDER hanya bila pengguna memegang
   * `inventory:stocktake:approve`. Untuk BENDAHARA tombolnya tidak ada di DOM,
   * bukan sekadar tersembunyi: server memang menolak permintaan mereka, dan
   * tombol yang ada tetapi selalu gagal hanya menyesatkan.
   */
  function renderStocktakeDetail() {
    const box = el('inventory-stocktake-detail');
    if (!box) return;
    const st = state.openStocktake;
    if (!st) {
      box.innerHTML = '';
      box.classList.add('hidden');
      return;
    }

    const isDraft = st.status === 'DRAFT';
    const canCount = isDraft && can(state.unitId, PERMISSIONS.stocktake);
    const canApprove = isDraft && can(state.unitId, PERMISSIONS.approve) && st.lines.length > 0;

    const lines = st.lines.length
      ? st.lines.map((line) => `
        <tr class="inventory-line${Number(line.difference) !== 0 ? ' has-difference' : ''}">
          <td class="inventory-line-name" data-label="${escAttr(tt('inventory.nameLabel'))}">${esc(line.itemName)}</td>
          <td class="inventory-num" dir="ltr" data-label="${escAttr(tt('inventory.stocktakeRecorded'))}">${esc(formatQty(line.recordedQty))}</td>
          <td class="inventory-num" dir="ltr" data-label="${escAttr(tt('inventory.stocktakePhysical'))}">${esc(formatQty(line.physicalQty))}</td>
          <td class="inventory-num inventory-amount" dir="ltr" data-label="${escAttr(tt('inventory.stocktakeDifference'))}">${esc(formatSigned(line.difference))}</td>
          <td class="inventory-line-reason" data-label="${escAttr(tt('inventory.stocktakeReason'))}">${esc(line.reason || '')}</td>
        </tr>
      `).join('')
      : `<tr><td colspan="5" class="text-muted small">${esc(tt('inventory.stocktakeLinesEmpty'))}</td></tr>`;

    const itemOptions = state.items
      .filter((i) => i.isActive !== 0 && i.isActive !== false)
      .map((i) => `<option value="${escAttr(i.id)}">${esc(i.name)}${i.sku ? ' — ' + esc(i.sku) : ''}</option>`)
      .join('');

    box.innerHTML = `
      <div class="inventory-detail-head">
        <h4 class="members-subtitle">${esc(tt('inventory.stocktakeDetailTitle'))}</h4>
        <span class="inventory-tx-status st-${escAttr(st.status)}">${esc(statusLabel(st.status))}</span>
      </div>
      <p class="text-muted small inventory-stocktake-info">
        <span dir="ltr">${esc(st.stocktakeNo)}</span>
        ${st.periodLabel ? ' • ' + esc(st.periodLabel) : ''}
        ${st.notes ? ' • ' + esc(st.notes) : ''}
      </p>

      <table class="inventory-lines">
        <thead>
          <tr>
            <th scope="col">${esc(tt('inventory.nameLabel'))}</th>
            <th scope="col">${esc(tt('inventory.stocktakeRecorded'))}</th>
            <th scope="col">${esc(tt('inventory.stocktakePhysical'))}</th>
            <th scope="col">${esc(tt('inventory.stocktakeDifference'))}</th>
            <th scope="col">${esc(tt('inventory.stocktakeReason'))}</th>
          </tr>
        </thead>
        <tbody>${lines}</tbody>
      </table>

      ${canCount ? `
        <form id="inventory-line-form" class="form-group inventory-form inventory-line-form">
          <label for="inventory-line-item">${esc(tt('inventory.itemSelectLabel'))}</label>
          <select id="inventory-line-item" required>${itemOptions}</select>

          <label for="inventory-line-qty">${esc(tt('inventory.qtyLabel'))}</label>
          <input type="number" id="inventory-line-qty" min="0" step="1" inputmode="numeric" value="0" required>

          <label for="inventory-line-reason">${esc(tt('inventory.reasonLabel'))}</label>
          <input type="text" id="inventory-line-reason" maxlength="200" autocomplete="off">
          <p class="text-muted small">${esc(tt('inventory.reasonRequired'))}</p>

          <div class="panel-actions">
            <button type="submit" class="btn btn-primary btn-sm">${esc(tt('inventory.recordCount'))}</button>
          </div>
        </form>
      ` : ''}

      ${canApprove ? `
        <div class="panel-actions inventory-complete-actions">
          <button type="button" id="btn-inventory-complete" class="btn btn-primary btn-sm"
            data-stocktake="${escAttr(st.id)}">${esc(tt('inventory.stocktakeComplete'))}</button>
        </div>
      ` : ''}
    `;
    box.classList.remove('hidden');

    const form = el('inventory-line-form');
    if (form) form.addEventListener('submit', submitLine);
    const btnComplete = el('btn-inventory-complete');
    if (btnComplete) btnComplete.addEventListener('click', () => completeStocktake(btnComplete.dataset.stocktake));
  }

  /* -------------------------------------------------------------- aksi */

  async function loadItems() {
    state.loading = true;
    renderItems();
    try {
      const data = await deps.apiRequest(endpoints.listItems({
        unitId: state.unitId,
        kind: state.filters.kind,
        search: state.filters.search,
        lowStockOnly: state.filters.lowStockOnly,
        includeInactive: state.filters.includeInactive
      }));
      state.items = (data && data.items) || [];
    } catch (err) {
      state.items = [];
      deps.setPanelStatus(el('inventory-status'), tt('inventory.loadFailed', { error: err.message }), 'error');
    } finally {
      state.loading = false;
      renderItems();
    }
  }

  async function loadStocktakes() {
    try {
      const data = await deps.apiRequest(endpoints.listStocktakes({ unitId: state.unitId }));
      state.stocktakes = (data && data.stocktakes) || [];
    } catch (err) {
      state.stocktakes = [];
      deps.setPanelStatus(el('inventory-status'), tt('inventory.stocktakeLoadFailed', { error: err.message }), 'error');
    }
    renderStocktakes();
  }

  async function openStocktake(stocktakeId) {
    try {
      state.openStocktake = await deps.apiRequest(endpoints.getStocktake(stocktakeId));
      state.openStocktakeId = stocktakeId;
    } catch (err) {
      deps.setPanelStatus(el('inventory-status'), tt('inventory.stocktakeLoadFailed', { error: err.message }), 'error');
      return;
    }
    renderStocktakes();
    renderStocktakeDetail();
    const box = el('inventory-stocktake-detail');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /** Simpan hitung fisik. Alasan diperiksa di sini SEBELUM menyentuh jaringan. */
  async function submitLine(event) {
    if (event) event.preventDefault();
    const st = state.openStocktake;
    if (!st) return;
    const itemSel = el('inventory-line-item');
    const qtyInput = el('inventory-line-qty');
    const reasonInput = el('inventory-line-reason');
    if (!itemSel || !qtyInput) return;

    const itemId = itemSel.value;
    const item = state.items.find((i) => i.id === itemId);
    const physical = Number(qtyInput.value);
    // Angka "tercatat" untuk barang ini diambil dari daftar barang, hanya untuk
    // memberi tahu pengguna lebih awal bahwa alasan akan diminta. Server tetap
    // menghitungnya sendiri dari database — angka klien tidak pernah dikirim.
    const recorded = item ? Number(item.stockQty || 0) : 0;

    const check = validateLineReason({ recordedQty: recorded, physicalQty: physical, reason: reasonInput ? reasonInput.value : '' });
    if (!check.ok) {
      deps.setPanelStatus(el('inventory-status'), check.message, 'error');
      if (qtyInput.reportValidity) qtyInput.reportValidity();
      return;
    }

    try {
      const updated = await deps.apiRequest(
        endpoints.addLine(st.id),
        'POST',
        withUnit(state.unitId, {
          itemId,
          physicalQty: physical,
          reason: check.reason
        })
      );
      state.openStocktake = updated;
      reasonInput.value = '';
      qtyInput.value = '0';
      deps.setPanelStatus(el('inventory-status'), tt('inventory.lineSaved'), 'success');
      renderStocktakeDetail();
      await loadStocktakes();
    } catch (err) {
      deps.setPanelStatus(el('inventory-status'), tt('inventory.lineFailed', { error: err.message }), 'error');
    }
  }

  async function completeStocktake(stocktakeId) {
    if (!stocktakeId) return;
    if (typeof confirm === 'function' && !confirm(tt('inventory.stocktakeCompleteConfirm'))) return;
    try {
      const updated = await deps.apiRequest(
        endpoints.completeStocktake(stocktakeId),
        'POST',
        withUnit(state.unitId, {})
      );
      state.openStocktake = updated;
      deps.setPanelStatus(el('inventory-status'), tt('inventory.stocktakeCompleted'), 'success');
      renderStocktakeDetail();
      await Promise.all([loadStocktakes(), loadItems()]);
    } catch (err) {
      deps.setPanelStatus(el('inventory-status'), tt('inventory.actionFailed', { error: err.message }), 'error');
    }
  }

  /** Isi formulir dari barang yang mau diubah; `editingItemId` jadi penanda. */
  function startEditItem(itemId) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item) return;
    state.editingItemId = itemId;
    const box = el('inventory-manage-box');
    if (box) box.classList.remove('hidden');
    const set = (id, value) => { const node = el(id); if (node) node.value = value; };
    set('inventory-item-name', item.name || '');
    set('inventory-item-sku', item.sku || '');
    set('inventory-item-category', item.category || '');
    set('inventory-item-kind', item.kind || 'WAKAF');
    set('inventory-item-uom', item.uom || 'pcs');
    set('inventory-item-min-stock', String(item.minStock || 0));
    const restricted = el('inventory-item-restricted');
    if (restricted) restricted.checked = Boolean(item.isRestricted);
    const activeRow = el('inventory-item-active-row');
    if (activeRow) activeRow.classList.remove('hidden');
    const active = el('inventory-item-active');
    if (active) active.checked = item.isActive !== 0 && item.isActive !== false;
    const title = el('inventory-form-title');
    if (title) title.textContent = tt('inventory.formTitleEdit');
    const submit = el('inventory-item-form');
    const btn = submit ? submit.querySelector('button[type="submit"]') : null;
    if (btn) btn.textContent = tt('inventory.updateItem');
    const cancel = el('btn-inventory-item-cancel');
    if (cancel) cancel.classList.remove('hidden');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function resetItemForm() {
    state.editingItemId = null;
    const form = el('inventory-item-form');
    if (form) form.reset();
    const uom = el('inventory-item-uom');
    if (uom) uom.value = 'pcs';
    const min = el('inventory-item-min-stock');
    if (min) min.value = '0';
    const activeRow = el('inventory-item-active-row');
    if (activeRow) activeRow.classList.add('hidden');
    const title = el('inventory-form-title');
    if (title) title.textContent = tt('inventory.formTitle');
    const btn = form ? form.querySelector('button[type="submit"]') : null;
    if (btn) btn.textContent = tt('inventory.saveItem');
    const cancel = el('btn-inventory-item-cancel');
    if (cancel) cancel.classList.add('hidden');
  }

  async function submitItem(event) {
    if (event) event.preventDefault();
    const payload = buildItemPayload(state.unitId, {
      name: el('inventory-item-name')?.value,
      sku: el('inventory-item-sku')?.value,
      category: el('inventory-item-category')?.value,
      kind: el('inventory-item-kind')?.value,
      uom: el('inventory-item-uom')?.value,
      minStock: el('inventory-item-min-stock')?.value,
      isRestricted: el('inventory-item-restricted')?.checked,
      isActive: state.editingItemId ? el('inventory-item-active')?.checked : undefined
    });

    const editing = state.editingItemId;
    try {
      if (editing) {
        await deps.apiRequest(endpoints.updateItem(editing), 'PUT', payload);
      } else {
        await deps.apiRequest(endpoints.createItem(), 'POST', payload);
      }
      deps.setPanelStatus(el('inventory-status'), tt('inventory.itemSaved'), 'success');
      resetItemForm();
      await loadItems();
    } catch (err) {
      deps.setPanelStatus(el('inventory-status'), tt('inventory.itemSaveFailed', { error: err.message }), 'error');
    }
  }

  async function submitStocktake(event) {
    if (event) event.preventDefault();
    try {
      const created = await deps.apiRequest(
        endpoints.createStocktake(),
        'POST',
        withUnit(state.unitId, {
          periodLabel: el('inventory-stocktake-period')?.value || null,
          notes: el('inventory-stocktake-notes')?.value || null
        })
      );
      const form = el('inventory-stocktake-form');
      if (form) form.reset();
      deps.setPanelStatus(el('inventory-status'), tt('inventory.stocktakeCreated'), 'success');
      await loadStocktakes();
      if (created && created.id) await openStocktake(created.id);
    } catch (err) {
      deps.setPanelStatus(el('inventory-status'), tt('inventory.stocktakeCreateFailed', { error: err.message }), 'error');
    }
  }

  /* ------------------------------------------------------------ sambung */

  /** Pasang semua listener panel. Dipanggil sekali saat aplikasi siap. */
  function wire() {
    const btnClose = el('btn-inventory-close');
    if (btnClose) {
      btnClose.addEventListener('click', () => {
        const panel = el('inventory-panel');
        if (panel) panel.classList.add('hidden');
      });
    }

    const refresh = el('btn-inventory-refresh');
    if (refresh) refresh.addEventListener('click', () => { void reload(); });

    const filter = el('inventory-filter');
    if (filter) {
      filter.addEventListener('submit', (event) => {
        event.preventDefault();
        state.filters.kind = el('inventory-filter-kind')?.value || '';
        state.filters.search = el('inventory-search')?.value || '';
        state.filters.lowStockOnly = Boolean(el('inventory-low-stock')?.checked);
        state.filters.includeInactive = Boolean(el('inventory-include-inactive')?.checked);
        void loadItems();
      });
    }

    const itemForm = el('inventory-item-form');
    if (itemForm) itemForm.addEventListener('submit', submitItem);

    const cancelItem = el('btn-inventory-item-cancel');
    if (cancelItem) cancelItem.addEventListener('click', resetItemForm);

    const stocktakeForm = el('inventory-stocktake-form');
    if (stocktakeForm) stocktakeForm.addEventListener('submit', submitStocktake);
  }

  /** Muat ulang seluruh panel untuk unit aktif. */
  async function reload() {
    await Promise.all([loadItems(), loadStocktakes()]);
    if (state.openStocktakeId) await openStocktake(state.openStocktakeId);
  }

  /**
   * Buka panel untuk satu unit.
   *
   * Kotak formulir barang dan formulir opname hanya dimunculkan bila izinnya
   * ada; ini juga yang membuat BENDAHARA (punya `manage` + `stocktake`) tetap
   * bisa menambah barang dan menghitung, sementara ANGGOTA hanya melihat.
   */
  async function open(unitId, unitInfo) {
    const panel = el('inventory-panel');
    if (!panel) return;
    window.closeUnitPanels('inventory-panel');
    resetState();
    state.unitId = unitId;

    const info = unitInfo || (deps.getUnits() || []).find((u) => u.unit_id === unitId) || {};
    state.unitName = info.unit_name || '';
    state.organizationName = info.organization_name || '';

    panel.classList.remove('hidden');
    const title = el('inventory-title');
    if (title) {
      title.textContent = state.unitName
        ? tt('inventory.titleNamed', { unit: state.unitName })
        : tt('inventory.title');
    }
    deps.setPanelStatus(el('inventory-status'), '');

    const manageBox = el('inventory-manage-box');
    if (manageBox) {
      manageBox.classList.toggle('hidden', !can(unitId, PERMISSIONS.manage));
      if (!manageBox.classList.contains('hidden')) resetItemForm();
    }
    const stocktakeBox = el('inventory-stocktake-box');
    if (stocktakeBox) stocktakeBox.classList.toggle('hidden', !can(unitId, PERMISSIONS.stocktake));

    const detail = el('inventory-detail');
    if (detail) detail.classList.add('hidden');
    const stDetail = el('inventory-stocktake-detail');
    if (stDetail) { stDetail.innerHTML = ''; stDetail.classList.add('hidden'); }

    state.loading = true;
    renderItems();
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    await reload();
    state.loaded = true;
  }

  /** Keluar akun / ganti konteks: panel ditutup dan isinya dibuang. */
  function close() {
    const panel = el('inventory-panel');
    if (panel) panel.classList.add('hidden');
    resetState();
  }

  const AmanahInventory = {
    init,
    wire,
    open,
    close,
    reload,
    permissions: PERMISSIONS,
    __internals: {
      PERMISSIONS,
      REASON_MIN_LENGTH,
      KINDS,
      endpoints,
      buildListQuery,
      buildItemPayload,
      withUnit,
      validateLineReason,
      formatQty,
      formatSigned,
      kindLabel,
      statusLabel,
      state,
      resetState,
      renderItems,
      renderStocktakes,
      renderStocktakeDetail,
      openStocktake,
      submitLine,
      completeStocktake,
      startEditItem,
      resetItemForm
    }
  };

  global.AmanahInventory = AmanahInventory;

  // Juga diekspor untuk tes vm: modul ini skrip klasik, jadi tidak ada
  // `export`. Tes memuat berkas dengan `vm.runInContext` dan membaca global.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AmanahInventory;
  }
})(typeof window !== 'undefined' ? window : globalThis);
