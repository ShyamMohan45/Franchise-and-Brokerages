/**
 * Phase C.4A Isolated Runtime Verification Suite (Isolated Local Test DB Only)
 * Exercises end-to-end Critical Security, Privacy, RBAC & Document Isolation:
 * 1. Investor-only application & profile creation enforcement (403 for staff/owners, zero fake InvestorProfiles)
 * 2. Staff InvestorProfile exclusion from /auth/me, smart matching & admin investor metrics
 * 3. Pre-consent investor identity & free-text PII masking on applications, notifications & introductions
 * 4. Unassigned broker isolation across applications, introductions, deal rooms, due diligence & documents
 * 5. Anti-impersonation enforcement on mutual introduction consent & DealRoom NDA acceptance
 * 6. NDA not auto-signed at DealRoom creation + alternative GET /deal-rooms/:dealId mutual consent gate
 * 7. Confidential document vault locked until explicit investor NDA acceptance + cross-brand isolation
 * 8. Legacy ambiguous NDA (ndaSigned=true missing ndaAcceptedBy) fails closed (403 NDA_REQUIRED)
 * 9. Authorized participants retain full post-consent/post-NDA access + download AuditLog verified
 * 10. Read-only Phase C.4A diagnostic reports seeded anomalous records accurately without mutation
 */
import request from 'supertest';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { InvestorProfile } from '../models/InvestorProfile';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { DealDocument } from '../models/DealDocument';
import { LegalDocument } from '../models/LegalDocument';
import { SOPDocument } from '../models/SOPDocument';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { hashPassword } from '../utils/password';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { runPhaseC4ADiagnostic } from './diagnosePhaseC4AData';

interface CheckResult {
  id: number;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

async function reqJson(
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  urlPath: string,
  token?: string,
  body?: any
): Promise<{ status: number; data: any }> {
  let agent = request(app)[method](`/api/v1${urlPath}`);
  if (token) agent = agent.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) {
    agent = agent.set('Content-Type', 'application/json').send(body);
  }
  const res = await agent;
  return { status: res.status, data: res.body || {} };
}

async function reqLogin(email: string, password: string) {
  return request(app)
    .post('/api/v1/auth/login')
    .set('Content-Type', 'application/json')
    .send({ email, password });
}

const createdTestFiles: string[] = [];

function ensurePrivateTestFile(relKey: string, content: string, alsoInUploads = false) {
  const fullPath = path.join(PRIVATE_STORAGE_DIR, relKey);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf-8');
  createdTestFiles.push(fullPath);
  if (alsoInUploads) {
    const uploadPath = path.join(process.cwd(), 'uploads', relKey);
    fs.mkdirSync(path.dirname(uploadPath), { recursive: true });
    fs.writeFileSync(uploadPath, content, 'utf-8');
    createdTestFiles.push(uploadPath);
  }
}

