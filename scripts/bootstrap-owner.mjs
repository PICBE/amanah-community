#!/usr/bin/env node
/**
 * Bootstrap PLATFORM_OWNER pertama — dijalankan MANUAL oleh pemilik infrastruktur.
 *
 * Bukan endpoint HTTP, bukan bagian dari `npm start`, bukan seeder otomatis.
 * Tidak ada rute di workers/index.js yang memanggil berkas ini.
 *
 * Kenapa manual: rute `POST /api/platform/staff` hanya bisa dipakai staf platform
 * yang sudah ada. Saat tabelnya kosong, tidak ada yang memegang izin
 * `platform:staff:grant`, jadi owner pertama tidak mungkin lahir lewat API.
 *
 * Pemakaian (database lokal):
 *
 *   HEFESTO_TARGET_ENV=production \
 *     node scripts/bootstrap-owner.mjs --db .local/dev.sqlite \
 *       --email pemilik@contoh.id --reason "pemilik infrastruktur awal"
 *
 * Opsi:
 *   --db <berkas>      berkas SQLite tujuan (wajib untuk mode langsung)
 *   --email <email>    email akun yang akan dijadikan PLATFORM_OWNER
 *   --reason <teks>    alasan, minimal 10 karakter, masuk audit log
 *   --confirm <email>  konfirmasi non-interaktif (ketik ulang email target)
 *   --yes              lewati pertanyaan "ketik ULANG email" (--confirm tetap wajib)
 *   --sql              cetak SQL untuk `wrangler d1 execute`, jangan tulis apa pun
 *
 * Untuk D1 produksi: jalankan dengan --sql, lalu tempel hasilnya ke
 *   npx wrangler d1 execute <nama-db> --remote --file <berkas.sql>
 * (lihat docs/security/platform-staff.md).
 *
 * Pengaman yang dipasang:
 *  - menolak berjalan bila HEFESTO_TARGET_ENV bukan "production";
 *  - menolak berjalan dari pipeline CI;
 *  - menolak bila sudah ada PLATFORM_OWNER (siapa pun, dari mana pun);
 *  - meminta email target diketik ulang persis sama;
 *  - menulis audit dengan penanda BOOTSTRAP_FIRST_OWNER dan granted_by NULL;
 *  - tidak pernah membaca, mencetak, atau menyimpan kata sandi/hash/token.
 */
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { existsSync } from 'node:fs';
import { D1DatabaseAdapter } from '../src/core/db.js';
import {
  assertTargetEnvironment,
  bootstrapFirstOwner,
  countPlatformOwners,
  lastBootstrapAudit,
  normalizeEmail,
  BOOTSTRAP_REASON_MIN
} from '../src/modules/platform/platformStaffBootstrap.js';

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) return fallback;
  return value;
}
const hasFlag = (name) => process.argv.includes(`--${name}`);

function die(message) {
  console.error(`\n  BERHENTI: ${message}\n`);
  process.exit(1);
}

/* 1. Pengaman lingkungan — paling awal, sebelum menyentuh apa pun. */
try {
  assertTargetEnvironment();
} catch (err) {
  die(err.message);
}

/* 2. Argumen. Email dan alasan tidak punya nilai bawaan: tidak ada "default owner". */
const email = normalizeEmail(arg('email'));
const reason = String(arg('reason') || '').trim();
const dbPath = arg('db');
const printSql = hasFlag('sql');

if (!email || !email.includes('@')) die('--email wajib diisi dengan email yang valid.');
if (reason.length < BOOTSTRAP_REASON_MIN) {
  die(`--reason wajib diisi, minimal ${BOOTSTRAP_REASON_MIN} karakter.`);
}

