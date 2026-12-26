import { AuthService } from '../src/modules/auth/authService.js';
import { LoginAttemptService } from '../src/modules/auth/loginAttemptService.js';
import { OrgService } from '../src/modules/orgs/orgService.js';
import { RbacService } from '../src/modules/rbac/rbacService.js';
import { PlatformNotificationService, NOTIFY_PERMISSION, MAINTENANCE_PERMISSION } from '../src/modules/notifications/platformNotificationService.js';
import { PlatformMaintenanceService } from '../src/modules/notifications/platformMaintenanceService.js';
import { OrganizationNotificationService } from '../src/modules/notifications/organizationNotificationService.js';
import { OrganizationService } from '../src/modules/organization/organizationService.js';
import { SupportReportService } from '../src/modules/support/supportReportService.js';
import { PlatformStaffService, PLATFORM_ROLE_CODES } from '../src/modules/platform/platformStaffService.js';
import { FinanceService } from '../src/modules/finance/financeService.js';
import { InventoryService } from '../src/modules/inventory/inventoryService.js';
import { EducationService } from '../src/modules/education/educationService.js';
// Hanya untuk ID kejadian pada galat tak terduga (tidak ada data pengguna).
import { generateId } from '../src/core/crypto.js';
import { vapidPublicKeyFromEnv } from '../src/modules/notifications/webpush.js';
import { INSTITUTION_TYPES } from '../src/modules/orgs/orgService.js';
import { exportBackup, importBackup } from '../src/modules/backup/backupService.js';
import {
  createInvitation,
  acceptInvitation,
  revokeInvitation,
  listInvitations,
  listMembers,
  changeMemberRole,
  removeMember,
  canManageMembers,
  INVITABLE_ROLE_CODES
} from '../src/modules/members/memberService.js';

// Content Security Policy ketat (Blueprint §11)
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join('; ');

/* ==============================================================
 * IZIN UNIT (satu-satunya sumber kebenaran untuk endpoint unit)
 *
 * Semua kode di bawah ini terdaftar di migrasi 0001_sprint1_foundation.sql
 * (bagian «11. SEED IZIN INTI» dan pemetaan peran «12»):
 *   - unit:view  → HANYA empat peran: OWNER, BENDAHARA, KETUA, ANGGOTA
 *                  (0001:178, 191, 199, 208 — satu-satunya grant `p_unit_view`
 *                  di seluruh migrations/). PENGURUS, SEKRETARIS, AUDITOR,
 *                  GURU_USTAZ, dan WALI TIDAK memegangnya: komentar lama di
 *                  sini menulis "semua peran unit" dan itu keliru (F21a).
 *   - unit:edit  → hanya OWNER
 * Tidak ada `unit:update`, `unit:manage`, `org:manage`, dan tidak ada peran
 * `ADMIN` di model ini: jangan dipakai lagi untuk pemeriksaan otorisasi.
 * ============================================================== */
const UNIT_VIEW_PERMISSION = 'unit:view';
const UNIT_PROFILE_PERMISSION = 'unit:edit';
// Menambah unit adalah tindakan TINGKAT ORGANISASI, bukan tindakan di dalam satu
// unit (ADR 0002 Fase 2). Izinnya `organization:unit:create` (migrasi 0011) dan
// dibaca dari `organization_memberships` lewat `hasOrganizationPermission()`.
// Sebelumnya di sini tertulis `unit:edit`: cukup menjadi OWNER di salah satu
// unit untuk menambah unit di seluruh organisasi, dan itu justru kebocoran yang
// ditutup Fase 2. Mengubah profil unit tetap memakai `unit:edit`
// (`UNIT_PROFILE_PERMISSION`) karena itu memang tindakan di dalam unit.
const UNIT_MANAGE_PERMISSIONS = ['organization:unit:create'];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // API Routes (/api/*)
    if (url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env, url, ctx);
    }

    // Static Assets fallback (dikelola oleh Cloudflare Workers Static Assets binding)
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      // Security headers ketat (Blueprint §11). _headers diabaikan oleh Workers Static Assets.
      const secured = new Response(assetRes.body, assetRes);
      secured.headers.set('Content-Security-Policy', CSP);
      secured.headers.set('X-Content-Type-Options', 'nosniff');
      secured.headers.set('X-Frame-Options', 'DENY');
      secured.headers.set('Referrer-Policy', 'no-referrer');
      secured.headers.set(
        'Permissions-Policy',
        'geolocation=(self), camera=(), microphone=(), payment=()'
      );
      if (url.pathname === '/sw.js') {
        secured.headers.set('Cache-Control', 'no-cache, must-revalidate');
      }
      return secured;
    }

    return new Response('Amanah Community Worker API Running', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  },

  /**
   * Cron Trigger (`wrangler.jsonc` → `triggers.crons`, sekali sehari).
   *
   * Tugasnya satu: membuang baris `login_attempts` yang sudah lewat
   * `expires_at`. Tanpa ini pembersihan hanya terjadi saat ada orang mencoba
   * login, dan pada deployment yang sepi tabelnya tetap menyimpan petunjuk
   * identifier (`b***@contoh.id`) jauh lebih lama daripada yang perlu.
   *
   * `cleanup()` menelan galatnya sendiri (mengembalikan 0 kalau kueri gagal),
   * jadi cron tidak pernah jatuh hanya karena tabelnya belum ada.
   */
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    const attempts = new LoginAttemptService(env.DB, { env });
    // Hora del evento, no `Date.now()`: en producción coinciden, pero así el
    // trabajo es determinista (y se puede probar) cuando el cron llega tarde.
    const removed = attempts.cleanup(
      event && Number.isFinite(event.scheduledTime) ? event.scheduledTime : undefined
    );
    if (typeof console !== 'undefined' && console.log) {
      console.log(
        `[cron] pembersihan login_attempts: ${removed} baris kedaluwarsa dibuang (${new Date(
          event && event.scheduledTime ? event.scheduledTime : Date.now()
        ).toISOString()})`
      );
    }
    return removed;
  }
};

