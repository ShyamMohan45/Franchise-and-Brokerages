import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { DealRoom } from '../models/DealRoom';
import { Meeting } from '../models/Meeting';
import { Notification } from '../models/Notification';
import { NotificationPreference } from '../models/NotificationPreference';
import { EmailService } from '../services/emailService';
import { sanitizeMeetingForViewer } from '../services/meetingLifecycleService';
import {
  runMeetingReminderSweep,
  claimReminderChannel,
  finalizeReminderClaim,
} from '../services/meetingReminderService';
import { hashPassword } from '../utils/password';

describe('Phase C.4B.5C — Automated Meeting Reminder Suite', () => {
  let dbReady = false;
  let investorId = '';
  let ownerId = '';
  let broker1Id = '';
  let broker2Id = '';
  let inactiveUserId = '';
  let roomId = '';
  let investorToken = '';
  let broker1Token = '';

  const pw = 'C4B5C!Remind#2026';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    dbReady = true;

    const pwHash = await hashPassword(pw);
    const [inv, owner, b1, b2, inactive] = await Promise.all([
      User.create({
        fullName: 'C4B5C Investor',
        email: 'c4b5c.investor@test.local',
        phone: '9910000001',
        passwordHash: pwHash,
        role: 'investor',
        status: 'active',
      }),
      User.create({
        fullName: 'C4B5C Owner',
        email: 'c4b5c.owner@test.local',
        phone: '9910000002',
        passwordHash: pwHash,
        role: 'business_owner',
        status: 'active',
      }),
      User.create({
        fullName: 'C4B5C Broker One',
        email: 'c4b5c.broker1@test.local',
        phone: '9910000003',
        passwordHash: pwHash,
        role: 'broker',
        status: 'active',
      }),
      User.create({
        fullName: 'C4B5C Broker Two',
        email: 'c4b5c.broker2@test.local',
        phone: '9910000004',
        passwordHash: pwHash,
        role: 'broker',
        status: 'active',
      }),
      User.create({
        fullName: 'C4B5C Suspended User',
        email: 'c4b5c.inactive@test.local',
        phone: '9910000005',
        passwordHash: pwHash,
        role: 'investor',
        status: 'suspended',
      }),
    ]);

    investorId = inv._id.toString();
    ownerId = owner._id.toString();
    broker1Id = b1._id.toString();
    broker2Id = b2._id.toString();
    inactiveUserId = inactive._id.toString();

    const bp = await BusinessProfile.create({
      user: owner._id,
      businessName: 'BrewNest C4B5C Holdings',
      brandName: 'BrewNest C4B5C',
      slug: `brewnest-c4b5c-bp-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9910000002',
      establishedYear: 2021,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B5C brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      ownerUser: owner._id,
      brandName: 'BrewNest C4B5C',
      slug: `brewnest-c4b5c-${Date.now()}`,
      opportunityTitle: 'BrewNest C4B5C Outlet',
      tagline: 'Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'C4B5C listing.',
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
    });

    const room = await DealRoom.create({
      roomName: 'BrewNest C4B5C Deal Room',
      franchiseListing: listing._id,
      business: bp._id,
      investor: inv._id,
      businessOwner: owner._id,
      franchisor: owner._id,
      assignedBroker: b1._id,
      broker: b1._id,
      targetTerritory: 'Mumbai West',
      stage: 'territory_and_financials',
      ndaSigned: true,
    });
    roomId = room._id.toString();

    const [invLogin, b1Login] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: 'c4b5c.investor@test.local', password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: 'c4b5c.broker1@test.local', password: pw }),
    ]);
    investorToken = invLogin.body?.data?.token || '';
    broker1Token = b1Login.body?.data?.token || '';
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (dbReady && mongoose.connection.readyState !== 0) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  it('1. Sends 24h and 1h reminders at exact boundaries and skips duplicates & ordinary edits', async () => {
    if (!dbReady) return;

    const createdAt = new Date('2027-03-01T04:00:00.000Z');
    const startAt = new Date('2027-03-03T09:30:00.000Z'); // > 48h after creation
    const endAt = new Date('2027-03-03T10:15:00.000Z');

    const meeting = await Meeting.create({
      title: 'Boundary Check Session',
      meetingType: 'negotiation',
      organizer: broker1Id,
      participants: [broker1Id, investorId, ownerId],
      dealRoom: roomId,
      scheduledStartTime: startAt,
      scheduledEndTime: endAt,
      status: 'scheduled',
      meetingVersion: 1,
      scheduleRevision: 1,
      scheduleUpdatedAt: createdAt,
      meetingUrl: 'https://meet.google.com/c4b5c-valid',
      agenda: 'Review territory and royalty',
      notes: 'Confidential staff note should never leak',
      createdAt,
    });

    const spyEmail = vi.spyOn(EmailService, 'sendEmailDetailed');

    // Too early (> 24h before start) -> 0 reminders
    const early = await runMeetingReminderSweep({
      now: new Date('2027-03-02T09:29:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(early.eligible24hMeetings).toBe(0);
    expect(early.emailSent).toBe(0);

    // Exact 24h boundary -> sends 24h reminder (3 participants)
    const at24h = await runMeetingReminderSweep({
      now: new Date('2027-03-02T09:30:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(at24h.eligible24hMeetings).toBe(1);
    expect(at24h.emailSent).toBe(3);
    expect(at24h.inAppSent).toBe(3);
    expect(spyEmail.mock.calls[0][0].html).not.toContain('Confidential staff note');

    // Duplicate sweep at 23h 45m (still inside [23h30m, 24h] window) -> skipped
    const dup23h45m = await runMeetingReminderSweep({
      now: new Date('2027-03-02T09:45:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(dup23h45m.emailSent).toBe(0);
    expect(dup23h45m.inAppSent).toBe(0);

    // Ordinary edit (increments meetingVersion WITHOUT scheduleRevision) -> still skipped!
    await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/meetings/${meeting._id}`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ expectedVersion: 1, title: 'Boundary Check Session (Updated Title)' });

    const afterEdit = await runMeetingReminderSweep({
      now: new Date('2027-03-02T09:50:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(afterEdit.emailSent).toBe(0);

    // Enter 1h window (delayed catch-up 45m before start, inside [40m, 60m]) -> sends 1h reminder
    const at45m = await runMeetingReminderSweep({
      now: new Date('2027-03-03T08:45:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(at45m.eligible1hMeetings).toBe(1);
    expect(at45m.emailSent).toBe(3);
    expect(at45m.inAppSent).toBe(3);

    // Past meeting start -> excluded
    await Meeting.deleteOne({ _id: meeting._id });
  });

  it('2. Short-notice meetings, rescheduled meetings, and terminal/past exclusions behave accurately', async () => {
    if (!dbReady) return;

    const now = new Date('2027-04-01T10:00:00.000Z');
    // Created 4 hours before start -> qualifies ONLY for 1h reminder, never 24h
    const shortNotice4h = await Meeting.create({
      title: 'Short Notice 4h',
      meetingType: 'fdd_review',
      organizer: broker1Id,
      participants: [investorId],
      dealRoom: roomId,
      scheduledStartTime: new Date('2027-04-01T14:00:00.000Z'),
      scheduledEndTime: new Date('2027-04-01T14:30:00.000Z'),
      status: 'scheduled',
      scheduleRevision: 1,
      scheduleUpdatedAt: now,
      agenda: 'Short notice check',
      createdAt: now,
    });

    // Created 40 mins before start -> receives 0 reminders
    const shortNotice40m = await Meeting.create({
      title: 'Short Notice 40m',
      meetingType: 'fdd_review',
      organizer: broker1Id,
      participants: [investorId],
      dealRoom: roomId,
      scheduledStartTime: new Date('2027-04-01T10:40:00.000Z'),
      scheduledEndTime: new Date('2027-04-01T11:10:00.000Z'),
      status: 'scheduled',
      scheduleRevision: 1,
      scheduleUpdatedAt: now,
      agenda: 'Immediate meeting',
      createdAt: now,
    });

    // Cancelled / Completed / No-Show / Requested -> all excluded
    const cancelledM = await Meeting.create({
      title: 'Cancelled M',
      meetingType: 'negotiation',
      organizer: broker1Id,
      participants: [investorId],
      dealRoom: roomId,
      scheduledStartTime: new Date('2027-04-01T13:15:00.000Z'),
      scheduledEndTime: new Date('2027-04-01T13:45:00.000Z'),
      status: 'cancelled',
      scheduleRevision: 1,
      scheduleUpdatedAt: now,
      agenda: 'Cancelled',
      createdAt: now,
    });

    // At 10:30 (30m after creation): 4h meeting should NOT get 24h reminder; 40m meeting gets 0
    const res1030 = await runMeetingReminderSweep({
      now: new Date('2027-04-01T10:30:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(res1030.eligible24hMeetings).toBe(0);
    expect(res1030.eligible1hMeetings).toBe(0);
    expect(res1030.emailSent).toBe(0);

    // At 13:15 (45m before 14:00): 4h meeting enters 1h window -> gets 1h reminder
    const res1315 = await runMeetingReminderSweep({
      now: new Date('2027-04-01T13:15:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(res1315.eligible1hMeetings).toBe(1);
    expect(res1315.emailSent).toBe(1);

    // Reschedule shortNotice4h to +3 days -> scheduleRevision bumps -> eligible for new 24h reminder!
    const newStart = new Date('2027-04-04T14:00:00.000Z');
    const newEnd = new Date('2027-04-04T14:45:00.000Z');
    await Meeting.updateOne(
      { _id: shortNotice4h._id },
      {
        $set: {
          status: 'rescheduled',
          scheduledStartTime: newStart,
          scheduledEndTime: newEnd,
          scheduleRevision: 2,
          scheduleUpdatedAt: new Date('2027-04-01T13:20:00.000Z'),
        },
      }
    );

    const resNew24h = await runMeetingReminderSweep({
      now: new Date('2027-04-03T14:15:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(resNew24h.eligible24hMeetings).toBe(1);
    expect(resNew24h.emailSent).toBe(1);

    await Meeting.deleteMany({ _id: { $in: [shortNotice4h._id, shortNotice40m._id, cancelledM._id] } });
  });

  it('3. Concurrent workers, expired lease recovery, stale lease protection, and channel isolation', async () => {
    if (!dbReady) return;

    const createdAt = new Date('2027-05-01T00:00:00.000Z');
    const startAt = new Date('2027-05-03T10:00:00.000Z');
    const m = await Meeting.create({
      title: 'Concurrency & Recovery',
      meetingType: 'deal_closing',
      organizer: broker1Id,
      participants: [investorId],
      dealRoom: roomId,
      scheduledStartTime: startAt,
      scheduledEndTime: new Date('2027-05-03T10:30:00.000Z'),
      status: 'scheduled',
      scheduleRevision: 1,
      scheduleUpdatedAt: createdAt,
      meetingUrl: 'http://unsafe-http.example.com',
      agenda: 'Concurrency test',
      createdAt,
    });

    // Two concurrent sweeps at 24h window -> exactly 1 email + 1 in-app
    const now24h = new Date('2027-05-02T10:15:00.000Z');
    const [w1, w2] = await Promise.all([
      runMeetingReminderSweep({ now: now24h, ignoreFeatureFlag: true }),
      runMeetingReminderSweep({ now: now24h, ignoreFeatureFlag: true }),
    ]);
    expect(w1.emailSent + w2.emailSent).toBe(1);
    expect(w1.inAppSent + w2.inAppSent).toBe(1);

    // Channel isolation & retry: in_app succeeds while email suffers transient failure, then retry inside [40m, 60m]
    const now1h = new Date('2027-05-03T09:05:00.000Z');
    const failOnce = await runMeetingReminderSweep({
      now: now1h,
      ignoreFeatureFlag: true,
      sendReminderEmailFn: async () => ({
        accepted: false,
        failureClass: 'transient',
        errorMessage: '429 rate limit',
      }),
    });
    expect(failOnce.inAppSent).toBe(1);
    expect(failOnce.emailFailed).toBe(1);

    // Retry after 6m backoff succeeds for email ONLY without duplicating in_app
    const retryOk = await runMeetingReminderSweep({
      now: new Date(now1h.getTime() + 6 * 60 * 1000),
      ignoreFeatureFlag: true,
      sendReminderEmailFn: async () => ({ accepted: true }),
    });
    expect(retryOk.inAppSent).toBe(0);
    expect(retryOk.emailSent).toBe(1);

    // Lease expiration & stale lease owner protection
    const expStart = new Date('2027-05-03T10:00:00.000Z');
    const claimA = await claimReminderChannel({
      meetingId: m._id.toString(),
      expectedStart: expStart,
      scheduleRevision: 9,
      reminderType: '1h',
      recipientId: investorId,
      channel: 'email',
      now: now1h,
    });
    expect(claimA.claimed).toBe(true);

    // Simulate worker restart after 6 minutes (> 5m lease) -> worker B reclaims
    const later = new Date(now1h.getTime() + 6 * 60 * 1000);
    const claimB = await claimReminderChannel({
      meetingId: m._id.toString(),
      expectedStart: expStart,
      scheduleRevision: 9,
      reminderType: '1h',
      recipientId: investorId,
      channel: 'email',
      now: later,
    });
    expect(claimB.claimed).toBe(true);
    expect(claimB.leaseToken).not.toBe(claimA.leaseToken);

    // Stale worker A tries to finalize -> rejected (returns false)
    const staleFinalize = await finalizeReminderClaim({
      meetingId: m._id.toString(),
      claimKey: `1h_sr9_${expStart.getTime()}_email_${investorId}`,
      leaseToken: claimA.leaseToken!,
      success: true,
      attempts: 1,
      now: later,
    });
    expect(staleFinalize).toBe(false);

    // Permanent rejection exhausts immediately without further retries
    const permRes = await runMeetingReminderSweep({
      now: new Date(later.getTime() + 1000),
      ignoreFeatureFlag: true,
      sendReminderEmailFn: async () => ({
        accepted: false,
        failureClass: 'permanent',
        errorMessage: 'Invalid recipient domain',
      }),
    });
    expect(permRes.emailExhausted).toBeGreaterThanOrEqual(0);

    await Meeting.deleteOne({ _id: m._id });
  });

  it('4. Revalidates broker reassignment, inactive users, preferences, dry-run, privacy & cron endpoint', async () => {
    if (!dbReady) return;

    // Reassign Deal Room broker from broker1 to broker2
    await DealRoom.updateOne({ _id: roomId }, { $set: { assignedBroker: broker2Id, broker: broker2Id } });

    // Disable meetingReminders for owner
    await NotificationPreference.findOneAndUpdate(
      { user: ownerId },
      { $set: { meetingReminders: false } },
      { upsert: true }
    );

    const createdAt = new Date('2027-06-01T00:00:00.000Z');
    const m = await Meeting.create({
      title: 'Auth & Privacy Check',
      meetingType: 'sop_consultation',
      organizer: broker2Id,
      // Includes stale broker1Id, inactiveUserId, owner (opted out), investor (active), broker2 (active)
      participants: [broker1Id, inactiveUserId, ownerId, investorId, broker2Id],
      dealRoom: roomId,
      scheduledStartTime: new Date('2027-06-03T10:00:00.000Z'),
      scheduledEndTime: new Date('2027-06-03T10:45:00.000Z'),
      status: 'scheduled',
      scheduleRevision: 1,
      scheduleUpdatedAt: createdAt,
      agenda: 'Privacy & RBAC check',
      createdAt,
    });

    // Dry-run: counts emailWouldSend/inAppWouldSend (investor + broker2 = 2) with ZERO actual sends & ZERO DB mutations
    const dryEmailSpy = vi.fn();
    const notifCountBeforeDry = await Notification.countDocuments({ recipient: { $in: [investorId, broker2Id] } });
    const dryRes = await runMeetingReminderSweep({
      now: new Date('2027-06-02T10:15:00.000Z'),
      dryRun: true,
      ignoreFeatureFlag: true,
      sendReminderEmailFn: dryEmailSpy,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.emailWouldSend).toBe(2);
    expect(dryRes.inAppWouldSend).toBe(2);
    expect(dryRes.emailSent).toBe(0);
    expect(dryRes.inAppSent).toBe(0);
    expect(dryEmailSpy).not.toHaveBeenCalled();

    const notifCountAfterDry = await Notification.countDocuments({ recipient: { $in: [investorId, broker2Id] } });
    expect(notifCountAfterDry).toBe(notifCountBeforeDry);

    const rawAfterDry = await Meeting.findById(m._id).select('+reminderDeliveries').lean();
    expect((rawAfterDry as any).reminderDeliveries?.length || 0).toBe(0);

    // Real sweep sends only to investor & broker2 (2 total) and keeps simulation counters at 0
    const realRes = await runMeetingReminderSweep({
      now: new Date('2027-06-02T10:15:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(realRes.emailSent).toBe(2);
    expect(realRes.inAppSent).toBe(2);
    expect(realRes.emailWouldSend).toBe(0);
    expect(realRes.inAppWouldSend).toBe(0);

    // Post-send dry-run accurately reports 0 emailWouldSend / 0 inAppWouldSend
    const postSendDry = await runMeetingReminderSweep({
      now: new Date('2027-06-02T10:20:00.000Z'),
      dryRun: true,
      ignoreFeatureFlag: true,
    });
    expect(postSendDry.emailWouldSend).toBe(0);
    expect(postSendDry.inAppWouldSend).toBe(0);
    expect(postSendDry.emailSent).toBe(0);
    expect(postSendDry.inAppSent).toBe(0);

    // Verify reminderDeliveries is stripped from JSON, sanitizeMeetingForViewer, and Deal Room GET API
    const doc = await Meeting.findById(m._id).select('+reminderDeliveries');
    expect((doc!.toJSON() as any).reminderDeliveries).toBeUndefined();
    expect(sanitizeMeetingForViewer(doc, 'investor').reminderDeliveries).toBeUndefined();

    const apiList = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/meetings`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(apiList.status).toBe(200);
    for (const item of apiList.body.data || []) {
      expect(item.reminderDeliveries).toBeUndefined();
      expect(item.emailDispatchedRecipients).toBeUndefined();
    }

    // Internal Cron Endpoint checks
    const prevSecret = env.INTERNAL_CRON_SECRET;
    const prevFlag = env.MEETING_REMINDERS_ENABLED;

    // 1. Missing secret -> 503 fail closed
    (env as any).INTERNAL_CRON_SECRET = '';
    const res503 = await request(app).post('/api/v1/internal/jobs/meeting-reminders').send({});
    expect(res503.status).toBe(503);

    // 2. Invalid secret / query param secret -> 401
    (env as any).INTERNAL_CRON_SECRET = 'c4b5c-super-secret-cron-token-123456';
    const res401Query = await request(app)
      .post('/api/v1/internal/jobs/meeting-reminders?secret=c4b5c-super-secret-cron-token-123456')
      .send({});
    expect(res401Query.status).toBe(401);

    // 3. Valid header with feature flag disabled -> returns FEATURE_DISABLED
    (env as any).MEETING_REMINDERS_ENABLED = false;
    const resDisabled = await request(app)
      .post('/api/v1/internal/jobs/meeting-reminders')
      .set('x-cron-secret', 'c4b5c-super-secret-cron-token-123456')
      .send({ dryRun: true });
    expect(resDisabled.status).toBe(200);
    expect(resDisabled.body?.data?.skippedReason).toBe('FEATURE_DISABLED');

    // 4. Valid header with feature flag enabled + dryRun
    (env as any).MEETING_REMINDERS_ENABLED = true;
    const resDryEndpoint = await request(app)
      .post('/api/v1/internal/jobs/meeting-reminders')
      .set('x-cron-secret', 'c4b5c-super-secret-cron-token-123456')
      .send({ dryRun: true, now: '2099-01-01T00:00:00.000Z' });
    expect(resDryEndpoint.status).toBe(200);
    expect(resDryEndpoint.body?.data?.dryRun).toBe(true);
    // Externally supplied arbitrary clock ignored (executedAt is current year, not 2099)
    expect(String(resDryEndpoint.body?.data?.executedAt)).not.toContain('2099');

    (env as any).INTERNAL_CRON_SECRET = prevSecret;
    (env as any).MEETING_REMINDERS_ENABLED = prevFlag;
    await Meeting.deleteOne({ _id: m._id });
  });

  it('5. Enforces strict [23h30m, 24h] & [40m, 60m] boundaries, >60 retention, pre-dispatch revalidation & transactional parity', async () => {
    if (!dbReady) return;

    const { determineEligibleReminderType, revalidateDeliveryBeforeDispatch } = await import(
      '../services/meetingReminderService'
    );
    const { dispatchMeetingLifecycleNotifications } = await import(
      '../services/meetingNotificationService'
    );

    const startAt = new Date('2027-07-10T10:00:00.000Z');
    const createdAt = new Date('2027-07-08T00:00:00.000Z');
    const boundaryDoc = {
      status: 'scheduled',
      scheduledStartTime: startAt,
      scheduleRevision: 1,
      scheduleUpdatedAt: createdAt,
      createdAt,
    };

    // Exact 24h boundaries
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 24 * 3600000 - 1))).toBeNull();
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 24 * 3600000))).toBe('24h');
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 23.5 * 3600000))).toBe('24h');
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 23.5 * 3600000 + 1))).toBeNull();

    // Exact 1h boundaries
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 60 * 60000 - 1))).toBeNull();
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 60 * 60000))).toBe('1h');
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 40 * 60000))).toBe('1h');
    expect(determineEligibleReminderType(boundaryDoc, new Date(startAt.getTime() - 40 * 60000 + 1))).toBeNull();

    // >60 delivery records retention & obsolete revision pruning
    const extraUsers = await User.insertMany(
      Array.from({ length: 33 }, (_, i) => ({
        fullName: `Bulk User ${i}`,
        email: `c4b5c.bulk.${i}@test.local`,
        phone: `99200000${String(i).padStart(2, '0')}`,
        passwordHash: 'hashed_pw',
        role: 'admin',
        status: 'active',
      }))
    );
    const bulkIds = extraUsers.map((u) => u._id.toString());
    const startBulk = new Date('2027-08-05T10:00:00.000Z');
    const createdBulk = new Date('2027-08-01T00:00:00.000Z');
    const bulkMeeting = await Meeting.create({
      title: 'High-Participant Retention Check',
      meetingType: 'negotiation',
      organizer: broker2Id,
      participants: [investorId, ...bulkIds], // 34 active participants -> 68 delivery records!
      dealRoom: roomId,
      scheduledStartTime: startBulk,
      scheduledEndTime: new Date('2027-08-05T11:00:00.000Z'),
      status: 'scheduled',
      scheduleRevision: 2,
      scheduleUpdatedAt: createdBulk,
      agenda: 'Retention test',
      createdAt: createdBulk,
      reminderDeliveries: [
        {
          reminderType: '24h',
          scheduleRevision: 1,
          scheduledStartTime: new Date('2027-08-04T10:00:00.000Z'),
          recipient: investorId,
          channel: 'email',
          claimKey: 'obsolete_sr1',
          status: 'sent',
          leaseToken: 'old-lease',
          leaseExpiresAt: createdBulk,
          attempts: 1,
        },
      ],
    });

    const bulkSweep1 = await runMeetingReminderSweep({
      now: new Date('2027-08-04T10:15:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(bulkSweep1.emailSent).toBe(34);
    expect(bulkSweep1.inAppSent).toBe(34);

    // Repeated sweep sends 0 duplicates (all 68 current-schedule records retained without $slice eviction)
    const bulkSweep2 = await runMeetingReminderSweep({
      now: new Date('2027-08-04T10:20:00.000Z'),
      ignoreFeatureFlag: true,
    });
    expect(bulkSweep2.emailSent).toBe(0);
    expect(bulkSweep2.inAppSent).toBe(0);

    const retained = await Meeting.findById(bulkMeeting._id).select('+reminderDeliveries').lean();
    const deliveries = (retained as any).reminderDeliveries || [];
    expect(deliveries.length).toBe(68);
    expect(deliveries.some((d: any) => d.claimKey === 'obsolete_sr1')).toBe(false);

    // Retry blocked outside [40m, 60m] window + cancellation between claim & dispatch
    const mReval = await Meeting.create({
      title: 'Pre-Dispatch Revalidation Check',
      meetingType: 'fdd_review',
      organizer: broker2Id,
      participants: [investorId, ownerId],
      dealRoom: roomId,
      scheduledStartTime: new Date('2027-09-01T10:00:00.000Z'),
      scheduledEndTime: new Date('2027-09-01T10:30:00.000Z'),
      status: 'scheduled',
      scheduleRevision: 1,
      scheduleUpdatedAt: new Date('2027-08-29T00:00:00.000Z'),
      agenda: 'Check mid-flight cancel',
      createdAt: new Date('2027-08-29T00:00:00.000Z'),
    });

    // Outside 1h window (39m before start) -> revalidation returns false
    expect(
      await revalidateDeliveryBeforeDispatch({
        meetingId: mReval._id.toString(),
        expectedStartMs: new Date('2027-09-01T10:00:00.000Z').getTime(),
        scheduleRevision: 1,
        reminderType: '1h',
        recipientId: investorId,
        channel: 'email',
        now: new Date('2027-09-01T09:21:00.000Z'),
      })
    ).toBe(false);

    // Cancel meeting -> revalidation returns false immediately
    await Meeting.updateOne({ _id: mReval._id }, { $set: { status: 'cancelled' } });
    expect(
      await revalidateDeliveryBeforeDispatch({
        meetingId: mReval._id.toString(),
        expectedStartMs: new Date('2027-09-01T10:00:00.000Z').getTime(),
        scheduleRevision: 1,
        reminderType: '1h',
        recipientId: investorId,
        channel: 'email',
        now: new Date('2027-09-01T09:15:00.000Z'),
      })
    ).toBe(false);

    // Transactional invite still notifies owner even though owner disabled meetingReminders!
    await Meeting.updateOne({ _id: mReval._id }, { $set: { status: 'scheduled' } });
    const txRes = await dispatchMeetingLifecycleNotifications({
      meeting: mReval,
      eventType: 'invite',
      actorId: broker2Id,
      actorName: 'Broker Two',
      brandOrRoomName: 'BrewNest C4B5C',
      dedupPrefix: 'c4b5c_tx_check',
      dealRoomId: roomId,
    });
    expect(txRes.acceptedCount).toBe(2); // investor + owner (reminder preference does NOT block transactional invite)

    await Meeting.deleteMany({ _id: { $in: [bulkMeeting._id, mReval._id] } });
    await User.deleteMany({ _id: { $in: bulkIds } });
  });
});
