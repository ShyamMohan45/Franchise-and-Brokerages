import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { Lead } from '../models/Lead';
import { enrichApplicationsWithWorkflow } from '../services/workflowOrchestrationService';
import { hashPassword } from '../utils/password';

describe('Phase C.4B.2 — CRM Lead Linking Enrichment & Isolation Regression', () => {
  let dbReady = false;
  let adminToken = '';
  let ownerToken = '';
  let investorToken = '';
  let unassignedBrokerToken = '';
  let ownerId = '';
  let investorId = '';
  let listingId = '';

  const pw = 'C4B2!TestPass#2026';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    await Promise.all([User.createIndexes(), FranchiseApplication.createIndexes(), Lead.createIndexes()]);
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [admin, owner, investor, broker] = await User.create([
      {
        email: 'c4b2.admin@test.local',
        passwordHash,
        fullName: 'C4B2 Admin',
        phone: '+91 90100 00001',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b2.owner@test.local',
        passwordHash,
        fullName: 'C4B2 Owner',
        phone: '+91 90100 00002',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b2.investor@test.local',
        passwordHash,
        fullName: 'C4B2 Secret Investor',
        phone: '+91 90100 00003',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b2.broker@test.local',
        passwordHash,
        fullName: 'C4B2 Unassigned Broker',
        phone: '+91 90100 00004',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
    ]);

    ownerId = owner._id.toString();
    investorId = investor._id.toString();

    const [admLogin, ownLogin, invLogin, brkLogin] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: admin.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: owner.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: investor.email, password: pw }),
      request(app).post('/api/v1/auth/login').send({ email: broker.email, password: pw }),
    ]);
    adminToken = admLogin.body.data.token;
    ownerToken = ownLogin.body.data.token;
    investorToken = invLogin.body.data.token;
    unassignedBrokerToken = brkLogin.body.data.token;

    const biz = await BusinessProfile.create({
      user: owner._id,
      businessName: 'BrewNest Cafe Test Holdings',
      brandName: 'BrewNest Cafe Test',
      slug: `brewnest-c4b2-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9010000002',
      establishedYear: 2020,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B2 test brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: biz._id,
      ownerUser: owner._id,
      brandName: 'BrewNest Cafe Test',
      slug: `brewnest-c4b2-list-${Date.now()}`,
      opportunityTitle: 'BrewNest Cafe Outlet',
      tagline: 'Specialty cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'C4B2 test listing.',
      brandStory: 'Built for C4B2 test.',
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
    listingId = listing._id.toString();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });

  it('1. Shortlisted application & Admin applications API return accurate linked leadSummary without duplicates', async () => {
    if (!dbReady) return;

    const createRes = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        franchiseId: listingId,
        proposedLocationCity: 'Mumbai',
        investmentBudget: 2500000,
        availableLiquidCapital: 2500000,
        timeline: '3_6_months',
        businessBackgroundSummary: 'Retail operator',
        additionalMessage: 'Looking forward to BrewNest.',
        privacyConsentGiven: true,
      });
    expect(createRes.status).toBe(201);
    const appId = createRes.body.data._id;

    // Shortlist as admin (returns leadSummary immediately)
    const shortlistRes = await request(app)
      .post(`/api/v1/applications/${appId}/shortlist`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Strong fit' });
    expect(shortlistRes.status).toBe(200);
    expect(shortlistRes.body.data.leadSummary).toBeTruthy();
    expect(shortlistRes.body.data.leadSummary.status).toBe('new');
    expect(shortlistRes.body.data.leadSummary.qualificationStatus).toBe('NEW');

    // Repeated shortlist call remains idempotent with zero duplicate leads
    const repeatShortlist = await request(app)
      .post(`/api/v1/applications/${appId}/shortlist`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Repeated check' });
    expect(repeatShortlist.status).toBe(200);
    expect(repeatShortlist.body.data.leadSummary._id).toBe(shortlistRes.body.data.leadSummary._id);

    const leadCount = await Lead.countDocuments({ relatedApplication: appId });
    expect(leadCount).toBe(1);

    // Admin GET /api/v1/applications/admin/all must return non-null leadSummary (fixing Pending Link)
    const adminAppsRes = await request(app)
      .get('/api/v1/applications/admin/all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminAppsRes.status).toBe(200);
    const matched = adminAppsRes.body.data.find((a: any) => a._id === appId);
    expect(matched).toBeTruthy();
    expect(matched.leadSummary).toBeTruthy();
    expect(matched.leadSummary._id).toBe(shortlistRes.body.data.leadSummary._id);
  });

  it('2. Protects investor & franchisor privacy and denies unassigned broker access', async () => {
    if (!dbReady) return;

    // Investor /my must NOT expose internal leadSummary
    const invRes = await request(app)
      .get('/api/v1/applications/my')
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invRes.status).toBe(200);
    expect(invRes.body.data[0].leadSummary).toBeUndefined();

    // Franchisor /business must NOT expose leadSummary or pre-consent investor PII
    const ownerRes = await request(app)
      .get('/api/v1/applications/business')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data[0].leadSummary).toBeUndefined();
    expect(JSON.stringify(ownerRes.body.data[0])).not.toContain('c4b2.investor@test.local');
    expect(JSON.stringify(ownerRes.body.data[0])).not.toContain('C4B2 Secret Investor');

    // Unassigned broker sees 0 applications and gets 403 when attempting to shortlist
    const brkApps = await request(app)
      .get('/api/v1/applications/broker')
      .set('Authorization', `Bearer ${unassignedBrokerToken}`);
    expect(brkApps.status).toBe(200);
    expect(brkApps.body.data.length).toBe(0);

    const appId = invRes.body.data[0]._id;
    const brkShortlist = await request(app)
      .post(`/api/v1/applications/${appId}/shortlist`)
      .set('Authorization', `Bearer ${unassignedBrokerToken}`)
      .send({ note: 'Unauthorized attempt' });
    expect(brkShortlist.status).toBe(403);
  });

  it('3. Historical pre-C.4B application links cleanly without duplicates and reapplication never links to old lead', async () => {
    if (!dbReady) return;

    // Reject the first application so we can test reapplication isolation
    const existingApp = await FranchiseApplication.findOne({ investorUser: investorId }).sort({ createdAt: -1 });
    const oldLeadId = existingApp!.relatedLead!.toString();
    const rejRes = await request(app)
      .post(`/api/v1/applications/${existingApp!._id}/reject`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Testing reapplication isolation' });
    expect(rejRes.status).toBe(200);

    // Create a brand-new reapplication directly in DB WITHOUT a lead yet to verify enrichApplicationsWithWorkflow
    // does NOT borrow the old rejected application's lead via pairKey!
    const unlinkedReapp = await FranchiseApplication.create({
      referenceNumber: `ENQ-TEST-REAPP-${Date.now()}`,
      franchise: listingId,
      businessOwnerUser: ownerId,
      investorUser: investorId,
      investorProfile: existingApp!.investorProfile,
      brandName: 'BrewNest Cafe Test',
      proposedLocationCity: 'Pune',
      unitsInterested: 1,
      investmentBudget: 2500000,
      availableLiquidCapital: 2500000,
      timeline: '3_6_months',
      businessBackgroundSummary: 'Reapplication operator',
      privacyConsentGiven: true,
      status: 'submitted',
    });

    const [enrichedBeforeLink] = await enrichApplicationsWithWorkflow([unlinkedReapp], 'admin');
    expect(enrichedBeforeLink.leadSummary).toBeNull();

    // Now shortlist this historical/unlinked application: it must create/link a NEW lead, not the old one
    const shortlistReapp = await request(app)
      .post(`/api/v1/applications/${unlinkedReapp._id}/shortlist`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Shortlisting historical/reapplication' });
    expect(shortlistReapp.status).toBe(200);
    expect(shortlistReapp.body.data.leadSummary).toBeTruthy();
    expect(shortlistReapp.body.data.leadSummary._id).not.toBe(oldLeadId);
  });
});
