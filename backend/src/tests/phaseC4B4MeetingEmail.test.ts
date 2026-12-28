import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { Meeting } from '../models/Meeting';
import { Notification } from '../models/Notification';
import { EmailService, sanitizeHttpsUrl, formatIstDateRange } from '../services/emailService';
import { dispatchMeetingInvitations } from '../services/meetingNotificationService';
import { Logger } from '../utils/logger';
import { hashPassword } from '../utils/password';

// Keep fixtures in the future while retaining the IST time-of-day assertions.
function meetingTime(days:number,hour:number) {
  const date=new Date();
  date.setUTCDate(date.getUTCDate()+days);
  date.setUTCHours(hour,0,0,0);
  return date.toISOString();
}

describe('Phase C.4B.4 — Meeting Email Notification & Idempotency Suite', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let outsiderToken = '';
  let adminToken = '';
  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let appId = '';
  let roomId = '';

  const pw = 'C4B4!MeetTest#2026';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [investor, owner, broker, outsider, admin] = await User.create([
      {
        email: 'c4b4.investor@test.local',
        passwordHash,
        fullName: 'Aarav Investor',
        phone: '+91 90400 00001',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b4.owner@test.local',
        passwordHash,
        fullName: 'Rohan Franchisor',
        phone: '+91 90400 00002',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b4.broker@test.local',
        passwordHash,
        fullName: 'Meera Broker',
        phone: '+91 90400 00003',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b4.outsider@test.local',
        passwordHash,
        fullName: 'Outsider Investor',
        phone: '+91 90400 00004',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b4.admin@test.local',
        passwordHash,
        fullName: 'C4B4 Admin',
        phone: '+91 90400 00005',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    investorId = investor._id.toString();
    ownerId = owner._id.toString();
    brokerId = broker._id.toString();

    const [invL, ownL, brkL, outL, admL] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: investor.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: owner.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: broker.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: outsider.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: admin.email, password: pw }),
    ]);
    investorToken = invL.body.data.token;
    ownerToken = ownL.body.data.token;
    brokerToken = brkL.body.data.token;
    outsiderToken = outL.body.data.token;
    adminToken = admL.body.data.token;

    const biz = await BusinessProfile.create({
      user: owner._id,
      businessName: 'BrewNest C4B4 Holdings',
      brandName: 'BrewNest C4B4',
      slug: `brewnest-c4b4-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9040000002',
      establishedYear: 2021,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B4 brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: biz._id,
      ownerUser: owner._id,
      brandName: 'BrewNest C4B4',
      slug: `brewnest-c4b4-list-${Date.now()}`,
      opportunityTitle: 'BrewNest C4B4 Outlet',
      tagline: 'Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'C4B4 listing.',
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

    const appRes = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        franchiseId: listing._id.toString(),
        proposedLocationCity: 'Mumbai',
        investmentBudget: 2500000,
        availableLiquidCapital: 2500000,
        timeline: '3_6_months',
        businessBackgroundSummary: 'Operator',
        privacyConsentGiven: true,
      });
    appId = appRes.body.data._id;

    await request(app)
      .post(`/api/v1/applications/${appId}/accept-and-introduce`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ note: 'Intro' });

    const intros = await request(app)
      .get('/api/v1/introductions/my')
      .set('Authorization', `Bearer ${investorToken}`);
    const introId = intros.body.data[0]._id;

    await request(app)
      .post(`/api/v1/introductions/${introId}/respond`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ action: 'ACCEPT' });

    await request(app)
      .post('/api/v1/admin/assign-broker')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entityType: 'application', entityId: appId, brokerId });

    const roomRes = await request(app)
      .post(`/api/v1/introductions/${introId}/deal-room`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({});
    roomId = roomRes.body.data?.dealRoom?._id || roomRes.body.data?._id;
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });

  it('1. Broker schedules Deal Room meeting with valid HTTPS link -> investor & franchisor receive 1 IST invitation each, organizer excluded', async () => {
    if (!dbReady) return;

    const sentPayloads: any[] = [];
    const sendSpy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      sentPayloads.push(opts);
      return true;
    });
    const logSpy = vi.spyOn(Logger, 'info');

    const res = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/meetings`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        title: 'Commercial Territory & Royalty Review',
        meetingType: 'negotiation',
        scheduledStartTime: meetingTime(3,9), // 02:30 PM IST
        scheduledEndTime: meetingTime(3,10),   // 03:30 PM IST
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
        agenda: 'Review territory boundaries and royalty schedule.',
      });

    sendSpy.mockRestore();
    const logCalls = logSpy.mock.calls.map((c) => JSON.stringify(c));
    logSpy.mockRestore();

    expect(res.status).toBe(201);
    // Recipient privacy: emailDispatchedRecipients must NEVER be exposed in API responses
    expect(res.body.data.emailDispatchedRecipients).toBeUndefined();
    const listRes = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/meetings`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data[0].emailDispatchedRecipients).toBeUndefined();

    expect(sentPayloads.length).toBe(2);
    const recipients = sentPayloads.map((p) => p.to).sort();
    expect(recipients).toEqual(['c4b4.investor@test.local', 'c4b4.owner@test.local']);

    for (const p of sentPayloads) {
      expect(p.idempotencyKey).toMatch(new RegExp(`^meeting-${res.body.data._id}-invite-`));
      expect(p.html).toContain('IST');
      expect(p.html).toContain('Join Meeting');
      expect(p.html).toContain('https://meet.google.com/abc-defg-hij');
      expect(p.html).toContain(`/deal-room/${roomId}`);
      expect(p.text).toContain('IST');
      expect(p.html).not.toContain('INTERNAL_BROKER_NOTE');
    }

    // In-app notifications created for investor & franchisor (not organizer)
    const notifs = await Notification.find({
      'metadata.meetingId': new mongoose.Types.ObjectId(res.body.data._id),
    }).lean();
    expect(notifs.length).toBe(2);

    // Logs must not expose email addresses or meeting URLs
    const inviteLogs = logCalls.filter((s) => s.includes('[MeetingInvite]'));
    expect(inviteLogs.length).toBeGreaterThanOrEqual(1);
    expect(inviteLogs.join(' ')).not.toContain('c4b4.investor@test.local');
    expect(inviteLogs.join(' ')).not.toContain('meet.google.com');
  });

  it('2. Empty meeting link & unsafe URLs omit Join Meeting button while still sending invitation; HTML is escaped', async () => {
    if (!dbReady) return;

    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpsUrl('http://insecure.example.com')).toBeNull();
    expect(sanitizeHttpsUrl('https://zoom.us/j/123456')).toBe('https://zoom.us/j/123456');

    const ist = formatIstDateRange(meetingTime(3,9), meetingTime(3,10));
    expect(ist.startTimeLabel).toContain('IST');
    expect(ist.endTimeLabel).toContain('IST');

    const sentPayloads: any[] = [];
    const sendSpy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      sentPayloads.push(opts);
      return true;
    });

    const res = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/meetings`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        title: '<script>alert("xss")</script> Discussion',
        meetingType: 'fdd_review',
        scheduledStartTime: meetingTime(4,9),
        scheduledEndTime: meetingTime(4,10),
        meetingUrl: '',
        agenda: 'Agenda with <b>HTML</b> & script <script>bad()</script>',
      });

    sendSpy.mockRestore();

    expect(res.status).toBe(201);
    expect(sentPayloads.length).toBe(2);
    for (const p of sentPayloads) {
      expect(p.html).not.toContain('<script>');
      expect(p.html).toContain('&lt;script&gt;');
      expect(p.html).not.toContain('Join Meeting');
      expect(p.html).not.toContain('javascript:');
      expect(p.html).toContain('Meeting join details will be shared separately.');
    }

    // Unsafe URLs passed to template helper directly are also stripped
    let unsafeHtml = '';
    const unsafeSpy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      unsafeHtml = opts.html;
      return true;
    });
    await EmailService.sendMeetingInvitationEmail({
      to: 'c4b4.investor@test.local',
      recipientName: 'Aarav',
      organizerName: 'Meera',
      brandOrRoomName: 'BrewNest',
      title: 'Unsafe URL Check',
      meetingType: 'negotiation',
      scheduledStartTime: meetingTime(4,9),
      scheduledEndTime: meetingTime(4,10),
      meetingUrl: 'javascript:alert(1)',
      agenda: 'Check unsafe URL stripping',
    });
    unsafeSpy.mockRestore();
    expect(unsafeHtml).not.toContain('Join Meeting');
    expect(unsafeHtml).not.toContain('javascript:');
  });

  it('3. Duplicate participant & repeated dispatch for same meeting are idempotent', async () => {
    if (!dbReady) return;

    const meeting = await Meeting.findOne({ dealRoom: roomId }).populate(
      'participants',
      'fullName email role'
    );
    expect(meeting).toBeTruthy();

    let calls = 0;
    const sendSpy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async () => {
      calls++;
      return true;
    });

    const secondDispatch = await dispatchMeetingInvitations({
      meeting,
      organizerId: brokerId,
      organizerName: 'Meera Broker',
      brandOrRoomName: 'BrewNest C4B4',
      dedupPrefix: 'deal_room_meeting',
      dealRoomId: roomId,
    });
    sendSpy.mockRestore();

    expect(calls).toBe(0);
    expect(secondDispatch.acceptedCount).toBe(0);
    expect(secondDispatch.skippedCount).toBeGreaterThanOrEqual(2);
  });

  it('4. Unauthorized meeting creation returns 403 and dispatches zero emails; provider failure keeps 201', async () => {
    if (!dbReady) return;

    let calls = 0;
    const sendSpy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async () => {
      calls++;
      return true;
    });

    const unauthRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/meetings`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({
        title: 'Unauthorized Meeting',
        scheduledStartTime: meetingTime(5,9),
        scheduledEndTime: meetingTime(5,10),
        agenda: 'Should fail',
      });
    expect(unauthRes.status).toBe(403);
    expect(calls).toBe(0);
    sendSpy.mockRestore();

    // Provider throws / rejects -> meeting still created with 201
    const failSpy = vi.spyOn(EmailService, 'sendEmail').mockRejectedValue(new Error('Resend 503'));
    const okRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/meetings`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        title: 'Resilient Meeting When Email Fails',
        scheduledStartTime: meetingTime(5,11),
        scheduledEndTime: meetingTime(5,12),
        agenda: 'Verify meeting persists even if Resend fails.',
      });
    failSpy.mockRestore();

    expect(okRes.status).toBe(201);
  });

  it('5. Application meeting & standalone meeting dispatch email invitations cleanly', async () => {
    if (!dbReady) return;

    const sentTo: string[] = [];
    const sendSpy = vi.spyOn(EmailService, 'sendEmail').mockImplementation(async (opts) => {
      sentTo.push(opts.to);
      return true;
    });

    const appMeetRes = await request(app)
      .post(`/api/v1/applications/${appId}/schedule-meeting`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        title: 'Application Discovery Call',
        meetingType: 'franchise_intro',
        scheduledStartTime: meetingTime(6,9),
        scheduledEndTime: meetingTime(6,10),
        meetingUrl: 'https://meet.google.com/app-call-123',
        agenda: 'Initial discovery call',
      });
    expect(appMeetRes.status).toBe(201);
    expect(sentTo.sort()).toEqual(['c4b4.investor@test.local', 'c4b4.owner@test.local']);

    sentTo.length = 0;
    const standaloneRes = await request(app)
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        title: 'Standalone Advisory Sync',
        meetingType: 'negotiation',
        participantIds: [investorId, ownerId, investorId], // duplicate investorId
        scheduledStartTime: meetingTime(8,9),
        scheduledEndTime: meetingTime(8,10),
        agenda: 'Standalone sync check',
      });
    sendSpy.mockRestore();

    expect(standaloneRes.status).toBe(201);
    expect(sentTo.sort()).toEqual(['c4b4.investor@test.local', 'c4b4.owner@test.local']);
  });
});
