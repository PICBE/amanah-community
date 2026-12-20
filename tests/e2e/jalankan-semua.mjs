/* Jalankan SEMUA uji E2E berurutan, satu laporan per berkas.
 *
 * Uji-uji ini memakai satu DB lokal (.local/dev.sqlite) dan masing-masing
 * menyalakan server dev sendiri di port bebas, jadi harus berurutan — bukan
 * paralel — supaya datanya tidak saling ganggu.
 *
 * Pakai: node tests/e2e/jalankan-semua.mjs
 * Hasil: ringkasan per berkas + kode keluar 0 hanya jika semua lulus.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');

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

function jalankan(nama) {
  return new Promise((resolve) => {
    const mulai = Date.now();
    const anak = spawn(process.execPath, [join(__dirname, nama)], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let keluaran = '';
    anak.stdout.on('data', (c) => { keluaran += c.toString(); });
    anak.stderr.on('data', (c) => { keluaran += c.toString(); });
    const jaga = setTimeout(() => {
      try { anak.kill('SIGKILL'); } catch { /* sudah mati */ }
    }, 180000);
    anak.on('exit', (kode) => {
      clearTimeout(jaga);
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
process.exit(semuaLulus ? 0 : 1);