async function handleApiRequest(request, env, url, ctx) {
  const db = env.DB;
  const authService = new AuthService(db, { env });
  const orgService = new OrgService(db);
  const rbacService = new RbacService(db);
  // Panel "Pengelola Organisasi" (ADR 0002 Fase 5): ringkasan, daftar anggota,
  // dan pemberian/pencabutan peran organisasi. Semua wewenangnya dibaca dari
  // `organization_memberships` lewat RbacService, bukan dari peran unit.
  const organizationService = new OrganizationService(db);
  // Dipakai juga oleh /api/auth/me, jadi harus dibuat sebelum rute mana pun di bawah.
  const notifService = new PlatformNotificationService(db, { env });
  // Tab Pemeliharaan: diagnostik, pratinjau penerima, push uji, riwayat tindakan.
  const maintenanceService = new PlatformMaintenanceService(db, {
    env,
    notifService,
    ctx
  });
  // Siaran dari pengelola organisasi (izin `organization:notify`, cakupan per organisasi).
  const orgNotifService = new OrganizationNotificationService(db, { env });
  // Bantuan & Masukan: laporan pengguna + panel "Laporan Pengguna". Izinnya
  // `platform:reports`, TERPISAH dari `platform:notify`/`platform:maintenance`.
  const supportService = new SupportReportService(db, { env });
  // Pengelolaan staf platform: memberi/mencabut peran PLATFORM_*. Izin
  // `platform:staff:grant` dan `platform:staff:revoke` TERPISAH satu sama lain
  // dan dari notify/maintenance/reports.
  const platformStaffService = new PlatformStaffService(db, { env });
  // Keuangan: akun, kategori, transaksi, tutup buku. Layanan ini TIDAK
  // memeriksa izin (lihat `docs/security/keuangan-otorisasi.md` §7a), jadi
  // setiap rute di bawah wajib memeriksa izin unit dulu.
  const financeService = new FinanceService(db);
  // Inventaris: data induk barang + stok opname. Sama seperti layanan keuangan,
  // layanan ini TIDAK memeriksa izin — setiap rute `/api/inventory/*` wajib
  // memeriksa izin unit lebih dulu (lihat penjaga di bawah).
  const inventoryService = new InventoryService(db);
  // Pendidikan: BACA SAJA (daftar santri + daftar kelas). Seperti layanan lain,
  // `EducationService` tidak memeriksa izin; penjaganya ada di rute.
  const educationService = new EducationService(db);

  // CORS & Security Headers
  const baseHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store'
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: baseHeaders });
  }

  try {
    // 1. Auth: Register
    //
    // Body dibaca lewat `readJsonBody()`: body kosong, JSON rusak, atau
    // Content-Type yang bukan JSON dijawab 400 dengan pesan umum. Sebelumnya
    // `request.json()` melempar SyntaxError yang naik ke penangkap terakhir dan
    // keluar sebagai 400 berisi pesan parser mentah — bukan 500, tetapi pesannya
    // membocorkan detail internal dan tidak bisa dibaca pengguna.
    if (url.pathname === '/api/auth/register' && request.method === 'POST') {
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const user = await authService.register(body.data);
      return jsonResponse({ success: true, data: user }, 201, baseHeaders);
    }

    // 2. Auth: Login
    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || null;
      const ua = request.headers.get('user-agent') || null;
      const result = await authService.login({ ...body.data, ipAddress: ip, userAgent: ua });
      return jsonResponse({ success: true, data: result }, 200, baseHeaders);
    }

    // Ekstrak Bearer token untuk endpoint terlindungi
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const session = await authService.validateSession(token);

    // 3. Auth: Logout
    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      await authService.logout(token);
      return jsonResponse({ success: true, message: 'Logged out' }, 200, baseHeaders);
    }

    // 3b. Auth: Ubah password (pengguna yang sudah login)
    //
    // Pemilik akun mengubah password-nya sendiri; tidak ada parameter `userId`
    // di body, jadi endpoint ini tidak bisa dipakai mengubah password akun lain.
    // Password lama/baru tidak pernah dicatat: audit hanya menyimpan peristiwa
    // dan jumlah sesi yang dicabut.
    if (url.pathname === '/api/auth/change-password' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

      const result = await authService.changePassword(session.user.id, {
        currentPassword: body.data.currentPassword,
        newPassword: body.data.newPassword,
        confirmPassword: body.data.confirmPassword,
        keepSessionId: session.sessionId
      });

      rbacService.recordAudit({
        unitId: null,
        organizationId: null,
        actorUserId: session.user.id,
        action: 'PASSWORD_CHANGE',
        targetType: 'USER',
        targetId: session.user.id,
        diff: { revokedSessions: result.revokedSessions }
      });

      return jsonResponse({ success: true, data: result }, 200, baseHeaders);
    }

    // 4. Auth: Me
    if (url.pathname === '/api/auth/me' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const units = await rbacService.listUserUnits(session.user.id);
      const canNotify = notifService.isNotifier(session.user.id);
      const canMaintain = notifService.hasMaintenancePermission(session.user.id);
      // Daftar izin yang benar-benar dimiliki, supaya frontend bisa menampilkan
      // tab panel developer tanpa menebak dari nama peran.
      const platformPermissions = notifService.permissionsOf(session.user.id);
      // Izin tingkat ORGANISASI per organisasi (ADR 0002 Fase 4). Frontend butuh
      // ini untuk tahu di organisasi mana tombol backup boleh ditekan: sejak
      // migrasi 0013 izin backup hanya dipegang pengelola organisasi, jadi
      // menyalakan tombol untuk semua pengguna yang login hanya menghasilkan
      // 403. Hanya kode izin yang dikirim, bukan struktur peran internal.
      const organizations = await rbacService.listUserOrganizations(session.user.id);
      const organizationPermissions = {};
      for (const org of organizations) {
        const access = await rbacService.getOrganizationPermissions(session.user.id, org.organization_id);
        organizationPermissions[org.organization_id] = access ? access.permissions : [];
      }
      return jsonResponse(
        {
          success: true,
          data: {
            user: session.user,
            units,
            memberProfile: notifService.getMemberProfile(session.user.id),
            permissions: platformPermissions,
            organizationPermissions,
            canNotifyPlatform: canNotify,
            canMaintainPlatform: canMaintain,
            // Izin panel "Laporan Pengguna" (migrasi 0014). Sengaja ditanyakan
            // terpisah: memegang `platform:notify` atau `platform:maintenance`
            // tidak otomatis membuka laporan pengguna.
            canHandleReports: supportService.hasReportsPermission(session.user.id),
            isPlatformStaff: Boolean(notifService.getStaff(session.user.id))
          }
        },
        200,
        baseHeaders
      );
    }

    /* ==============================================================
     * KONTEKS ORGANISASI & UNIT (pemilih konteks)
     *
     * Masalah yang dijawab: satu akun bisa menjadi anggota beberapa organisasi
     * dan beberapa unit. Sebelumnya semua tempat yang butuh "organisasi saya"
     * memakai `listUserUnits()[0]` — organisasi pertama menurut abjad — sehingga
     * pengguna dengan dua organisasi selalu bekerja pada organisasi yang salah
     * dan tidak punya cara memilih.
     *
     * Aturan yang berlaku pada semua endpoint di bawah:
     *   - Hanya membership berstatus `ACTIVE` yang masuk daftar. Anggota yang
     *     RESIGNED hilang dari daftar pada permintaan berikutnya karena daftar
     *     ini dibaca ulang dari database, bukan dari cache klien.
     *   - `organizationId`/`unitId` yang dikirim browser hanya *preferensi*.
     *     `resolveContext()` membangun ulang konteks dari database; nilai yang
     *     bukan milik pengguna menghasilkan konteks kosong (403), bukan diam-diam
     *     diganti dengan organisasi lain.
     *   - Tidak ada endpoint yang menerima `organization_id` dan memakainya
     *     tanpa verifikasi ini, jadi organisasi/unit tenant lain tidak bisa
     *     dibaca maupun ditulis.
     * ============================================================== */

    // Daftar organisasi + unit tempat pengguna menjadi anggota AKTIF.
    if (url.pathname === '/api/user/organizations' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const organizations = await rbacService.listUserOrganizations(session.user.id);
      return jsonResponse({ success: true, data: { organizations } }, 200, baseHeaders);
    }

    // Tetapkan konteks aktif: server memverifikasi lalu mengembalikan bentuk
    // kanonisnya. Klien menyimpan hasilnya sebagai preferensi tampilan saja;
    // setiap permintaan berikutnya tetap divalidasi ulang di sini.
    if (url.pathname === '/api/user/current-context' && request.method === 'PUT') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

      const context = await rbacService.resolveContext(session.user.id, {
        organizationId: body.data.organizationId ?? body.data.organization_id,
        unitId: body.data.unitId ?? body.data.unit_id
      });

      if (!context.organizationId) {
        return jsonResponse(
          {
            success: false,
            error: 'Organisasi atau unit tidak ditemukan, atau keanggotaan Anda di sana sudah tidak aktif'
          },
          403,
          baseHeaders
        );
      }

      return jsonResponse(
        {
          success: true,
          data: {
            organization: context.organization,
            unit: context.unit,
            organizationId: context.organizationId,
            unitId: context.unitId
          }
        },
        200,
        baseHeaders
      );
    }

    // 5a. Orgs: Daftar organisasi yang unitnya diikuti pengguna
    if (url.pathname === '/api/orgs' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      // Sumber daftar organisasi adalah `listUserOrganizations()`, bukan
      // keanggotaan unit saja: setelah ADR 0002 Fase 2, pengelola organisasi
      // boleh tidak menjadi anggota unit mana pun. Versi lama menyusun daftar
      // dari `listUserUnits()`, sehingga organisasi yang dikelola orang seperti
      // itu tidak pernah muncul dan kedua panel organisasi di peramban tidak
      // punya kandidat untuk diperiksa (panel tetap tertutup).
      const organizations = await rbacService.listUserOrganizations(session.user.id);
      const data = organizations.map((o) => ({
        id: o.organization_id,
        name: o.organization_name
      }));
      return jsonResponse({ success: true, data }, 200, baseHeaders);
    }

    // 5b. Units: Daftar unit lembaga milik pengguna
    if (url.pathname === '/api/units' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const units = await rbacService.listUserUnits(session.user.id);
      return jsonResponse({ success: true, data: units }, 200, baseHeaders);
    }

    // 5. Orgs: Buat Organisasi
    if (url.pathname === '/api/orgs' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      const org = await orgService.createOrganization({ ...body, createdByUserId: session.user.id });
      return jsonResponse({ success: true, data: org }, 201, baseHeaders);
    }

    // 6. Units: Buat Unit Lembaga
    //
    // `organizationId` dari body TIDAK dipercaya begitu saja: pembuat unit harus
    // punya keanggotaan AKTIF di organisasi itu dengan izin yang terdaftar di
    // seed (`unit:edit`, migrasi 0001). Unit + keanggotaan OWNER ditulis dalam
    // satu transaksi supaya tidak ada unit tanpa pemilik bila salah satu gagal.
    if (url.pathname === '/api/units' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      const organizationId = typeof body.organizationId === 'string' ? body.organizationId.trim() : '';

      // ID kosong/asing dan ID milik organisasi lain dijawab sama: 404. Dengan
      // begitu percobaan menebak ID tidak bisa membedakan "tidak ada" dari
      // "ada tapi bukan milikmu".
      if (!organizationId) {
        return jsonResponse({ success: false, error: 'Organisasi tidak ditemukan atau tidak dapat diakses' }, 404, baseHeaders);
      }

      const org = db.prepare('SELECT id, created_by_user_id FROM organizations WHERE id = ?').bind(organizationId).first();
      if (!org) {
        return jsonResponse({ success: false, error: 'Organisasi tidak ditemukan atau tidak dapat diakses' }, 404, baseHeaders);
      }

      const canCreateUnit = await rbacService.hasOrganizationPermission(
        session.user.id,
        organizationId,
        UNIT_MANAGE_PERMISSIONS
      );

      // Jalur khusus «unit pertama»: keanggotaan hanya bisa ada pada unit, jadi
      // organisasi yang baru dibuat belum punya siapa pun yang berizin. Pembuat
      // organisasi (organizations.created_by_user_id) boleh membuat unit
      // PERTAMA-nya — dan hanya itu: begitu organisasi punya unit, aturan
      // keanggotaan + unit:edit berlaku penuh dan tidak bisa dilewati.
      let isBootstrap = false;
      if (!canCreateUnit && org.created_by_user_id === session.user.id) {
        const unitCount = db
          .prepare('SELECT COUNT(*) AS total FROM organization_units WHERE organization_id = ?')
          .bind(organizationId)
          .first();
        isBootstrap = Number(unitCount?.total || 0) === 0;
      }

      if (!canCreateUnit && !isBootstrap) {
        return jsonResponse({ success: false, error: 'Tidak berwenang menambah unit pada organisasi ini' }, 403, baseHeaders);
      }

      const created = await orgService.createUnitWithMembership({
        unit: body,
        initialMembership: (unitId) =>
          rbacService.prepareAssignRole({
            userId: session.user.id,
            unitId,
            roleCode: 'OWNER'
          })
      });

      const unit = created.unit;

      // Catat audit di unit baru (tabel audit_logs sudah ada di seed 0001).
      // `organizationId` di sini adalah organisasi yang sudah diverifikasi di
      // atas (bukan nilai mentah dari body) dan dicatat di kolom
      // `audit_logs.organization_id` supaya ikut tersaring saat backup.
      rbacService.recordAudit({
        unitId: unit.id,
        organizationId: unit.organization_id || organizationId,
        actorUserId: session.user.id,
        action: 'UNIT_CREATE',
        targetType: 'UNIT',
        targetId: unit.id,
        diff: { code: unit.code, organizationId }
      });

      // Wilayah unit (untuk penargetan notifikasi platform)
      if (body.region || body.address) {
        new PlatformNotificationService(db, { env }).saveUnitProfile(unit.id, {
          region: body.region,
          address: body.address
        });
      }

      return jsonResponse({ success: true, data: unit }, 201, baseHeaders);
    }

    // 6b. Units: Perbarui wilayah/profil unit (dipakai pengaturan unit)
    //
    // Hanya izin `unit:edit` (seed migrasi 0001) yang berlaku; tidak ada jalan
    // pintas lewat nama peran seperti ADMIN. Izin harus dimiliki pada unit ini.
    const unitProfileMatch = url.pathname.match(/^\/api\/units\/([^/]+)\/profile$/);
    if (unitProfileMatch && request.method === 'PUT') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unitId = unitProfileMatch[1];
      const unit = await orgService.getUnit(unitId);

      // Gerbang pertama SAMA dengan detail unit dan daftar anggota (F21b):
      // `isActiveUnitMember`, bukan `perms.roles.length === 0`. Dua pembeda itu
      // tidak identik — `roles` kosong juga saat baris keanggotaan ACTIVE
      // menunjuk peran yang tidak ada di tabel `roles` — dan memakai pembeda
      // berbeda di endpoint yang setara adalah sumber bug. 404 hanya untuk
      // bukan anggota; anggota aktif selalu dapat jawaban yang jujur.
      const anggotaAktif = unit
        ? await rbacService.isActiveUnitMember(session.user.id, unitId)
        : false;

      if (!unit || !anggotaAktif) {
        return jsonResponse({ success: false, error: 'Unit not found' }, 404, baseHeaders);
      }

      const perms = await rbacService.getUserPermissions(session.user.id, unitId);

      if (!perms.permissions.includes(UNIT_PROFILE_PERMISSION)) {
        return jsonResponse({ success: false, error: 'Tidak berwenang mengubah unit ini' }, 403, baseHeaders);
      }

      const body = await request.json();
      const profile = new PlatformNotificationService(db, { env }).saveUnitProfile(unitId, {
        region: body.region,
        address: body.address
      });

      rbacService.recordAudit({
        unitId,
        organizationId: unit.organization_id,
        actorUserId: session.user.id,
        action: 'UNIT_PROFILE_UPDATE',
        targetType: 'UNIT',
        targetId: unitId,
        diff: { region: profile.region, address: profile.address }
      });

      return jsonResponse({ success: true, data: profile }, 200, baseHeaders);
    }

    // 6c. Units: Detail & Izin User pada Unit
    //
    // Wajib login DAN menjadi anggota aktif unit ini dengan izin `unit:view`.
    // Dua sebab penolakan DIPISAH (F21b):
    //   - bukan anggota aktif (atau unit tidak ada / milik tenant lain) → 404,
    //     jawaban yang sama seperti unit tak dikenal, supaya keberadaan unit
    //     tenant lain tidak bocor;
    //   - anggota aktif tetapi tanpa `unit:view` → 403 yang jujur. Menjawab 404
    //     di sini menyembunyikan unit dari orang yang justru sudah sah menjadi
    //     anggotanya, dan membuat "unit tidak ada" tak bisa dibedakan dari
    //     "Anda kurang izin".
    // `isActiveUnitMember` dibaca dari database (bukan token), jadi pencabutan
    // keanggotaan berlaku pada permintaan berikutnya.
    const unitMatch = url.pathname.match(/^\/api\/units\/([^/]+)$/);
    if (unitMatch && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unitId = unitMatch[1];
      const unit = await orgService.getUnit(unitId);
      const anggotaAktif = unit
        ? await rbacService.isActiveUnitMember(session.user.id, unitId)
        : false;

      if (!unit || !anggotaAktif) {
        return jsonResponse({ success: false, error: 'Unit not found' }, 404, baseHeaders);
      }

      const canView = await rbacService.hasPermission(
        session.user.id,
        unitId,
        UNIT_VIEW_PERMISSION
      );
      if (!canView) {
        return jsonResponse(
          { success: false, error: 'Tidak berwenang melihat unit ini' },
          403,
          baseHeaders
        );
      }

      const perms = await rbacService.getUserPermissions(session.user.id, unitId);
      return jsonResponse({ success: true, data: { unit, userAccess: perms } }, 200, baseHeaders);
    }

    /* ================================================================
     * MANAJEMEN ANGGOTA UNIT (undangan, daftar, role, pencabutan)
     * ================================================================ */

    // Daftar anggota unit (member:view)
    //
    // Aturan 403/404 sama dengan detail unit (F21b): bukan anggota aktif → 404,
    // anggota aktif tanpa `member:view` → 403.
    const membersMatch = url.pathname.match(/^\/api\/units\/([^/]+)\/members$/);
    if (membersMatch && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unitId = membersMatch[1];
      const unit = await orgService.getUnit(unitId);
      const anggotaAktif = unit
        ? await rbacService.isActiveUnitMember(session.user.id, unitId)
        : false;

      if (!unit || !anggotaAktif) {
        return jsonResponse({ success: false, error: 'Unit not found' }, 404, baseHeaders);
      }

      const canView = await rbacService.hasPermission(session.user.id, unitId, 'member:view');
      if (!canView) {
        return jsonResponse(
          { success: false, error: 'Tidak berwenang melihat anggota unit ini' },
          403,
          baseHeaders
        );
      }

      const members = await listMembers({ db, unitId });
      return jsonResponse({ success: true, data: members }, 200, baseHeaders);
    }

    // Buat undangan (member:invite)
    if (url.pathname === '/api/units/invite' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      const { unitId, roleCode, email, ttlDays } = body || {};

      if (!unitId || !roleCode || !email) {
        return jsonResponse({ success: false, error: 'unitId, roleCode, dan email wajib diisi' }, 400, baseHeaders);
      }

      const unit = await orgService.getUnit(unitId);
      if (!unit) {
        return jsonResponse({ success: false, error: 'Unit tidak ditemukan' }, 404, baseHeaders);
      }

      // Cek izin member:invite pada unit ini
      const canInvite = await canManageMembers({ db, rbacService, userId: session.user.id, unitId, permission: 'member:invite' });
      if (!canInvite) {
        return jsonResponse({ success: false, error: 'Tidak berwenang mengundang anggota ke unit ini' }, 403, baseHeaders);
      }

      // Validasi roleCode harus dalam daftar yang diizinkan untuk undangan
      if (!INVITABLE_ROLE_CODES.includes(roleCode)) {
        return jsonResponse({ success: false, error: `Role ${roleCode} tidak dapat diundang` }, 400, baseHeaders);
      }

      try {
        const result = await createInvitation({
          db,
          unitId,
          inviterUserId: session.user.id,
          roleCode,
          email,
          ttlDays
        });

        // Jangan bocorkan apakah email sudah terdaftar/undangan pending
        // Selalu kembalikan sukses dengan data minimal
        return jsonResponse({
          success: true,
          data: {
            invitationId: result.invitationId,
            expiresAt: result.expiresAt,
            // Bendera ini hanya berguna bagi pengundang (OWNER/KETUA unit itu):
            // email sudah anggota aktif, atau sudah ada undangan PENDING yang
            // sama. Keduanya dijawab sukses supaya tidak membocorkan apakah
            // email terdaftar ke pihak luar.
            alreadyMember: result.alreadyMember === true,
            alreadyPending: result.alreadyPending === true,
            // Token hanya dikembalikan di lingkungan development untuk uji lokal
            // Di production token harus dikirim via saluran aman (email/app), bukan di sini
            token: env.ENVIRONMENT === 'development' ? result.token : undefined
          }
        }, 201, baseHeaders);
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    // Daftar undangan unit (member:view)
    const invitationsMatch = url.pathname.match(/^\/api\/units\/([^/]+)\/invitations$/);
    if (invitationsMatch && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unitId = invitationsMatch[1];
      const unit = await orgService.getUnit(unitId);
      const canView = unit
        ? await rbacService.hasPermission(session.user.id, unitId, 'member:view')
        : false;

      if (!unit || !canView) {
        return jsonResponse({ success: false, error: 'Unit not found' }, 404, baseHeaders);
      }

      const status = url.searchParams.get('status') || null;
      const invitations = await listInvitations({ db, unitId, status });
      // Jangan tampilkan token_hash
      const safeInvitations = invitations.map(({ token_hash, ...rest }) => rest);
      return jsonResponse({ success: true, data: safeInvitations }, 200, baseHeaders);
    }

    // Cabut undangan (member:invite atau OWNER)
    const revokeInvitationMatch = url.pathname.match(/^\/api\/invitations\/([^/]+)\/revoke$/);
    if (revokeInvitationMatch && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const invitationId = revokeInvitationMatch[1];

      // Ambil info undangan untuk cek unit & izin
      const invitation = db.prepare(`
        SELECT i.*, u.organization_id FROM unit_invitations i
        JOIN organization_units u ON u.id = i.unit_id
        WHERE i.id = ?
      `).bind(invitationId).first();

      if (!invitation) {
        return jsonResponse({ success: false, error: 'Undangan tidak ditemukan' }, 404, baseHeaders);
      }

      const canRevoke = await canManageMembers({ db, rbacService, userId: session.user.id, unitId: invitation.unit_id, permission: 'member:invite' });
      if (!canRevoke) {
        return jsonResponse({ success: false, error: 'Tidak berwenang mencabut undangan ini' }, 403, baseHeaders);
      }

      try {
        const result = await revokeInvitation({ db, invitationId, revokerUserId: session.user.id });
        return jsonResponse({ success: true, data: result }, 200, baseHeaders);
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    // Terima undangan (endpoint publik, tidak perlu auth unit, hanya butuh session)
    if (url.pathname === '/api/invitations/accept' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      const { token } = body || {};

      if (!token) {
        return jsonResponse({ success: false, error: 'Token undangan wajib diisi' }, 400, baseHeaders);
      }

      try {
        const result = await acceptInvitation({ db, token, acceptingUserId: session.user.id });
        return jsonResponse({ success: true, data: result }, 200, baseHeaders);
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    // Ubah role anggota (role:assign)
    const changeRoleMatch = url.pathname.match(/^\/api\/units\/([^/]+)\/members\/([^/]+)\/role$/);
    if (changeRoleMatch && request.method === 'PUT') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unitId = changeRoleMatch[1];
      const membershipId = changeRoleMatch[2];
      const body = await request.json();
      const { roleCode } = body || {};

      if (!roleCode) {
        return jsonResponse({ success: false, error: 'roleCode wajib diisi' }, 400, baseHeaders);
      }

      const unit = await orgService.getUnit(unitId);
      if (!unit) {
        return jsonResponse({ success: false, error: 'Unit tidak ditemukan' }, 404, baseHeaders);
      }

      const canAssign = await canManageMembers({ db, rbacService, userId: session.user.id, unitId, permission: 'role:assign' });
      if (!canAssign) {
        return jsonResponse({ success: false, error: 'Tidak berwenang mengubah role anggota di unit ini' }, 403, baseHeaders);
      }

      try {
        const result = await changeMemberRole({ db, unitId, membershipId, newRoleCode: roleCode, actorUserId: session.user.id });
        return jsonResponse({ success: true, data: result }, 200, baseHeaders);
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    // Cabut membership (member:remove)
    const removeMemberMatch = url.pathname.match(/^\/api\/units\/([^/]+)\/members\/([^/]+)$/);
    if (removeMemberMatch && request.method === 'DELETE') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unitId = removeMemberMatch[1];
      const membershipId = removeMemberMatch[2];

      const unit = await orgService.getUnit(unitId);
      if (!unit) {
        return jsonResponse({ success: false, error: 'Unit tidak ditemukan' }, 404, baseHeaders);
      }

      const canRemove = await canManageMembers({ db, rbacService, userId: session.user.id, unitId, permission: 'member:remove' });
      if (!canRemove) {
        return jsonResponse({ success: false, error: 'Tidak berwenang mencabut anggota di unit ini' }, 403, baseHeaders);
      }

      try {
        // `authService` sengaja TIDAK diteruskan: pencabutan keanggotaan tidak
        // boleh mematikan sesi global pengguna. Akses ke unit ini berhenti
        // karena pemeriksaan keanggotaan pada setiap request.
        const result = await removeMember({ db, unitId, membershipId, actorUserId: session.user.id });
        return jsonResponse({ success: true, data: result }, 200, baseHeaders);
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    /* ================================================================
     * NOTIFIKASI PLATFORM (push dari developer/pengelola platform)
     * ================================================================ */

    // Kunci publik VAPID untuk mendaftarkan langganan push di peramban
    if (url.pathname === '/api/push/public-key' && request.method === 'GET') {
      return jsonResponse({ success: true, data: { publicKey: vapidPublicKeyFromEnv(env) } }, 200, baseHeaders);
    }

    // Simpan / ganti langganan push perangkat ini
    if (url.pathname === '/api/push/subscribe' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      const saved = notifService.saveSubscription(session.user.id, body);
      return jsonResponse({ success: true, data: saved }, saved.updated ? 200 : 201, baseHeaders);
    }

    // Hapus langganan push perangkat ini
    if (url.pathname === '/api/push/subscribe' && request.method === 'DELETE') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json().catch(() => ({}));
      const endpoint = body.endpoint || url.searchParams.get('endpoint');
      if (!endpoint) return jsonResponse({ success: false, error: 'endpoint wajib diisi' }, 400, baseHeaders);
      return jsonResponse({ success: true, data: notifService.removeSubscription(session.user.id, endpoint) }, 200, baseHeaders);
    }

    // --- Sisi pengguna ---

    // Daftar notifikasi untuk pengguna yang sedang masuk
    if (url.pathname === '/api/user/notifications' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unreadOnly = url.searchParams.get('unread_only') === 'true';
      const notifications = notifService.listForUser(session.user.id, { unreadOnly });
      const body = {
        success: true,
        data: {
          notifications,
          unreadCount: notifService.unreadCount(session.user.id),
          preferences: notifService.getPreferences(session.user.id)
        }
      };
      if (url.searchParams.get('include_history') === 'true') {
        body.data.history = notifService.listHistoryForUser(session.user.id);
      }
      return jsonResponse(body, 200, baseHeaders);
    }

    // Profil anggota (tanggal lahir dipakai untuk filter usia notifikasi)
    if (url.pathname === '/api/user/profile' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse({ success: true, data: notifService.getMemberProfile(session.user.id) }, 200, baseHeaders);
    }

    if (url.pathname === '/api/user/profile' && request.method === 'PUT') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      return jsonResponse(
        { success: true, data: notifService.saveMemberBirthDate(session.user.id, body.birthDate ?? body.birth_date) },
        200,
        baseHeaders
      );
    }

    // Tandai semua sudah dibaca (didaftarkan sebelum pola /:id agar tidak tertukar)
    const notifReadAll = url.pathname.match(/^\/api\/user\/notifications\/read-all$/);
    if (notifReadAll && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse({ success: true, data: notifService.markAllRead(session.user.id) }, 200, baseHeaders);
    }

    // Tandai satu notifikasi sudah dibaca
    const notifReadMatch = url.pathname.match(/^\/api\/user\/notifications\/([^/]+)\/read$/);
    if (notifReadMatch && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse(
        { success: true, data: notifService.markRead(session.user.id, notifReadMatch[1]) },
        200,
        baseHeaders
      );
    }

    // Preferensi notifikasi pengguna
    if (url.pathname === '/api/user/notification-preferences' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse({ success: true, data: notifService.getPreferences(session.user.id) }, 200, baseHeaders);
    }

    if (url.pathname === '/api/user/notification-preferences' && request.method === 'PUT') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json();
      return jsonResponse(
        { success: true, data: notifService.savePreferences(session.user.id, body) },
        200,
        baseHeaders
      );
    }

    /* ==============================================================
     * SIARAN ORGANISASI (pengelola organisasi -> anggotanya sendiri)
     *
     * Kewenangan diperiksa dari izin `organization:notify` pada peran unit
     * (migrasi 0009) DAN dari keanggotaan ACTIVE di organisasi tujuan.
     * Tidak ada endpoint yang menerima organizationId tanpa pemeriksaan itu,
     * sehingga pengelola organisasi A tidak bisa menyentuh organisasi B.
     * ============================================================== */

    // Daftar siaran organisasi yang berhak dibaca pengguna (lonceng aplikasi).
    if (url.pathname === '/api/user/organization-notifications' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const unreadOnly = url.searchParams.get('unread_only') === 'true';
      return jsonResponse(
        {
          success: true,
          data: {
            notifications: orgNotifService.listForUser(session.user.id, { unreadOnly }),
            unreadCount: orgNotifService.unreadCount(session.user.id),
            preferences: notifService.getPreferences(session.user.id)
          }
        },
        200,
        baseHeaders
      );
    }

    // Tandai semua siaran organisasi sudah dibaca (didaftarkan sebelum /:id).
    if (
      url.pathname === '/api/user/organization-notifications/read-all' &&
      request.method === 'POST'
    ) {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse(
        { success: true, data: orgNotifService.markAllRead(session.user.id) },
        200,
        baseHeaders
      );
    }

    const orgNotifReadMatch = url.pathname.match(
      /^\/api\/user\/organization-notifications\/([^/]+)\/read$/
    );
    if (orgNotifReadMatch && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse(
        { success: true, data: orgNotifService.markRead(session.user.id, orgNotifReadMatch[1]) },
        200,
        baseHeaders
      );
    }

    // Riwayat siaran yang pernah dikirim satu organisasi (panel pengelola).
    if (url.pathname === '/api/organization/notifications' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const organizationId = url.searchParams.get('organization_id') || url.searchParams.get('organizationId');
      orgNotifService.assertCanSend(session.user.id, organizationId);
      return jsonResponse(
        {
          success: true,
          data: orgNotifService.listForOrganization(session.user.id, organizationId, {
            limit: url.searchParams.get('limit') || 30
          }),
          recipientCount: orgNotifService.countRecipients(organizationId)
        },
        200,
        baseHeaders
      );
    }

    // Kirim pengumuman ke organisasi.
    if (url.pathname === '/api/organization/notifications' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await request.json().catch(() => ({}));
      const result = await orgNotifService.create(session.user.id, body || {});
      return jsonResponse(
        { success: true, data: result.notification, delivery: result.delivery },
        201,
        baseHeaders
      );
    }

    const orgNotifItemMatch = url.pathname.match(/^\/api\/organization\/notifications\/([^/]+)$/);
    if (orgNotifItemMatch && request.method === 'DELETE') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse(
        { success: true, data: orgNotifService.deactivate(session.user.id, orgNotifItemMatch[1]) },
        200,
        baseHeaders
      );
    }

    /* ==============================================================
     * PANEL PENGELOLA ORGANISASI (ADR 0002 Fase 5)
     *
     * Semua rute di bawah menerima `organization_id` dari klien, tetapi
     * `OrganizationService` memverifikasinya ulang terhadap
     * `organization_memberships`: organisasi yang tidak dikelola pengguna
     * menghasilkan 403, bukan data. Wewenang per tindakan:
     *
     *   - `GET  /api/organization/me`      → `organization:member:view`
     *   - `GET  /api/organization/members` → `organization:member:view`
     *   - `POST /api/organization/roles`   → `organization:role:assign`
     *   - `DELETE /api/organization/roles` → `organization:role:assign`
     *
     * Didaftarkan SEBELUM gerbang `/api/platform/*` karena bukan rute platform,
     * dan setelah rute notifikasi organisasi supaya tidak ada pola yang saling
     * menutupi (`/api/organization/notifications` lebih spesifik).
     * ============================================================== */

    // Ringkasan organisasi yang dikelola pengguna (data, unit, pengelola).
    if (url.pathname === '/api/organization/me' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const organizationId =
        url.searchParams.get('organization_id') || url.searchParams.get('organizationId');
      const summary = await organizationService.getOrganizationSummary(session.user.id, organizationId);
      return jsonResponse({ success: true, data: summary }, 200, baseHeaders);
    }

    // Daftar anggota organisasi + peran yang bisa diberikan.
    if (url.pathname === '/api/organization/members' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const organizationId =
        url.searchParams.get('organization_id') || url.searchParams.get('organizationId');
      const result = await organizationService.listOrganizationMembers(
        session.user.id,
        organizationId
      );
      return jsonResponse({ success: true, data: result }, 200, baseHeaders);
    }

    // Berikan peran organisasi.
    if (url.pathname === '/api/organization/roles' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const result = await organizationService.assignOrganizationRole({
        actorUserId: session.user.id,
        organizationId: body.data.organizationId ?? body.data.organization_id,
        roleCode: body.data.roleCode ?? body.data.role_code ?? body.data.role,
        targetUserId: body.data.userId ?? body.data.user_id,
        email: body.data.email
      });
      return jsonResponse({ success: true, data: result }, 201, baseHeaders);
    }

    // Cabut peran organisasi. DELETE dengan body (bukan query string) supaya
    // email pengguna tidak berakhir di log akses; `readJsonBody` tetap dipakai
    // agar bentuk permintaannya sama dengan POST.
    if (url.pathname === '/api/organization/roles' && request.method === 'DELETE') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const result = await organizationService.revokeOrganizationRole({
        actorUserId: session.user.id,
        organizationId: body.data.organizationId ?? body.data.organization_id,
        roleCode: body.data.roleCode ?? body.data.role_code ?? body.data.role,
        targetUserId: body.data.userId ?? body.data.user_id,
        email: body.data.email
      });
      return jsonResponse({ success: true, data: result }, 200, baseHeaders);
    }

    /* ==============================================================
     * BANTUAN & MASUKAN — jalur pengguna
     *
     * Semua rute di bawah memakai SESI, bukan ID dari body: pelapor hanya bisa
     * membaca laporannya sendiri (`getMine` menyaring `user_id`, dan laporan
     * orang lain dijawab 404 supaya keberadaannya tidak terbocorkan).
     *
     * Rute ini sengaja ditulis SEBELUM gerbang `/api/platform/*` di bawah,
     * karena `/api/reports` bukan rute platform: setiap akun yang login boleh
     * mengirim laporan, tanpa izin tambahan.
     * ============================================================== */
    if (url.pathname === '/api/reports' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      // Body dibaca lewat readJsonBody(): JSON rusak harus 400 dengan pesan
      // umum, bukan 500 berisi pesan parser.
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const hasil = await supportService.create(session.user.id, body.data);
      // 200 (bukan 201) untuk kiriman ulang: tidak ada tiket baru yang dibuat.
      return jsonResponse(
        { success: true, data: hasil.report, duplicate: hasil.duplicate },
        hasil.duplicate ? 200 : 201,
        baseHeaders
      );
    }

    if (url.pathname === '/api/reports' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      return jsonResponse(
        {
          success: true,
          data: supportService.listMine(session.user.id, {
            page: url.searchParams.get('page'),
            perPage: url.searchParams.get('perPage')
          })
        },
        200,
        baseHeaders
      );
    }

    if (url.pathname.startsWith('/api/reports/') && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const id = decodeURIComponent(url.pathname.slice('/api/reports/'.length));
      return jsonResponse(
        { success: true, data: supportService.getMine(session.user.id, id) },
        200,
        baseHeaders
      );
    }

    // --- Sisi developer/pengelola platform ---
    // Semua endpoint /api/platform/* mensyaratkan staf platform yang sah.
    // Izin diperiksa per rute di bawah: `platform:notify` untuk mengirim pesan,
    // `platform:maintenance` untuk tab Pemeliharaan. Gerbang tunggal di sini
    // mencegah akun non-staf menyentuh rute platform apa pun.
    if (url.pathname.startsWith('/api/platform/')) {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const staff = notifService.getStaff(session.user.id);
      if (!staff) {
        return jsonResponse(
          { success: false, error: 'Hanya developer/pengelola platform yang dapat membuka panel ini' },
          403,
          baseHeaders
        );
      }
    }

    // Ringkasan untuk panel developer (dipanggil frontend sebelum menampilkan panel)
    //
    // Penjaga sesi ditulis ulang di sini dengan sengaja. Gerbang `/api/platform/*`
    // di atas sudah menolak permintaan tanpa sesi, tetapi rute ini membaca
    // `session.user.id` langsung: kalau urutan gerbang berubah atau rute ini
    // dipindahkan ke atasnya, permintaan tanpa sesi akan menjadi TypeError 500
    // alih-alih 401. Satu baris ini menjaga perilaku itu tidak bergantung pada
    // posisi kode.
    if (url.pathname === '/api/platform/me' && request.method === 'GET') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);
      const staff = notifService.getStaff(session.user.id);
      const permissions = notifService.permissionsOf(session.user.id);
      return jsonResponse(
        {
          success: true,
          data: {
            roleCode: staff.role_code,
            // Izin yang BENAR-BENAR dimiliki akun ini; frontend memakai daftar
            // ini untuk menampilkan tab, bukan menebak dari nama peran.
            permissions,
            canNotify: permissions.includes(NOTIFY_PERMISSION),
            canMaintain: permissions.includes(MAINTENANCE_PERMISSION),
            // Panel «Laporan Pengguna»: izin `platform:reports` terpisah dari
            // notify/maintenance, jadi frontend tidak boleh menebaknya.
            // Ditanyakan langsung ke service: `permissionsOf()` sólo resume
            // notify/maintenance y nunca incluiría reports, y eso dejaba el
            // panel cerrado para todo el mundo aunque el rol tuviera el permiso.
            canHandleReports: supportService.hasReportsPermission(session.user.id),
            // Panel «Staf Platform»: DUA izin terpisah (memberi vs mencabut).
            // Dikirim apa adanya supaya antarmuka tidak menebak dari nama peran;
            // `canListStaff` benar bila salah satunya dipegang, karena daftar
            // staf memang boleh dibaca oleh pemegang salah satu izin.
            canGrantStaff: platformStaffService.canGrant(session.user.id),
            canRevokeStaff: platformStaffService.canRevoke(session.user.id),
            canListStaff:
              platformStaffService.canGrant(session.user.id) ||
              platformStaffService.canRevoke(session.user.id),
            // Daftar peran yang boleh diberikan, dari kode (bukan dari DB label),
            // supaya formulir tidak pernah menawarkan peran yang ditolak server.
            platformRoles: PLATFORM_ROLE_CODES,
            regions: notifService.listRegions(),
            institutionTypes: INSTITUTION_TYPES
          }
        },
        200,
        baseHeaders
      );
    }

    /* ------------------------------------------------- Laporan pengguna (Bantuan & Masukan) */
    // Izin `platform:reports` diperiksa di service (`assertReports`), bukan
    // ditebak dari nama peran di sini. Tanpa izin: 403.
    if (url.pathname === '/api/platform/reports' && request.method === 'GET') {
      supportService.assertReports(session.user.id);
      return jsonResponse(
        {
          success: true,
          data: supportService.listForStaff({
            status: url.searchParams.get('status'),
            kind: url.searchParams.get('kind'),
            page: url.searchParams.get('page'),
            perPage: url.searchParams.get('perPage')
          }),
          summary: supportService.summary()
        },
        200,
        baseHeaders
      );
    }

    if (url.pathname === '/api/platform/reports/summary' && request.method === 'GET') {
      supportService.assertReports(session.user.id);
      return jsonResponse({ success: true, data: supportService.summary() }, 200, baseHeaders);
    }

    if (url.pathname.startsWith('/api/platform/reports/')) {
      supportService.assertReports(session.user.id);
      const sisa = url.pathname.slice('/api/platform/reports/'.length);
      const [rawId, aksi] = sisa.split('/');
      const reportId = decodeURIComponent(rawId || '');

      if (!aksi && request.method === 'GET') {
        return jsonResponse({ success: true, data: supportService.getForStaff(reportId) }, 200, baseHeaders);
      }

      if (aksi === 'status' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
        const data = supportService.changeStatus(reportId, body.data.status, session.user.id);
        return jsonResponse({ success: true, data }, 200, baseHeaders);
      }

      if (aksi === 'replies' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
        const data = supportService.addReply(reportId, body.data.body, body.data.visibility, session.user.id);
        return jsonResponse({ success: true, data }, 201, baseHeaders);
      }

      return jsonResponse({ success: false, error: 'Rute laporan tidak dikenal' }, 404, baseHeaders);
    }

    /* ------------------------------------------------- Staf platform (grant/revoke) */
    // Dua izin terpisah: `platform:staff:grant` untuk memberi, `platform:staff:revoke`
    // untuk mencabut. Daftar staf boleh dibaca oleh pemegang salah satunya.
    if (url.pathname === '/api/platform/staff' && request.method === 'GET') {
      if (!platformStaffService.canGrant(session.user.id) && !platformStaffService.canRevoke(session.user.id)) {
        return jsonResponse(
          { success: false, error: 'Izin pengelolaan staf platform tidak dimiliki akun ini' },
          403,
          baseHeaders
        );
      }
      return jsonResponse({ success: true, data: platformStaffService.list() }, 200, baseHeaders);
    }

    // Cari akun lewat email untuk mengisi formulir grant/revoke. Digerbangi
    // izin yang sama dengan daftar staf (salah satu dari grant/revoke), bukan
    // oleh izin baca pengguna biasa — jadi panel tidak bisa dipakai menebak
    // email siapa pun yang terdaftar.
    if (url.pathname === '/api/platform/staff/search' && request.method === 'GET') {
      if (!platformStaffService.canGrant(session.user.id) && !platformStaffService.canRevoke(session.user.id)) {
        return jsonResponse(
          { success: false, error: 'Izin pengelolaan staf platform tidak dimiliki akun ini' },
          403,
          baseHeaders
        );
      }
      const email = url.searchParams.get('email') || '';
      const found = platformStaffService.findUserByEmail(email);
      if (!found) {
        return jsonResponse({ success: false, error: 'Akun dengan email itu tidak ditemukan' }, 404, baseHeaders);
      }
      return jsonResponse({ success: true, data: found }, 200, baseHeaders);
    }

    if (url.pathname === '/api/platform/staff' && request.method === 'POST') {
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const data = platformStaffService.grant(session.user.id, body.data.userId, {
        roleCode: body.data.roleCode,
        confirmEmail: body.data.confirmEmail,
        reason: body.data.reason,
        ip: request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || null,
        ua: request.headers.get('user-agent') || null
      });
      return jsonResponse({ success: true, data }, 201, baseHeaders);
    }

    const staffMatch = url.pathname.match(/^\/api\/platform\/staff\/([^/]+)$/);
    if (staffMatch && request.method === 'DELETE') {
      const targetUserId = decodeURIComponent(staffMatch[1]);
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);
      const data = platformStaffService.revoke(session.user.id, targetUserId, body.data.roleCode, {
        reason: body.data.reason,
        ip: request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || null,
        ua: request.headers.get('user-agent') || null
      });
      return jsonResponse({ success: true, data }, 200, baseHeaders);
    }

    /* ------------------------------------------------- Pemeliharaan platform */
    if (url.pathname === '/api/platform/maintenance' && request.method === 'GET') {
      notifService.assertMaintenance(session.user.id);
      return jsonResponse(
        { success: true, data: maintenanceService.summary() },
        200,
        baseHeaders
      );
    }

    if (url.pathname === '/api/platform/maintenance/preview' && request.method === 'POST') {
      notifService.assertMaintenance(session.user.id);
      const body = await request.json();
      return jsonResponse(
        { success: true, data: maintenanceService.previewRecipients(body || {}) },
        200,
        baseHeaders
      );
    }

    if (url.pathname === '/api/platform/maintenance/test-push' && request.method === 'POST') {
      notifService.assertMaintenance(session.user.id);
      const body = await request.json().catch(() => ({}));
      const result = await maintenanceService.sendTestPush(session.user.id, body || {});
      return jsonResponse({ success: true, data: result }, 200, baseHeaders);
    }

    if (url.pathname === '/api/platform/maintenance/audit' && request.method === 'GET') {
      notifService.assertMaintenance(session.user.id);
      return jsonResponse(
        {
          success: true,
          data: maintenanceService.listAudit({ limit: url.searchParams.get('limit') || 30 })
        },
        200,
        baseHeaders
      );
    }

    if (url.pathname === '/api/platform/notifications' && request.method === 'POST') {
      notifService.assertNotifier(session.user.id);
      const body = await request.json();
      const result = await notifService.create(body, session.user.id);
      maintenanceService.recordAudit(session.user.id, {
        action: 'SEND_NOTIFICATION',
        summary: buildAuditSummary(result.notification),
        delivery: result.delivery
      });
      return jsonResponse({ success: true, data: result.notification, delivery: result.delivery }, 201, baseHeaders);
    }

    if (url.pathname === '/api/platform/notifications' && request.method === 'GET') {
      notifService.assertNotifier(session.user.id);
      return jsonResponse(
        {
          success: true,
          data: notifService.listAll({
            status: url.searchParams.get('status') || null,
            limit: url.searchParams.get('limit') || 100
          }),
          regions: notifService.listRegions(),
          institutionTypes: INSTITUTION_TYPES
        },
        200,
        baseHeaders
      );
    }

    const platformNotifMatch = url.pathname.match(/^\/api\/platform\/notifications\/([^/]+)$/);
    if (platformNotifMatch) {
      const notificationId = platformNotifMatch[1];
      notifService.assertNotifier(session.user.id);

      if (request.method === 'DELETE') {
        // Nonaktifkan (bukan hapus permanen) agar riwayat pengguna tetap utuh
        return jsonResponse(
          { success: true, data: notifService.deactivate(notificationId, session.user.id) },
          200,
          baseHeaders
        );
      }

      if (request.method === 'GET') {
        const notification = notifService.getById(notificationId);
        if (!notification) return jsonResponse({ success: false, error: 'Notifikasi tidak ditemukan' }, 404, baseHeaders);
        return jsonResponse({ success: true, data: notification }, 200, baseHeaders);
      }
    }

    // --- Backup & Restore data organisasi ---
    // Ekspor data organisasi yang difilter berdasarkan organization pengguna yang login.
    if (url.pathname === '/api/user/backup/export' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);

      const body = await request.json().catch(() => ({}));
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password || password.length < 4) {
        return jsonResponse(
          { success: false, error: 'Password backup minimal 4 karakter' },
          400,
          baseHeaders
        );
      }

      // Konteks organisasi/unit datang dari klien tetapi SELALU diverifikasi
      // ulang lewat `resolveContext()`: nilai itu hanya preferensi, bukan izin.
      // Dulu endpoint ini memakai `userUnits[0]` — organisasi pertama yang
      // kebetulan terurut — sehingga pengguna dengan dua organisasi selalu
      // mencadangkan organisasi yang salah tanpa bisa memilih.
      const context = await rbacService.resolveContext(session.user.id, {
        organizationId: body.organizationId ?? body.organization_id,
        unitId: body.unitId ?? body.unit_id
      });
      if (!context.organizationId) {
        return jsonResponse(
          {
            success: false,
            error: 'Organisasi tidak ditemukan atau Anda tidak menjadi anggota aktif di dalamnya'
          },
          403,
          baseHeaders
        );
      }

      // Periksa izin backup export pada TINGKAT ORGANISASI (ADR 0002 Fase 4).
      // Dulu di sini `hasPermission(userId, context.unitId, …)`: cukup menjadi
      // OWNER di satu unit untuk mengunduh data seluruh organisasi. Sejak
      // migrasi 0013 izinnya hanya dipegang ORG_OWNER dan dibaca dari
      // `organization_memberships`, jadi yang berhak adalah pengelola
      // organisasi — termasuk yang bukan anggota unit mana pun.
      const hasExportPerm = await rbacService.hasOrganizationPermission(
        session.user.id,
        context.organizationId,
        'organization:backup:export'
      );
      if (!hasExportPerm) {
        return jsonResponse(
          { success: false, error: 'Anda tidak memiliki izin untuk mengekspor backup organisasi' },
          403,
          baseHeaders
        );
      }

      try {
        const backup = await exportBackup(db, password, context.organizationId);
        return new Response(backup, {
          status: 200,
          headers: {
            ...baseHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="amanah-backup-${new Date()
              .toISOString()
              .slice(0, 10)}.json"`
          }
        });
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    // Impor / restore dari file backup terenkripsi.
    // mode: 'empty' — ke organisasi kosong (idempotent)
    //       'merge' — tambah ke organisasi berisi data (idempotent upsert)
    //       'replace' — ganti organisasi penuh (butuh konfirmasi eksplis, hanya owner)
    // Menyertakan validasi identitas organisasi, parameter binding, dan transaksi atomic.
    if (url.pathname === '/api/user/backup/import' && request.method === 'POST') {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);

      const body = await request.json().catch(() => ({}));
      const password = typeof body.password === 'string' ? body.password : '';
      const payload = typeof body.backup === 'string' ? body.backup : '';
      if (!password) {
        return jsonResponse({ success: false, error: 'Password backup wajib diisi' }, 400, baseHeaders);
      }
      if (!payload) {
        return jsonResponse({ success: false, error: 'Isi file backup wajib diisi' }, 400, baseHeaders);
      }

      // Konteks diverifikasi ulang di server; `organizationId` dari body hanya
      // preferensi. Impor menulis ke organisasi konteks, jadi memakai tebakan
      // "unit pertama" bisa memulihkan data ke tenant yang salah.
      const context = await rbacService.resolveContext(session.user.id, {
        organizationId: body.organizationId ?? body.organization_id,
        unitId: body.unitId ?? body.unit_id
      });
      if (!context.organizationId) {
        return jsonResponse(
          {
            success: false,
            error: 'Organisasi tidak ditemukan atau Anda tidak menjadi anggota aktif di dalamnya'
          },
          403,
          baseHeaders
        );
      }

      // Periksa izin backup import pada TINGKAT ORGANISASI (ADR 0002 Fase 4).
      // Alasannya sama dengan export: memulihkan berkas menimpa data seluruh
      // organisasi, bukan satu unit.
      const hasImportPerm = await rbacService.hasOrganizationPermission(
        session.user.id,
        context.organizationId,
        'organization:backup:import'
      );
      if (!hasImportPerm) {
        return jsonResponse(
          { success: false, error: 'Anda tidak memiliki izin untuk memulihkan backup organisasi' },
          403,
          baseHeaders
        );
      }

      // Validasi mode berdasarkan organisasi
      let mode = typeof body.mode === 'string' ? body.mode.trim() : 'empty';
      if (mode !== 'empty' && mode !== 'merge' && mode !== 'replace') {
        mode = 'empty';
      }

      try {
        const result = await importBackup(
          payload, password, db, session.sessionId, mode, {
            organizationId: context.organizationId,
            organizationName: context.organization?.organization_name || null,
            // Identitas pemulih berasal dari sesi yang sudah lolos RBAC, bukan
            // dari body/isian. Dipakai validasi kepemilikan: peran ORG_OWNER di
            // file hanya boleh diberikan kepada dirinya atau pengelola yang
            // sudah ada, tidak kepada akun sembarang di dalam file.
            actorUserId: session.user.id
          }
        );
        return jsonResponse({ success: true, data: result }, 200, baseHeaders);
      } catch (e) {
        return jsonResponse({ success: false, error: e.message }, 400, baseHeaders);
      }
    }

    /* ==============================================================
     * KEUANGAN (akun, kategori, transaksi, pengaturan, tutup buku)
     *
     * Aturan yang mengikat blok ini (docs/security/keuangan-otorisasi.md):
     *
     *   1. `FinanceService` TIDAK memeriksa izin (§7a). Setiap rute di sini
     *      memeriksa izin SEBELUM memanggil layanan — tanpa itu, siapa pun yang
     *      login bisa mencatat dan menyetujui transaksi.
     *   2. `finance:view`, `finance:record`, `finance:approve` adalah izin
     *      TINGKAT UNIT (`role_permissions` per peran unit), sedangkan
     *      `hasOrganizationPermission()` membacanya dari
     *      `organization_memberships` dan karena itu selalu false. Jadi izin
     *      unit diperiksa dengan `hasPermission(user, unitId, …)` pada unit
     *      konteks. Tiga jenis izin yang menurut migrasi 0034 memang dipegang
     *      ORG_OWNER (`finance:settings`, `finance:close`,
     *      `finance:period:view`) menerima jalur organisasi juga.
     *   3. `reopen` TIDAK diberi syarat izin di rute: `reopenPeriod` membaca
     *      peran `ORG_OWNER` dari `organization_memberships` dan itu keputusan
     *      domain (§2). Menambahkan syarat izin di sini akan menyamarkan alasan
     *      kenapa jalurnya berbeda.
     *   4. Konteks (`organizationId`/`unitId`) selalu dibangun ulang lewat
     *      `resolveContext()`, tidak pernah dipercaya dari body/query (§3).
     *   5. Galat `FinanceError` tidak diterjemahkan ulang di sini: ia membawa
     *      `status` dan `code`, dan penangkap terakhir mengubahnya menjadi
     *      jawaban HTTP yang sama (§6.2).
     * ============================================================== */
    if (url.pathname.startsWith('/api/finance/')) {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);

      /**
       * Penjaga akses keuangan: verifikasi konteks + izin.
       *
       * `allowOrganization` dipakai HANYA untuk izin yang memang diberikan pada
       * tingkat organisasi (migrasi 0034). `requireUnit` dipakai untuk endpoint
       * tulis: mencatat kas adalah tindakan di dalam satu unit, jadi konteks
       * tanpa unit ditolak alih-alih diam-diam memilih unit pertama.
       */
      const financeGuard = async ({ permission, organizationId, unitId, requireUnit = false, allowOrganization = false }) => {
        const context = await rbacService.resolveContext(session.user.id, { organizationId, unitId });
        if (!context.organizationId) {
          return {
            ok: false,
            response: jsonResponse(
              {
                success: false,
                error: 'Organisasi tidak ditemukan atau keanggotaan Anda di sana sudah tidak aktif'
              },
              403,
              baseHeaders
            )
          };
        }
        if (requireUnit && !context.unitId) {
          return {
            ok: false,
            response: jsonResponse(
              {
                success: false,
                error: 'Pilih unit lebih dulu: pencatatan dan persetujuan keuangan dilakukan di dalam unit'
              },
              400,
              baseHeaders
            )
          };
        }

        // `permission === null` berarti rute ini sengaja tidak memeriksa izin
        // di sini (hanya `reopen`, yang aturannya ada di layanan).
        if (permission) {
          const allowedByUnit = context.unitId
            ? await rbacService.hasPermission(session.user.id, context.unitId, permission)
            : false;
          const allowedByOrganization = allowOrganization && !allowedByUnit
            ? await rbacService.hasOrganizationPermission(session.user.id, context.organizationId, permission)
            : false;

          if (!allowedByUnit && !allowedByOrganization) {
            return {
              ok: false,
              response: jsonResponse(
                { success: false, error: 'Anda tidak memiliki izin untuk tindakan keuangan ini' },
                403,
                baseHeaders
              )
            };
          }
        }

        return { ok: true, context };
      };

      const financeOrganizationId = (body) =>
        (body && (body.organizationId ?? body.organization_id)) || url.searchParams.get('organization_id') || url.searchParams.get('organizationId') || undefined;
      const financeUnitId = (body) =>
        (body && (body.unitId ?? body.unit_id)) || url.searchParams.get('unit_id') || url.searchParams.get('unitId') || undefined;

      /* --------------------------------------------------- akun kas */
      if (url.pathname === '/api/finance/accounts' && request.method === 'GET') {
        const guard = await financeGuard({
          permission: 'finance:view',
          organizationId: financeOrganizationId(null),
          unitId: financeUnitId(null)
        });
        if (!guard.ok) return guard.response;

        const accounts = financeService.listAccounts({
          organizationId: guard.context.organizationId,
          // Akun kas selalu milik satu unit. Menyaring dengan unit konteks
          // membuat saldo yang ditampilkan hanya berisi kas yang boleh dilihat
          // pemegang izin unit itu, bukan kas seluruh yayasan.
          unitId: guard.context.unitId || null,
          includeInactive: url.searchParams.get('include_inactive') === 'true'
        });
        return jsonResponse({ success: true, data: { accounts } }, 200, baseHeaders);
      }

      /* ----------------------------------------------- kategori kas */
      if (url.pathname === '/api/finance/categories' && request.method === 'GET') {
        const guard = await financeGuard({
          permission: 'finance:view',
          organizationId: financeOrganizationId(null),
          unitId: financeUnitId(null)
        });
        if (!guard.ok) return guard.response;

        const categories = financeService.listCategories({
          organizationId: guard.context.organizationId,
          direction: url.searchParams.get('direction') || null,
          includeInactive: url.searchParams.get('include_inactive') === 'true'
        });
        return jsonResponse({ success: true, data: { categories } }, 200, baseHeaders);
      }

      if (url.pathname === '/api/finance/accounts' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Data induk kas adalah wewenang pengelola keuangan di dalam unit, bukan
        // sekadar pembaca: `finance:settings` dipakai karena yang memegangnya
        // (KETUA, OWNER) adalah yang menata pembukuan unit. `requireUnit` tetap
        // dipasang supaya akun tidak lahir tanpa unit yang jelas.
        const guard = await financeGuard({
          permission: 'finance:settings',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          requireUnit: true
        });
        if (!guard.ok) return guard.response;

        const account = await financeService.createAccount({
          organizationId: guard.context.organizationId,
          // `unitId` SELALU dari konteks: body tidak boleh menitipkan akun ke
          // unit lain yang tidak diperiksa izinnya.
          unitId: guard.context.unitId,
          code: body.data.code,
          name: body.data.name,
          accountType: body.data.accountType ?? body.data.account_type ?? 'CASH',
          fundRestriction: body.data.fundRestriction ?? body.data.fund_restriction ?? 'UNRESTRICTED',
          fundPurpose: body.data.fundPurpose ?? body.data.fund_purpose ?? null,
          bankName: body.data.bankName ?? body.data.bank_name ?? null,
          accountNumber: body.data.accountNumber ?? body.data.account_number ?? null,
          openingBalance: Number(body.data.openingBalance ?? body.data.opening_balance ?? 0),
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: account }, 201, baseHeaders);
      }

      const accountMatch = url.pathname.match(/^\/api\/finance\/accounts\/([^/]+)$/);
      if (accountMatch && request.method === 'GET') {
        const guard = await financeGuard({
          permission: 'finance:view',
          organizationId: financeOrganizationId(null),
          unitId: financeUnitId(null)
        });
        if (!guard.ok) return guard.response;

        const account = financeService.getAccount({
          organizationId: guard.context.organizationId,
          accountId: accountMatch[1]
        });
        return jsonResponse({ success: true, data: account }, 200, baseHeaders);
      }

      if (url.pathname === '/api/finance/categories' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await financeGuard({
          permission: 'finance:settings',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          requireUnit: true
        });
        if (!guard.ok) return guard.response;

        const category = await financeService.createCategory({
          organizationId: guard.context.organizationId,
          code: body.data.code,
          name: body.data.name,
          direction: body.data.direction,
          parentId: body.data.parentId ?? body.data.parent_id ?? null,
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: category }, 201, baseHeaders);
      }

      const categoryMatch = url.pathname.match(/^\/api\/finance\/categories\/([^/]+)$/);
      if (categoryMatch && request.method === 'PUT') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await financeGuard({
          permission: 'finance:settings',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          requireUnit: true
        });
        if (!guard.ok) return guard.response;

        const category = await financeService.setCategoryActive({
          organizationId: guard.context.organizationId,
          categoryId: categoryMatch[1],
          isActive: body.data.isActive ?? body.data.is_active,
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: category }, 200, baseHeaders);
      }

      /* ------------------------------------------------- transaksi */
      if (url.pathname === '/api/finance/transactions' && request.method === 'GET') {
        // Tanpa `requireUnit`: membaca daftar hanya menuntut izin, dan izin
        // `finance:view` adalah izin unit — pemegangnya selalu punya unit di
        // konteks, jadi daftar tidak pernah dijalankan dengan unit kosong dan
        // tidak bisa membocorkan transaksi unit lain. Yang tidak punya izin
        // (mis. ORG_OWNER tanpa keanggotaan unit) dijawab 403 di penjaga.
        const guard = await financeGuard({
          permission: 'finance:view',
          organizationId: financeOrganizationId(null),
          unitId: financeUnitId(null)
        });
        if (!guard.ok) return guard.response;

        // `status` boleh diulang (`?status=PENDING&status=APPROVED`) atau
        // dipisah koma; nama parameter `statuses` diterima juga.
        const rawStatus = [
          ...url.searchParams.getAll('status'),
          ...url.searchParams.getAll('statuses')
        ]
          .filter((v) => typeof v === 'string' && v.length > 0)
          .flatMap((v) => v.split(','))
          .map((v) => v.trim())
          .filter(Boolean);

        const transactions = financeService.listTransactions({
          organizationId: guard.context.organizationId,
          // Daftar transaksi selalu dipersempit ke unit konteks: izin yang
          // diperiksa adalah izin unit itu, bukan izin seluruh organisasi.
          unitId: guard.context.unitId,
          accountId: url.searchParams.get('account_id') || url.searchParams.get('accountId') || null,
          categoryId: url.searchParams.get('category_id') || url.searchParams.get('categoryId') || null,
          direction: url.searchParams.get('direction') || null,
          status: rawStatus.length > 0 ? rawStatus : null,
          start: url.searchParams.get('start') || null,
          end: url.searchParams.get('end') || null,
          limit: url.searchParams.get('limit') || undefined,
          // Halaman berikutnya: `offset` diteruskan apa adanya; layanan yang
          // menjepitnya ke 0 ke atas, jadi klien tidak bisa memakai angka
          // negatif untuk "tidak sengaja" kembali ke halaman pertama.
          offset: url.searchParams.get('offset') || undefined
        });
        return jsonResponse({ success: true, data: { transactions } }, 200, baseHeaders);
      }

      if (url.pathname === '/api/finance/transactions' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await financeGuard({
          permission: 'finance:record',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          requireUnit: true
        });
        if (!guard.ok) return guard.response;

        const transaction = await financeService.recordTransaction({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          accountId: body.data.accountId ?? body.data.account_id,
          direction: body.data.direction,
          // Nominal dari JSON bisa berupa string ("150000") atau float; layanan
          // menuntut bilangan bulat > 0 dan menolak sisanya dengan 400.
          amount: typeof body.data.amount === 'string' ? Number(body.data.amount) : body.data.amount,
          occurredOn: body.data.occurredOn ?? body.data.occurred_on,
          description: body.data.description,
          categoryId: body.data.categoryId ?? body.data.category_id ?? null,
          counterparty: body.data.counterparty ?? null,
          restrictionPurpose: body.data.restrictionPurpose ?? body.data.restriction_purpose ?? null,
          clientKey: body.data.clientKey ?? body.data.client_key ?? null,
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: transaction }, 201, baseHeaders);
      }

      /* ------------------------------------------ ajukan (DRAFT → PENDING) */
      // Ditaruh SEBELUM blok aksi umum karena izinnya berbeda: mengajukan
      // adalah tindakan pencatat (`finance:record`), bukan penyetuju.
      const financeSubmitMatch = url.pathname.match(
        /^\/api\/finance\/transactions\/([^/]+)\/submit$/
      );
      if (financeSubmitMatch && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await financeGuard({
          permission: 'finance:record',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          requireUnit: true
        });
        if (!guard.ok) return guard.response;

        const result = await financeService.submitTransaction({
          organizationId: guard.context.organizationId,
          transactionId: financeSubmitMatch[1],
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: result }, 200, baseHeaders);
      }

      /* ---------------------------- setujui / tolak / batalkan / balik */
      const financeActionMatch = url.pathname.match(
        /^\/api\/finance\/transactions\/([^/]+)\/(approve|reject|void|reversal)$/
      );
      if (financeActionMatch && request.method === 'POST') {
        const transactionId = financeActionMatch[1];
        const action = financeActionMatch[2];
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Membatalkan (VOID) dan membalik mengubah angka saldo, jadi izinnya
        // sama dengan menyetujui (§7a). Yang perlu izin `finance:approve`
        // hanyalah approve/reject/void; pembalik adalah pencatatan transaksi
        // baru, tetapi ia juga mengubah saldo → tetap izin menyetujui.
        const guard = await financeGuard({
          permission: 'finance:approve',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          requireUnit: true
        });
        if (!guard.ok) return guard.response;

        if (action === 'approve') {
          const result = await financeService.approveTransaction({
            organizationId: guard.context.organizationId,
            transactionId,
            actorUserId: session.user.id
          });
          return jsonResponse({ success: true, data: result }, 200, baseHeaders);
        }

        if (action === 'reject') {
          const result = await financeService.rejectTransaction({
            organizationId: guard.context.organizationId,
            transactionId,
            actorUserId: session.user.id,
            reason: body.data.reason
          });
          return jsonResponse({ success: true, data: result }, 200, baseHeaders);
        }

        if (action === 'void') {
          const result = await financeService.voidTransaction({
            organizationId: guard.context.organizationId,
            transactionId,
            actorUserId: session.user.id,
            reason: body.data.reason
          });
          return jsonResponse({ success: true, data: result }, 200, baseHeaders);
        }

        const result = await financeService.createReversal({
          organizationId: guard.context.organizationId,
          transactionId,
          occurredOn: body.data.occurredOn ?? body.data.occurred_on ?? null,
          actorUserId: session.user.id,
          description: body.data.description ?? null
        });
        return jsonResponse({ success: true, data: result }, 201, baseHeaders);
      }

      /* ------------------------------------------------ pengaturan */
      if (url.pathname === '/api/finance/settings' && request.method === 'GET') {
        const guard = await financeGuard({
          permission: 'finance:view',
          organizationId: financeOrganizationId(null),
          unitId: financeUnitId(null),
          allowOrganization: true
        });
        if (!guard.ok) return guard.response;

        return jsonResponse(
          { success: true, data: financeService.getSettings({ organizationId: guard.context.organizationId }) },
          200,
          baseHeaders
        );
      }

      if (url.pathname === '/api/finance/settings' && request.method === 'PUT') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // `finance:settings` diberikan kepada ORG_OWNER pada TINGKAT ORGANISASI
        // (migrasi 0034), jadi jalur organisasi memang harus diterima di sini.
        const guard = await financeGuard({
          permission: 'finance:settings',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          allowOrganization: true
        });
        if (!guard.ok) return guard.response;

        const settings = await financeService.updateSettings({
          organizationId: guard.context.organizationId,
          actorUserId: session.user.id,
          approvalMode: body.data.approvalMode ?? body.data.approval_mode ?? null,
          strictThreshold: body.data.strictThreshold ?? body.data.strict_threshold ?? null,
          requireSeparateApprover: body.data.requireSeparateApprover ?? body.data.require_separate_approver ?? null,
          periodCloseMode: body.data.periodCloseMode ?? body.data.period_close_mode ?? null
        });
        return jsonResponse({ success: true, data: settings }, 200, baseHeaders);
      }

      /* ------------------------------------------- periode tutup buku */
      if (url.pathname === '/api/finance/periods' && request.method === 'GET') {
        const guard = await financeGuard({
          permission: 'finance:period:view',
          organizationId: financeOrganizationId(null),
          unitId: financeUnitId(null),
          allowOrganization: true
        });
        if (!guard.ok) return guard.response;

        const status = url.searchParams.get('status') || null;
        if (status && status !== 'OPEN' && status !== 'CLOSED') {
          return jsonResponse({ success: false, error: 'Status periode harus OPEN atau CLOSED' }, 400, baseHeaders);
        }

        const periods = financeService.listPeriods({
          organizationId: guard.context.organizationId,
          accountId: url.searchParams.get('account_id') || url.searchParams.get('accountId') || null,
          status,
          limit: url.searchParams.get('limit') || undefined
        });
        return jsonResponse({ success: true, data: { periods } }, 200, baseHeaders);
      }

      if (url.pathname === '/api/finance/periods' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await financeGuard({
          permission: 'finance:close',
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data),
          allowOrganization: true
        });
        if (!guard.ok) return guard.response;

        const period = await financeService.closePeriod({
          organizationId: guard.context.organizationId,
          accountId: body.data.accountId ?? body.data.account_id ?? null,
          periodStart: body.data.periodStart ?? body.data.period_start,
          periodEnd: body.data.periodEnd ?? body.data.period_end ?? null,
          periodKind: body.data.periodKind ?? body.data.period_kind ?? 'MONTHLY',
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: period }, 201, baseHeaders);
      }

      const reopenMatch = url.pathname.match(/^\/api\/finance\/periods\/([^/]+)\/reopen$/);
      if (reopenMatch && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Tanpa syarat izin: `reopenPeriod` sendiri yang memeriksa peran
        // ORG_OWNER (§2 dokumen). Di sini hanya konteks yang diverifikasi.
        const guard = await financeGuard({
          permission: null,
          organizationId: financeOrganizationId(body.data),
          unitId: financeUnitId(body.data)
        });
        if (!guard.ok) return guard.response;

        const period = await financeService.reopenPeriod({
          organizationId: guard.context.organizationId,
          periodId: reopenMatch[1],
          actorUserId: session.user.id,
          reason: body.data.reason
        });
        return jsonResponse({ success: true, data: period }, 200, baseHeaders);
      }
    }

    /* ==================================================================== */
    /* ============================ INVENTARIS ============================ */
    /* ==================================================================== */
    /**
     * Rute `/api/inventory/*` — data induk barang dan stok opname.
     *
     * Aturan yang sama seperti blok keuangan di atas:
     *   1. `InventoryService` tidak memeriksa izin; izin ditegakkan DI SINI.
     *   2. Semua izin inventaris adalah IZIN UNIT (`inventory:*` ada di
     *      `role_permissions` per peran unit). Karena itu penjaga memakai
     *      `context.unitId`, tidak pernah `hasOrganizationPermission()` —
     *      memakainya di sini akan selalu bernilai `false` dan menutup rute
     *      untuk semua orang.
     *   3. `organizationId`/`unitId` dari body atau query hanya preferensi;
     *      `resolveContext()` membangun ulang konteksnya dari database.
     *   4. `recordedQty`, `status`, dan angka stok TIDAK dibaca dari body:
     *      semuanya dihitung layanan/database.
     *   5. `InventoryError` membawa `status` + `code`; penangkap terakhir
     *      menerjemahkannya menjadi jawaban HTTP yang sama.
     */
    if (url.pathname.startsWith('/api/inventory/')) {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);

      const inventoryGuard = async ({ permission, organizationId, unitId, requireUnit = false }) => {
        const context = await rbacService.resolveContext(session.user.id, { organizationId, unitId });
        if (!context.organizationId) {
          return {
            ok: false,
            reason: 'NO_CONTEXT',
            response: jsonResponse(
              {
                success: false,
                error: 'Organisasi tidak ditemukan atau keanggotaan Anda di sana sudah tidak aktif'
              },
              403,
              baseHeaders
            )
          };
        }
        if (requireUnit && !context.unitId) {
          return {
            ok: false,
            reason: 'NO_UNIT',
            response: jsonResponse(
              {
                success: false,
                error: 'Pilih unit lebih dulu: pencatatan inventaris dilakukan di dalam unit'
              },
              400,
              baseHeaders
            )
          };
        }

        const allowed = context.unitId
          ? await rbacService.hasPermission(session.user.id, context.unitId, permission)
          : false;
        if (!allowed) {
          return {
            ok: false,
            reason: 'NO_PERMISSION',
            response: jsonResponse(
              { success: false, error: 'Anda tidak memiliki izin untuk tindakan inventaris ini' },
              403,
              baseHeaders
            )
          };
        }
        return { ok: true, context };
      };

      const invOrganizationId = (body) =>
        (body && (body.organizationId ?? body.organization_id)) ||
        url.searchParams.get('organization_id') ||
        url.searchParams.get('organizationId') ||
        undefined;
      const invUnitId = (body) =>
        (body && (body.unitId ?? body.unit_id)) ||
        url.searchParams.get('unit_id') ||
        url.searchParams.get('unitId') ||
        undefined;
      /** Query string "true"/"1"/"ya" → true; selain itu false. */
      const queryFlag = (name) => {
        const raw = url.searchParams.get(name);
        return raw === '1' || raw === 'true' || raw === 'ya';
      };

      /**
       * Konteks otorisasi sebuah sumber daya: organisasi + unit PEMILIKNYA.
       *
       * Rute DETAIL tidak pernah memakai `organization_id`/`unit_id` dari klien
       * sebagai konteks: parameter itu hanya preferensi pada rute DAFTAR, dan
       * pada rute detail ia bisa dipakai untuk memindahkan pemeriksaan ke unit
       * yang izinnya dimiliki penanya («punya izin di unit A, membaca data unit
       * B»). Di sini sumbernya satu: baris sumber daya itu sendiri.
       *
       * Fungsi ini hanya membaca baris; keanggotaan dan izin tetap diputuskan
       * `inventoryGuard` lewat `resolveContext()` + `hasPermission()`.
       */
      const invOwnerContext = (owner) => ({
        organizationId: owner.organizationId,
        unitId: owner.unitId
      });

      /**
       * Apakah klien menyebut konteks tenant yang BERBEDA dari pemilik sumber
       * daya? Mengembalikan `null` bila tidak ada pertentangan.
       *
       * Dipakai SESUDAH penjaga lolos: penanya sudah terbukti berhak, jadi
       * menjawab terang-terangan tidak membocorkan apa pun. Yang dicegah adalah
       * kekeliruan yang diam-diam «berhasil» — mis. UI lama mengirim unit lama
       * lalu menampilkan data unit lain seolah-olah itu unitnya.
       */
      const invContextMismatch = (owner, body) => {
        const org = invOrganizationId(body) || null;
        const unit = invUnitId(body) || null;
        if (org && org !== owner.organizationId) return 'organization';
        if (unit && unit !== owner.unitId) return 'unit';
        return null;
      };

      /**
       * Jawaban penjaga untuk rute DETAIL.
       *
       * `NO_CONTEXT` berarti penanya bukan anggota aktif organisasi pemilik
       * sumber daya. Di rute daftar itu 403; di rute detail 403 akan
       * membocorkan bahwa id itu ada, jadi jawabannya SAMA dengan id yang tidak
       * ada — kebijakan yang sama dengan «opname organisasi lain dijawab 404,
       * bukan 403». `NO_PERMISSION` tetap 403: penanya anggota organisasi itu,
       * jadi keberadaan sumber daya di organisasinya bukan rahasia; yang
       * kurang hanyalah izin pada unit pemiliknya.
       */
      const invDetailDeny = (guard, notFoundMessage) =>
        guard.reason === 'NO_CONTEXT'
          ? jsonResponse({ success: false, error: notFoundMessage }, 404, baseHeaders)
          : guard.response;

      /* ------------------------------------------------- data induk barang */

      if (url.pathname === '/api/inventory/items' && request.method === 'GET') {
        const guard = await inventoryGuard({
          permission: 'inventory:view',
          organizationId: invOrganizationId(null),
          unitId: invUnitId(null)
        });
        if (!guard.ok) return guard.response;

        const items = inventoryService.listItems({
          organizationId: guard.context.organizationId,
          unitId: url.searchParams.get('unit_id') || url.searchParams.get('unitId') || null,
          kind: url.searchParams.get('kind') || null,
          includeInactive: queryFlag('include_inactive') || queryFlag('includeInactive'),
          lowStockOnly: queryFlag('low_stock') || queryFlag('lowStock'),
          search: url.searchParams.get('q') || null,
          limit: url.searchParams.get('limit') || undefined
        });
        return jsonResponse({ success: true, data: { items } }, 200, baseHeaders);
      }

      if (url.pathname === '/api/inventory/items' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Menambah data induk barang = `inventory:manage` (BENDAHARA, OWNER).
        const guard = await inventoryGuard({
          permission: 'inventory:manage',
          organizationId: invOrganizationId(body.data),
          unitId: invUnitId(body.data)
        });
        if (!guard.ok) return guard.response;

        const item = await inventoryService.createItem({
          organizationId: guard.context.organizationId,
          // Unit diambil dari KONTEKS, bukan dari body: kalau klien boleh
          // memilih unit, barang bisa dimasukkan ke unit yang bukan haknya.
          unitId: guard.context.unitId || null,
          sku: body.data.sku ?? null,
          name: body.data.name,
          category: body.data.category ?? null,
          kind: body.data.kind ?? 'WAKAF',
          isRestricted: body.data.isRestricted ?? body.data.is_restricted ?? true,
          uom: body.data.uom ?? 'pcs',
          minStock: body.data.minStock ?? body.data.min_stock ?? 0,
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: item }, 201, baseHeaders);
      }

      const itemMatch = url.pathname.match(/^\/api\/inventory\/items\/([^/]+)$/);
      if (itemMatch && request.method === 'GET') {
        // Urutan rute DETAIL: (1) ambil baris sumber dayanya, (2) 404 bila tidak
        // ada — sebelum apa pun diperiksa, jadi jawabannya tidak bergantung pada
        // keanggotaan penanya, (3) turunkan konteks dari PEMILIK baris itu,
        // (4) penjaga (`hasPermission` pada unit pemilik), (5) baru datanya.
        // Parameter `organization_id`/`unit_id` klien TIDAK dipakai sebagai
        // konteks di sini: memakainya berarti penanya bisa memindahkan
        // pemeriksaan ke unit yang izinnya ia pegang.
        const owner = inventoryService.findItemOwner({ itemId: itemMatch[1] });
        if (!owner) {
          return jsonResponse({ success: false, error: 'Barang tidak ditemukan' }, 404, baseHeaders);
        }

        const guard = await inventoryGuard({
          permission: 'inventory:view',
          ...invOwnerContext(owner)
        });
        if (!guard.ok) return invDetailDeny(guard, 'Barang tidak ditemukan');

        const clash = invContextMismatch(owner, null);
        if (clash) {
          return jsonResponse(
            { success: false, error: 'Konteks organisasi/unit tidak sesuai dengan pemilik barang ini' },
            409,
            baseHeaders
          );
        }

        const item = inventoryService.getItem({
          organizationId: owner.organizationId,
          itemId: itemMatch[1]
        });
        return jsonResponse({ success: true, data: item }, 200, baseHeaders);
      }

      if (itemMatch && request.method === 'PUT') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await inventoryGuard({
          permission: 'inventory:manage',
          organizationId: invOrganizationId(body.data),
          unitId: invUnitId(body.data)
        });
        if (!guard.ok) return guard.response;

        const item = await inventoryService.updateItem({
          organizationId: guard.context.organizationId,
          itemId: itemMatch[1],
          sku: body.data.sku,
          name: body.data.name,
          category: body.data.category,
          kind: body.data.kind,
          isRestricted: body.data.isRestricted ?? body.data.is_restricted,
          uom: body.data.uom,
          minStock: body.data.minStock ?? body.data.min_stock,
          isActive: body.data.isActive ?? body.data.is_active,
          actorUserId: session.user.id
        });
        return jsonResponse({ success: true, data: item }, 200, baseHeaders);
      }

      /* ------------------------------------------------------- stok opname */

      if (url.pathname === '/api/inventory/stocktakes' && request.method === 'GET') {
        const guard = await inventoryGuard({
          permission: 'inventory:view',
          organizationId: invOrganizationId(null),
          unitId: invUnitId(null)
        });
        if (!guard.ok) return guard.response;

        const status = url.searchParams.get('status') || null;
        if (status && status !== 'DRAFT' && status !== 'COMPLETED') {
          return jsonResponse(
            { success: false, error: 'Status stok opname harus DRAFT atau COMPLETED' },
            400,
            baseHeaders
          );
        }

        const stocktakes = inventoryService.listStocktakes({
          organizationId: guard.context.organizationId,
          unitId: url.searchParams.get('unit_id') || url.searchParams.get('unitId') || null,
          status,
          limit: url.searchParams.get('limit') || undefined
        });
        return jsonResponse({ success: true, data: { stocktakes } }, 200, baseHeaders);
      }

      if (url.pathname === '/api/inventory/stocktakes' && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Memulai hitung fisik = `inventory:stocktake` (BENDAHARA, KETUA, OWNER).
        const guard = await inventoryGuard({
          permission: 'inventory:stocktake',
          organizationId: invOrganizationId(body.data),
          unitId: invUnitId(body.data)
        });
        if (!guard.ok) return guard.response;

        const stocktake = await inventoryService.createStocktake({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId || null,
          locationId: body.data.locationId ?? body.data.location_id ?? null,
          periodLabel: body.data.periodLabel ?? body.data.period_label ?? null,
          notes: body.data.notes ?? null,
          // Petugas yang menghitung selalu sesi yang sedang login.
          performedBy: session.user.id
        });
        return jsonResponse({ success: true, data: stocktake }, 201, baseHeaders);
      }

      const stocktakeMatch = url.pathname.match(/^\/api\/inventory\/stocktakes\/([^/]+)$/);
      if (stocktakeMatch && request.method === 'GET') {
        // Urutan yang sama dengan detail barang: baris dulu → 404 bila tidak ada
        // → konteks dari PEMILIK opname (bukan dari query klien) → penjaga →
        // data. Penanya dari organisasi lain jatuh di `NO_CONTEXT`, yang di
        // rute detail dijawab 404 supaya keberadaan id tidak bocor.
        const owner = inventoryService.findStocktakeOwner({ stocktakeId: stocktakeMatch[1] });
        if (!owner) {
          return jsonResponse({ success: false, error: 'Stok opname tidak ditemukan' }, 404, baseHeaders);
        }

        const guard = await inventoryGuard({
          permission: 'inventory:view',
          ...invOwnerContext(owner)
        });
        if (!guard.ok) return invDetailDeny(guard, 'Stok opname tidak ditemukan');

        const clash = invContextMismatch(owner, null);
        if (clash) {
          return jsonResponse(
            { success: false, error: 'Konteks organisasi/unit tidak sesuai dengan pemilik stok opname ini' },
            409,
            baseHeaders
          );
        }

        const stocktake = inventoryService.getStocktake({
          organizationId: owner.organizationId,
          stocktakeId: stocktakeMatch[1]
        });
        return jsonResponse({ success: true, data: stocktake }, 200, baseHeaders);
      }

      const stocktakeLineMatch = url.pathname.match(/^\/api\/inventory\/stocktakes\/([^/]+)\/lines$/);
      if (stocktakeLineMatch && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        const guard = await inventoryGuard({
          permission: 'inventory:stocktake',
          organizationId: invOrganizationId(body.data),
          unitId: invUnitId(body.data)
        });
        if (!guard.ok) return guard.response;

        const stocktake = await inventoryService.addLine({
          organizationId: guard.context.organizationId,
          stocktakeId: stocktakeLineMatch[1],
          itemId: body.data.itemId ?? body.data.item_id,
          physicalQty: body.data.physicalQty ?? body.data.physical_qty,
          reason: body.data.reason ?? null
        });
        return jsonResponse({ success: true, data: stocktake }, 200, baseHeaders);
      }

      const stocktakeCompleteMatch = url.pathname.match(/^\/api\/inventory\/stocktakes\/([^/]+)\/complete$/);
      if (stocktakeCompleteMatch && request.method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Menyelesaikan opname = menyetujui selisihnya. Izin terpisah dan
        // SENGAJA tidak dipegang BENDAHARA: orang yang menghitung fisik tidak
        // boleh menjadi orang yang mengesahkan angkanya. Migrasi 0036 memberi
        // izin ini kepada KETUA dan OWNER unit.
        //
        // Konteks otorisasi = PEMILIK opname, diturunkan dari barisnya, bukan
        // dari body: dengan begitu penyetujuan selalu dinilai pada unit tempat
        // opname itu hidup, dan klien tidak bisa memindahkannya ke unit lain
        // yang izinnya ia pegang. `requireUnit` tetap berlaku.
        const completeOwner = inventoryService.findStocktakeOwner({
          stocktakeId: stocktakeCompleteMatch[1]
        });
        if (!completeOwner) {
          return jsonResponse({ success: false, error: 'Stok opname tidak ditemukan' }, 404, baseHeaders);
        }

        const guard = await inventoryGuard({
          permission: 'inventory:stocktake:approve',
          ...invOwnerContext(completeOwner),
          requireUnit: true
        });
        if (!guard.ok) return invDetailDeny(guard, 'Stok opname tidak ditemukan');

        const clash = invContextMismatch(completeOwner, body.data);
        if (clash) {
          return jsonResponse(
            { success: false, error: 'Konteks organisasi/unit tidak sesuai dengan pemilik stok opname ini' },
            409,
            baseHeaders
          );
        }

        const stocktake = await inventoryService.completeStocktake({
          organizationId: guard.context.organizationId,
          stocktakeId: stocktakeCompleteMatch[1],
          approvedBy: session.user.id
        });
        return jsonResponse({ success: true, data: stocktake }, 200, baseHeaders);
      }
    }

    /* ======================================================== pendidikan */
    /**
     * BACA SAJA: daftar santri dan daftar kelas per unit.
     *
     * Perbedaan yang disengaja dibanding `financeGuard`/`inventoryGuard`: di
     * sana unit yang tidak disebut akan diisi `resolveContext()` dengan unit
     * pertama pengguna. Untuk daftar santri itu berbahaya — "unit pertama"
     * bukan pilihan pengguna, dan data pendidikan adalah data pribadi anak.
     * Karena itu di sini unit SELALU ditentukan lebih dulu dan `resolveContext`
     * hanya dipanggil dengan `unitId` yang eksplisit:
     *
     *   - `?unit_id=` disebut  -> dipakai, lalu disahkan `resolveContext()`;
     *   - tidak disebut, pengguna punya TEPAT satu unit -> unit itu;
     *   - tidak disebut, pengguna punya lebih dari satu unit -> 400 (pilih
     *     sendiri, jangan ditebak);
     *   - tidak disebut, pengguna tidak punya unit -> 403.
     *
     * `unit_id` hanya dibaca dari query string. Body dan header tidak pernah
     * menjadi sumber konteks (§3 doktrin otorisasi proyek ini).
     */
    if (url.pathname.startsWith('/api/education/')) {
      if (!session) return jsonResponse({ success: false, error: 'Unauthorized' }, 401, baseHeaders);

      const educationGuard = async ({ permission }) => {
        const tolak = (pesan, status) => ({
          ok: false,
          response: jsonResponse({ success: false, error: pesan }, status, baseHeaders)
        });

        // `?unit_id=` satu-satunya sumber unit dari klien.
        const unitParam = url.searchParams.get('unit_id') || url.searchParams.get('unitId') || null;
        const orgParam = url.searchParams.get('organization_id') || url.searchParams.get('organizationId') || null;

        // Daftar unit/organisasi yang SAH berasal dari rbacService, bukan SQL
        // baru di berkas ini: aturan keanggotaan hanya boleh hidup di satu tempat.
        const organizations = await rbacService.listUserOrganizations(session.user.id);
        if (!organizations || organizations.length === 0) {
          return tolak('Anda belum terhubung ke organisasi mana pun', 403);
        }

        let organization = null;
        if (orgParam) {
          organization = organizations.find((o) => o.organization_id === orgParam) || null;
          if (!organization) {
            return tolak('Organisasi tidak ditemukan atau keanggotaan Anda di sana sudah tidak aktif', 403);
          }
        } else if (organizations.length === 1) {
          organization = organizations[0];
        } else {
          return tolak('organization_id wajib dipilih; Anda terhubung ke lebih dari satu organisasi', 400);
        }

        let unitId = unitParam;
        if (!unitId) {
          const units = organization.units || [];
          if (units.length === 0) {
            return tolak('Akun ini tidak terhubung ke unit mana pun, jadi data pendidikan tidak dapat dibaca', 403);
          }
          if (units.length > 1) {
            return tolak('unit_id wajib dipilih; pengguna terhubung ke lebih dari satu unit', 400);
          }
          unitId = units[0].unit_id;
        }

        // `resolveContext()` dengan unitId EKSPLISIT: ia yang memutuskan apakah
        // unit itu benar-benar milik pengguna, dan sekaligus menurunkan
        // organisasinya. Unit milik orang lain menghasilkan konteks kosong,
        // bukan 404 yang membocorkan keberadaannya.
        const context = await rbacService.resolveContext(session.user.id, {
          organizationId: organization.organization_id,
          unitId
        });
        if (!context.organizationId || !context.unitId) {
          return tolak('Unit tidak ditemukan atau keanggotaan Anda di sana sudah tidak aktif', 403);
        }

        const allowed = await rbacService.hasPermission(session.user.id, context.unitId, permission);
        if (!allowed) {
          return tolak('Anda tidak memiliki izin untuk membaca data pendidikan ini', 403);
        }

        return { ok: true, context };
      };

      const educationPaging = () => ({
        limit: url.searchParams.get('limit'),
        offset: url.searchParams.get('offset')
      });

      /* ------------------------------------------------------- santri */
      // Izin daftar adalah `student:view_all` (enumerasi seluruh unit), BUKAN
      // `student:view`. Wali memegang `student:view` tetapi tidak boleh
      // mengenumerasi santri lain; jalurnya adalah rute per-anak di bawah.
      if (url.pathname === '/api/education/students' && request.method === 'GET') {
        const guard = await educationGuard({ permission: 'student:view_all' });
        if (!guard.ok) return guard.response;

        const { students, limit, offset } = await educationService.listStudents({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          ...educationPaging()
        });
        return jsonResponse({ success: true, data: { students, limit, offset } }, 200, baseHeaders);
      }

      // POST /api/education/students — daftarkan satu santri.
      //
      // Izinnya `student:manage`, BUKAN `student:view_all` dan bukan
      // `student:view`: membaca daftar dan menambah baris adalah dua wewenang
      // berbeda, dan peran yang boleh mengenumerasi santri belum tentu boleh
      // menulis (WALI memegang `student:view` untuk anaknya sendiri).
      //
      // Operator yang dipakai di sini adalah yang PALING DEKAT di blok ini:
      // body lewat `readJsonBody()` (400 dengan pesan umum untuk body kosong,
      // JSON rusak, dan Content-Type salah), sukses lewat `{ success, data }`,
      // dan penolakan dari service diteruskan `catch` di ujung
      // `handleApiRequest` sebagai `{ success: false, error, ...(code) }`.
      //
      // Yang sengaja TIDAK dilakukan rute ini:
      //   - menyusun ulang objek `student`: ia diteruskan apa adanya supaya
      //     field yang tidak dikenal tetap sampai ke service dan ditolak di
      //     sana, bukan dibuang diam-diam di sini;
      //   - menerima badan datar: `{ full_name: ... }` di tingkat atas adalah
      //     klien yang salah bentuk, bukan klien yang perlu dimaafkan;
      //   - mengambil konteks dari body. `organization_id`/`unit_id` di mana
      //     pun adalah percobaan menyuplai konteks dan harus TERLIHAT.
      if (url.pathname === '/api/education/students' && request.method === 'POST') {
        const guard = await educationGuard({ permission: 'student:manage' });
        if (!guard.ok) return guard.response;

        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        // Kunci konteks di tingkat ATAS body: percobaan menyuplai konteks
        // ditolak dengan pesan yang menyebut kuncinya, tidak dibersihkan.
        for (const kunci of [
          'organizationId',
          'organization_id',
          'unitId',
          'unit_id',
          'actorUserId',
          'actor_user_id'
        ]) {
          if (Object.prototype.hasOwnProperty.call(body.data, kunci)) {
            return jsonResponse(
              {
                success: false,
                error: `Konteks "${kunci}" tidak boleh dikirim di body; konteks hanya diambil dari sesi dan unit yang dipilih`,
                code: 'CONTEXT_IN_PAYLOAD'
              },
              400,
              baseHeaders
            );
          }
        }

        if (!Object.prototype.hasOwnProperty.call(body.data, 'student')) {
          return jsonResponse(
            {
              success: false,
              error: 'Body permintaan harus memuat objek "student"',
              code: 'STUDENT_PAYLOAD_MISSING'
            },
            400,
            baseHeaders
          );
        }

        const siswa = body.data.student;
        if (siswa === null || typeof siswa !== 'object' || Array.isArray(siswa)) {
          return jsonResponse(
            {
              success: false,
              error: 'Data santri wajib dikirim sebagai objek',
              code: 'STUDENT_PAYLOAD_INVALID'
            },
            400,
            baseHeaders
          );
        }

        const hasil = await educationService.createStudent({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          actorUserId: session.user.id,
          student: siswa
        });

        // Respons dibaca ULANG dari database, bukan dari objek yang dikirim
        // klien: field yang gagal tersimpan akan tetap tampak tersimpan, dan
        // `registration_no` hasil bangkitan server tidak akan pernah muncul di
        // badan permintaan. `getStudentById()` adalah pembacaan yang sama
        // dengan rute GET per-anak, jadi kolomnya identik.
        const tersimpan = await educationService.getStudentById({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          studentId: hasil.student.id
        });

        // Kunci idempotensi (`id`, `organization_id`, `unit_id`) hidup di
        // SERVICE, bukan di sini: bila salah satu tidak cocok, service sudah
        // melempar 409 sebelum rute ini sampai ke baris berikut. Jadi
        // `created: false` hanya mungkin untuk baris di unit yang sama, dan
        // pembacaan ulang di atas seharusnya selalu menemukannya.
        //
        // Null di sini berarti keadaan TAK TERDUGA (mis. baris hilang di antara
        // kedua kueri). Jawabannya 409 dengan pesan yang SAMA PERSIS seperti
        // kasus bentrok — bukan tiga jalan pintas yang semuanya berbohong atau
        // membocorkan data:
        //   - 200 dengan `student: null`  -> klien mengira berhasil, tanpa baris;
        //   - objek dari badan permintaan -> field yang gagal tersimpan tampak
        //     tersimpan, dan nomor bangkitan server tidak pernah muncul;
        //   - baris dari service apa adanya -> bisa berasal dari unit lain,
        //     persis lubang isolasi tenant yang ditutup kunci di atas.
        if (!tersimpan) {
          return jsonResponse(
            { success: false, error: 'Id santri ini sudah dipakai', code: 'STUDENT_ID_TAKEN' },
            409,
            baseHeaders
          );
        }

        const santri = tersimpan;

        return jsonResponse(
          { success: true, data: { student: santri, created: hasil.created === true } },
          hasil.created ? 201 : 200,
          baseHeaders
        );
      }

      /* -------------------------------------------------- santri per-anak */
      // GET /api/education/students/:id
      //
      // Satu santri plus kelas aktifnya. Dua jalur masuk, satu aturan tolak:
      //
      //   - STAF  (memegang `student:view_all`): santri harus berada di
      //     organisasi DAN unit konteks. Itu sudah dijamin `getStudentById()`
      //     karena kedua kolom itu ada di WHERE.
      //   - WALI  (tidak memegang `student:view_all`): selain harus lolos
      //     saringan tenant yang sama, ia harus tercatat di `student_guardians`
      //     dengan status ACTIVE untuk santri itu.
      //
      // SEMUA penolakan memakai 404, termasuk "santri itu ada tapi di unit
      // lain". 403 akan memberi tahu penyerang bahwa id tersebut hidup di
      // suatu tempat; 404 tidak membedakan "tidak ada" dari "bukan milik Anda".
      // Itu sebabnya `getStudentById()` dipanggil SEBELUM cabang staf/wali:
      // santri di luar konteks menjadi null dan berhenti di gerbang pertama.
      const santriPerAnak = url.pathname.match(/^\/api\/education\/students\/([^/]+)$/);
      if (santriPerAnak && request.method === 'GET') {
        const guard = await educationGuard({ permission: 'student:view' });
        if (!guard.ok) return guard.response;

        const studentId = decodeURIComponent(santriPerAnak[1]);
        const tidakDitemukan = () =>
          jsonResponse({ success: false, error: 'Santri tidak ditemukan' }, 404, baseHeaders);

        const student = await educationService.getStudentById({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          studentId
        });
        if (!student) return tidakDitemukan();

        const staff = await rbacService.hasPermission(
          session.user.id,
          guard.context.unitId,
          'student:view_all'
        );
        if (!staff) {
          const wali = await educationService.isGuardianOf({
            userId: session.user.id,
            studentId: student.id
          });
          if (!wali) return tidakDitemukan();
        }

        const kelas = await educationService.getActiveClass({ studentId: student.id });
        return jsonResponse({ success: true, data: { ...student, kelas: kelas || null } }, 200, baseHeaders);
      }

      /* -------------------------------------------------------- kelas */
      if (url.pathname === '/api/education/classes' && request.method === 'GET') {
        const guard = await educationGuard({ permission: 'class:view' });
        if (!guard.ok) return guard.response;

        const { classes, limit, offset } = await educationService.listClasses({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          ...educationPaging()
        });
        return jsonResponse({ success: true, data: { classes, limit, offset } }, 200, baseHeaders);
      }

      /* -------------------------------------------------- sesi absensi */
      // Gerbang sesi absensi memakai DUA izin yang berbeda sifatnya:
      //
      //   - `attendance:record` (0030:293): mengisi absensi. Dipegang OWNER
      //     dan GURU_USTAZ. Untuk guru cakupannya disaring di service lewat
      //     `class_teachers`, bukan lewat gerbang ini.
      //   - `attendance:view_all` (0041): enumerasi seluruh kelas satu unit.
      //     Dipegang OWNER/KETUA/SEKRETARIS/AUDITOR. GURU dan WALI sengaja
      //     tidak memegangnya.
      //
      // Yang sengaja TIDAK dipakai: `attendance:view`. WALI memegang izin itu
      // (0030:325) — ia tidak membedakan wali dari guru, jadi memakainya di
      // sini akan membuka daftar sesi seluruh unit kepada wali. Jalur wali
      // adalah `listAttendanceByStudent` (per-anak, disaring di service).
      const educationGuardSesi = async () => {
        const guru = await educationGuard({ permission: 'attendance:record' });
        if (guru.ok) return { ok: true, context: guru.context, staff: false };
        const staf = await educationGuard({ permission: 'attendance:view_all' });
        if (staf.ok) return { ok: true, context: staf.context, staff: true };
        // Ditolak keduanya: pesan `guru` dipakai apa adanya supaya penolakan
        // konteks (organisasi/unit) tetap terbaca seperti rute pendidikan lain.
        return { ok: false, response: guru.response };
      };

      // POST /api/education/sessions — buat satu sesi absensi.
      //
      // Operator sama dengan POST /students: body lewat `readJsonBody()`,
      // konteks HANYA dari sesi + unit terpilih, dan percobaan menyuplai
      // konteks di body ditolak dengan pesan yang menyebut kuncinya.
      //
      // `session` diteruskan apa adanya ke service: ia yang memvalidasi
      // `id` (UUID v4 wajib, dibuat aplikasi), `class_id`, `held_on`,
      // keunikan (class_id + held_on + subject), dan kepemilikan kelas.
      // Rute tidak menyusun ulang objek itu: field asing harus sampai ke
      // service dan ditolak di sana, bukan dibuang diam-diam di sini.
      if (url.pathname === '/api/education/sessions' && request.method === 'POST') {
        const guard = await educationGuard({ permission: 'attendance:record' });
        if (!guard.ok) return guard.response;

        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        for (const kunci of [
          'organizationId',
          'organization_id',
          'unitId',
          'unit_id',
          'actorUserId',
          'actor_user_id'
        ]) {
          if (Object.prototype.hasOwnProperty.call(body.data, kunci)) {
            return jsonResponse(
              {
                success: false,
                error: `Konteks "${kunci}" tidak boleh dikirim di body; konteks hanya diambil dari sesi dan unit yang dipilih`,
                code: 'CONTEXT_IN_PAYLOAD'
              },
              400,
              baseHeaders
            );
          }
        }

        if (!Object.prototype.hasOwnProperty.call(body.data, 'session')) {
          return jsonResponse(
            {
              success: false,
              error: 'Body permintaan harus memuat objek "session"',
              code: 'SESSION_PAYLOAD_MISSING'
            },
            400,
            baseHeaders
          );
        }

        const sesi = body.data.session;
        if (sesi === null || typeof sesi !== 'object' || Array.isArray(sesi)) {
          return jsonResponse(
            {
              success: false,
              error: 'Data sesi wajib dikirim sebagai objek',
              code: 'SESSION_PAYLOAD_INVALID'
            },
            400,
            baseHeaders
          );
        }

        const hasil = await educationService.createSession({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          actorUserId: session.user.id,
          session: sesi
        });

        // `createSession()` menulis `SESSION_CREATE` sendiri (satu batch
        // dengan INSERT sesi), jadi rute ini tidak menulis audit apa pun.
        return jsonResponse(
          { success: true, data: { session: hasil.session, created: hasil.created === true } },
          201,
          baseHeaders
        );
      }

      // GET /api/education/sessions — daftar sesi absensi satu unit.
      //
      // Guru (`attendance:record`) melihat sesi di unitnya; penyaringan
      // per-kelas untuk guru yang bukan pengampu dilakukan saat rekap
      // absensi, bukan di daftar ini. Staf unit (`attendance:view_all`)
      // melihat daftar yang sama.
      if (url.pathname === '/api/education/sessions' && request.method === 'GET') {
        const guard = await educationGuardSesi();
        if (!guard.ok) return guard.response;

        const { sessions, limit, offset } = await educationService.listSessions({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          classId: url.searchParams.get('classId') || url.searchParams.get('class_id'),
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
          ...educationPaging()
        });
        return jsonResponse({ success: true, data: { sessions, limit, offset } }, 200, baseHeaders);
      }

      // GET /api/education/sessions/:id — satu sesi + santri aktif di kelasnya.
      //
      // `getSessionById()` hanya menyaring `organization_id`; `unit_id` ikut
      // terbaca dari join `classes`. Pemeriksaan unit karena itu dilakukan
      // DI SINI: sesi milik unit lain dijawab 404, bukan 403 — 403 akan
      // memberi tahu bahwa id itu hidup di suatu tempat. Sesi yang tidak ada
      // dan sesi di unit lain karena itu tidak bisa dibedakan dari luar.
      const sesiPerId = url.pathname.match(/^\/api\/education\/sessions\/([^/]+)$/);
      if (sesiPerId && request.method === 'GET') {
        const guard = await educationGuardSesi();
        if (!guard.ok) return guard.response;

        const sessionId = decodeURIComponent(sesiPerId[1]);
        const hasil = await educationService.getSessionById({
          organizationId: guard.context.organizationId,
          sessionId
        });

        if (!hasil.session || hasil.session.unit_id !== guard.context.unitId) {
          return jsonResponse({ success: false, error: 'Sesi tidak ditemukan' }, 404, baseHeaders);
        }

        return jsonResponse(
          { success: true, data: { session: hasil.session, santri: hasil.santri } },
          200,
          baseHeaders
        );
      }

      /* ---------------------------------------------------- absensi */
      // POST /api/education/attendance — catat absensi satu sesi.
      //
      // Gerbang `attendance:record` (OWNER + GURU, 0030), sengaja BUKAN
      // `educationGuardSesi`: staf yang hanya memegang `attendance:view_all`
      // boleh melihat tetapi tidak boleh mencatat. WALI tidak memegang
      // `attendance:record`, jadi ia ditolak 403 oleh gerbang dan tidak pernah
      // sampai ke service.
      //
      // `scope.boleh: false` BUKAN error (mode dictat): service hanya menulis
      // audit `SCOPE_DENIED` dan tidak menyimpan satu baris pun. Status tetap
      // 201 seperti POST sesi, dengan `saved: 0` dan `scope.alasan` yang bisa
      // ditampilkan antarmuka.
      if (url.pathname === '/api/education/attendance' && request.method === 'POST') {
        const guard = await educationGuard({ permission: 'attendance:record' });
        if (!guard.ok) return guard.response;

        const body = await readJsonBody(request);
        if (!body.ok) return jsonResponse({ success: false, error: body.error }, 400, baseHeaders);

        for (const kunci of [
          'organizationId',
          'organization_id',
          'unitId',
          'unit_id',
          'actorUserId',
          'actor_user_id'
        ]) {
          if (Object.prototype.hasOwnProperty.call(body.data, kunci)) {
            return jsonResponse(
              {
                success: false,
                error: `Konteks "${kunci}" tidak boleh dikirim di body; konteks hanya diambil dari sesi dan unit yang dipilih`,
                code: 'CONTEXT_IN_PAYLOAD'
              },
              400,
              baseHeaders
            );
          }
        }

        const sessionId = body.data.sessionId;
        if (typeof sessionId !== 'string' || sessionId.trim() === '') {
          return jsonResponse(
            {
              success: false,
              error: 'Body permintaan harus memuat "sessionId"',
              code: 'SESSION_ID_MISSING'
            },
            400,
            baseHeaders
          );
        }

        // `records` diteruskan APA ADANYA ke service: ia yang memvalidasi
        // status, `minutes_late`, keanggotaan santri di kelas, dan menolak
        // field asing. Rute tidak menyusun ulang barisnya.
        if (!Array.isArray(body.data.records)) {
          return jsonResponse(
            {
              success: false,
              error: 'Body permintaan harus memuat array "records"',
              code: 'RECORDS_MISSING'
            },
            400,
            baseHeaders
          );
        }

        const hasil = await educationService.recordAttendance({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          actorUserId: session.user.id,
          sessionId,
          records: body.data.records
        });

        // `recordAttendance()` menulis `ATTENDANCE_SAVE` / `SCOPE_DENIED`
        // sendiri, jadi rute ini tidak menulis audit apa pun.
        return jsonResponse({ success: true, data: hasil }, 201, baseHeaders);
      }

      // GET /api/education/attendance — absensi per santri ATAU per sesi.
      //
      // Dua jalur baca yang berbeda cakupannya, jadi gerbangnya juga berbeda:
      //
      //  - `?studentId=`: gerbang `attendance:view` (0030:325). WALI memegang
      //    izin itu, dan justru inilah jalur satu-satunya baginya. Penyaringan
      //    ke anaknya sendiri dilakukan service lewat `isGuardianOf`; rute
      //    TIDAK memeriksa wali sendiri.
      //  - `?sessionId=`: gerbang `educationGuardSesi` (guru `attendance:record`
      //    ATAU staf `attendance:view_all`). WALI tidak memegang keduanya →
      //    403. Satu sesi memuat absensi SELURUH kelas, bukan milik satu anak.
      //
      // Tanpa keduanya → 400: rute ini tidak punya arti "semua absensi", dan
      // menebak cakupan default berarti membuka enumerasi.
      if (url.pathname === '/api/education/attendance' && request.method === 'GET') {
        const studentId = url.searchParams.get('studentId') || url.searchParams.get('student_id');
        const sessionId = url.searchParams.get('sessionId') || url.searchParams.get('session_id');

        if (typeof studentId === 'string' && studentId.trim() !== '') {
          const guard = await educationGuard({ permission: 'attendance:view' });
          if (!guard.ok) return guard.response;

          const { absensi, limit, offset } = await educationService.listAttendanceByStudent({
            organizationId: guard.context.organizationId,
            studentId,
            actorUserId: session.user.id,
            from: url.searchParams.get('from'),
            to: url.searchParams.get('to'),
            ...educationPaging()
          });

          return jsonResponse({ success: true, data: { absensi, limit, offset } }, 200, baseHeaders);
        }

        if (typeof sessionId === 'string' && sessionId.trim() !== '') {
          const guard = await educationGuardSesi();
          if (!guard.ok) return guard.response;

          // Dua pemeriksaan BERBEDA, karena itu dua panggilan service:
          //
          //   1. `getSessionById()` — apakah sesinya ADA dan milik unit yang
          //      sedang dipakai. Sesi tidak ada dan sesi unit lain sama-sama
          //      dijawab 404, bukan 403: 403 akan memberi tahu bahwa id itu
          //      hidup di suatu tempat. Polanya sama dengan GET /sessions/:id.
          //   2. `listAttendanceBySession()` — apakah AKTOR berhak membaca isi
          //      sesi itu (staf semua kelas, guru hanya kelas yang diampu).
          //      Service menjawab "tidak berhak" dengan `session: null` +
          //      daftar kosong — nilai yang SAMA dengan sesi tidak ada.
          //
          // Karena itu hasil (2) tidak boleh dipakai untuk memutuskan 404:
          // guru yang tidak mengampu sesi yang sah akan kehilangan bedanya
          // dengan id yang tidak ada. Setelah (1) memastikan sesinya ada di
          // unit ini, daftar kosong dari (2) diteruskan sebagai 200 + [] —
          // sejalan dengan rekap per kelas, yang juga menjawab nol, bukan 404.
          const sesi = await educationService.getSessionById({
            organizationId: guard.context.organizationId,
            sessionId
          });

          if (!sesi.session || sesi.session.unit_id !== guard.context.unitId) {
            return jsonResponse({ success: false, error: 'Sesi tidak ditemukan' }, 404, baseHeaders);
          }

          const hasil = await educationService.listAttendanceBySession({
            organizationId: guard.context.organizationId,
            actorUserId: session.user.id,
            sessionId
          });

          return jsonResponse(
            { success: true, data: { session: sesi.session, absensi: hasil.absensi } },
            200,
            baseHeaders
          );
        }

        return jsonResponse(
          {
            success: false,
            error: 'Sertakan "studentId" (absensi per santri) atau "sessionId" (absensi per sesi)',
            code: 'ATTENDANCE_FILTER_REQUIRED'
          },
          400,
          baseHeaders
        );
      }

      // GET /api/education/attendance/summary — rekap absensi satu kelas.
      //
      // Gerbang `educationGuardSesi`: guru (`attendance:record`) dan staf
      // (`attendance:view_all`). Cakupannya ditegakkan service lewat
      // `bolehAbsenKelas` — guru di luar pengampu mendapat rekap NOL, bukan
      // 403, supaya bentuk respons tidak membocorkan keberadaan kelas beserta
      // angka kehadirannya.
      //
      // `classId` WAJIB. `unitId` diambil dari konteks sesi, bukan dari query:
      // menerimanya dari klien berarti membuka rekap unit lain.
      if (url.pathname === '/api/education/attendance/summary' && request.method === 'GET') {
        const guard = await educationGuardSesi();
        if (!guard.ok) return guard.response;

        const classId = url.searchParams.get('classId') || url.searchParams.get('class_id');
        if (typeof classId !== 'string' || classId.trim() === '') {
          return jsonResponse(
            {
              success: false,
              error: 'Parameter "classId" wajib ada untuk rekap absensi',
              code: 'CLASS_ID_REQUIRED'
            },
            400,
            baseHeaders
          );
        }

        const hasil = await educationService.attendanceSummary({
          organizationId: guard.context.organizationId,
          unitId: guard.context.unitId,
          actorUserId: session.user.id,
          classId,
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to')
        });

        return jsonResponse({ success: true, data: hasil }, 200, baseHeaders);
      }
    }

    return jsonResponse({ success: false, error: 'Endpoint tidak ditemukan' }, 404, baseHeaders);
  } catch (err) {
    // Kesalahan yang TIDAK sengaja (bukan hasil `fail()` dengan status) berarti
    // ada yang tidak beres di server. Pengguna hanya menerima kalimat umum plus
    // ID kejadian yang bisa disebut saat melapor lewat «Bantuan & Masukan»;
    // pesan asli, stack, SQL, dan nama tabel tidak pernah keluar ke klien.
    // ID yang sama ditulis ke log supaya developer bisa mencocokkannya.
    const status = err.status;
    if (!status) {      const eventId = `ERR-${generateId('').slice(-8).toUpperCase()}`;
      console.error(`[${eventId}] Kesalahan server tak terduga:`, err && err.message ? err.message : err);
      return jsonResponse(
        {
          success: false,
          error: 'Terjadi kesalahan di server. Silakan coba lagi; bila tetap gagal, laporkan lewat Bantuan & Masukan dengan menyebut ID kejadian ini.',
          eventId
        },
        500,
        baseHeaders
      );
    }
    // 429 (pembatas percobaan login) membawa `retryAfterSeconds` dan `code`.
    // Header `Retry-After` berguna untuk klien yang sopan; `code` membuat
    // antarmuka bisa memilih pesan dalam bahasanya sendiri tanpa membaca
    // teks server. Pesannya sengaja sama untuk semua identifier (lihat
    // TOO_MANY_ATTEMPTS_MESSAGE).
    if (err.retryAfterSeconds) {
      return jsonResponse(
        {
          success: false,
          error: err.message,
          code: err.code || 'TOO_MANY_ATTEMPTS',
          retryAfterSeconds: err.retryAfterSeconds
        },
        status,
        { ...baseHeaders, 'Retry-After': String(err.retryAfterSeconds) }
      );
    }
    return jsonResponse({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, status, baseHeaders);
  }
}

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers
  });
}

