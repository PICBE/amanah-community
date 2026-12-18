import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../../src/core/db.js';
import { AuthService } from '../../src/modules/auth/authService.js';
import { OrgService } from '../../src/modules/orgs/orgService.js';
import { RbacService } from '../../src/modules/rbac/rbacService.js';

describe('Sprint 1 - Unit Tests', () => {
  let db;
  let authService;
  let orgService;
  let rbacService;

  beforeEach(() => {
    db = createTestDatabase();
    authService = new AuthService(db);
    orgService = new OrgService(db);
    rbacService = new RbacService(db);
  });

  it('Auth: registrasi pengguna baru dan validasi duplikasi', async () => {
    const user = await authService.register({
      email: 'bendahara@amanah.org',
      phone: '08123456789',
      password: 'password123',
      fullName: 'Ahmad Bendahara'
    });

    assert.ok(user.id.startsWith('usr_'));
    assert.equal(user.email, 'bendahara@amanah.org');
    assert.equal(user.fullName, 'Ahmad Bendahara');

    await assert.rejects(
      async () => {
        await authService.register({
          email: 'bendahara@amanah.org',
          password: 'password999',
          fullName: 'Duplikat User'
        });
      },
      /Email sudah terdaftar/
    );
  });

  it('Auth: login, verifikasi session bearer, dan logout', async () => {
    await authService.register({
      email: 'ketua@amanah.org',
      password: 'password123',
      fullName: 'Ustadz Ketua'
    });

    const loginRes = await authService.login({
      identifier: 'ketua@amanah.org',
      password: 'password123',
      deviceName: 'Chrome Linux'
    });

    assert.ok(loginRes.token);
    assert.ok(loginRes.sessionId.startsWith('ses_'));

    // Validasi session token
    const session = await authService.validateSession(loginRes.token);
    assert.ok(session);
    assert.equal(session.user.email, 'ketua@amanah.org');

    // Logout
    const loggedOut = await authService.logout(loginRes.token);
    assert.equal(loggedOut, true);

    // Setelah logout, session invalid
    const invalidSession = await authService.validateSession(loginRes.token);
    assert.equal(invalidSession, null);
  });

  it('Orgs: membuat organisasi induk dan multi unit lembaga (Masjid & TPQ)', async () => {
    const user = await authService.register({
      email: 'owner@yayasan.org',
      password: 'password123',
      fullName: 'Ketua Yayasan'
    });

    const org = await orgService.createOrganization({
      code: 'YYS-BINA-UMMAH',
      name: 'Yayasan Bina Ummah',
      legalType: 'YAYASAN',
      createdByUserId: user.id
    });

    assert.equal(org.code, 'YYS-BINA-UMMAH');

    const masjidUnit = await orgService.createUnit({
      organizationId: org.id,
      code: 'MSJ-ALIKHLAS',
      name: 'Masjid Al-Ikhlas',
      institutionType: 'MASJID'
    });

    const tpqUnit = await orgService.createUnit({
      organizationId: org.id,
      code: 'TPQ-ALIKHLAS',
      name: 'TPQ Al-Ikhlas',
      institutionType: 'TPQ',
      parentUnitId: masjidUnit.id
    });

    const units = await orgService.listUnitsByOrg(org.id);
    assert.equal(units.length, 2);
    assert.equal(units.some(u => u.institution_type === 'MASJID'), true);
    assert.equal(units.some(u => u.institution_type === 'TPQ'), true);
  });

  it('RBAC: peran per unit dan prinsip least privilege (Bendahara vs Owner)', async () => {
    const userA = await authService.register({
      email: 'bendahara@test.org',
      password: 'password123',
      fullName: 'Siti Bendahara'
    });

    const org = await orgService.createOrganization({
      code: 'YYS-TEST',
      name: 'Yayasan Uji',
      createdByUserId: userA.id
    });

    const unit = await orgService.createUnit({
      organizationId: org.id,
      code: 'MSJ-01',
      name: 'Masjid Uji 1',
      institutionType: 'MASJID'
    });

    // Berikan peran BENDAHARA pada unit
    await rbacService.assignRole({
      userId: userA.id,
      unitId: unit.id,
      roleCode: 'BENDAHARA',
      assignedByUserId: userA.id
    });

    // Pengecekan izin Bendahara
    const canRecordFinance = await rbacService.hasPermission(userA.id, unit.id, 'finance:record');
    const canViewAudit = await rbacService.hasPermission(userA.id, unit.id, 'audit:view');
    const canEditUnit = await rbacService.hasPermission(userA.id, unit.id, 'unit:edit');

    assert.equal(canRecordFinance, true, 'Bendahara HARUS bisa mencatat keuangan');
    assert.equal(canViewAudit, true, 'Bendahara HARUS bisa melihat audit');
    assert.equal(canEditUnit, false, 'Bendahara TIDAK BOLEH otomatis bisa mengedit konfigurasi unit');
  });

  it('RBAC Multi-Unit: pengguna yang sama memiliki peran berbeda di unit berbeda', async () => {
    const user = await authService.register({
      email: 'multi@amanah.org',
      password: 'password123',
      fullName: 'Ust. Zulkifli'
    });

    const org = await orgService.createOrganization({
      code: 'YYS-MULTI',
      name: 'Yayasan Multidisiplin',
      createdByUserId: user.id
    });

    const masjid = await orgService.createUnit({
      organizationId: org.id,
      code: 'MSJ-02',
      name: 'Masjid Jami',
      institutionType: 'MASJID'
    });

    const tpq = await orgService.createUnit({
      organizationId: org.id,
      code: 'TPQ-02',
      name: 'TPQ Anak Soleh',
      institutionType: 'TPQ'
    });

    // Di Masjid sebagai ANGGOTA
    await rbacService.assignRole({
      userId: user.id,
      unitId: masjid.id,
      roleCode: 'ANGGOTA',
      assignedByUserId: user.id
    });

    // Di TPQ sebagai KETUA
    await rbacService.assignRole({
      userId: user.id,
      unitId: tpq.id,
      roleCode: 'KETUA',
      assignedByUserId: user.id
    });

    const masjidPerms = await rbacService.getUserPermissions(user.id, masjid.id);
    const tpqPerms = await rbacService.getUserPermissions(user.id, tpq.id);

    assert.deepEqual(masjidPerms.roles, ['ANGGOTA']);
    assert.equal(masjidPerms.permissions.includes('finance:approve'), false);

    assert.deepEqual(tpqPerms.roles, ['KETUA']);
    assert.equal(tpqPerms.permissions.includes('finance:approve'), true);

    const userUnits = await rbacService.listUserUnits(user.id);
    assert.equal(userUnits.length, 2);
  });
});
