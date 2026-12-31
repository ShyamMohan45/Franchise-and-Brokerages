import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { DealRoom } from '../models/DealRoom';
import { hashPassword } from '../utils/password';

describe('Phase C.4B.3 — Deal Room NDA Acceptance, Version & Document Vault Regression', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let outsiderInvestorToken = '';
  let roomId = '';

  const pw = 'C4B3!NdaTest#2026';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [investor, outsider, owner, broker, admin] = await User.create([
      {
        email: 'c4b3.investor@test.local',
        passwordHash,
        fullName: 'C4B3 Investor',
        phone: '+91 90300 00001',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b3.outsider@test.local',
        passwordHash,
        fullName: 'C4B3 Outsider Investor',
        phone: '+91 90300 00002',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b3.owner@test.local',
        passwordHash,
        fullName: 'C4B3 Owner',
        phone: '+91 90300 00003',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b3.broker@test.local',
        passwordHash,
        fullName: 'C4B3 Broker',
        phone: '+91 90300 00004',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b3.admin@test.local',
        passwordHash,
        fullName: 'C4B3 Admin',
        phone: '+91 90300 00005',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    const [invLogin, outLogin, ownLogin, brkLogin, admLogin] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: investor.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: outsider.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: owner.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: broker.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: admin.email, password: pw }),
    ]);

    investorToken = invLogin.body.data.token;
    outsiderInvestorToken = outLogin.body.data.token;
    ownerToken = ownLogin.body.data.token;
    brokerToken = brkLogin.body.data.token;
    const adminToken = admLogin.body.data.token;

    const biz = await BusinessProfile.create({
      user: owner._id,
      businessName: 'BrewNest C4B3 Holdings',
      brandName: 'BrewNest C4B3',
      slug: `brewnest-c4b3-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9030000003',
      establishedYear: 2021,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B3 brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: biz._id,
      ownerUser: owner._id,
      brandName: 'BrewNest C4B3',
      slug: `brewnest-c4b3-list-${Date.now()}`,
      opportunityTitle: 'BrewNest C4B3 Outlet',
      tagline: 'Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'C4B3 listing.',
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
    const appId = appRes.body.data._id;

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
      .send({ entityType: 'application', entityId: appId, brokerId: broker._id.toString() });

    const roomRes = await request(app)
      .post(`/api/v1/introductions/${introId}/deal-room`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({});
    expect([200, 201]).toContain(roomRes.status);
    roomId = roomRes.body.data?.dealRoom?._id || roomRes.body.data?._id;
    expect(roomId).toBeTruthy();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });

  it('1. Blocks document access before NDA, rejects broker/outsider & stale NDA version, and unlocks on valid investor NDA acceptance (both /api and /api/v1)', async () => {
    if (!dbReady) return;

    // Pre-NDA documents locked (403 NDA_REQUIRED)
    const preDocs = await request(app)
      .get(`/api/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(preDocs.status).toBe(403);
    expect(preDocs.body.code).toBe('NDA_REQUIRED');

    // Broker cannot impersonate NDA acceptance (403)
    const brkNda = await request(app)
      .post(`/api/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    expect(brkNda.status).toBe(403);

    // Outsider investor denied (403)
    const outNda = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${outsiderInvestorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    expect(outNda.status).toBe(403);

    // Wrong NDA version rejected (400 NDA_VERSION_MISMATCH)
    const badVer = await request(app)
      .post(`/api/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 99 });
    expect(badVer.status).toBe(400);
    expect(badVer.body.code).toBe('NDA_VERSION_MISMATCH');

    // Valid investor NDA acceptance via /api/deal-rooms/:id/nda/accept succeeds & unlocks vault
    const acceptRes = await request(app)
      .post(`/api/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.success).toBe(true);
    expect(acceptRes.body.data.hasVerifiedNda).toBe(true);

    // Duplicate NDA submission remains idempotent without duplicating ndaParticipants
    const dupAccept = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    expect(dupAccept.status).toBe(200);

    const updatedRoom = await DealRoom.findById(roomId).lean();
    expect(updatedRoom?.ndaParticipants?.length).toBe(1);

    // Post-NDA documents unlocked
    const postDocs = await request(app)
      .get(`/api/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(postDocs.status).toBe(200);
  });
});
