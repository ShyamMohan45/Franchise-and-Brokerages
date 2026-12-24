import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { Meeting } from '../models/Meeting';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { EmailService } from '../services/emailService';
import { hashPassword } from '../utils/password';

describe('Phase C.4B.5A — Secure Meeting Lifecycle Backend Suite', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let broker1Token = '';
  let broker2Token = '';
  let outsiderBrokerToken = '';
  let adminToken = '';
  let investorId = '';
  let ownerId = '';
  let broker1Id = '';
  let broker2Id = '';
  let appId = '';
  let room1Id = '';
  let room2Id = '';

  const pw = 'C4B5!LifeTest#2026';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [investor, owner, broker1, broker2, outsiderBroker, admin] = await User.create([
      {
        email: 'c4b5.investor@test.local',
        passwordHash,
        fullName: 'Aarav C4B5 Investor',
        phone: '+91 90500 00001',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b5.owner@test.local',
        passwordHash,
        fullName: 'Rohan C4B5 Franchisor',
        phone: '+91 90500 00002',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b5.broker1@test.local',
        passwordHash,
        fullName: 'Meera Broker One',
        phone: '+91 90500 00003',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b5.broker2@test.local',
        passwordHash,
        fullName: 'Kabir Broker Two',
        phone: '+91 90500 00004',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b5.outsider.broker@test.local',
        passwordHash,
        fullName: 'Outsider Broker',
        phone: '+91 90500 00005',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b5.admin@test.local',
        passwordHash,
        fullName: 'C4B5 Admin',
        phone: '+91 90500 00006',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    investorId = investor._id.toString();
    ownerId = owner._id.toString();
    broker1Id = broker1._id.toString();
    broker2Id = broker2._id.toString();

    const [invL, ownL, b1L, b2L, obL, admL] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: investor.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: owner.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: broker1.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: broker2.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: outsiderBroker.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: admin.email, password: pw }),
    ]);

    investorToken = invL.body.data.token;
    ownerToken = ownL.body.data.token;
    broker1Token = b1L.body.data.token;
    broker2Token = b2L.body.data.token;
    outsiderBrokerToken = obL.body.data.token;
    adminToken = admL.body.data.token;

    const biz = await BusinessProfile.create({
      user: owner._id,
      businessName: 'BrewNest C4B5 Holdings',
      brandName: 'BrewNest C4B5',
      slug: `brewnest-c4b5-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9050000002',
      establishedYear: 2021,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B5 brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'approved',
    });

    const [listing1, listing2] = await FranchiseListing.create([
      {
        business: biz._id,
        ownerUser: owner._id,
        brandName: 'BrewNest C4B5',
        slug: `brewnest-c4b5-list1-${Date.now()}`,
        opportunityTitle: 'BrewNest C4B5 Outlet 1',
        tagline: 'Cafe',
        category: 'Food & Beverage',
        industry: 'Food & Beverage',
        businessModel: 'FOFO',
        franchiseModelType: 'single_unit',
        summary: 'C4B5 listing 1.',
        brandStory: 'Story.',
        totalInvestmentMin: 1500000,
        totalInvestmentMax: 3500000,
        initialFranchiseFee: 400000,
        royaltyPercentage: 5,
        commercialSpaceMinSqFt: 350,
        commercialSpaceMaxSqFt: 800,
        idealFranchiseeProfile: 'Operator',
        expansionLocations: ['Mumbai'],
        targetLocations: ['Mumbai'],
        status: 'PUBLISHED',
        isPublished: true,
        isVerified: true,
      },
      {
        business: biz._id,
        ownerUser: owner._id,
        brandName: 'BrewNest C4B5',
        slug: `brewnest-c4b5-list2-${Date.now()}`,
        opportunityTitle: 'BrewNest C4B5 Outlet 2',
        tagline: 'Kiosk',
        category: 'Food & Beverage',
        industry: 'Food & Beverage',
        businessModel: 'FOFO',
        franchiseModelType: 'single_unit',
        summary: 'C4B5 listing 2.',
        brandStory: 'Story 2.',
        totalInvestmentMin: 1500000,
        totalInvestmentMax: 3500000,
        initialFranchiseFee: 400000,
        royaltyPercentage: 5,
        commercialSpaceMinSqFt: 350,
        commercialSpaceMaxSqFt: 800,
        idealFranchiseeProfile: 'Operator',
        expansionLocations: ['Pune'],
        targetLocations: ['Pune'],
        status: 'PUBLISHED',
        isPublished: true,
        isVerified: true,
      },
    ]);

    // Room 1 setup
    const app1 = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        franchiseId: listing1._id.toString(),
        proposedLocationCity: 'Mumbai',
        investmentBudget: 2500000,
        availableLiquidCapital: 2500000,
        timeline: '3_6_months',
        businessBackgroundSummary: 'Operator',
        privacyConsentGiven: true,
      });
    appId = app1.body.data._id;

    await request(app)
      .post(`/api/v1/applications/${appId}/accept-and-introduce`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ note: 'Intro 1' });

    // Room 2 setup (for cross-room isolation test)
    const app2 = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        franchiseId: listing2._id.toString(),
        proposedLocationCity: 'Pune',
        investmentBudget: 2500000,
        availableLiquidCapital: 2500000,
        timeline: '3_6_months',
        businessBackgroundSummary: 'Operator',
        privacyConsentGiven: true,
      });
    const app2Id = app2.body.data._id;

    await request(app)
      .post(`/api/v1/applications/${app2Id}/accept-and-introduce`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ note: 'Intro 2' });

    const intros = await request(app)
      .get('/api/v1/introductions/my')
      .set('Authorization', `Bearer ${investorToken}`);

    const intro1 = intros.body.data.find((i: any) => i.franchise?._id === listing1._id.toString());
    const intro2 = intros.body.data.find((i: any) => i.franchise?._id === listing2._id.toString());

    await Promise.all([
      request(app)
        .post(`/api/v1/introductions/${intro1._id}/respond`)
        .set('Authorization', `Bearer ${investorToken}`)
        .send({ action: 'ACCEPT' }),
      request(app)
        .post(`/api/v1/introductions/${intro2._id}/respond`)
        .set('Authorization', `Bearer ${investorToken}`)
        .send({ action: 'ACCEPT' }),
    ]);

    await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entityType: 'application', entityId: appId, brokerId: broker1Id });

    await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entityType: 'application', entityId: app2Id, brokerId: broker1Id });

    const r1 = await request(app)
      .post(`/api/v1/introductions/${intro1._id}/deal-room`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({});
    room1Id = r1.body.data?.dealRoom?._id || r1.body.data?._id;

    const r2 = await request(app)
      .post(`/api/v1/introductions/${intro2._id}/deal-room`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({});
    room2Id = r2.body.data?.dealRoom?._id || r2.body.data?._id;
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });

  it('1. Rejects past start times, invalid date ranges, and unsafe meeting URLs on creation', async () => {
    if (!dbReady) return;

    const pastRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        title: 'Past Meeting',
        scheduledStartTime: new Date(Date.now() - 3600_000).toISOString(),
        scheduledEndTime: new Date(Date.now() + 3600_000).toISOString(),
        agenda: 'Should fail',
      });
    expect(pastRes.status).toBe(400);

    const endBeforeStart = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        title: 'Invalid Range',
        scheduledStartTime: '2027-01-10T10:00:00.000Z',
        scheduledEndTime: '2027-01-10T09:00:00.000Z',
        agenda: 'End before start',
      });
    expect(endBeforeStart.status).toBe(400);

    const unsafeUrl = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        title: 'Unsafe Link',
        scheduledStartTime: '2027-01-10T10:00:00.000Z',
        scheduledEndTime: '2027-01-10T11:00:00.000Z',
        meetingUrl: 'http://insecure.example.com/call',
        agenda: 'Insecure URL check',
      });
    expect(unsafeUrl.status).toBe(400);
  });

  it('2. Organizer edits meeting, assigned broker reschedules with history & IST emails, stale version & empty reasons rejected', async () => {
    if (!dbReady) return;

    // Investor creates meeting (organizer = investor)
    const createRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        title: 'Investor Initiated FDD Review',
        meetingType: 'fdd_review',
        scheduledStartTime: '2027-01-15T09:00:00.000Z', // 02:30 PM IST
        scheduledEndTime: '2027-01-15T10:00:00.000Z',
        meetingUrl: 'https://meet.google.com/init-fdd-123',
        agenda: 'Initial FDD questions',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.meetingVersion).toBe(1);
    const meetingId = createRes.body.data._id;

    // Organizer edits meeting (v1 -> v2)
    const sentUpdates: any[] = [];
    const spyUpd = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      sentUpdates.push(opts);
      return true;
    });
    const editRes = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        expectedVersion: 1,
        agenda: 'Updated FDD questions and capex breakdown',
      });
    spyUpd.mockRestore();

    expect(editRes.status).toBe(200);
    expect(editRes.body.data.meetingVersion).toBe(2);
    expect(sentUpdates.length).toBe(2); // franchisor + broker1 (acting investor excluded)
    expect(sentUpdates.every((e) => e.subject.includes('Meeting Updated'))).toBe(true);

    // No-op edit with same values does NOT bump version
    const noopRes = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        expectedVersion: 2,
        agenda: 'Updated FDD questions and capex breakdown',
      });
    expect(noopRes.status).toBe(200);
    expect(noopRes.body.data.meetingVersion).toBe(2);

    // Empty reschedule reason rejected
    const emptyReason = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/reschedule`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        expectedVersion: 2,
        scheduledStartTime: '2027-01-16T10:00:00.000Z',
        scheduledEndTime: '2027-01-16T11:00:00.000Z',
        reason: '  ',
      });
    expect(emptyReason.status).toBe(400);

    // Stale expectedVersion (1 instead of 2) rejected with 409
    const staleRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/reschedule`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        expectedVersion: 1,
        scheduledStartTime: '2027-01-16T10:00:00.000Z',
        scheduledEndTime: '2027-01-16T11:00:00.000Z',
        reason: 'Stale version attempt',
      });
    expect(staleRes.status).toBe(409);

    // Valid reschedule by assigned broker (v2 -> v3)
    const reschedEmails: any[] = [];
    const spyResched = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      reschedEmails.push(opts);
      return true;
    });
    const reschedRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/reschedule`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        expectedVersion: 2,
        scheduledStartTime: '2027-01-16T10:00:00.000Z', // 03:30 PM IST
        scheduledEndTime: '2027-01-16T11:00:00.000Z',   // 04:30 PM IST
        meetingUrl: 'https://zoom.us/j/99887766',
        reason: 'Franchisor CFO requested 24h shift',
      });
    spyResched.mockRestore();

    expect(reschedRes.status).toBe(200);
    expect(reschedRes.body.data.status).toBe('rescheduled');
    expect(reschedRes.body.data.meetingVersion).toBe(3);
    expect(reschedRes.body.data.rescheduleHistory.length).toBe(1);
    expect(reschedEmails.length).toBe(2); // investor + franchisor
    for (const em of reschedEmails) {
      expect(em.subject).toContain('Meeting Rescheduled');
      expect(em.html).toContain('Previous:');
      expect(em.html).toContain('New Time:');
      expect(em.html).toContain('IST');
      expect(em.html).toContain('Franchisor CFO requested 24h shift');
      expect(em.html).toContain('https://zoom.us/j/99887766');
    }

    // Cross-room isolation: cannot modify room1 meeting via room2 URL
    const crossRoom = await request(app)
      .post(`/api/v1/deal-rooms/${room2Id}/meetings/${meetingId}/cancel`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 3, reason: 'Cross room attack' });
    expect(crossRoom.status).toBe(404);

    // Outsider broker rejected (403)
    const outsiderRes = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${outsiderBrokerToken}`)
      .send({ expectedVersion: 3, title: 'Hijack' });
    expect(outsiderRes.status).toBe(403);

    // Investor & Franchisor cannot mark completed or no_show (403)
    for (const tok of [investorToken, ownerToken]) {
      const compDeny = await request(app)
        .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/status`)
        .set('Authorization', `Bearer ${tok}`)
        .send({ expectedVersion: 3, status: 'completed' });
      expect(compDeny.status).toBe(403);
    }

    // Premature completion before start time rejected (400)
    const premComp = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/status`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 3, status: 'completed' });
    expect(premComp.status).toBe(400);

    // Empty cancel reason rejected (400), valid cancel succeeds (v3 -> v4), repeated cancel -> 409
    const emptyCancel = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/cancel`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 3, reason: '' });
    expect(emptyCancel.status).toBe(400);

    const cancelEmails: any[] = [];
    const spyCancel = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      cancelEmails.push(opts);
      return true;
    });
    const cancelRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/cancel`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 3, reason: 'Parties aligned via signed term sheet' });
    spyCancel.mockRestore();

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');
    expect(cancelRes.body.data.cancellationReason).toBe('Parties aligned via signed term sheet');
    expect(cancelEmails.length).toBe(2);
    for (const em of cancelEmails) {
      expect(em.subject).toContain('Meeting Cancelled');
      expect(em.html).not.toContain('Join Meeting');
    }

    // Terminal state blocks further cancel / edit / reschedule (409)
    const repeatCancel = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}/cancel`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 4, reason: 'Duplicate cancel' });
    expect(repeatCancel.status).toBe(409);

    const postCancelEdit = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 4, title: 'Edit after cancel' });
    expect(postCancelEdit.status).toBe(409);
  });

  it('3. Supports historical meeting without meetingVersion, temporal completion/no_show, and broker reassignment', async () => {
    if (!dbReady) return;

    // Historical meeting inserted without meetingVersion (started 2h ago, ended 1h ago)
    const legacyMeeting = await Meeting.create({
      title: 'Historical Negotiation Session',
      meetingType: 'negotiation',
      organizer: broker1Id,
      participants: [broker1Id, investorId, ownerId],
      dealRoom: room1Id,
      scheduledStartTime: new Date(Date.now() - 7200_000),
      scheduledEndTime: new Date(Date.now() - 3600_000),
      agenda: 'Historical meeting without meetingVersion',
      notes: 'TOP_SECRET_BROKER_INTERNAL_NOTE',
      actionItems: ['Private broker follow-up'],
      status: 'scheduled',
    });
    await Meeting.updateOne({ _id: legacyMeeting._id }, { $unset: { meetingVersion: 1 } });

    // Reassign Room 1 from broker1 to broker2 -> broker1 loses access, broker2 gains access
    await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entityType: 'application', entityId: appId, brokerId: broker2Id });

    const b1Blocked = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${legacyMeeting._id}/status`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 1, status: 'completed' });
    expect(b1Blocked.status).toBe(403);

    // Internal notes & actionItems hidden from investor/franchisor on Deal Room & /meetings/my
    const invRoomMeetings = await request(app)
      .get(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invRoomMeetings.status).toBe(200);
    const invLegacy = invRoomMeetings.body.data.find((m: any) => m._id === legacyMeeting._id.toString());
    expect(invLegacy.notes).toBeUndefined();
    expect(invLegacy.actionItems).toBeUndefined();
    expect(invLegacy.emailDispatchedRecipients).toBeUndefined();

    const invMyMeetings = await request(app)
      .get('/api/v1/meetings/my')
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invMyMeetings.status).toBe(200);
    const invMyLegacy = invMyMeetings.body.data.find((m: any) => m._id === legacyMeeting._id.toString());
    expect(invMyLegacy.notes).toBeUndefined();
    expect(invMyLegacy.actionItems).toBeUndefined();

    // Broker 2 marks historical meeting as no_show (end time is in the past)
    const noShowRes = await request(app)
      .patch(`/api/v1/deal-rooms/${room1Id}/meetings/${legacyMeeting._id}/status`)
      .set('Authorization', `Bearer ${broker2Token}`)
      .send({ expectedVersion: 1, status: 'no_show' });
    expect(noShowRes.status).toBe(200);
    expect(noShowRes.body.data.status).toBe('no_show');
    expect(noShowRes.body.data.meetingVersion).toBe(2);

    // AuditLog recorded lifecycle events
    const audits = await AuditLog.find({ entityId: legacyMeeting._id.toString() }).lean();
    expect(audits.some((a) => a.action === 'DEAL_ROOM_MEETING_NO_SHOW')).toBe(true);
  });

  it('4. CRM meeting email parity, cross-broker CRM status block, and email failure isolation', async () => {
    if (!dbReady) return;

    const failSpy = vi.spyOn(EmailService, 'sendEmail').mockRejectedValue(new Error('Resend 503'));
    const crmCreate = await request(app)
      .post('/api/v1/crm/meetings')
      .set('Authorization', `Bearer ${broker2Token}`)
      .send({
        title: 'CRM Brokerage Alignment',
        meetingType: 'negotiation',
        participantIds: [investorId, ownerId],
        scheduledStartTime: '2027-01-20T09:00:00.000Z',
        scheduledEndTime: '2027-01-20T10:00:00.000Z',
        agenda: 'Brokerage term alignment',
        notes: 'PRIVATE_CRM_NOTE',
      });
    failSpy.mockRestore();

    expect(crmCreate.status).toBe(201);
    expect(crmCreate.body.data.meetingVersion).toBe(1);
    const crmMeetId = crmCreate.body.data._id;

    // Cross-broker status update on CRM meeting MUST be rejected (403)
    const crossBroker = await request(app)
      .patch(`/api/v1/crm/meetings/${crmMeetId}/status`)
      .set('Authorization', `Bearer ${outsiderBrokerToken}`)
      .send({ status: 'cancelled' });
    expect(crossBroker.status).toBe(403);

    // Notifications created for investor & owner without duplicates
    const crmNotifs = await Notification.find({
      'metadata.meetingId': new mongoose.Types.ObjectId(crmCreate.body.data._id),
    }).lean();
    expect(crmNotifs.length).toBe(2);
  });

  it('5. Concurrent lifecycle mutations return [200, 409] with single history/notification/email', async () => {
    if (!dbReady) return;

    const createRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${broker2Token}`)
      .send({
        title: 'Concurrency Race Meeting',
        meetingType: 'negotiation',
        scheduledStartTime: '2027-02-01T09:00:00.000Z',
        scheduledEndTime: '2027-02-01T10:00:00.000Z',
        meetingUrl: 'https://meet.google.com/race-123',
        agenda: 'Test concurrent reschedule race',
      });
    expect(createRes.status).toBe(201);
    const meetId = createRes.body.data._id;

    let reschedEmailCount = 0;
    const spy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async () => {
      reschedEmailCount++;
      return true;
    });

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetId}/reschedule`)
        .set('Authorization', `Bearer ${broker2Token}`)
        .send({
          expectedVersion: 1,
          scheduledStartTime: '2027-02-02T09:00:00.000Z',
          scheduledEndTime: '2027-02-02T10:00:00.000Z',
          reason: 'Concurrent attempt A',
        }),
      request(app)
        .post(`/api/v1/deal-rooms/${room1Id}/meetings/${meetId}/reschedule`)
        .set('Authorization', `Bearer ${broker2Token}`)
        .send({
          expectedVersion: 1,
          scheduledStartTime: '2027-02-03T09:00:00.000Z',
          scheduledEndTime: '2027-02-03T10:00:00.000Z',
          reason: 'Concurrent attempt B',
        }),
    ]);
    spy.mockRestore();

    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect(reschedEmailCount).toBe(2); // Only winner dispatched (investor + owner)

    const doc = await Meeting.findById(meetId).lean();
    expect(doc?.meetingVersion).toBe(2);
    expect(doc?.rescheduleHistory?.length).toBe(1);
  });

  it('6. Admin & super_admin permissions, legacy endpoint guards, and non-staff URL history redaction', async () => {
    if (!dbReady) return;

    const pwHash = await hashPassword(pw);
    const superAdmin = await User.create({
      email: 'c4b5.superadmin@test.local',
      passwordHash: pwHash,
      fullName: 'C4B5 Super Admin',
      phone: '+91 90500 00099',
      role: 'super_admin',
      status: 'active',
      emailVerified: true,
    });
    const saLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: superAdmin.email, password: pw });
    const superAdminToken = saLogin.body.data.token;

    // Create a meeting in Room 1 and reschedule it so rescheduleHistory has URLs
    const mRes = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Admin Managed Meeting',
        meetingType: 'deal_closing',
        scheduledStartTime: '2027-02-10T09:00:00.000Z',
        scheduledEndTime: '2027-02-10T10:00:00.000Z',
        meetingUrl: 'https://meet.google.com/old-url-secret',
        agenda: 'Closing walkthrough',
      });
    expect(mRes.status).toBe(201);
    const mId = mRes.body.data._id;

    const resched = await request(app)
      .post(`/api/v1/deal-rooms/${room1Id}/meetings/${mId}/reschedule`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expectedVersion: 1,
        scheduledStartTime: '2027-02-11T09:00:00.000Z',
        scheduledEndTime: '2027-02-11T10:00:00.000Z',
        meetingUrl: 'https://meet.google.com/new-url-2',
        reason: 'Super admin rescheduled closing',
      });
    expect(resched.status).toBe(200);
    expect(resched.body.data.meetingVersion).toBe(2);

    // Non-staff (investor) sees rescheduleHistory WITHOUT historical previousMeetingUrl/newMeetingUrl
    const invView = await request(app)
      .get(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${investorToken}`);
    const invMeet = invView.body.data.find((x: any) => x._id === mId);
    expect(invMeet.rescheduleHistory.length).toBe(1);
    expect(invMeet.rescheduleHistory[0].previousMeetingUrl).toBeUndefined();
    expect(invMeet.rescheduleHistory[0].newMeetingUrl).toBeUndefined();

    // Super Admin cancels via legacy PATCH /meetings/:id -> works with guards, then terminal state blocks further mutations
    const saCancel = await request(app)
      .patch(`/api/v1/meetings/${mId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'cancelled', expectedVersion: 2 });
    expect(saCancel.status).toBe(200);

    // Cancelled meeting omits meetingUrl for non-staff
    const invAfterCancel = await request(app)
      .get(`/api/v1/deal-rooms/${room1Id}/meetings`)
      .set('Authorization', `Bearer ${investorToken}`);
    const cancelledMeet = invAfterCancel.body.data.find((x: any) => x._id === mId);
    expect(cancelledMeet.meetingUrl).toBeUndefined();

    // Legacy endpoints cannot bypass terminal status
    const legacyBypass = await request(app)
      .patch(`/api/v1/meetings/${mId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'scheduled' });
    expect(legacyBypass.status).toBe(409);

    const crmBypass = await request(app)
      .patch(`/api/v1/crm/meetings/${mId}/status`)
      .set('Authorization', `Bearer ${broker2Token}`)
      .send({ status: 'completed' });
    expect(crmBypass.status).toBe(409);

    // Revoked broker1 cannot bypass CRM meetings list via ?brokerId=ALL or see Room 1 meetings
    const b1Crm = await request(app)
      .get('/api/v1/crm/meetings?brokerId=ALL')
      .set('Authorization', `Bearer ${broker1Token}`);
    expect(b1Crm.status).toBe(200);
    expect(b1Crm.body.data.some((x: any) => x.dealRoom?._id === room1Id || x.dealRoom === room1Id)).toBe(false);
  });
});
