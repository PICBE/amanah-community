/* Jalankan SEMUA uji E2E berurutan, satu laporan per berkas.
 *
 * Isolasi & kepemilikan database (P0):
 *  - Runner adalah SATU-SATUNYA pemilik DB bersama. Ia membuat satu berkas
 *    disposable unik per run di `.local/uji/all-<run-id>.sqlite` dan
 *    meneruskannya ke setiap anak lewat `AMANAH_DB_FILE`.
 *  - `AMANAH_DB_FILE` warisan dari environment induk DIBUANG lalu ditimpa, jadi
 *    tidak ada run yang bisa diarahkan ke DB lain (apalagi `.local/dev.sqlite`).
 *  - `AMANAH_IZINKAN_SERVER_LUAR` dipaksa `'0'`: run penuh tidak boleh menumpang
 *    server eksternal, walaupun environment induk menyetelnya `1`.
 *  - Anak tidak menghapus DB bersama (lihat `db.milik === 'runner'` di
 *    `server-uji.mjs`), sehingga skrip berikutnya masih melihat data sebelumnya.
 *  - Cleanup idempotent dan berjalan di `finally`, jadi tetap terjadi bila ada
 *    skrip gagal, setup error, atau runner dihentikan SIGINT/SIGTERM.
 *
 * Pakai: node tests/e2e/jalankan-semua.mjs
 * Hasil: ringkasan per berkas + kode keluar 0 hanya jika semua lulus.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { dbDisposable, hapusArtefakDb } from './server-uji.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');

// DB disposable milik runner ini: satu untuk seluruh run.
const db = dbDisposable('all');
const DB_FILE = db.relatif;

const envAnak = { ...process.env };
// Jangan wariskan apa pun soal DB/server: runner yang menentukan.
delete envAnak.AMANAH_DB_FILE;
delete envAnak.AMANAH_IZINKAN_SERVER_LUAR;
envAnak.AMANAH_DB_FILE = DB_FILE;
envAnak.AMANAH_IZINKAN_SERVER_LUAR = '0'; // pemeriksaan server menolak: bukan '1'
envAnak.NODE_ENV = 'test';

// urut dari yang paling dasar ke yang paling bergantung pada data lain
const BERKAS = [
  'flujo-navegador.mjs',
  'pemilih-konteks.mjs',
  'panel-anggota.mjs',
  'panel-jenis-lembaga.mjs',
  'panel-pemeliharaan.mjs',
  'panel-pengelola-organisasi.mjs',
  'panel-staf-platform.mjs',
  'laporan-pengguna.mjs',
  'backup-restore.mjs'
];

let anakAktif = null;
let sudahBersih = false;

/** Hapus hanya artefak DB milik run ini. Idempotent (aman dipanggil berkali-kali). */
function bersihkanDb() {
  if (sudahBersih) return;
  sudahBersih = true;
  hapusArtefakDb(db.file);
}

/** Hentikan anak (bila ada), tunggu benar-benar keluar, lalu bersihkan DB run ini. */
async function hentikanDanBersihkan() {
  const anak = anakAktif;
  anakAktif = null;
  if (anak && anak.exitCode === null && anak.signalCode === null) {
    await new Promise((resolve) => {
      const jaga = setTimeout(() => {
        try { anak.kill('SIGKILL'); } catch { /* sudah mati */ }
        resolve();
      }, 3000);
      anak.once('exit', () => { clearTimeout(jaga); resolve(); });
      try { anak.kill('SIGTERM'); } catch { clearTimeout(jaga); resolve(); }
    });
  }
  bersihkanDb();
}

function jalankan(nama) {
  return new Promise((resolve) => {
    const mulai = Date.now();
    const anak = spawn(process.execPath, [join(__dirname, nama)], {
      cwd: ROOT,
      env: envAnak,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    anakAktif = anak;
    let keluaran = '';
    anak.stdout.on('data', (c) => { keluaran += c.toString(); });
    anak.stderr.on('data', (c) => { keluaran += c.toString(); });
    const jaga = setTimeout(() => {
      try { anak.kill('SIGKILL'); } catch { /* sudah mati */ }
    }, 180000);
    anak.on('exit', (kode) => {
      clearTimeout(jaga);
      if (anakAktif === anak) anakAktif = null;
      const ok = (keluaran.match(/^OK {2}/gm) || []).length;
      const gagal = (keluaran.match(/^GAGAL /gm) || []).length;
      resolve({
        nama,
        kode: kode ?? 1,
        detik: ((Date.now() - mulai) / 1000).toFixed(1),
        ok,
        gagal,
        keluaran
      });
    });
  });
}

// SIGINT/SIGTERM: hentikan anak dulu, tunggu, baru hapus DB milik run ini.
for (const sinyal of ['SIGINT', 'SIGTERM']) {
  process.once(sinyal, () => {
    console.log(`\n${sinyal} diterima: menghentikan uji dan membersihkan DB run ini…`);
    hentikanDanBersihkan().then(() => {
      console.log('Artefak DB run ini sudah dibersihkan.');
      process.exit(sinyal === 'SIGINT' ? 130 : 143);
    });
  });
}

let kodeKeluar = 1;
try {
  console.log(`DB uji disposable run ini: ${DB_FILE}`);

  const laporan = [];
  for (const nama of BERKAS) {
    process.stdout.write(`\n===== ${nama}\n`);
    const r = await jalankan(nama);
    process.stdout.write(r.keluaran.endsWith('\n') ? r.keluaran : r.keluaran + '\n');
    laporan.push(r);
  }

  console.log('\n================ RINGKASAN PER BERKAS ================');
  for (const r of laporan) {
    const status = r.kode === 0 ? 'LULUS' : 'GAGAL';
    console.log(
      `${status.padEnd(6)} ${r.nama.padEnd(26)} cek OK=${String(r.ok).padStart(2)} ` +
      `gagal=${String(r.gagal).padStart(2)}  (${r.detik}s, exit ${r.kode})`
    );
  }
  const semuaLulus = laporan.every((r) => r.kode === 0);
  console.log(semuaLulus ? '\nSEMUA BERKAS E2E LULUS' : '\nADA BERKAS E2E YANG GAGAL');
  kodeKeluar = semuaLulus ? 0 : 1;
} catch (err) {
  // Setup error / kegagalan harness: laporkan, jangan telan.
  console.error(`\nRunner gagal: ${err && err.stack ? err.stack : err}`);
  kodeKeluar = 1;
} finally {
  await hentikanDanBersihkan();
  console.log('Artefak DB run ini sudah dibersihkan.');
}

process.exit(kodeKeluar);