async function main() {
  const mongoUri =
    process.argv[2] ||
    process.env.MONGODB_URI ||
    'mongodb://127.0.0.1:27098/franchisebridge_phase_c4a_test';
  if (mongoUri.includes('mongodb+srv://')) {
    throw new Error('SAFETY ABORT: Refusing to run Phase C.4A verification against Atlas URI.');
  }

  console.log(`[PhaseC4AVerify] Connecting to ${mongoUri}...`);
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 8000 });
  const results: CheckResult[] = [];
  const check = (id: number, name: string, passed: boolean, detail: string) => {
    results.push({ id, name, status: passed ? 'PASS' : 'FAIL', detail });
    console.log(`[${passed ? 'PASS' : 'FAIL'}] #${id} ${name}: ${detail}`);
  };

  try {
    await mongoose.connection.dropDatabase();
    const pwHash = await hashPassword('PhaseC4ATest!2026');

    const [
      investor1,
      investor2,
      franchisorA,
      franchisorB,
      assignedBroker,
      unassignedBroker,
      adminUser,
      superAdminUser,
    ] = await User.create([
      { fullName: 'Aarav Investor', email: 'aarav.c4a@test.local', phone: '9876501111', passwordHash: pwHash, role: 'investor', status: 'active', emailVerified: true },
      { fullName: 'Meera Investor', email: 'meera.c4a@test.local', phone: '9876502222', passwordHash: pwHash, role: 'investor', status: 'active', emailVerified: true },
      { fullName: 'Rohan BrandA', email: 'rohan.c4a@test.local', phone: '9876503333', passwordHash: pwHash, role: 'business_owner', status: 'active', emailVerified: true },
      { fullName: 'Kavita BrandB', email: 'kavita.c4a@test.local', phone: '9876504444', passwordHash: pwHash, role: 'business_owner', status: 'active', emailVerified: true },
      { fullName: 'Assigned Broker', email: 'broker.c4a@test.local', phone: '9876505555', passwordHash: pwHash, role: 'broker', status: 'active', emailVerified: true },
      { fullName: 'Outsider Broker', email: 'outsider.c4a@test.local', phone: '9876506666', passwordHash: pwHash, role: 'broker', status: 'active', emailVerified: true },
      { fullName: 'Admin Reviewer', email: 'admin.c4a@test.local', phone: '9876507777', passwordHash: pwHash, role: 'admin', status: 'active', emailVerified: true },
      { fullName: 'Super Admin', email: 'superadmin.c4a@test.local', phone: '9876508888', passwordHash: pwHash, role: 'super_admin', status: 'active', emailVerified: true },
    ]);

    const login = async (email: string) => {
      const r = await reqJson('post', '/auth/login', undefined, { email, password: 'PhaseC4ATest!2026' });
      const tok = r.data?.data?.token || r.data?.data?.accessToken;
      if (r.status !== 200 || !tok) {
        throw new Error(`Login failed for ${email}: ${r.status}`);
      }
      return tok as string;
    };

    const [inv1Tok, inv2Tok, franATok, , brokerTok, outsiderBrokerTok, adminTok, superTok] =
      await Promise.all([
        login('aarav.c4a@test.local'),
        login('meera.c4a@test.local'),
        login('rohan.c4a@test.local'),
        login('kavita.c4a@test.local'),
        login('broker.c4a@test.local'),
        login('outsider.c4a@test.local'),
        login('admin.c4a@test.local'),
        login('superadmin.c4a@test.local'),
      ]);

    const [bizA, bizB] = await BusinessProfile.create([
      {
        user: franchisorA._id,
        businessName: 'Alpha Roast Cafe',
        brandName: 'Alpha Roast Cafe',
        slug: 'alpha-roast-cafe-biz-c4a',
        industry: 'Food & Beverage',
        category: 'Food & Beverage',
        founderName: 'Rohan BrandA',
        contactEmail: 'rohan.c4a@test.local',
        contactPhone: '9876503333',
        establishedYear: 2019,
        headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
        description: 'Specialty coffee franchise concept',
        businessModel: 'FOFO',
        expansionGoals: '20 outlets across Maharashtra',
        estimatedInvestmentMin: 1500000,
        estimatedInvestmentMax: 3500000,
        approvalStatus: 'approved',
      },
      {
        user: franchisorB._id,
        businessName: 'Beta Wellness Clinics',
        brandName: 'Beta Wellness Clinics',
        slug: 'beta-wellness-clinics-biz-c4a',
        industry: 'Health & Wellness',
        category: 'Health & Wellness',
        founderName: 'Kavita BrandB',
        contactEmail: 'kavita.c4a@test.local',
        contactPhone: '9876504444',
        establishedYear: 2018,
        headquarters: { city: 'Bengaluru', state: 'Karnataka', country: 'India' },
        description: 'Preventive wellness franchise concept',
        businessModel: 'FOFO',
        expansionGoals: '15 clinics across South India',
        estimatedInvestmentMin: 2500000,
        estimatedInvestmentMax: 5000000,
        approvalStatus: 'approved',
      },
    ]);

    const [listingA, listingB] = await FranchiseListing.create([
      {
        business: bizA._id,
        ownerUser: franchisorA._id,
        brandName: 'Alpha Roast Cafe',
        opportunityTitle: 'Alpha Roast Mumbai Kiosk',
        slug: 'alpha-roast-cafe-c4a',
        tagline: 'Specialty coffee format',
        industry: 'Food & Beverage',
        category: 'Food & Beverage',
        summary: 'High-footfall coffee outlet.',
        brandStory: 'Built for urban retail hubs.',
        businessModel: 'FOFO',
        franchiseModelType: 'single_unit',
        totalInvestmentMin: 1500000,
        totalInvestmentMax: 3500000,
        initialFranchiseFee: 500000,
        royaltyPercentage: 5,
        commercialSpaceMinSqFt: 300,
        commercialSpaceMaxSqFt: 700,
        idealFranchiseeProfile: 'Hands-on operator with retail capital.',
        expansionLocations: ['Mumbai', 'Pune'],
        targetLocations: ['Mumbai', 'Pune'],
        status: 'PUBLISHED',
      },
      {
        business: bizB._id,
        ownerUser: franchisorB._id,
        brandName: 'Beta Wellness Clinics',
        opportunityTitle: 'Beta Wellness Flagship',
        slug: 'beta-wellness-clinics-c4a',
        tagline: 'Preventive wellness format',
        industry: 'Health & Wellness',
        category: 'Health & Wellness',
        summary: 'Turnkey preventive clinic.',
        brandStory: 'Trusted health diagnostics & care.',
        businessModel: 'FOFO',
        franchiseModelType: 'single_unit',
        totalInvestmentMin: 2500000,
        totalInvestmentMax: 5000000,
        initialFranchiseFee: 700000,
        royaltyPercentage: 6,
        commercialSpaceMinSqFt: 800,
        commercialSpaceMaxSqFt: 1500,
        idealFranchiseeProfile: 'Wellness clinic operator with healthcare retail experience.',
        expansionLocations: ['Bengaluru', 'Hyderabad'],
        targetLocations: ['Bengaluru', 'Hyderabad'],
        status: 'PUBLISHED',
      },
    ]);

    const [inv1Profile] = await InvestorProfile.create([
      {
        user: investor1._id,
        fullName: 'Aarav Investor',
        email: 'aarav.c4a@test.local',
        phone: '9876501111',
        city: 'Mumbai',
        country: 'India',
        preferredIndustries: ['Food & Beverage'],
        preferredCities: ['Mumbai'],
        preferredLocations: ['Mumbai'],
        investmentBudgetMin: 1000000,
        investmentBudgetMax: 4000000,
        liquidCapital: 2000000,
      },
      {
        // Simulates legacy invalid non-investor profile (must be excluded by runtime guards & caught by diagnostic)
        user: superAdminUser._id,
        fullName: 'Super Admin',
        email: 'superadmin.c4a@test.local',
        phone: '9876508888',
        city: 'Mumbai',
        country: 'India',
        preferredIndustries: ['Food & Beverage'],
        preferredCities: ['Mumbai'],
        preferredLocations: ['Mumbai'],
        investmentBudgetMin: 1000000,
        investmentBudgetMax: 5000000,
        liquidCapital: 3000000,
      },
    ]);

    // ------------------------------------------------------------------
    // TEST 1: Role restrictions on Applications & InvestorProfile mutations
    // ------------------------------------------------------------------
    const staffApplyRoles = [
      { label: 'super_admin', token: superTok },
      { label: 'admin', token: adminTok },
      { label: 'broker', token: brokerTok },
      { label: 'business_owner', token: franATok },
    ];
    let allStaffBlocked = true;
    for (const actor of staffApplyRoles) {
      const rApply = await reqJson('post', '/applications', actor.token, {
        franchiseId: listingA._id.toString(),
        privacyConsentGiven: true,
        businessBackgroundSummary: 'Testing restricted role',
      });
      const rProf = await reqJson('patch', '/investors/profile', actor.token, {
        preferredCities: ['Delhi'],
      });
      if (rApply.status !== 403 || rProf.status !== 403) {
        allStaffBlocked = false;
      }
    }
    const adminProfilesCount = await InvestorProfile.countDocuments({
      user: { $in: [adminUser._id, assignedBroker._id, franchisorA._id] },
    });
    check(
      1,
      'Non-investor applications & profile creation blocked (403)',
      allStaffBlocked && adminProfilesCount === 0,
      `allStaffBlocked=${allStaffBlocked}, invalidCreated=${adminProfilesCount}`
    );

    // ------------------------------------------------------------------
    // TEST 2: Historical invalid staff profile excluded from /auth/me, matching & admin metrics
    // ------------------------------------------------------------------
    const superMe = await reqJson('get', '/auth/me', superTok);
    const smartMatches = await reqJson('get', `/matching/franchisor/${listingA._id}`, franATok);
    const adminInvestors = await reqJson('get', '/admin/investors', adminTok);
    const superInMatches = (smartMatches.data?.data || []).some(
      (m: any) => m.investor?.fullName === 'Super Admin' || m.user?._id === superAdminUser._id.toString()
    );
    const superInAdminInvestors = (adminInvestors.data?.data || []).some(
      (p: any) => (p.user?._id || p.user) === superAdminUser._id.toString()
    );
    check(
      2,
      'Invalid staff InvestorProfile excluded from /auth/me, matching & admin list',
      !superMe.data?.data?.investorProfile && !superInMatches && !superInAdminInvestors,
      `meProfile=${Boolean(superMe.data?.data?.investorProfile)}, inMatches=${superInMatches}, inAdminInvestors=${superInAdminInvestors}`
    );

    // ------------------------------------------------------------------
    // TEST 3: Investor submits application with embedded PII + pre-consent masking
    // ------------------------------------------------------------------
    const appRes = await reqJson('post', '/applications', inv1Tok, {
      franchiseId: listingA._id.toString(),
      proposedLocationCity: 'Mumbai',
      proposedLocationState: 'Maharashtra',
      unitsInterested: 1,
      investmentBudget: 2500000,
      availableLiquidCapital: 2500000,
      timeline: '1_to_3_months',
      privacyConsentGiven: true,
      businessBackgroundSummary:
        'Aarav Investor operating retail, contact me at aarav.c4a@test.local or +91 9876501111.',
      additionalMessage: 'Call 9876501111 or email aarav.c4a@test.local for details.',
    });
    const appId = appRes.data?.data?._id;
    const ownerApps = await reqJson('get', '/applications/business', franATok);
    const maskedApp = (ownerApps.data?.data || []).find((a: any) => a._id === appId);
    const brandNotif = await Notification.findOne({ recipient: franchisorA._id }).sort({ createdAt: -1 }).lean();

    const piiHiddenFromOwner =
      Boolean(maskedApp) &&
      maskedApp.investorUser?.isMasked === true &&
      !JSON.stringify(maskedApp).includes('aarav.c4a@test.local') &&
      !JSON.stringify(maskedApp).includes('9876501111') &&
      !JSON.stringify(maskedApp).includes('Aarav') &&
      !(brandNotif?.message || '').includes('aarav.c4a@test.local') &&
      !(brandNotif?.message || '').includes('Aarav');

    check(
      3,
      'Pre-consent investor identity & free-text PII masked on applications & notifications',
      appRes.status === 201 && Boolean(appRes.data?.data?.privacyConsentAt) && piiHiddenFromOwner,
      `appStatus=${appRes.status}, masked=${maskedApp?.investorUser?.isMasked}, anonymizedId=${maskedApp?.investorUser?.anonymizedId}`
    );

    // ------------------------------------------------------------------
    // TEST 4: Mutual Consent anti-impersonation & DealRoom creation (NDA NOT auto-signed)
    // ------------------------------------------------------------------
    const introRes = await reqJson('post', '/introductions', adminTok, {
      investorProfileId: inv1Profile._id.toString(),
      franchiseId: listingA._id.toString(),
      targetCity: 'Mumbai',
      investmentBudget: 2500000,
      initialMessage: 'Reach Aarav Investor at aarav.c4a@test.local',
    });
    const introId = introRes.data?.data?._id;

    // Assign specific broker via mediation desk
    await reqJson('patch', `/introductions/admin/${introId}/mediate`, adminTok, {
      assignedBrokerId: assignedBroker._id.toString(),
    });

    // Staff/broker impersonation attempts must return 403
    const impAdmin = await reqJson('post', `/introductions/${introId}/respond`, adminTok, {
      action: 'ACCEPT',
      asParty: 'investor',
    });
    const impBroker = await reqJson('post', `/introductions/${introId}/respond`, brokerTok, {
      action: 'ACCEPT',
      asParty: 'franchisor',
    });

    // Both actual parties accept
    const invAccept = await reqJson('post', `/introductions/${introId}/respond`, inv1Tok, {
      action: 'ACCEPT',
    });
    const franAccept = await reqJson('post', `/introductions/${introId}/respond`, franATok, {
      action: 'ACCEPT',
    });

    // Create DealRoom via official endpoint
    const roomCreate = await reqJson('post', `/introductions/${introId}/deal-room`, adminTok, {});
    const roomId = roomCreate.data?.data?.dealRoom?._id || roomCreate.data?.data?._id;
    const roomDoc = await DealRoom.findById(roomId).lean();

    check(
      4,
      'Anti-impersonation enforced & DealRoom initializes with ndaSigned=false',
      introRes.status === 201 &&
        impAdmin.status === 403 &&
        impBroker.status === 403 &&
        invAccept.status === 200 &&
        franAccept.status === 200 &&
        roomCreate.status === 201 &&
        roomDoc?.ndaSigned === false &&
        roomDoc?.ndaStatus === 'pending',
      `intro=${introRes.status}, impAdmin=${impAdmin.status}, impBroker=${impBroker.status}, roomNdaSigned=${roomDoc?.ndaSigned}, ndaStatus=${roomDoc?.ndaStatus}`
    );

    // ------------------------------------------------------------------
    // TEST 5: Alternative GET /deal-rooms/:dealId path cannot bypass mutual consent
    // ------------------------------------------------------------------
    const [inv2Profile] = await InvestorProfile.create([
      {
        user: investor2._id,
        fullName: 'Meera Investor',
        email: 'meera.c4a@test.local',
        phone: '9876502222',
        city: 'Bengaluru',
        country: 'India',
        preferredIndustries: ['Health & Wellness'],
        preferredCities: ['Bengaluru'],
        preferredLocations: ['Bengaluru'],
        investmentBudgetMin: 2000000,
        investmentBudgetMax: 5000000,
        liquidCapital: 2500000,
      },
    ]);
    const unconsentedIntro = await IntroductionRequest.create({
      referenceNumber: `INTRO-UNCONSENTED-${Date.now()}`,
      franchise: listingB._id,
      brandName: listingB.brandName,
      business: bizB._id,
      businessOwnerUser: franchisorB._id,
      investorUser: investor2._id,
      investorProfile: inv2Profile._id,
      assignedBroker: assignedBroker._id,
      targetCity: 'Bengaluru',
      investmentBudget: 3000000,
      initiatedBy: 'investor',
      status: 'PENDING',
      investorConsent: { consented: true, consentedAt: new Date() },
      franchisorConsent: { consented: false },
    });
    const unconsentedDeal = await BrokerageDeal.create({
      dealTitle: 'Unconsented Bypass Test Deal',
      franchiseListing: listingB._id,
      businessOwner: franchisorB._id,
      investor: investor2._id,
      introductionRef: unconsentedIntro._id,
      stage: 'BRAND_MATCHING',
      dealValue: 3000000,
      franchiseFee: 700000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 150000,
      assignedBroker: assignedBroker._id,
    });
    const bypassAttempt = await reqJson('get', `/deal-rooms/${unconsentedDeal._id}`, inv2Tok);
    const createdBypassRoom = await DealRoom.findOne({ deal: unconsentedDeal._id }).lean();
    check(
      5,
      'Alternative GET /deal-rooms/:dealId blocked without mutual consent',
      bypassAttempt.status === 403 && !createdBypassRoom,
      `status=${bypassAttempt.status}, createdRoom=${Boolean(createdBypassRoom)}`
    );

    // ------------------------------------------------------------------
    // TEST 6: Unassigned broker isolation
    // ------------------------------------------------------------------
    // Ensure DueDiligenceChecklist is initialized by authorized party open
    await reqJson('get', `/deal-rooms/${roomId}`, inv1Tok);

    const unassignedApps = await reqJson('get', '/applications/broker', outsiderBrokerTok);
    const unassignedAppDetail = await reqJson('get', `/applications/${appId}`, outsiderBrokerTok);
    const unassignedIntroDetail = await reqJson('get', `/introductions/${introId}`, outsiderBrokerTok);
    const unassignedRoomDetail = await reqJson('get', `/deal-rooms/${roomId}`, outsiderBrokerTok);
    const unassignedDD = await reqJson(
      'get',
      `/deal-rooms/${roomId}/due-diligence`,
      outsiderBrokerTok
    );
    const unassignedLegacyDD = await reqJson(
      'get',
      `/due-diligence/${listingA._id.toString()}`,
      outsiderBrokerTok
    );
    check(
      6,
      'Unassigned broker isolated across applications, intros, deal rooms & diligence',
      (unassignedApps.data?.data || []).length === 0 &&
        unassignedAppDetail.status === 403 &&
        unassignedIntroDetail.status === 403 &&
        unassignedRoomDetail.status === 403 &&
        unassignedDD.status === 403 &&
        unassignedLegacyDD.status === 403,
      `apps=${(unassignedApps.data?.data || []).length}, app=${unassignedAppDetail.status}, intro=${unassignedIntroDetail.status}, room=${unassignedRoomDetail.status}, dd=${unassignedDD.status}, legacyDd=${unassignedLegacyDD.status}`
    );

    // ------------------------------------------------------------------
    // TEST 7: Confidential documents locked before NDA + Cross-brand isolation + AuditLog
    // ------------------------------------------------------------------
    ensurePrivateTestFile('legal/brandA-fdd.pdf', '%PDF-1.4 Brand A FDD Confidential', true);
    ensurePrivateTestFile('legal/brandB-fdd.pdf', '%PDF-1.4 Brand B FDD Secret', true);
    ensurePrivateTestFile('deal-rooms/brandA-pnl.pdf', '%PDF-1.4 Brand A Deal Room P&L');

    const [legalA, legalB] = await LegalDocument.create([
      {
        business: bizA._id,
        documentType: 'fdd_master',
        title: 'Alpha Roast Master FDD 2026',
        jurisdiction: 'IN',
        status: 'approved',
        version: 1,
        storageKey: 'legal/brandA-fdd.pdf',
        originalFileName: 'brandA-fdd.pdf',
        fileSizeBytes: 34,
        mimeType: 'application/pdf',
        uploadedBy: franchisorA._id,
      },
      {
        business: bizB._id,
        documentType: 'fdd_master',
        title: 'Beta Wellness Master FDD 2026',
        jurisdiction: 'IN',
        status: 'approved',
        version: 1,
        storageKey: 'legal/brandB-fdd.pdf',
        originalFileName: 'brandB-fdd.pdf',
        fileSizeBytes: 34,
        mimeType: 'application/pdf',
        uploadedBy: franchisorB._id,
      },
    ]);
    await SOPDocument.create({
      business: bizB._id,
      title: 'Beta Secret SOP',
      category: 'daily_operations',
      summary: 'Confidential Beta operations playbook',
      status: 'approved',
      storageKey: 'legal/brandB-fdd.pdf',
      fileName: 'brandB-sop.pdf',
      fileSizeBytes: 34,
      mimeType: 'application/pdf',
      author: franchisorB._id,
    });
    const dealDocA = await DealDocument.create({
      dealRoom: roomDoc!._id,
      deal: roomDoc!.deal,
      uploadedBy: franchisorA._id,
      title: 'Alpha Roast Audited Store P&L',
      category: 'FINANCIAL',
      fileName: 'brandA-pnl.pdf',
      fileSize: 34,
      mimeType: 'application/pdf',
      storageKey: 'deal-rooms/brandA-pnl.pdf',
      filePath: path.join(PRIVATE_STORAGE_DIR, 'deal-rooms/brandA-pnl.pdf'),
      allowedRoles: ['investor', 'business_owner', 'brand_owner', 'broker', 'admin'],
    });

    // Before NDA: investor1 MUST be blocked from Brand A vault AND Brand A/B legal/FDD docs
    const preNdaRoomDocs = await reqJson('get', `/deal-rooms/${roomId}/documents`, inv1Tok);
    const preNdaLegalA = await reqJson('get', `/documents/${legalA._id}/download?type=legal`, inv1Tok);
    const preNdaFddList = await reqJson('get', '/documents/fdd-packages', inv1Tok);

    // Admin NDA impersonation MUST fail (403)
    const adminNdaTry = await reqJson('post', `/deal-rooms/${roomId}/nda/accept`, adminTok, {
      accepted: true,
    });

    // Explicit investor NDA acceptance unlocks Brand A ONLY
    const investorNdaOk = await reqJson('post', `/deal-rooms/${roomId}/nda/accept`, inv1Tok, {
      accepted: true,
      ndaVersion: 1,
    });
    const postNdaRoomDocs = await reqJson('get', `/deal-rooms/${roomId}/documents`, inv1Tok);
    const postNdaLegalA = await reqJson('get', `/documents/${legalA._id}/download?type=legal`, inv1Tok);
    const postNdaDealDocA = await reqJson(
      'get',
      `/deal-rooms/${roomId}/documents/${dealDocA._id}/download`,
      inv1Tok
    );
    const crossBrandLegalB = await reqJson('get', `/documents/${legalB._id}/download?type=legal`, inv1Tok);
    const postNdaLegalList = await reqJson('get', '/documents/legal', inv1Tok);
    const legalListIds = (postNdaLegalList.data?.data || []).map((d: any) => d._id);
    const downloadAudit = await AuditLog.findOne({
      actor: investor1._id,
      entityId: legalA._id.toString(),
      action: 'DOCUMENT_DOWNLOADED',
    }).lean();

    check(
      7,
      'NDA unlocks authorized brand docs only; cross-brand isolation & AuditLog enforced',
      preNdaRoomDocs.status === 403 &&
        preNdaLegalA.status === 403 &&
        (preNdaFddList.data?.data || []).length === 0 &&
        adminNdaTry.status === 403 &&
        investorNdaOk.status === 200 &&
        investorNdaOk.data?.data?.hasVerifiedNda === true &&
        postNdaRoomDocs.status === 200 &&
        postNdaLegalA.status === 200 &&
        postNdaDealDocA.status === 200 &&
        crossBrandLegalB.status === 403 &&
        legalListIds.includes(legalA._id.toString()) &&
        !legalListIds.includes(legalB._id.toString()) &&
        Boolean(downloadAudit),
      `preRoom=${preNdaRoomDocs.status}, preLegalA=${preNdaLegalA.status}, preFdd=${(preNdaFddList.data?.data || []).length}, adminNda=${adminNdaTry.status}, postNda=${investorNdaOk.status}/${investorNdaOk.data?.data?.hasVerifiedNda}, postRoom=${postNdaRoomDocs.status}, postLegalA=${postNdaLegalA.status}, postDealDoc=${postNdaDealDocA.status}, crossBrandB=${crossBrandLegalB.status}, legalIds=${legalListIds.join('|')}, audit=${Boolean(downloadAudit)}`
    );

    // ------------------------------------------------------------------
    // TEST 8: Ambiguous legacy DealRoom NDA fails closed (403 NDA_REQUIRED)
    // ------------------------------------------------------------------
    const legacyDeal = await BrokerageDeal.create({
      dealTitle: 'Legacy Ambiguous NDA Deal',
      franchiseListing: listingB._id,
      businessOwner: franchisorB._id,
      investor: investor2._id,
      stage: 'DUE_DILIGENCE',
      dealValue: 3000000,
      franchiseFee: 500000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 150000,
      assignedBroker: assignedBroker._id,
    });
    const legacyRoom = await DealRoom.create({
      deal: legacyDeal._id,
      dealRef: legacyDeal._id,
      franchiseListing: listingB._id,
      franchisor: franchisorB._id,
      businessOwner: franchisorB._id,
      investor: investor2._id,
      broker: assignedBroker._id,
      assignedBroker: assignedBroker._id,
      roomName: 'Legacy Room With Ambiguous NDA',
      targetTerritory: 'Bengaluru',
      ndaSigned: true, // Legacy boolean without ndaAcceptedBy or ndaAcceptedAt!
      ndaSignedAt: new Date(),
    });
    const legacyVaultTry = await reqJson('get', `/deal-rooms/${legacyRoom._id}/documents`, inv2Tok);
    check(
      8,
      'Legacy ambiguous ndaSigned=true without ndaAcceptedBy fails closed (403)',
      legacyVaultTry.status === 403 && legacyVaultTry.data?.code === 'NDA_REQUIRED',
      `status=${legacyVaultTry.status}, code=${legacyVaultTry.data?.code}`
    );

    // ------------------------------------------------------------------
    // TEST 9: Seed historical staff application & verify read-only diagnostic script
    // ------------------------------------------------------------------
    await FranchiseApplication.create({
      referenceNumber: 'FB-LEGACY-STAFF-001',
      franchise: listingA._id,
      business: bizA._id,
      businessOwnerUser: franchisorA._id,
      investorUser: superAdminUser._id,
      investorProfile: inv1Profile._id,
      proposedLocationCity: 'Mumbai',
      investmentBudget: 2000000,
      availableLiquidCapital: 2000000,
      timeline: '1_to_3_months',
      businessBackgroundSummary: 'Legacy staff application test fixture',
      status: 'NEW',
      privacyConsentGiven: true,
    });
    const beforeCounts = {
      profiles: await InvestorProfile.countDocuments(),
      apps: await FranchiseApplication.countDocuments(),
      rooms: await DealRoom.countDocuments(),
    };
    const diagReport = await runPhaseC4ADiagnostic();
    const afterCounts = {
      profiles: await InvestorProfile.countDocuments(),
      apps: await FranchiseApplication.countDocuments(),
      rooms: await DealRoom.countDocuments(),
    };

    check(
      9,
      'Read-only diagnostic detects invalid profiles, staff applications & ambiguous NDAs without mutating DB',
      diagReport.summary.invalidInvestorProfilesCount === 1 &&
        diagReport.summary.staffApplicationsCount === 1 &&
        diagReport.summary.ambiguousDealRoomNdasCount === 1 &&
        JSON.stringify(beforeCounts) === JSON.stringify(afterCounts),
      `summary=${JSON.stringify(diagReport.summary)}`
    );

    // ------------------------------------------------------------------
    // TEST 10: /auth/me, login, refresh, dashboard access & logout across ALL 6 roles
    // ------------------------------------------------------------------
    const brandOwnerUser = await User.create({
      fullName: 'Priya BrandOwner',
      email: 'priya.brand.c4a@test.local',
      phone: '9876509999',
      passwordHash: pwHash,
      role: 'brand_owner',
      status: 'active',
      emailVerified: true,
    });
    await BusinessProfile.create({
      user: brandOwnerUser._id,
      businessName: 'Gamma Tea Express',
      brandName: 'Gamma Tea Express',
      slug: 'gamma-tea-express-c4a',
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: 'Priya BrandOwner',
      contactEmail: 'priya.brand.c4a@test.local',
      contactPhone: '9876509999',
      establishedYear: 2021,
      headquarters: { city: 'Delhi', state: 'Delhi', country: 'India' },
      description: 'Quick tea bar franchise',
      businessModel: 'FOFO',
      expansionGoals: '10 outlets in NCR',
      estimatedInvestmentMin: 1000000,
      estimatedInvestmentMax: 2000000,
      approvalStatus: 'approved',
    });

    const roleChecks: Array<{
      role: string;
      email: string;
      dashboardPath: string;
      expectBusinessProfile?: boolean;
      expectInvestorProfile?: boolean;
    }> = [
      { role: 'investor', email: 'aarav.c4a@test.local', dashboardPath: '/investors/profile', expectInvestorProfile: true },
      { role: 'business_owner', email: 'rohan.c4a@test.local', dashboardPath: '/applications/business', expectBusinessProfile: true },
      { role: 'brand_owner', email: 'priya.brand.c4a@test.local', dashboardPath: '/applications/business', expectBusinessProfile: true },
      { role: 'broker', email: 'broker.c4a@test.local', dashboardPath: '/applications/broker' },
      { role: 'admin', email: 'admin.c4a@test.local', dashboardPath: '/admin/dashboard' },
      { role: 'super_admin', email: 'superadmin.c4a@test.local', dashboardPath: '/admin/dashboard' },
    ];

    const roleSummary: string[] = [];
    let allRolesAuthOk = true;
    for (const rc of roleChecks) {
      const loginRes = await reqLogin(rc.email, 'PhaseC4ATest!2026');
      const tok = loginRes.body?.data?.token;
      const refTok = loginRes.body?.data?.refreshToken;
      const meRes = await reqJson('get', '/auth/me', tok);
      const refreshRes = await reqJson('post', '/auth/refresh', undefined, { refreshToken: refTok });
      const refreshedTok = refreshRes.data?.data?.token;
      const meAfterRefresh = await reqJson('get', '/auth/me', refreshedTok);
      const dashRes = await reqJson('get', rc.dashboardPath, refreshedTok);
      const logoutRes = await reqJson('post', '/auth/logout', refreshedTok);

      const profileOk =
        (rc.expectInvestorProfile ? Boolean(meRes.data?.data?.investorProfile) : meRes.data?.data?.investorProfile === null) &&
        (rc.expectBusinessProfile ? Boolean(meRes.data?.data?.businessProfile) : true);

      const ok =
        loginRes.status === 200 &&
        Boolean(tok) &&
        Boolean(refTok) &&
        meRes.status === 200 &&
        meRes.data?.data?.user?.role === rc.role &&
        profileOk &&
        refreshRes.status === 200 &&
        Boolean(refreshedTok) &&
        meAfterRefresh.status === 200 &&
        dashRes.status === 200 &&
        logoutRes.status === 200;

      if (!ok) allRolesAuthOk = false;
      roleSummary.push(`${rc.role}=${ok ? 'OK' : `FAIL(${loginRes.status}/${meRes.status}/${refreshRes.status}/${dashRes.status}/${logoutRes.status})`}`);
    }

    check(
      10,
      '/auth/me, login, refresh, dashboard access & logout work for all 6 authenticated roles',
      allRolesAuthOk,
      roleSummary.join(', ')
    );

    // ------------------------------------------------------------------
    // TEST 11: Same-franchisor second deal room isolation, NDA terms retrieval & NDA version bump gate
    // ------------------------------------------------------------------
    const listingA2 = await FranchiseListing.create({
      business: bizA._id,
      ownerUser: franchisorA._id,
      brandName: 'Alpha Roast Express Kiosk',
      opportunityTitle: 'Alpha Roast Express Pune',
      slug: 'alpha-roast-express-c4a',
      tagline: 'Compact highway express format',
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      summary: 'Express format.',
      brandStory: 'Built for transit hubs.',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      totalInvestmentMin: 1000000,
      totalInvestmentMax: 2000000,
      initialFranchiseFee: 300000,
      royaltyPercentage: 5,
      commercialSpaceMinSqFt: 150,
      commercialSpaceMaxSqFt: 300,
      idealFranchiseeProfile: 'Compact kiosk operator.',
      expansionLocations: ['Pune'],
      targetLocations: ['Pune'],
      status: 'PUBLISHED',
    });
    const dealA2 = await BrokerageDeal.create({
      dealTitle: 'Alpha Express Second Deal',
      franchiseListing: listingA2._id,
      businessOwner: franchisorA._id,
      investor: investor1._id,
      stage: 'DUE_DILIGENCE',
      dealValue: 1500000,
      franchiseFee: 300000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 75000,
      assignedBroker: assignedBroker._id,
    });
    const roomA2 = await DealRoom.create({
      deal: dealA2._id,
      dealRef: dealA2._id,
      franchiseListing: listingA2._id,
      franchisor: franchisorA._id,
      businessOwner: franchisorA._id,
      investor: investor1._id,
      broker: assignedBroker._id,
      assignedBroker: assignedBroker._id,
      roomName: 'Alpha Express Second Deal Room',
      targetTerritory: 'Pune',
      ndaSigned: false,
      ndaStatus: 'pending',
      ndaVersion: 1,
    });

    // Accepting NDA in room1 (same franchisorA & investor1) MUST NOT authorize confidential docs in roomA2!
    const otherDealRoomDocs = await reqJson('get', `/deal-rooms/${roomA2._id}/documents`, inv1Tok);

    // NDA Terms available for review before/during acceptance
    const termsRes = await reqJson('get', `/deal-rooms/${roomId}/nda/terms`, inv1Tok);

    // Bumping room.ndaVersion to 2 invalidates v1 NDA access until v2 is explicitly accepted
    await DealRoom.findByIdAndUpdate(roomId, { $set: { ndaVersion: 2 } });
    const staleVersionVault = await reqJson('get', `/deal-rooms/${roomId}/documents`, inv1Tok);
    const staleAcceptAttempt = await reqJson('post', `/deal-rooms/${roomId}/nda/accept`, inv1Tok, {
      accepted: true,
      ndaVersion: 1,
    });
    const renewV2Accept = await reqJson('post', `/deal-rooms/${roomId}/nda/accept`, inv1Tok, {
      accepted: true,
      ndaVersion: 2,
    });
    const postV2Vault = await reqJson('get', `/deal-rooms/${roomId}/documents`, inv1Tok);

    check(
      11,
      'Cross-deal room NDA isolation (same franchisor), reviewable NDA terms & version bump re-gate enforced',
      otherDealRoomDocs.status === 403 &&
        otherDealRoomDocs.data?.code === 'NDA_REQUIRED' &&
        termsRes.status === 200 &&
        Array.isArray(termsRes.data?.data?.ndaTerms?.clauses) &&
        termsRes.data.data.ndaTerms.clauses.length >= 3 &&
        staleVersionVault.status === 403 &&
        staleAcceptAttempt.status === 400 &&
        renewV2Accept.status === 200 &&
        postV2Vault.status === 200,
      `otherDealRoom=${otherDealRoomDocs.status}/${otherDealRoomDocs.data?.code}, terms=${termsRes.status}, staleVault=${staleVersionVault.status}, staleAccept=${staleAcceptAttempt.status}, v2Accept=${renewV2Accept.status}, postV2Vault=${postV2Vault.status}`
    );

    // ------------------------------------------------------------------
    // TEST 12: Historical staff apps excluded from CRM NEW counts, reminder docs NDA-gated & POST /notifications RBAC
    // ------------------------------------------------------------------
    const crmStats = await reqJson('get', '/crm/metrics', adminTok);
    // Notice our seeded superAdmin NEW application was added in Test 9 (investor1's app got CONVERTED or is not NEW? Check!)
    const legitimateNewApps = await FranchiseApplication.countDocuments({
      status: 'NEW',
      investorUser: investor1._id,
    });
    const rawNewApps = await FranchiseApplication.countDocuments({ status: 'NEW' });

    // Seed pending doc in legacyRoom (investor2 unverified NDA) & check reminders omit it
    await DealDocument.create({
      dealRoom: legacyRoom._id,
      deal: legacyDeal._id,
      uploadedBy: franchisorB._id,
      title: 'Beta Secret Pre-NDA Document Title',
      category: 'FINANCIAL',
      fileName: 'secret-beta.pdf',
      fileSize: 34,
      mimeType: 'application/pdf',
      storageKey: 'deal-rooms/secret-beta.pdf',
      filePath: path.join(PRIVATE_STORAGE_DIR, 'deal-rooms/secret-beta.pdf'),
      status: 'PENDING',
      allowedRoles: ['investor', 'business_owner', 'broker', 'admin'],
    });
    const inv2Reminders = await reqJson('get', '/notifications/reminders', inv2Tok);
    const leakedPendingDocs = inv2Reminders.data?.data?.pendingDocuments || [];
    const invNotifPost = await reqJson('post', '/notifications', inv1Tok, {
      recipient: franchisorA._id.toString(),
      title: 'Spoofed Alert',
      message: 'Unauthorized notification',
    });

    check(
      12,
      'CRM dashboard excludes staff apps; pre-NDA reminder docs & POST /notifications protected',
      crmStats.status === 200 &&
        rawNewApps === legitimateNewApps + 1 &&
        crmStats.data?.data?.newEnquiries === legitimateNewApps &&
        inv2Reminders.status === 200 &&
        leakedPendingDocs.length === 0 &&
        invNotifPost.status === 403,
      `rawNew=${rawNewApps}, crmNew=${crmStats.data?.data?.newEnquiries}, legitNew=${legitimateNewApps}, inv2PendingDocs=${leakedPendingDocs.length}, spoofNotif=${invNotifPost.status}`
    );

    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    console.log(`\n=== Phase C.4A Verification Summary: ${passed}/${results.length} PASSED, ${failed} FAILED ===`);
    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    for (const filePath of createdTestFiles) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {}
    }
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[PhaseC4AVerify] Fatal error:', err);
  process.exit(1);
});
