import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import crypto from 'crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { env } from '../config/env';
import { EmailService } from '../services/emailService';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { AuditLog } from '../models/AuditLog';
import { hashPassword } from '../utils/password';

describe('Phase C.4B.1 — Secure Broker Provisioning & Super Admin User Management', () => {
  let dbReady = false;
  let superAdminToken = '';
  let superAdminId = '';
  let regularAdminToken = '';
  let investorToken = '';
  let ownerToken = '';
  let listingId = '';
  let applicationId = '';

  const strongPw = 'Br0k3r!Pass#2026';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    await User.createIndexes();
    dbReady = true;

    const pwHash = await hashPassword(strongPw);
    const [superAdmin, regularAdmin, investor, owner] = await User.create([
      {
        email: 'c4b1.superadmin@test.local',
        passwordHash: pwHash,
        fullName: 'C4B1 Super Admin',
        phone: '+91 91000 00001',
        role: 'super_admin',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b1.admin@test.local',
        passwordHash: pwHash,
        fullName: 'C4B1 Regular Admin',
        phone: '+91 91000 00002',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b1.investor@test.local',
        passwordHash: pwHash,
        fullName: 'C4B1 Investor',
        phone: '+91 91000 00003',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b1.owner@test.local',
        passwordHash: pwHash,
        fullName: 'C4B1 Brand Owner',
        phone: '+91 91000 00004',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
    ]);

    superAdminId = superAdmin._id.toString();

    const saLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: superAdmin.email, password: strongPw });
    superAdminToken = saLogin.body.data.token;

    const admLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: regularAdmin.email, password: strongPw });
    regularAdminToken = admLogin.body.data.token;

    const invLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: investor.email, password: strongPw });
    investorToken = invLogin.body.data.token;

    const ownLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: owner.email, password: strongPw });
    ownerToken = ownLogin.body.data.token;

    const biz = await BusinessProfile.create({
      user: owner._id,
      businessName: 'C4B1 Coffee Co',
      brandName: 'C4B1 Coffee',
      slug: `c4b1-coffee-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9100000004',
      establishedYear: 2021,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B1 fixture brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3000000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: biz._id,
      ownerUser: owner._id,
      brandName: 'C4B1 Coffee',
      slug: `c4b1-coffee-list-${Date.now()}`,
      opportunityTitle: 'C4B1 Coffee Express',
      tagline: 'Express cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'C4B1 test listing.',
      brandStory: 'Test story.',
      totalInvestmentMin: 1500000,
      totalInvestmentMax: 3000000,
      initialFranchiseFee: 400000,
      royaltyPercentage: 5,
      commercialSpaceMinSqFt: 300,
      commercialSpaceMaxSqFt: 700,
      idealFranchiseeProfile: 'Operator',
      expansionLocations: ['Mumbai'],
      targetLocations: ['Mumbai'],
      status: 'PUBLISHED',
      isPublished: true,
      isVerified: true,
    });
    listingId = listing._id.toString();

    const appRes = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        franchiseId: listingId,
        proposedLocationCity: 'Mumbai',
        investmentBudget: 2500000,
        availableLiquidCapital: 2500000,
        timeline: '3_6_months',
        businessBackgroundSummary: 'Retail operator',
        additionalMessage: 'Interested in Mumbai outlet.',
        privacyConsentGiven: true,
      });
    expect(appRes.status).toBe(201);
    applicationId = appRes.body.data._id;

    // Franchisor accepts & requests intro; investor consents for mutual acceptance
    const accRes = await request(app)
      .post(`/api/v1/applications/${applicationId}/accept-and-introduce`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ note: 'Proceed to intro' });
    expect([200, 201]).toContain(accRes.status);

    const introsRes = await request(app)
      .get('/api/v1/introductions/my')
      .set('Authorization', `Bearer ${investorToken}`);
    expect(introsRes.status).toBe(200);
    const introId = introsRes.body.data[0]._id;

    const respRes = await request(app)
      .post(`/api/v1/introductions/${introId}/respond`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ action: 'ACCEPT' });
    expect(respRes.status).toBe(200);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });

  it('1. Denies public broker registration and non-super_admin broker provisioning (403/422)', async () => {
    if (!dbReady) return;

    const pubReg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Public Broker Attempt',
      email: 'pub.broker@test.local',
      phone: '+91 91000 00099',
      password: strongPw,
      role: 'broker',
    });
    expect([400, 403, 422]).toContain(pubReg.status);

    for (const tok of [regularAdminToken, investorToken, ownerToken]) {
      const denied = await request(app)
        .post('/api/v1/admin/brokers')
        .set('Authorization', `Bearer ${tok}`)
        .send({
          fullName: 'Unauthorized Broker',
          email: 'unauth.broker@test.local',
          phone: '+91 91000 00098',
        });
      expect(denied.status).toBe(403);
    }

    // Super Admin cannot modify their own role or status
    const selfMod = await request(app)
      .patch(`/api/v1/admin/users/${superAdminId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ role: 'admin', status: 'suspended' });
    expect(selfMod.status).toBe(403);
  });

  it('2. Super Admin provisions active broker securely without leaking secrets or tokens', async () => {
    if (!dbReady) return;

    const res = await request(app)
      .post('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Aarav Broker',
        email: 'aarav.broker@test.local',
        phone: '+91 92222 11111',
        status: 'active',
        setupMode: 'password',
        password: strongPw,
      });

    expect(res.status).toBe(201);
    expect(res.body.data.role).toBe('broker');
    expect(res.body.data.status).toBe('active');
    expect(res.body.data.passwordHash).toBeUndefined();
    expect(res.body.data.passwordResetToken).toBeUndefined();
    expect(res.body.data.token).toBeUndefined();

    // Invite mode also works and queues setup email without exposing reset token
    const inviteRes = await request(app)
      .post('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Maya Broker',
        email: 'maya.broker@test.local',
        phone: '+91 92222 22222',
        status: 'active',
        setupMode: 'invite',
      });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.data.setupMode).toBe('invite');
    expect(inviteRes.body.data.passwordResetToken).toBeUndefined();
  });

  it('3. Prevents duplicate email/phone and never auto-promotes existing investor or franchisor', async () => {
    if (!dbReady) return;

    const dupEmail = await request(app)
      .post('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Investor Impersonator',
        email: 'c4b1.investor@test.local',
        phone: '+91 93333 33333',
      });
    expect(dupEmail.status).toBe(409);

    const dupPhone = await request(app)
      .post('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Phone Conflict',
        email: 'unique.phone.conflict@test.local',
        phone: '919222211111',
      });
    expect(dupPhone.status).toBe(409);

    const investorUser = await User.findOne({ email: 'c4b1.investor@test.local' });
    expect(investorUser?.role).toBe('investor');
  });

  it('4. Provisioned broker logs in, accesses CRM routes, appears in dropdown, and receives assignment', async () => {
    if (!dbReady) return;

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'aarav.broker@test.local', password: strongPw });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.role).toBe('broker');
    const brokerToken = loginRes.body.data.token;
    const brokerId = loginRes.body.data.user.id;

    const crmRes = await request(app)
      .get('/api/v1/crm/pipeline')
      .set('Authorization', `Bearer ${brokerToken}`);
    expect(crmRes.status).toBe(200);

    const brokersList = await request(app)
      .get('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(brokersList.status).toBe(200);
    expect(brokersList.body.data.some((b: any) => b._id === brokerId)).toBe(true);

    const assignRes = await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        entityType: 'application',
        entityId: applicationId,
        brokerId,
        note: 'Initial assignment to provisioned broker',
      });
    expect(assignRes.status).toBe(200);
  });

  it('5. Deactivating broker revokes protected access, removes from active list, preserves history & allows reassignment', async () => {
    if (!dbReady) return;

    const aarav = await User.findOne({ email: 'aarav.broker@test.local' });
    const maya = await User.findOne({ email: 'maya.broker@test.local' });
    expect(aarav).toBeTruthy();
    expect(maya).toBeTruthy();

    const aaravLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'aarav.broker@test.local', password: strongPw });
    const aaravToken = aaravLogin.body.data.token;
    const aaravRefresh = aaravLogin.body.data.refreshToken;

    // Regular admin cannot deactivate broker
    const nonSaDeactivate = await request(app)
      .patch(`/api/v1/admin/brokers/${aarav!._id}/status`)
      .set('Authorization', `Bearer ${regularAdminToken}`)
      .send({ status: 'suspended' });
    expect(nonSaDeactivate.status).toBe(403);

    // Super Admin deactivates Aarav
    const deactivateRes = await request(app)
      .patch(`/api/v1/admin/brokers/${aarav!._id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'suspended', reason: 'Offboarding QA test' });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.status).toBe('suspended');

    // Protected access & login & refresh immediately revoked
    const blockedCrm = await request(app)
      .get('/api/v1/crm/pipeline')
      .set('Authorization', `Bearer ${aaravToken}`);
    expect(blockedCrm.status).toBe(403);

    const blockedLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'aarav.broker@test.local', password: strongPw });
    expect(blockedLogin.status).toBe(403);

    const blockedRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: aaravRefresh });
    expect(blockedRefresh.status).toBe(401);

    // Removed from active broker assignment dropdown & cannot receive new assignment
    const brokersList = await request(app)
      .get('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(brokersList.body.data.some((b: any) => b._id === aarav!._id.toString())).toBe(false);

    const assignSuspended = await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        entityType: 'application',
        entityId: applicationId,
        brokerId: aarav!._id.toString(),
      });
    expect(assignSuspended.status).toBe(400);

    // Assignment history preserved on application until safely reassigned
    const appDoc = await FranchiseApplication.findById(applicationId);
    expect(appDoc?.assignedBroker?.toString()).toBe(aarav!._id.toString());

    const reassignRes = await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        entityType: 'application',
        entityId: applicationId,
        brokerId: maya!._id.toString(),
        note: 'Safe reassignment after deactivation',
      });
    expect(reassignRes.status).toBe(200);

    // AuditLog recorded BROKER_PROVISIONED & BROKER_STATUS_UPDATED without secrets
    const auditActions = await AuditLog.find({
      action: { $in: ['BROKER_PROVISIONED', 'BROKER_STATUS_UPDATED'] },
    }).lean();
    expect(auditActions.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(auditActions)).not.toContain(strongPw);
  });

  it('6. Verifies broker invitation link, password setup, reuse/expiry rejection, and pending broker assignment block', async () => {
    if (!dbReady) return;

    let capturedSetupUrl = '';
    const spy = vi
      .spyOn(EmailService, 'sendBrokerInvitationEmail')
      .mockImplementation(async (_to, _name, setupUrl) => {
        capturedSetupUrl = setupUrl;
        return true;
      });

    const inviteRes = await request(app)
      .post('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Invited Pending Broker',
        email: 'invited.pending@test.local',
        phone: '+91 95555 11111',
        status: 'pending_verification',
        setupMode: 'invite',
      });
    spy.mockRestore();

    expect(inviteRes.status).toBe(201);
    expect(capturedSetupUrl.startsWith(`${env.CLIENT_URL}/reset-password?token=`)).toBe(true);
    const rawToken = new URL(capturedSetupUrl).searchParams.get('token')!;
    expect(rawToken.length).toBe(64);

    // Pending broker cannot receive assignments
    const pendingAssign = await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        entityType: 'application',
        entityId: applicationId,
        brokerId: inviteRes.body.data._id,
      });
    expect(pendingAssign.status).toBe(400);

    // Complete password setup on backend reset-password endpoint (16+ chars)
    const invitedNewPw = 'InvitedBr0ker!Pass#2026';
    const setupRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawToken, newPassword: invitedNewPw });
    expect(setupRes.status).toBe(200);

    // Reusing the same invitation token must be rejected
    const reuseRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawToken, newPassword: 'AnotherLongPassword!2026' });
    expect(reuseRes.status).toBe(400);

    // Invited broker can now log in with configured password
    const invitedLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'invited.pending@test.local', password: invitedNewPw });
    expect(invitedLogin.status).toBe(200);
    expect(invitedLogin.body.data.user.role).toBe('broker');

    // Expired invitation token must be rejected
    const expiredRawToken = crypto.randomBytes(32).toString('hex');
    const expiredHash = crypto.createHash('sha256').update(expiredRawToken).digest('hex');
    await User.updateOne(
      { _id: inviteRes.body.data._id },
      {
        passwordResetToken: expiredHash,
        passwordResetExpires: new Date(Date.now() - 60_000),
      }
    );
    const expiredRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: expiredRawToken, newPassword: 'ExpiredTestPassword!2026' });
    expect(expiredRes.status).toBe(400);
  });

  it('7. Reactivation never restores previously revoked access or refresh tokens (requires fresh login)', async () => {
    if (!dbReady) return;

    const provRes = await request(app)
      .post('/api/v1/admin/brokers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Session Revoke Broker',
        email: 'session.revoke@test.local',
        phone: '+91 96666 11111',
        status: 'active',
        setupMode: 'password',
        password: strongPw,
      });
    expect(provRes.status).toBe(201);
    const brkId = provRes.body.data._id;

    const preLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'session.revoke@test.local', password: strongPw });
    expect(preLogin.status).toBe(200);
    const oldAccess = preLogin.body.data.token;
    const oldRefresh = preLogin.body.data.refreshToken;

    // Deactivate -> revokes tokenVersion
    const deact = await request(app)
      .patch(`/api/v1/admin/brokers/${brkId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'suspended' });
    expect(deact.status).toBe(200);

    // Reactivate -> must NOT restore pre-deactivation tokens
    const react = await request(app)
      .patch(`/api/v1/admin/brokers/${brkId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'active' });
    expect(react.status).toBe(200);

    const oldAccessRes = await request(app)
      .get('/api/v1/crm/pipeline')
      .set('Authorization', `Bearer ${oldAccess}`);
    expect(oldAccessRes.status).toBe(401);

    const oldRefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: oldRefresh });
    expect(oldRefreshRes.status).toBe(401);

    // Fresh login succeeds and new access token works
    const freshLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'session.revoke@test.local', password: strongPw });
    expect(freshLogin.status).toBe(200);

    const freshCrm = await request(app)
      .get('/api/v1/crm/pipeline')
      .set('Authorization', `Bearer ${freshLogin.body.data.token}`);
    expect(freshCrm.status).toBe(200);
  });

  it('8. Enforces concurrent duplicate email/phone at DB level and blocks generic user-role promotion to broker', async () => {
    if (!dbReady) return;

    // Concurrent duplicate email
    const [e1, e2] = await Promise.all([
      request(app)
        .post('/api/v1/admin/brokers')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          fullName: 'Concurrent Email 1',
          email: 'concurrent.email@test.local',
          phone: '+91 97777 11111',
        }),
      request(app)
        .post('/api/v1/admin/brokers')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          fullName: 'Concurrent Email 2',
          email: 'concurrent.email@test.local',
          phone: '+91 97777 22222',
        }),
    ]);
    expect([e1.status, e2.status].sort()).toEqual([201, 409]);

    // Concurrent duplicate normalized phone with different formatting
    const [p1, p2] = await Promise.all([
      request(app)
        .post('/api/v1/admin/brokers')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          fullName: 'Concurrent Phone 1',
          email: 'concurrent.phone.a@test.local',
          phone: '+91 98888-33333',
        }),
      request(app)
        .post('/api/v1/admin/brokers')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          fullName: 'Concurrent Phone 2',
          email: 'concurrent.phone.b@test.local',
          phone: '919888833333',
        }),
    ]);
    expect([p1.status, p2.status].sort()).toEqual([201, 409]);

    // Generic PATCH /admin/users/:id cannot promote an existing investor to broker
    const inv = await User.findOne({ email: 'c4b1.investor@test.local' });
    const promoRes = await request(app)
      .patch(`/api/v1/admin/users/${inv!._id}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ role: 'broker' });
    expect(promoRes.status).toBe(403);
  });
});
