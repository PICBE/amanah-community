/**
 * i18n terpusat untuk Amanah Community.
 *
 * Prinsip:
 *  - Kamus memakai KEY stabil (bukan pencocokan teks DOM), supaya mengubah
 *    kalimat Indonesia tidak mematahkan terjemahan lain.
 *  - Tidak ada dependency: hanya objek biasa + Intl bawaan peramban.
 *  - Nilai kanonis (kode role, permission, institution_type, status, ID,
 *    nama endpoint) TIDAK pernah diterjemahkan; hanya label tampilannya.
 *  - Pilihan bahasa disimpan di localStorage. Bila penyimpanan gagal
 *    (mode privat, kuota penuh), aplikasi tetap jalan dengan default `id`.
 *  - Modul ini murni tampilan: tidak menyentuh token, sesi, permission,
 *    perhitungan usia, filter penerima, atau isi backup.
 *
 * Dipakai sebagai skrip klasik (bukan ESM) karena shell PWA sengaja tanpa
 * build step dan CSP ketat; berkas ini mengisi `window.AmanahI18n`.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'amanah_lang';

  /** Bahasa yang didukung + metadata tampilan. */
  var LANGUAGES = [
    { code: 'id', name: 'Bahasa Indonesia', dir: 'ltr' },
    { code: 'en', name: 'English', dir: 'ltr' },
    { code: 'ar', name: 'العربية', dir: 'rtl' },
    { code: 'zh-Hans', name: '简体中文', dir: 'ltr' }
  ];

  var SUPPORTED = LANGUAGES.map(function (l) { return l.code; });
  var DEFAULT_LANG = 'id';

  /** Dokumen kamus yang terdaftar. Diisi oleh berkas public/src/locales/*.js. */
  var dictionaries = {};

  var state = {
    lang: DEFAULT_LANG,
    dir: 'ltr',
    dict: {},
    fallback: {}
  };

  /* ------------------------------------------------------------ utilitas */

  /**
   * Normalisasi kode bahasa: "en-US" -> "en", "zh-CN"/"zh-TW"/"zh" -> "zh-Hans".
   * Mengembalikan null bila tidak ada padanan yang didukung.
   */
  function normalize(raw) {
    if (!raw || typeof raw !== 'string') return null;
    var value = raw.trim();
    if (!value) return null;
    var lower = value.toLowerCase();
    // Mandarin sederhana vs tradisional: platform ini hanya menyediakan Hans.
    if (lower === 'zh' || lower.indexOf('zh-hans') === 0 || lower.indexOf('zh-cn') === 0 ||
        lower.indexOf('zh-sg') === 0 || lower.indexOf('zh-my') === 0) {
      return 'zh-Hans';
    }
    if (lower.indexOf('zh') === 0) return null; // zh-Hant / zh-TW sengaja tidak dipetakan
    var base = lower.split(/[-_]/)[0];
    for (var i = 0; i < SUPPORTED.length; i++) {
      if (SUPPORTED[i].toLowerCase() === base) return SUPPORTED[i];
    }
    return null;
  }

  function safeGetStored() {
    try {
      return normalize(global.localStorage.getItem(STORAGE_KEY));
    } catch (err) {
      // localStorage bisa dilempar (Safari mode privat, iframe, kuota).
      return null;
    }
  }

  function safeSetStored(lang) {
    try {
      global.localStorage.setItem(STORAGE_KEY, lang);
      return true;
    } catch (err) {
      return false;
    }
  }

  /**
   * Tebak dari peramban. TIDAK dipakai pada init() standar (lihat catatan di
   * init): bahasa awal aplikasi adalah Bahasa Indonesia. Fungsi ini tetap
   * disediakan bila pemilik proyek ingin mengaktifkannya lewat
   * init({ detectBrowser: true }).
   */
  function detectFromNavigator() {
    try {
      var list = global.navigator && (global.navigator.languages || [global.navigator.language]);
      if (!list) return null;
      for (var i = 0; i < list.length; i++) {
        var hit = normalize(list[i]);
        if (hit) return hit;
      }
    } catch (err) {
      /* abaikan */
    }
    return null;
  }

  function interpolate(text, params) {
    if (!params) return text;
    return text.replace(/\{\{(\w+)\}\}/g, function (match, key) {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        var value = params[key];
        return value === null || value === undefined ? '' : String(value);
      }
      return match;
    });
  }

  /**
   * Terjemahkan key. Selalu mengembalikan string yang terbaca:
   *   1) kamus bahasa aktif -> 2) kamus Indonesia -> 3) key mentah.
   * Tidak pernah menghasilkan `undefined` atau `null`.
   */
  function t(key, params) {
    if (!key) return '';
    var raw = state.dict[key];
    if (raw === undefined || raw === '') raw = state.fallback[key];
    if (raw === undefined || raw === '') {
      // Fallback pamungkas: key apa adanya, tetap terbaca (bukan "undefined").
      return String(key);
    }
    if (typeof raw === 'function') return raw(params || {});
    return interpolate(raw, params);
  }

  /* ------------------------------------------------------------- format */

  function localeTag() {
    return state.lang;
  }

  /**
   * Format tanggal+jam lokal. Zona waktu TIDAK diubah: tetap zona perangkat.
   */
  function formatDate(iso, options) {
    if (!iso) return '';
    var date = iso instanceof Date ? iso : new Date(iso);
    if (isNaN(date.getTime())) return String(iso);
    var opts = options || {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    };
    try {
      return new Intl.DateTimeFormat(localeTag(), opts).format(date);
    } catch (err) {
      return date.toLocaleString();
    }
  }

  function formatNumber(value) {
    if (value === null || value === undefined || value === '') return '';
    var num = typeof value === 'number' ? value : Number(value);
    if (!isFinite(num)) return String(value);
    try {
      return new Intl.NumberFormat(localeTag()).format(num);
    } catch (err) {
      return String(num);
    }
  }

  /**
   * Jam:menit:detik untuk hitung mundur. Sengaja memakai dua digit tetap dan
   * angka Latin agar tidak bercampur bidi (RTL) dengan label di sebelahnya.
   */
  function formatCountdown(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    var mins = Math.floor(total / 60);
    var secs = total % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  /**
   * Label satuan usia dengan plural yang benar (en: year/years).
   * Angka tetap angka; hanya kata satuannya yang berubah.
   */
  function ageLabel(age) {
    try {
      return new Intl.NumberFormat(localeTag(), { style: 'unit', unit: 'year', unitDisplay: 'long' })
        .format(Number(age));
    } catch (err) {
      return formatNumber(age) + ' ' + t('unit.year');
    }
  }

  /** Label satuan menit untuk hitung mundur (singular/plural sesuai bahasa). */
  function minutesLabel(value) {
    try {
      return new Intl.NumberFormat(localeTag(), { style: 'unit', unit: 'minute', unitDisplay: 'long' })
        .format(Number(value));
    } catch (err) {
      return formatNumber(value) + ' ' + t('unit.minute');
    }
  }

  /** Label satuan detik untuk hitung mundur. */
  function secondsLabel(value) {
    try {
      return new Intl.NumberFormat(localeTag(), { style: 'unit', unit: 'second', unitDisplay: 'long' })
        .format(Number(value));
    } catch (err) {
      return formatNumber(value) + ' ' + t('unit.second');
    }
  }

  /** Arah dokumen untuk bahasa aktif: 'rtl' atau 'ltr'. */
  function dir() {
    return state.dir;
  }

  /* ------------------------------------------------------------ penerapan */

  function dictionaryFor(lang) {
    return dictionaries[lang] || {};
  }

  /**
   * Terapkan bahasa ke dokumen:
   *  - <html lang> dan <html dir>
   *  - semua node [data-i18n] (textContent)
   *  - [data-i18n-placeholder] (placeholder)
   *  - [data-i18n-title] (title + aria-label bila tombol tanpa teks)
   *  - [data-i18n-aria] (aria-label)
   *  - [data-i18n-value] (untuk <option value=""> teks "semua")
   * Tidak menyentuh nilai <input>/<textarea> yang sedang diisi, tidak
   * memuat ulang halaman, dan tidak memanggil API apa pun.
   */
  function apply(root) {
    var scope = root || global.document;
    if (!scope || !scope.querySelectorAll) return;

    var html = global.document.documentElement;
    if (html) {
      html.setAttribute('lang', state.lang);
      html.setAttribute('dir', state.dir);
    }

    scope.querySelectorAll('[data-i18n]').forEach(function (el) {
      var value = t(el.getAttribute('data-i18n'));
      if (value) el.textContent = value;
    });
    scope.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    scope.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    scope.querySelectorAll('[data-i18n-title]').forEach(function (el) {
      var value = t(el.getAttribute('data-i18n-title'));
      el.setAttribute('title', value);
    });
    if (global.document.title !== undefined) {
      global.document.title = t('app.title');
    }
  }

  /**
   * Ganti bahasa. Mengembalikan true bila benar-benar berubah.
   * `options.persist === false` dipakai saat memuat pilihan awal supaya tidak
   * menulis ulang localStorage hanya karena deteksi peramban.
   */
  function setLanguage(lang, options) {
    var code = normalize(lang) || DEFAULT_LANG;
    var previous = state.lang;
    var meta = null;
    for (var i = 0; i < LANGUAGES.length; i++) {
      if (LANGUAGES[i].code === code) meta = LANGUAGES[i];
    }
    state.lang = code;
    state.dir = meta ? meta.dir : 'ltr';
    state.dict = dictionaryFor(code);
    state.fallback = dictionaryFor(DEFAULT_LANG);
    if (!options || options.persist !== false) safeSetStored(code);
    apply();
    return previous !== code;
  }

  /** Daftarkan dokumen kamus (dipakai berkas locale). */
  function register(lang, dict) {
    var code = normalize(lang);
    if (!code || !dict) return false;
    dictionaries[code] = dict;
    if (code === state.lang) state.dict = dict;
    if (code === DEFAULT_LANG) state.fallback = dict;
    return true;
  }

  function getLanguage() {
    return state.lang;
  }

  function has(key) {
    return Boolean((state.dict && state.dict[key] !== undefined) ||
      (state.fallback && state.fallback[key] !== undefined));
  }

  /**
   * Inisialisasi: urutan prioritas pilihan pengguna -> bahasa peramban -> id.
   * Aman dipanggil walau localStorage mati.
   */
  function init(options) {
    // Keputusan produk: bahasa awal SELALU Indonesia, bukan bahasa peramban.
    // Mayoritas pengguna awal adalah pengurus masjid/mushola di Indonesia;
    // tampil dalam bahasa asing di kunjungan pertama membingungkan dan pernah
    // membuat uji E2E gagal di mesin berbahasa lain.
    // Urutan: pilihan tersimpan pengguna -> (opsional) peramban -> `id`.
    var stored = safeGetStored();
    var initial = stored || ((options && options.detectBrowser) ? detectFromNavigator() : null) || DEFAULT_LANG;
    setLanguage(initial, { persist: false });
    return state.lang;
  }

  global.AmanahI18n = {
    LANGUAGES: LANGUAGES,
    SUPPORTED: SUPPORTED,
    DEFAULT_LANG: DEFAULT_LANG,
    STORAGE_KEY: STORAGE_KEY,
    register: register,
    init: init,
    t: t,
    has: has,
    apply: apply,
    setLanguage: setLanguage,
    getLanguage: getLanguage,
    normalize: normalize,
    dir: dir,
    formatDate: formatDate,
    formatNumber: formatNumber,
    formatCountdown: formatCountdown,
    ageLabel: ageLabel,
    minutesLabel: minutesLabel,
    secondsLabel: secondsLabel
  };

  // Di Node (tes unit) tidak ada `window`; ekspor lewat module bila tersedia.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.AmanahI18n;
  }
})(typeof window !== 'undefined' ? window : globalThis);
