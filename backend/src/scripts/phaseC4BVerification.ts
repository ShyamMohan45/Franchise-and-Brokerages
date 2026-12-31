/**
 * Phase C.4B Isolated Runtime Verification Suite (Isolated Local Test DB Only)
 * Exercises end-to-end Unified Application -> Lead -> Introduction -> Mutual Consent
 * -> Broker Assignment -> Brokerage Deal -> Deal Room -> Due Diligence & Document Security.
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
import { Lead } from '../models/Lead';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { DealDocument } from '../models/DealDocument';
import { LegalDocument } from '../models/LegalDocument';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { hashPassword } from '../utils/password';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { ensureStagingIndexes } from './ensureStagingIndexes';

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

async function main() {
  const mongoUri =
    process.argv[2] ||
    process.env.MONGODB_URI ||
    'mongodb://127.0.0.1:27098/franchisebridge_phase_c4b_test';

  if (mongoUri.includes('mongodb+srv://')) {
    throw new Error('SAFETY ABORT: Refusing to run Phase C.4B verification against Atlas URI.');
  }

  console.log(`[PhaseC4BVerify] Connecting to ${mongoUri}...`);
  await mongoose.connect(mongoUri);
  await mongoose.connection.dropDatabase();

  // Ensure new Phase C.4B partial unique indexes are built before concurrent tests
  await Promise.all([
    FranchiseApplication.syncIndexes(),
    Lead.syncIndexes(),
    IntroductionRequest.syncIndexes(),
    Notification.syncIndexes(),
    BrokerageDeal.syncIndexes(),
    DealRoom.syncIndexes(),
  ]);

  const results: CheckResult[] = [];
  const createdFiles: string[] = [];
  const password = 'TestPassword@2026';
  const pwHash = await hashPassword(password);

  try {
    const [
      investorUser,
      otherInvestorUser,
      ownerA,
      ownerB,
      broker1,
      broker2,
      suspendedBroker,
      adminUser,
    ] = await User.create([
      {
        email: 'c4b.investor@test.local',
        passwordHash: pwHash,
        fullName: 'Vikram Investor',
        phone: '+91 98100 11111',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b.other.investor@test.local',
        passwordHash: pwHash,
        fullName: 'Unrelated Investor',
        phone: '+91 98100 22222',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b.owner.a@test.local',
        passwordHash: pwHash,
        fullName: 'Aarav Founder A',
        phone: '+91 98100 33333',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b.owner.b@test.local',
        passwordHash: pwHash,
        fullName: 'Meera Founder B',
        phone: '+91 98100 44444',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b.broker1@test.local',
        passwordHash: pwHash,
        fullName: 'Rohan Licensed Broker',
        phone: '+91 98100 55555',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b.broker2@test.local',
        passwordHash: pwHash,
        fullName: 'Priya Senior Broker',
        phone: '+91 98100 66666',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b.suspended.broker@test.local',
        passwordHash: pwHash,
        fullName: 'Suspended Broker',
        phone: '+91 98100 77777',
        role: 'broker',
        status: 'suspended',
        emailVerified: true,
      },
      {
        email: 'c4b.admin@test.local',
        passwordHash: pwHash,
        fullName: 'C4B Admin User',
        phone: '+91 98100 88888',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    const [bizA, bizB] = await BusinessProfile.create([
      {
        user: ownerA._id,
        businessName: 'BrewNest Coffee Holdings',
        brandName: 'BrewNest Coffee',
        slug: `brewnest-biz-c4b-${Date.now()}`,
        industry: 'Food & Beverage',
        category: 'Food & Beverage',
        founderName: ownerA.fullName,
        contactEmail: ownerA.email,
        contactPhone: '9810033333',
        establishedYear: 2019,
        headquarters: { city: 'Bengaluru', state: 'Karnataka', country: 'India' },
        description: 'Specialty cafe expansion concept.',
        businessModel: 'FOFO',
        expansionGoals: '25 outlets across Tier-1 & Tier-2 metros',
        estimatedInvestmentMin: 2500000,
        estimatedInvestmentMax: 4000000,
        approvalStatus: 'approved',
      },
      {
        user: ownerB._id,
        businessName: 'Urban Grill Systems',
        brandName: 'Urban Grill',
        slug: `urbangrill-biz-c4b-${Date.now()}`,
        industry: 'Food & Beverage',
        category: 'Food & Beverage',
        founderName: ownerB.fullName,
        contactEmail: ownerB.email,
        contactPhone: '9810044444',
        establishedYear: 2018,
        headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
        description: 'Fast casual dining franchise.',
        businessModel: 'FOCO',
        expansionGoals: '15 flagship QSR outlets',
        estimatedInvestmentMin: 3000000,
        estimatedInvestmentMax: 5000000,
        approvalStatus: 'approved',
      },
    ]);

    const [listingA, listingB] = await FranchiseListing.create([
      {
        business: bizA._id,
        ownerUser: ownerA._id,
        brandName: 'BrewNest Coffee',
        slug: `brewnest-coffee-${Date.now()}`,
        opportunityTitle: 'BrewNest Flagship Cafe',
        tagline: 'Specialty coffee format',
        category: 'Food & Beverage',
        industry: 'Food & Beverage',
        businessModel: 'FOFO',
        franchiseModelType: 'single_unit',
        summary: 'Specialty coffee expansion opportunity.',
        brandStory: 'Craft specialty coffee roaster expanding nationwide.',
        totalInvestmentMin: 2500000,
        totalInvestmentMax: 4000000,
        initialFranchiseFee: 500000,
        royaltyPercentage: 5,
        commercialSpaceMinSqFt: 800,
        commercialSpaceMaxSqFt: 1500,
        idealFranchiseeProfile: 'Multi-unit hospitality operator',
        expansionLocations: ['Pune', 'Mumbai'],
        targetLocations: ['Pune', 'Mumbai'],
        status: 'PUBLISHED',
        isPublished: true,
        isVerified: true,
      },
      {
        business: bizB._id,
        ownerUser: ownerB._id,
        brandName: 'Urban Grill',
        slug: `urban-grill-${Date.now()}`,
        opportunityTitle: 'Urban Grill QSR',
        tagline: 'High throughput QSR model',
        category: 'Food & Beverage',
        industry: 'Food & Beverage',
        businessModel: 'FOCO',
        franchiseModelType: 'single_unit',
        summary: 'Fast casual dining franchise.',
        brandStory: 'High-efficiency urban grill concept.',
        totalInvestmentMin: 3000000,
        totalInvestmentMax: 5000000,
        initialFranchiseFee: 600000,
        royaltyPercentage: 6,
        commercialSpaceMinSqFt: 900,
        commercialSpaceMaxSqFt: 1600,
        idealFranchiseeProfile: 'QSR operator',
        expansionLocations: ['Delhi', 'Mumbai'],
        targetLocations: ['Delhi', 'Mumbai'],
        status: 'PUBLISHED',
        isPublished: true,
        isVerified: true,
      },
    ]);

    const [invProfile, otherInvProfile] = await InvestorProfile.create([
      {
        user: investorUser._id,
        fullName: investorUser.fullName,
        email: investorUser.email,
        phone: investorUser.phone,
        city: 'Pune',
        investmentBudgetMin: 2500000,
        investmentBudgetMax: 6000000,
        liquidCapital: 4000000,
        preferredIndustries: ['Food & Beverage'],
        preferredLocations: ['Pune', 'Mumbai'],
      },
      {
        user: otherInvestorUser._id,
        fullName: otherInvestorUser.fullName,
        email: otherInvestorUser.email,
        phone: otherInvestorUser.phone,
        city: 'Delhi',
        investmentBudgetMin: 2000000,
        investmentBudgetMax: 5000000,
        liquidCapital: 3000000,
        preferredIndustries: ['Food & Beverage'],
        preferredLocations: ['Delhi'],
      },
    ]);

    const invToken = (await reqLogin(investorUser.email, password)).body.data.token;
    const otherInvToken = (await reqLogin(otherInvestorUser.email, password)).body.data.token;
    const ownerAToken = (await reqLogin(ownerA.email, password)).body.data.token;
    const ownerBToken = (await reqLogin(ownerB.email, password)).body.data.token;
    const broker1Token = (await reqLogin(broker1.email, password)).body.data.token;
    const broker2Token = (await reqLogin(broker2.email, password)).body.data.token;
    const adminToken = (await reqLogin(adminUser.email, password)).body.data.token;

    // -------------------------------------------------------------------------
    // Check 1: Application submission -> exactly 1 CRM Lead + PII masking
    // -------------------------------------------------------------------------
    const [submit1, submit2] = await Promise.all([
      reqJson('post', '/applications', invToken, {
        franchiseId: listingA._id.toString(),
        proposedLocationCity: 'Pune',
        proposedLocationState: 'Maharashtra',
        unitsInterested: 2,
        investmentBudget: 4500000,
        availableLiquidCapital: 3000000,
        timeline: '1_to_3_months',
        businessBackgroundSummary:
          'Operating 2 retail stores in Pune. Contact me at vikram.secret@gmail.com or 9810011111.',
        privacyConsentGiven: true,
      }),
      reqJson('post', '/applications', invToken, {
        franchiseId: listingA._id.toString(),
        proposedLocationCity: 'Pune',
        proposedLocationState: 'Maharashtra',
        unitsInterested: 2,
        investmentBudget: 4500000,
        availableLiquidCapital: 3000000,
        timeline: '1_to_3_months',
        businessBackgroundSummary: 'Duplicate concurrent submission check',
        privacyConsentGiven: true,
      }),
    ]);

    const appCreateRes = submit1.status === 201 ? submit1 : submit2;
    const dupRes = submit1.status === 201 ? submit2 : submit1;
    const appId = appCreateRes.data?.data?._id;
    if (!appId) {
      throw new Error(`submitApplication failed: submit1=${JSON.stringify(submit1)}, submit2=${JSON.stringify(submit2)}`);
    }
    const leadCountForApp = await Lead.countDocuments({
      franchiseListing: listingA._id,
      investorUser: investorUser._id,
    });
    const createdLead = await Lead.findOne({ relatedApplication: appId });

    const ownerBizAppsPre = await reqJson('get', '/applications/business', ownerAToken);
    const firstPreApp = (ownerBizAppsPre.data?.data || []).find((a: any) => a._id === appId);
    const serializedPreApp = firstPreApp ? JSON.stringify(firstPreApp) : '';
    const piiLeakedPreConsent =
      serializedPreApp.includes('vikram.secret@gmail.com') ||
      serializedPreApp.includes(investorUser.email);

    results.push({
      id: 1,
      name: 'Application Submission, Atomic Lead Linking & Concurrent Duplicate Guard',
      status:
        appCreateRes.status === 201 &&
        dupRes.status === 409 &&
        leadCountForApp === 1 &&
        createdLead?.source === 'marketplace_application' &&
        !piiLeakedPreConsent
          ? 'PASS'
          : 'FAIL',
      detail: `statuses=[${submit1.status},${submit2.status}], leads=${leadCountForApp}, source=${createdLead?.source}, piiLeaked=${piiLeakedPreConsent}`,
    });

    // -------------------------------------------------------------------------
    // Check 2: Historical legitimate application safe on-demand lead linking
    // -------------------------------------------------------------------------
    const legacyApp = await FranchiseApplication.create({
      referenceNumber: `FB-LEGACY-${Date.now()}`,
      franchise: listingB._id,
      brandName: listingB.brandName,
      opportunityTitle: listingB.opportunityTitle,
      investorUser: otherInvestorUser._id,
      investorProfile: otherInvProfile._id,
      businessOwnerUser: ownerB._id,
      proposedLocationCity: 'Delhi',
      unitsInterested: 1,
      investmentBudget: 3500000,
      availableLiquidCapital: 2500000,
      timeline: '3_to_6_months',
      businessBackgroundSummary: 'Legacy application without pre-linked CRM lead.',
      privacyConsentGiven: true,
      status: 'submitted',
    });

    const ownerBShortlistLegacy = await reqJson(
      'post',
      `/applications/${legacyApp._id}/shortlist`,
      ownerBToken,
      { note: 'Legacy application shortlisted by Owner B' }
    );
    const refreshedLegacy = await FranchiseApplication.findById(legacyApp._id);
    const legacyLeadCount = await Lead.countDocuments({ relatedApplication: legacyApp._id });

    results.push({
      id: 2,
      name: 'Historical Legitimate Application On-Demand Lead Linking',
      status:
        ownerBShortlistLegacy.status === 200 &&
        Boolean(refreshedLegacy?.relatedLead) &&
        legacyLeadCount === 1
          ? 'PASS'
          : 'FAIL',
      detail: `shortlistStatus=${ownerBShortlistLegacy.status}, relatedLead=${Boolean(
        refreshedLegacy?.relatedLead
      )}, legacyLeadCount=${legacyLeadCount}`,
    });

    // -------------------------------------------------------------------------
    // Check 3: Cross-brand ownership enforcement
    // -------------------------------------------------------------------------
    const crossShortlist = await reqJson('post', `/applications/${appId}/shortlist`, ownerBToken, {});
    const crossReject = await reqJson('post', `/applications/${appId}/reject`, ownerBToken, {
      reason: 'Cross brand attack attempt',
    });
    const crossAccept = await reqJson(
      'post',
      `/applications/${appId}/accept-and-introduce`,
      ownerBToken,
      {}
    );

    results.push({
      id: 3,
      name: 'Cross-Brand Application Action Isolation (403)',
      status:
        crossShortlist.status === 403 && crossReject.status === 403 && crossAccept.status === 403
          ? 'PASS'
          : 'FAIL',
      detail: `shortlist=${crossShortlist.status}, reject=${crossReject.status}, accept=${crossAccept.status}`,
    });

    // -------------------------------------------------------------------------
    // Check 4: Franchisor Shortlist, Mandatory Reject Reason, Accept & Request Intro
    // -------------------------------------------------------------------------
    const shortlistOk = await reqJson('post', `/applications/${appId}/shortlist`, ownerAToken, {
      note: 'Strong retail track record',
    });
    const rejectMissingReason = await reqJson(
      'post',
      `/applications/${appId}/reject`,
      ownerAToken,
      { reason: 'no' }
    );
    const [accept1, accept2] = await Promise.all([
      reqJson('post', `/applications/${appId}/accept-and-introduce`, ownerAToken, {
        notes: 'Approved for Pune flagship expansion discussion',
      }),
      reqJson('post', `/applications/${appId}/accept-and-introduce`, ownerAToken, {
        notes: 'Duplicate concurrent click',
      }),
    ]);

    const introAfterAccept = await IntroductionRequest.findOne({ relatedApplication: appId });
    const introCountForApp = await IntroductionRequest.countDocuments({ relatedApplication: appId });
    const ownerAppsMidConsent = await reqJson('get', '/applications/business', ownerAToken);
    const appMidConsent = (ownerAppsMidConsent.data?.data || []).find((a: any) => a._id === appId);
    const investorPiiStillMasked = !JSON.stringify(appMidConsent).includes(investorUser.email);

    results.push({
      id: 4,
      name: 'Franchisor Shortlist, Mandatory Reject Validation & Single Intro Creation (No Auto-Investor Consent)',
      status:
        shortlistOk.status === 200 &&
        [400, 422].includes(rejectMissingReason.status) &&
        [accept1.status, accept2.status].some((s) => s === 200 || s === 201) &&
        introCountForApp === 1 &&
        introAfterAccept?.franchisorConsent?.consented === true &&
        introAfterAccept?.investorConsent?.consented === false &&
        investorPiiStillMasked
          ? 'PASS'
          : 'FAIL',
      detail: `shortlist=${shortlistOk.status}, rejectMissing=${rejectMissingReason.status}, accept=[${accept1.status},${accept2.status}], intros=${introCountForApp}, invConsented=${introAfterAccept?.investorConsent?.consented}, piiMasked=${investorPiiStillMasked}`,
    });

    // Reject legacy application cleanly with mandatory reason
    const rejectLegacyOk = await reqJson('post', `/applications/${legacyApp._id}/reject`, ownerBToken, {
      reason: 'Delhi territory is already committed to an existing regional partner.',
    });

    // -------------------------------------------------------------------------
    // Check 5: Investor Explicit Acceptance -> Mutual Consent + Deduped Notifications
    // -------------------------------------------------------------------------
    const introId = introAfterAccept!._id.toString();
    const [invAccept1, invAccept2] = await Promise.all([
      reqJson('post', `/introductions/${introId}/respond`, invToken, {
        action: 'ACCEPT',
        notes: 'Investor explicitly consents',
      }),
      reqJson('post', `/introductions/${introId}/respond`, invToken, {
        action: 'ACCEPT',
        notes: 'Concurrent duplicate accept',
      }),
    ]);

    const invAppsPostConsent = await reqJson('get', '/applications/my', invToken);
    const invAppPost = (invAppsPostConsent.data?.data || []).find((a: any) => a._id === appId);
    const ownerAppsPostConsent = await reqJson('get', '/applications/business', ownerAToken);
    const ownerAppPost = (ownerAppsPostConsent.data?.data || []).find((a: any) => a._id === appId);
    const mutualNotifsInvestor = await Notification.countDocuments({
      recipient: investorUser._id,
      type: 'introduction_mutually_accepted',
    });

    results.push({
      id: 5,
      name: 'Bilateral Explicit Consent, Contact Unlock & Deduplicated Notifications',
      status:
        invAccept1.status === 200 &&
        invAccept2.status === 200 &&
        invAppPost?.unifiedStatus === 'Introduction Accepted' &&
        JSON.stringify(ownerAppPost).includes(investorUser.email) &&
        mutualNotifsInvestor === 1 &&
        rejectLegacyOk.status === 200
          ? 'PASS'
          : 'FAIL',
      detail: `unifiedStatus=${invAppPost?.unifiedStatus}, mutualNotifs=${mutualNotifsInvestor}, rejectLegacy=${rejectLegacyOk.status}`,
    });

    // -------------------------------------------------------------------------
    // Check 6: Unassigned Broker Isolation & Deal Room Block (400 BROKER_ASSIGNMENT_REQUIRED)
    // -------------------------------------------------------------------------
    const unassignedBrokerApps = await reqJson('get', '/applications/broker', broker1Token);
    const dealRoomBlockedNoBroker = await reqJson(
      'post',
      `/introductions/${introId}/deal-room`,
      ownerAToken,
      {}
    );
    const nonAdminAssignAttempt = await reqJson('post', '/admin/assign-broker', broker1Token, {
      entityType: 'application',
      entityId: appId,
      brokerId: broker1._id.toString(),
    });
    const badRoleBrokerAssign = await reqJson('post', '/admin/assign-broker', adminToken, {
      entityType: 'application',
      entityId: appId,
      brokerId: investorUser._id.toString(),
    });
    const suspendedBrokerAssign = await reqJson('post', '/admin/assign-broker', adminToken, {
      entityType: 'application',
      entityId: appId,
      brokerId: suspendedBroker._id.toString(),
    });

    results.push({
      id: 6,
      name: 'Unassigned Broker Isolation, Admin-Only Active Broker Validation & Deal Room Gate',
      status:
        (unassignedBrokerApps.data?.data || []).length === 0 &&
        dealRoomBlockedNoBroker.status === 400 &&
        dealRoomBlockedNoBroker.data?.code === 'BROKER_ASSIGNMENT_REQUIRED' &&
        nonAdminAssignAttempt.status === 403 &&
        badRoleBrokerAssign.status === 400 &&
        suspendedBrokerAssign.status === 400
          ? 'PASS'
          : 'FAIL',
      detail: `unassignedApps=${(unassignedBrokerApps.data?.data || []).length}, blockedCode=${dealRoomBlockedNoBroker.data?.code}, nonAdmin=${nonAdminAssignAttempt.status}, badRole=${badRoleBrokerAssign.status}, suspended=${suspendedBrokerAssign.status}`,
    });

    // -------------------------------------------------------------------------
    // Check 7: Admin Assigns Active Broker 1 -> Syncs App, Lead, Intro + Deal Room Creation
    // -------------------------------------------------------------------------
    const assignB1 = await reqJson('post', '/admin/assign-broker', adminToken, {
      entityType: 'application',
      entityId: appId,
      brokerId: broker1._id.toString(),
      note: 'Assigned Broker 1 for Pune flagship rollout',
    });

    const invAppsAfterBroker = await reqJson('get', '/applications/my', invToken);
    const invAppBrokered = (invAppsAfterBroker.data?.data || []).find((a: any) => a._id === appId);

    const [roomRes1, roomRes2] = await Promise.all([
      reqJson('post', `/introductions/${introId}/deal-room`, ownerAToken, {}),
      reqJson('post', `/introductions/${introId}/deal-room`, invToken, {}),
    ]);
    const roomId = (roomRes1.data?.data?.dealRoom || roomRes2.data?.data?.dealRoom)?._id;
    const dealsCount = await BrokerageDeal.countDocuments({ franchiseListing: listingA._id, investor: investorUser._id });
    const roomsCount = await DealRoom.countDocuments({ introduction: introId });
    const checklist = await DueDiligenceChecklist.findOne({ dealRoom: roomId });
    const syncedRoomDoc = await DealRoom.findById(roomId);
    const syncedAppAfterRoom = await FranchiseApplication.findById(appId);

    results.push({
      id: 7,
      name: 'Broker Assignment Sync, Single Linked Deal/DealRoom, NDA Remains Pending & 11 Diligence Pillars',
      status:
        assignB1.status === 200 &&
        invAppBrokered?.unifiedStatus === 'Broker Assigned' &&
        Boolean(roomId) &&
        dealsCount === 1 &&
        roomsCount === 1 &&
        syncedRoomDoc?.ndaSigned === false &&
        checklist?.items?.length === 11 &&
        syncedAppAfterRoom?.dealRoom?.toString() === roomId &&
        syncedAppAfterRoom?.brokerageDeal?.toString() === syncedRoomDoc?.deal?.toString()
          ? 'PASS'
          : 'FAIL',
      detail: `assign=${assignB1.status}, status=${invAppBrokered?.unifiedStatus}, deals=${dealsCount}, rooms=${roomsCount}, ndaSigned=${syncedRoomDoc?.ndaSigned}, pillars=${checklist?.items?.length}`,
    });

    // -------------------------------------------------------------------------
    // Check 8: Confidential Vault Locked Before NDA + Unrelated Investor Blocked
    // -------------------------------------------------------------------------
    const sampleDocKey = `phase_c4b_secret_${Date.now()}.pdf`;
    const sampleDocPath = path.join(PRIVATE_STORAGE_DIR, sampleDocKey);
    fs.mkdirSync(path.dirname(sampleDocPath), { recursive: true });
    fs.writeFileSync(sampleDocPath, '%PDF-1.4 Confidential FDD Pack', 'utf-8');
    createdFiles.push(sampleDocPath);

    const dealDoc = await DealDocument.create({
      dealRoom: roomId,
      deal: syncedRoomDoc!.deal,
      uploadedBy: ownerA._id,
      category: 'FINANCIAL',
      title: 'BrewNest Confidential FDD 2026',
      fileName: sampleDocKey,
      storageKey: sampleDocKey,
      filePath: sampleDocPath,
      fileSize: 32,
      mimeType: 'application/pdf',
      allowedRoles: ['investor', 'business_owner', 'brand_owner', 'broker', 'admin'],
    });

    const preNdaList = await reqJson('get', `/deal-rooms/${roomId}/documents`, invToken);
    const otherInvAccess = await reqJson('get', `/deal-rooms/${roomId}`, otherInvToken);
    const ndaAccept = await reqJson('post', `/deal-rooms/${roomId}/nda/accept`, invToken, {
      accepted: true,
    });
    const postNdaList = await reqJson('get', `/deal-rooms/${roomId}/documents`, invToken);

    results.push({
      id: 8,
      name: 'Confidential Document NDA Gate & Cross-Investor Room Isolation',
      status:
        preNdaList.status === 403 &&
        otherInvAccess.status === 403 &&
        ndaAccept.status === 200 &&
        postNdaList.status === 200 &&
        (postNdaList.data?.data || []).some((d: any) => d._id === dealDoc._id.toString())
          ? 'PASS'
          : 'FAIL',
      detail: `preNda=${preNdaList.status}, otherInv=${otherInvAccess.status}, ndaAccept=${ndaAccept.status}, postNda=${postNdaList.status}`,
    });

    // -------------------------------------------------------------------------
    // Check 9: Broker Reassignment Sync + Old Broker Revocation + AuditLog + Schedule Meeting
    // -------------------------------------------------------------------------
    const scheduleRes = await reqJson(
      'post',
      `/applications/${appId}/schedule-meeting`,
      ownerAToken,
      {
        title: 'Pune Flagship Expansion Walkthrough',
        scheduledStartTime: new Date(Date.now() + 86400000).toISOString(),
        scheduledEndTime: new Date(Date.now() + 86400000 + 3600000).toISOString(),
        agenda: 'Initial expansion review and unit economics discussion',
      }
    );

    const legalKey = `legal/c4b-fdd-${Date.now()}.pdf`;
    const legalPath = path.join(PRIVATE_STORAGE_DIR, legalKey);
    const legalUploadPath = path.join(process.cwd(), 'uploads', legalKey);
    fs.mkdirSync(path.dirname(legalPath), { recursive: true });
    fs.mkdirSync(path.dirname(legalUploadPath), { recursive: true });
    fs.writeFileSync(legalPath, '%PDF-1.4 Confidential Legal FDD', 'utf-8');
    fs.writeFileSync(legalUploadPath, '%PDF-1.4 Confidential Legal FDD', 'utf-8');
    createdFiles.push(legalPath, legalUploadPath);

    const legalDoc = await LegalDocument.create({
      business: bizA._id,
      documentType: 'fdd_master',
      title: 'BrewNest Master FDD',
      jurisdiction: 'IN',
      status: 'approved',
      version: 1,
      storageKey: legalKey,
      originalFileName: 'c4b-fdd.pdf',
      fileSizeBytes: 31,
      mimeType: 'application/pdf',
      uploadedBy: ownerA._id,
    });

    const reassignRes = await reqJson('post', '/admin/assign-broker', adminToken, {
      entityType: 'application',
      entityId: appId,
      brokerId: broker2._id.toString(),
      note: 'Escalated to Senior Broker',
    });

    // Repeated concurrent reassignment to same broker2 must succeed idempotently
    const [repeatAssign1, repeatAssign2] = await Promise.all([
      reqJson('post', '/admin/assign-broker', adminToken, {
        entityType: 'application',
        entityId: appId,
        brokerId: broker2._id.toString(),
        note: 'Repeated assignment idempotency check',
      }),
      reqJson('post', '/admin/assign-broker', adminToken, {
        entityType: 'application',
        entityId: appId,
        brokerId: broker2._id.toString(),
        note: 'Concurrent repeated assignment check',
      }),
    ]);

    const linkedDealId = syncedRoomDoc!.deal.toString();
    const linkedLeadId = createdLead!._id.toString();

    const [
      broker1RoomPost,
      broker1RoomDocsPost,
      broker1DocDlPost,
      broker1LegalDlPost,
      broker1DealPost,
      broker1DealStagePost,
      broker1LeadPost,
      broker2RoomPost,
      broker2RoomDocsPost,
      broker2DocDlPost,
      broker2LegalDlPost,
      broker2DealPost,
      broker2LeadPost,
      broker2Apps,
    ] = await Promise.all([
      reqJson('get', `/deal-rooms/${roomId}`, broker1Token),
      reqJson('get', `/deal-rooms/${roomId}/documents`, broker1Token),
      reqJson('get', `/deal-rooms/${roomId}/documents/${dealDoc._id}/download`, broker1Token),
      reqJson('get', `/documents/${legalDoc._id}/download?type=legal`, broker1Token),
      reqJson('get', `/crm/deals/${linkedDealId}`, broker1Token),
      reqJson('patch', `/crm/deals/${linkedDealId}/stage`, broker1Token, { stage: 'NEGOTIATION' }),
      reqJson('get', `/crm/leads/${linkedLeadId}`, broker1Token),
      reqJson('get', `/deal-rooms/${roomId}`, broker2Token),
      reqJson('get', `/deal-rooms/${roomId}/documents`, broker2Token),
      reqJson('get', `/deal-rooms/${roomId}/documents/${dealDoc._id}/download`, broker2Token),
      reqJson('get', `/documents/${legalDoc._id}/download?type=legal`, broker2Token),
      reqJson('get', `/crm/deals/${linkedDealId}`, broker2Token),
      reqJson('get', `/crm/leads/${linkedLeadId}`, broker2Token),
      reqJson('get', '/applications/broker', broker2Token),
    ]);
    const finalChecklist = await DueDiligenceChecklist.findOne({ dealRoom: roomId });
    const reassignAudit = await AuditLog.findOne({
      action: 'BROKER_REASSIGNED',
      entityId: appId,
    });

    results.push({
      id: 9,
      name: 'Broker Reassignment Full Revocation (Deals, Rooms, Leads, Docs), Repeated Assign & Meeting',
      status:
        scheduleRes.status === 201 &&
        reassignRes.status === 200 &&
        repeatAssign1.status === 200 &&
        repeatAssign2.status === 200 &&
        broker1RoomPost.status === 403 &&
        broker1RoomDocsPost.status === 403 &&
        broker1DocDlPost.status === 403 &&
        broker1LegalDlPost.status === 403 &&
        broker1DealPost.status === 403 &&
        broker1DealStagePost.status === 403 &&
        broker1LeadPost.status === 403 &&
        broker2RoomPost.status === 200 &&
        broker2RoomDocsPost.status === 200 &&
        broker2DocDlPost.status === 200 &&
        broker2LegalDlPost.status === 200 &&
        broker2DealPost.status === 200 &&
        broker2LeadPost.status === 200 &&
        (broker2Apps.data?.data || []).some((a: any) => a._id === appId) &&
        finalChecklist?.assignedBroker?.toString() === broker2._id.toString() &&
        Boolean(reassignAudit)
          ? 'PASS'
          : 'FAIL',
      detail: `meeting=${scheduleRes.status}, b1Revoked=[room:${broker1RoomPost.status},docs:${broker1RoomDocsPost.status},dl:${broker1DocDlPost.status},legal:${broker1LegalDlPost.status},deal:${broker1DealPost.status},stage:${broker1DealStagePost.status},lead:${broker1LeadPost.status}], b2Access=[room:${broker2RoomPost.status},docs:${broker2RoomDocsPost.status},dl:${broker2DocDlPost.status},legal:${broker2LegalDlPost.status},deal:${broker2DealPost.status},lead:${broker2LeadPost.status}], repeat=[${repeatAssign1.status},${repeatAssign2.status}]`,
    });

    // -------------------------------------------------------------------------
    // Check 10: Rejected Application Blocks Progression & Allows Legitimate Reapplication
    // -------------------------------------------------------------------------
    const [rejShortlist, rejAccept, rejMeeting] = await Promise.all([
      reqJson('post', `/applications/${legacyApp._id}/shortlist`, ownerBToken, {}),
      reqJson('post', `/applications/${legacyApp._id}/accept-and-introduce`, ownerBToken, {}),
      reqJson('post', `/applications/${legacyApp._id}/schedule-meeting`, ownerBToken, {
        title: 'Blocked rejected call',
        scheduledStartTime: new Date(Date.now() + 86400000).toISOString(),
        scheduledEndTime: new Date(Date.now() + 90000000).toISOString(),
        agenda: 'Should be blocked on rejected application',
      }),
    ]);

    const reapplyRes = await reqJson('post', '/applications', otherInvToken, {
      franchiseId: listingB._id.toString(),
      proposedLocationCity: 'Mumbai',
      proposedLocationState: 'Maharashtra',
      unitsInterested: 1,
      investmentBudget: 4000000,
      availableLiquidCapital: 3000000,
      timeline: '1_to_3_months',
      businessBackgroundSummary: 'Legitimate reapplication for Mumbai territory after Delhi decline.',
      privacyConsentGiven: true,
    });
    const leadsForOtherInvB = await Lead.countDocuments({
      franchiseListing: listingB._id,
      investorUser: otherInvestorUser._id,
    });

    results.push({
      id: 10,
      name: 'Rejected Application Progression Blocked (400) & Legitimate Reapplication Allowed (201)',
      status:
        rejShortlist.status === 400 &&
        rejAccept.status === 400 &&
        rejMeeting.status === 400 &&
        reapplyRes.status === 201 &&
        Boolean(reapplyRes.data?.data?._id) &&
        leadsForOtherInvB === 2
          ? 'PASS'
          : 'FAIL',
      detail: `blocked=[${rejShortlist.status},${rejAccept.status},${rejMeeting.status}], reapply=${reapplyRes.status}, leadsCount=${leadsForOtherInvB}`,
    });

    // -------------------------------------------------------------------------
    // Check 11: Retry Recovery After Partially Completed Operations (Orphan Lead + Intro)
    // -------------------------------------------------------------------------
    const partialApp = await FranchiseApplication.create({
      referenceNumber: `FB-PARTIAL-${Date.now()}`,
      franchise: listingB._id,
      brandName: listingB.brandName,
      opportunityTitle: listingB.opportunityTitle,
      investorUser: investorUser._id,
      investorProfile: invProfile._id,
      businessOwnerUser: ownerB._id,
      proposedLocationCity: 'Noida',
      unitsInterested: 1,
      investmentBudget: 3500000,
      availableLiquidCapital: 2500000,
      timeline: '1_to_3_months',
      businessBackgroundSummary: 'Simulated partial operation before link backfill.',
      privacyConsentGiven: true,
      activeApplicationKey: `${listingB._id}_${investorUser._id}`,
      status: 'shortlisted',
    });
    // Simulate Lead and Intro existing without reverse refs on partialApp
    const prePartialLead = await Lead.create({
      fullName: investorUser.fullName,
      email: investorUser.email,
      phone: '+91 98100 11111',
      leadType: 'franchise_investor',
      status: 'new',
      source: 'marketplace_application',
      preferredCity: 'Noida',
      relatedApplication: partialApp._id,
      franchiseListing: listingB._id,
      investorUser: investorUser._id,
    });
    const prePartialIntro = await IntroductionRequest.create({
      referenceNumber: `FB-INT-PARTIAL-${Date.now()}`,
      franchise: listingB._id,
      business: bizB._id,
      investorProfile: invProfile._id,
      investorUser: investorUser._id,
      businessOwnerUser: ownerB._id,
      brandName: listingB.brandName,
      targetCity: 'Noida',
      investmentBudget: 3500000,
      initiatedBy: 'franchisor',
      status: 'PENDING',
      relatedApplication: partialApp._id,
      relatedLead: prePartialLead._id,
      franchisorConsent: { consented: true, consentedBy: ownerB._id, consentedAt: new Date(), consentVersion: 1 },
      investorConsent: { consented: false, consentVersion: 1 },
    });

    const recoverRes = await reqJson(
      'post',
      `/applications/${partialApp._id}/accept-and-introduce`,
      ownerBToken,
      { notes: 'Retry recovery call' }
    );
    const recoveredApp = await FranchiseApplication.findById(partialApp._id);
    const partialLeadCount = await Lead.countDocuments({ relatedApplication: partialApp._id });
    const partialIntroCount = await IntroductionRequest.countDocuments({ relatedApplication: partialApp._id });

    results.push({
      id: 11,
      name: 'Retry Recovery After Partial Operation Links Existing Lead & Intro Without Duplicates',
      status:
        (recoverRes.status === 200 || recoverRes.status === 201) &&
        partialLeadCount === 1 &&
        partialIntroCount === 1 &&
        recoveredApp?.relatedLead?.toString() === prePartialLead._id.toString() &&
        recoveredApp?.introductionRequest?.toString() === prePartialIntro._id.toString()
          ? 'PASS'
          : 'FAIL',
      detail: `recover=${recoverRes.status}, leads=${partialLeadCount}, intros=${partialIntroCount}, linkedLead=${recoveredApp?.relatedLead?.toString() === prePartialLead._id.toString()}, linkedIntro=${recoveredApp?.introductionRequest?.toString() === prePartialIntro._id.toString()}`,
    });

    // -------------------------------------------------------------------------
    // Check 12: ensureStagingIndexes Additive Index Check on Legacy + Active Docs
    // -------------------------------------------------------------------------
    // Seed 2 legacy docs omitting optional dedup/active keys to verify partial index compatibility
    await Notification.create([
      { recipient: investorUser._id, title: 'Legacy Notif 1', message: 'Legacy 1', type: 'system' },
      { recipient: investorUser._id, title: 'Legacy Notif 2', message: 'Legacy 2', type: 'system' },
    ]);
    const idxReport = await ensureStagingIndexes({
      mongoUri,
      confirmStaging: true,
      manageConnection: false,
    });
    const appReport = idxReport.reports.find((r) => r.modelName === 'FranchiseApplication');
    const leadReport = idxReport.reports.find((r) => r.modelName === 'Lead');
    const introReport = idxReport.reports.find((r) => r.modelName === 'IntroductionRequest');
    const notifReport = idxReport.reports.find((r) => r.modelName === 'Notification');

    const hasAll4PartialIndexes =
      Boolean(appReport?.allIndexes.includes('uniq_active_application_pair')) &&
      Boolean(leadReport?.allIndexes.includes('uniq_lead_related_application')) &&
      Boolean(introReport?.allIndexes.includes('uniq_intro_related_application')) &&
      Boolean(notifReport?.allIndexes.includes('uniq_notification_dedup'));

    results.push({
      id: 12,
      name: 'ensureStagingIndexes Preserves Legacy Records & Guarantees All 4 Partial Unique Indexes',
      status: hasAll4PartialIndexes ? 'PASS' : 'FAIL',
      detail: `collections=${idxReport.totalCollections}, has4PartialIndexes=${hasAll4PartialIndexes}`,
    });

    console.log('\n===== PHASE C.4B VERIFICATION REPORT =====');
    for (const r of results) {
      console.log(`[${r.status}] #${r.id} ${r.name} -> ${r.detail}`);
    }
    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(
      `\nSummary: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed`
    );
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    for (const fp of createdFiles) {
      try {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {
        // ignore cleanup
      }
    }
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[PhaseC4BVerify] Fatal error:', err);
  process.exit(1);
});