/**
 * Baca body JSON secara aman untuk endpoint yang menerima masukan pengguna.
 *
 * Mengembalikan `{ ok: true, data }` bila body berisi objek JSON, atau
 * `{ ok: false, error }` dengan pesan umum untuk semua bentuk masukan yang
 * salah. Yang ditolak:
 *   - body kosong;
 *   - Content-Type bukan `application/json`;
 *   - JSON rusak atau berhenti di tengah.
 *
 * Pesan sengaja sama untuk semua kasus agar tidak ada petunjuk tambahan bagi
 * penyerang, dan tidak pernah memuat pesan parser, nama tabel, atau stack trace.
 * Isi yang valid tetapi bukan objek (mis. `"halo"` atau `[1,2]`) juga ditolak:
 * seluruh endpoint di Worker ini membaca properti bernama dari body.
 */
async function readJsonBody(request) {
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return { ok: false, error: 'Format permintaan tidak valid: gunakan Content-Type application/json' };
  }

  let text;
  try {
    text = await request.text();
  } catch {
    return { ok: false, error: 'Format permintaan tidak valid' };
  }

  if (!text || text.trim() === '') {
    return { ok: false, error: 'Body permintaan kosong' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Format permintaan tidak valid: body bukan JSON yang sah' };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Format permintaan tidak valid: body harus berupa objek JSON' };
  }

  return { ok: true, data: parsed };
}

/**
 * Ringkasan filter sebuah notifikasi untuk platform_audit_log.
 * Hanya menyebut sasaran (wilayah, kategori, usia) dan status — tidak pernah
 * identitas penerima, supaya riwayat tidak menjadi salinan data pribadi.
 */
function buildAuditSummary(notification) {
  if (!notification) return null;
  const parts = [`status ${notification.status || 'AKTIF'}`];
  parts.push(notification.target_region ? `wilayah ${notification.target_region}` : 'semua wilayah');
  const types = notification.target_institution_types;
  if (types) {
    let list = types;
    if (typeof types === 'string') {
      try {
        list = JSON.parse(types);
      } catch {
        list = types;
      }
    }
    parts.push(`kategori ${Array.isArray(list) ? list.join('/') : list}`);
  } else {
    parts.push('semua kategori');
  }
  if (notification.min_age !== null && notification.min_age !== undefined) {
    parts.push(`usia ≥ ${notification.min_age}`);
  }
  if (notification.max_age !== null && notification.max_age !== undefined) {
    parts.push(`usia ≤ ${notification.max_age}`);
  }
  return parts.join(', ');
}
