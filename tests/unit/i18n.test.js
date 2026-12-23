import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

/**
 * Uji unit i18n (public/src/i18n.js + public/src/locales/*.js).
 *
 * Yang dijaga di sini adalah kontrak tampilan, bukan logika bisnis:
 *  - setiap key yang dipakai index.html / app.js ada di KEEMPAT kamus;
 *  - placeholder {{...}} sama antarbahasa (supaya tidak ada yang hilang diam-diam);
 *  - t() tidak pernah mengembalikan undefined dan selalu jatuh ke kamus `id`;
 *  - arah dokumen benar (ar = rtl, sisanya ltr);
 *  - pilihan bahasa tetap aman saat localStorage mati (mode privat).
 *
 * Kamus dijalankan di dalam vm dengan `window` tiruan supaya berkas locale
 * (IIFE skrip klasik) bisa dimuat apa adanya tanpa build step.
 */

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LANGS = ['id', 'en', 'ar', 'zh-Hans'];

function readPublic(...parts) {
  return fs.readFileSync(path.join(ROOT, 'public', ...parts), 'utf8');
}

/** Buat konteks baru dengan window tiruan, lalu muat i18n + semua locale. */
function loadI18n(options = {}) {
  const store = new Map(Object.entries(options.stored || {}));
  const storageCalls = { get: 0, set: 0 };

  const html = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const document = {
    title: '',
    documentElement: html,
    querySelectorAll() { return []; }
  };

  const sandbox = {
    console,
    document,
    navigator: { languages: options.navigator || [] },
    localStorage: {
      getItem(key) {
        storageCalls.get += 1;
        if (options.storageThrows) throw new Error('localStorage mati');
        return store.has(key) ? store.get(key) : null;
      },
      setItem(key, value) {
        storageCalls.set += 1;
        if (options.storageThrows) throw new Error('localStorage penuh');
        store.set(key, String(value));
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(readPublic('src', 'i18n.js'), context, { filename: 'i18n.js' });
  for (const lang of LANGS) {
    vm.runInContext(readPublic('src', 'locales', lang + '.js'), context, {
      filename: 'locales/' + lang + '.js'
    });
  }
  return { i18n: sandbox.AmanahI18n, document, storageCalls, store };
}

/** Key yang benar-benar dipakai markup dan kode aplikasi. */
function usedKeys() {
  const html = readPublic('index.html');
  const app = readPublic('src', 'app.js');
  const keys = new Set();
  let m;
  const attrRe = /data-i18n(?:-placeholder|-aria|-title|-value)?="([A-Za-z0-9._]+)"/g;
  while ((m = attrRe.exec(html))) keys.add(m[1]);
  const callRe = /\bt\('([A-Za-z0-9._]+)'/g;
  while ((m = callRe.exec(app))) keys.add(m[1]);
  return keys;
}

const varsOf = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1]).sort().join(',');

describe('i18n Amanah Community', () => {
  it('mendaftarkan keempat kamus dan bisa dipakai', () => {
    const { i18n } = loadI18n();
    assert.deepEqual([...i18n.SUPPORTED], LANGS);
    for (const lang of LANGS) {
      i18n.setLanguage(lang);
      assert.equal(i18n.getLanguage(), lang);
      // Nama merek boleh ditulis ulang aksara asalnya (ar), asal tidak kosong.
      assert.ok(i18n.t('app.brand').trim().length > 0, lang + ' punya app.brand');
      assert.notEqual(i18n.t('auth.loginButton'), 'auth.loginButton', lang + ' punya kamus');
    }
  });

  it('punya semua key yang dipakai aplikasi di setiap bahasa', () => {
    const { i18n } = loadI18n();
    const keys = usedKeys();
    assert.ok(keys.size > 100, 'jumlah key wajar (' + keys.size + ')');
    const missing = [];
    for (const lang of LANGS) {
      i18n.setLanguage(lang);
      for (const key of keys) {
        if (!i18n.has(key)) missing.push(lang + ':' + key);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('memakai placeholder {{var}} yang sama di semua bahasa', () => {
    const { i18n } = loadI18n();
    const problems = [];
    for (const key of usedKeys()) {
      i18n.setLanguage('id');
      const base = varsOf(i18n.t(key));
      for (const lang of LANGS.slice(1)) {
        i18n.setLanguage(lang);
        const other = varsOf(i18n.t(key));
        if (other !== base) problems.push(lang + ':' + key + ' [' + other + '] != [' + base + ']');
      }
    }
    assert.deepEqual(problems, []);
  });

  it('menawarkan seluruh jenis lembaga yang diizinkan skema di formulir unit', () => {
    // Sumber kebenaran daftar kode ada di tiga tempat yang tidak boleh berbeda:
    //  1. CHECK (institution_type IN (...)) di migrations/0001_sprint1_foundation.sql
    //     → kalau sebuah <option> tidak ada di sana, server menolak dengan 500
    //       (pelanggaran CHECK), bukan 400 yang jujur;
    //  2. <select id="unit-type"> di public/index.html;
    //  3. kamus `institution.<KODE>` di keempat bahasa.
    const sql = fs.readFileSync(
      path.join(ROOT, 'migrations', '0001_sprint1_foundation.sql'),
      'utf8'
    );
    const cek = sql.match(/CHECK \(institution_type IN \(([\s\S]*?)\)\)/);
    assert.ok(cek, 'CHECK institution_type ditemukan di migrasi 0001');
    const diSkema = new Set([...cek[1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]));

    const html = readPublic('index.html');
    const pilihan = html.match(/<select id="unit-type"[\s\S]*?<\/select>/);
    assert.ok(pilihan, '<select id="unit-type"> ada');
    const diFormulir = [...pilihan[0].matchAll(/<option value="([A-Z_]+)"/g)].map((m) => m[1]);

    const tidakBerskema = diFormulir.filter((kode) => !diSkema.has(kode));
    assert.deepEqual(tidakBerskema, [], 'setiap opsi formulir ada di CHECK skema');

    const { i18n } = loadI18n();
    const tanpaLabel = [];
    for (const lang of LANGS) {
      i18n.setLanguage(lang);
      for (const kode of diFormulir) {
        if (!i18n.has('institution.' + kode)) tanpaLabel.push(lang + ':institution.' + kode);
      }
    }
    assert.deepEqual(tanpaLabel, [], 'setiap opsi formulir punya label di keempat bahasa');
  });

  it('mengisi parameter dan tidak pernah menulis "undefined"', () => {
    const { i18n } = loadI18n();
    i18n.setLanguage('id');
    const msg = i18n.t('msg.inviteCreated', { email: 'a@b.c', date: '1 Mar 2026' });
    assert.ok(msg.includes('a@b.c') && msg.includes('1 Mar 2026'));

    const failed = i18n.t('msg.failed', { error: 'jaringan putus' });
    assert.ok(failed.includes('jaringan putus'));

    // Parameter yang tidak diberikan: placeholder dibiarkan apa adanya.
    const partial = i18n.t('msg.failed', {});
    assert.ok(partial.includes('{{error}}'));
    assert.ok(!partial.includes('undefined'));
  });

  it('jatuh ke kunci mentah untuk key tak dikenal, tanpa undefined', () => {
    const { i18n } = loadI18n();
    i18n.setLanguage('ar');
    assert.equal(i18n.t('tidak.ada.key'), 'tidak.ada.key');
    assert.equal(i18n.t(''), '');
    assert.equal(i18n.t(null), '');
    assert.equal(i18n.t(undefined), '');
  });

  it('menyetel arah dokumen: rtl hanya untuk arab', () => {
    const { i18n, document } = loadI18n();
    const expected = { id: 'ltr', en: 'ltr', ar: 'rtl', 'zh-Hans': 'ltr' };
    for (const lang of LANGS) {
      i18n.setLanguage(lang);
      assert.equal(i18n.dir(), expected[lang], lang);
      assert.equal(document.documentElement.attrs.lang, lang);
      assert.equal(document.documentElement.attrs.dir, expected[lang]);
    }
  });

  it('menormalkan kode bahasa (zh-CN -> zh-Hans, zh-TW ditolak)', () => {
    const { i18n } = loadI18n();
    assert.equal(i18n.normalize('en-US'), 'en');
    assert.equal(i18n.normalize('ID'), 'id');
    assert.equal(i18n.normalize('ar-SA'), 'ar');
    assert.equal(i18n.normalize('zh'), 'zh-Hans');
    assert.equal(i18n.normalize('zh-CN'), 'zh-Hans');
    assert.equal(i18n.normalize('zh-TW'), null);
    assert.equal(i18n.normalize('de'), null);
    assert.equal(i18n.normalize(''), null);
    assert.equal(i18n.normalize(null), null);

    // Kode tak dikenal tidak merusak: setLanguage jatuh ke default `id`.
    i18n.setLanguage('de');
    assert.equal(i18n.getLanguage(), 'id');
  });

  it('memakai pilihan tersimpan dan tidak menulis ulang saat init', () => {
    const { i18n, storageCalls } = loadI18n({ stored: { amanah_lang: 'ar' } });
    assert.equal(i18n.init(), 'ar');
    assert.equal(storageCalls.set, 0, 'deteksi awal tidak menyimpan');
    i18n.setLanguage('en');
    assert.equal(storageCalls.set, 1, 'pilihan pengguna disimpan');
  });

  it('memakai Bahasa Indonesia sebagai bahasa awal, bukan bahasa peramban', () => {
    // Keputusan produk: tanpa pilihan tersimpan, UI selalu Indonesia.
    assert.equal(loadI18n({ navigator: ['en-GB'] }).i18n.init(), 'id');
    assert.equal(loadI18n({ navigator: ['fr-FR', 'zh-CN'] }).i18n.init(), 'id');
    assert.equal(loadI18n({ navigator: ['ar-SA'] }).i18n.init(), 'id');
    assert.equal(loadI18n({ navigator: [] }).i18n.init(), 'id');

    // Pilihan eksplisit pengguna selalu menang atas bahasa peramban.
    assert.equal(loadI18n({ stored: { amanah_lang: 'en' }, navigator: ['ar-SA'] }).i18n.init(), 'en');
    assert.equal(loadI18n({ stored: { amanah_lang: 'zh-Hans' }, navigator: ['id-ID'] }).i18n.init(), 'zh-Hans');

    // Deteksi peramban hanya jika pemanggil memintanya secara eksplisit.
    assert.equal(loadI18n({ navigator: ['en-GB'] }).i18n.init({ detectBrowser: true }), 'en');
  });

  it('menyimpan pilihan bahasa dan mempertahankannya setelah muat ulang', () => {
    const first = loadI18n({ navigator: ['id-ID'] });
    assert.equal(first.i18n.init(), 'id');
    first.i18n.setLanguage('ar');
    assert.equal(first.store.get('amanah_lang'), 'ar');

    // Simulasi reload: localStorage yang sama dibaca oleh konteks baru.
    const reloaded = loadI18n({ stored: { amanah_lang: 'ar' }, navigator: ['id-ID'] });
    assert.equal(reloaded.i18n.init(), 'ar');
    assert.equal(reloaded.i18n.dir(), 'rtl');
    assert.equal(reloaded.document.documentElement.attrs.lang, 'ar');
  });

  it('setLanguage tidak menyentuh sesi, penyimpanan lain, atau DOM isian', () => {
    const { i18n, store } = loadI18n({ stored: { amanah_lang: 'id', amanah_token: 'tetap' } });
    const before = [...store.keys()].sort();
    i18n.init();
    i18n.setLanguage('zh-Hans');
    i18n.setLanguage('id');
    const after = [...store.keys()].sort();
    // Hanya satu kunci bahasa; tidak ada kunci sesi/izin yang ditulis ulang.
    assert.deepEqual(after, before);
    assert.equal(store.get('amanah_token'), 'tetap');
    assert.equal(store.get('amanah_lang'), 'id');
  });

  it('tetap jalan saat localStorage mati (mode privat)', () => {
    const { i18n } = loadI18n({ storageThrows: true, navigator: ['en-US'] });
    // Tanpa penyimpanan, kebijakan default tetap berlaku: Indonesia.
    assert.equal(i18n.init(), 'id', 'tetap jalan tanpa localStorage');
    assert.equal(i18n.init({ detectBrowser: true }), 'en', 'deteksi peramban tetap bisa diminta');
    i18n.setLanguage('ar');
    assert.equal(i18n.getLanguage(), 'ar');
    assert.equal(i18n.dir(), 'rtl');
    assert.notEqual(i18n.t('auth.loginButton'), 'auth.loginButton');
  });

  it('tidak punya terjemahan kosong atau key mentah', () => {
    const { i18n } = loadI18n();
    const keys = [...usedKeys()];
    const bad = [];
    for (const lang of LANGS) {
      i18n.setLanguage(lang);
      for (const key of keys) {
        const value = i18n.t(key);
        if (typeof value !== 'string' || value.trim() === '') bad.push(lang + ':' + key + ' kosong');
        else if (value === key) bad.push(lang + ':' + key + ' tidak diterjemahkan');
      }
    }
    assert.deepEqual(bad, []);
  });

  it('formatter angka/tanggal/satuan tidak melempar galat', () => {
    const { i18n } = loadI18n();
    for (const lang of LANGS) {
      i18n.setLanguage(lang);
      assert.ok(i18n.formatDate('2026-02-14T10:00:00Z').length > 0);
      assert.equal(i18n.formatDate(''), '');
      assert.ok(i18n.formatNumber(1234).length > 0);
      assert.equal(i18n.formatNumber(null), '');
      assert.equal(i18n.formatCountdown(65000), '1:05');
      assert.ok(i18n.ageLabel(30).length > 0);
      assert.ok(i18n.minutesLabel(3).length > 0);
      assert.ok(i18n.secondsLabel(5).length > 0);
    }
  });
});