/* 3. Mode SQL: untuk D1 produksi. Tidak menulis apa pun. */
if (printSql) {
  // SQL ini tidak dirangkai dari input bebas yang berbahaya: email sudah
  // dinormalkan ke huruf kecil, dan tanda kutip tunggal di-escape.
  const safeEmail = email.replace(/'/g, "''");
  const safeReason = reason.replace(/'/g, "''");
  console.log(
    `-- Bootstrap PLATFORM_OWNER pertama untuk ${email}\n` +
      `-- Jalankan HANYA pada database yang benar-benar kosong dari owner.\n` +
      `INSERT INTO platform_staff (user_id, role_code, granted_by)\n` +
      `  SELECT id, 'PLATFORM_OWNER', NULL FROM users\n` +
      `  WHERE lower(email) = '${safeEmail}'\n` +
      `    AND NOT EXISTS (SELECT 1 FROM platform_staff WHERE role_code = 'PLATFORM_OWNER');\n` +
      `INSERT INTO platform_audit_log\n` +
      `  (id, actor_user_id, actor_name, actor_role, action, summary,\n` +
      `   target_user_id, target_role, reason, user_agent)\n` +
      `  SELECT 'aud_bootstrap_' || lower(hex(randomblob(8))), NULL, 'bootstrap', 'BOOTSTRAP',\n` +
      `         'BOOTSTRAP_FIRST_OWNER', 'bootstrap owner pertama',\n` +
      `         id, 'PLATFORM_OWNER', '${safeReason}', 'scripts/bootstrap-owner.mjs'\n` +
      `  FROM users WHERE lower(email) = '${safeEmail}'\n` +
      `    AND EXISTS (SELECT 1 FROM platform_staff WHERE user_id = users.id AND role_code = 'PLATFORM_OWNER');\n`
  );
  process.exit(0);
}

/* 4. Mode langsung: butuh berkas database. */
if (!dbPath) die('--db wajib diisi (atau pakai --sql untuk D1 produksi).');
if (!existsSync(dbPath)) die(`Berkas database tidak ditemukan: ${dbPath}`);

const db = new D1DatabaseAdapter(dbPath);

try {
  const owners = countPlatformOwners(db);
  if (owners > 0) {
    die(
      `Database ${dbPath} sudah punya ${owners} PLATFORM_OWNER. ` +
        'Seeder ini hanya untuk owner PERTAMA; peran berikutnya lewat panel pengelola platform.'
    );
  }

  const user = db
    .prepare('SELECT id, email, full_name FROM users WHERE lower(email) = ?')
    .bind(email)
    .first();
  if (!user) die(`Tidak ada akun dengan email ${email} di ${dbPath}. Daftarkan akunnya dulu.`);

  /* 5. Konfirmasi. Interaktif bila terminal; --confirm bila tidak. */
  let typed = normalizeEmail(arg('confirm'));
  if (!typed && !hasFlag('yes')) {
    if (!stdin.isTTY) {
      die('Bukan terminal interaktif: sertakan --confirm <email> untuk mengonfirmasi.');
    }
    const rl = createInterface({ input: stdin, output: stdout });
    console.log(`\n  Akun target : ${user.email} (${user.full_name || 'tanpa nama'})`);
    console.log(`  Database    : ${dbPath}`);
    console.log(`  Peran       : PLATFORM_OWNER (owner pertama, tidak bisa dicabut dari UI)\n`);
    const answer = await rl.question(`  Ketik ULANG email target untuk melanjutkan: `);
    rl.close();
    typed = normalizeEmail(answer);
  }

  if (normalizeEmail(typed) !== email) {
    die('Konfirmasi tidak cocok dengan email target. Tidak ada yang diubah.');
  }

  const result = bootstrapFirstOwner(db, {
    email,
    confirmEmail: typed,
    reason,
    runBy: 'cli'
  });

  const audit = lastBootstrapAudit(db);
  console.log('\n  Selesai.');
  console.log(`  user_id       : ${result.userId}`);
  console.log(`  email         : ${result.email}`);
  console.log(`  peran         : ${result.roleCode}`);
  console.log(`  audit_id      : ${audit?.id || result.auditId}`);
  console.log(`  audit action  : ${audit?.action || 'BOOTSTRAP_FIRST_OWNER'}`);
  console.log(`  granted_by    : (kosong — ditandai bootstrap)\n`);
} catch (err) {
  die(err.message);
} finally {
  db.close();
}
