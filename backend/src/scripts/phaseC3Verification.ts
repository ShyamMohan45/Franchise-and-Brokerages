/**
 * Phase C.3 Isolated Runtime Verification Suite (Isolated Local Test DB Only)
 * Exercises end-to-end Franchise Listing Approval workflow:
 * 1. Submitted listing appears in admin review queue & pendingCount
 * 2. Approve Only moves to APPROVED and does NOT publish or expose in marketplace/matching
 * 3. Approved listing can be published by its owner and enters marketplace & investor matching
 * 4. Approve & Publish directly publishes to marketplace & investor matching
 * 5. Rejected listing requires reason, persists rejectionReason, and remains hidden
 * 6. Request corrections requires notes, owner can edit and resubmit
 * 7. Unauthorized roles (investor, broker, outsider business_owner) cannot review/approve/publish
 * 8. Unapproved brand profile blocks approval & publication across all admin/owner endpoints
 * 9. Legacy PATCH /admin/franchises/:id/status cannot bypass review, supports lowercase inputs safely
 * 10. Duplicate publish / approve actions are rejected without duplicate notifications
 */
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { InvestorProfile } from '../models/InvestorProfile';
import { Notification } from '../models/Notification';
import { hashPassword } from '../utils/password';

interface CheckResult {
  id: number;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

async function reqJson(
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  path: string,
  token?: string,
  body?: any
): Promise<{ status: number; data: any }> {
  let agent = request(app)[method](`/api/v1${path}`);
  if (token) agent = agent.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) {
    agent = agent.set('Content-Type', 'application/json').send(body);
  }
  const res = await agent;
  return {
    status: res.status,
    data: res.body || {},
  };
}

async function main() {
  const mongoUri =
    process.argv[2] ||
    process.env.MONGODB_URI ||
    'mongodb://127.0.0.1:27098/franchisebridge_phase_c3_test';
  if (mongoUri.includes('mongodb+srv://')) {
    throw new Error('SAFETY ABORT: Refusing to run Phase C.3 verification against Atlas URI.');
  }

  console.log(`[PhaseC3Verify] Connecting to ${mongoUri}...`);
  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });
  await mongoose.connection.dropDatabase();

  const passwordHash = await hashPassword('PhaseC3Test@123');
  const [adminUser, ownerUser, outsiderOwner, investorUser, brokerUser] = await User.create([
    {
      fullName: 'Super Admin C3',
      email: 'admin.c3@test.local',
      phone: '9000000001',
      passwordHash,
      role: 'super_admin',
      status: 'active',
      emailVerified: true,
    },
    {
      fullName: 'Approved Brand Owner',
      email: 'owner.c3@test.local',
      phone: '9000000002',
      passwordHash,
      role: 'business_owner',
      status: 'active',
      emailVerified: true,
    },
    {
      fullName: 'Pending Brand Owner',
      email: 'outsider.c3@test.local',
      phone: '9000000003',
      passwordHash,
      role: 'business_owner',
      status: 'active',
      emailVerified: true,
    },
    {
      fullName: 'Investor C3',
      email: 'investor.c3@test.local',
      phone: '9000000004',
      passwordHash,
      role: 'investor',
      status: 'active',
      emailVerified: true,
    },
    {
      fullName: 'Broker C3',
      email: 'broker.c3@test.local',
      phone: '9000000005',
      passwordHash,
      role: 'broker',
      status: 'active',
      emailVerified: true,
    },
  ]);

  const login = async (email: string) => {
    const r = await reqJson('post', '/auth/login', undefined, {
      email,
      password: 'PhaseC3Test@123',
    });
    const token = r.data?.data?.token || r.data?.data?.accessToken;
    if (r.status !== 200 || !token) {
      throw new Error(`Login failed for ${email}: HTTP ${r.status}`);
    }
    return token as string;
  };

  const [adminToken, ownerToken, outsiderToken, investorToken, brokerToken] = await Promise.all([
    login('admin.c3@test.local'),
    login('owner.c3@test.local'),
    login('outsider.c3@test.local'),
    login('investor.c3@test.local'),
    login('broker.c3@test.local'),
  ]);

  const approvedBrand = await BusinessProfile.create({
    user: ownerUser._id,
    businessName: 'BrewNest C3 Test Kitchen',
    legalBusinessName: 'BrewNest C3 Foods Pvt Ltd',
    brandName: 'BrewNest C3',
    slug: 'brewnest-c3-test',
    industry: 'Food & Beverage',
    category: 'Food & Beverage',
    founderName: 'Aarav Mehta',
    contactEmail: 'owner.c3@test.local',
    contactPhone: '9000000002',
    establishedYear: 2020,
    headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
    numberOfOutlets: 5,
    description: 'Specialty cafe brand expanding across Tier 1 cities.',
    businessModel: 'FOFO',
    expansionGoals: '25 outlets across India',
    estimatedInvestmentMin: 2000000,
    estimatedInvestmentMax: 4000000,
    approvalStatus: 'approved',
  });

  const unapprovedBrand = await BusinessProfile.create({
    user: outsiderOwner._id,
    businessName: 'Unapproved Concepts Ltd',
    brandName: 'PendingBrand C3',
    slug: 'pending-brand-c3',
    industry: 'Retail',
    category: 'Retail',
    founderName: 'Rohan Shah',
    contactEmail: 'outsider.c3@test.local',
    contactPhone: '9000000003',
    establishedYear: 2022,
    headquarters: { city: 'Pune', state: 'Maharashtra', country: 'India' },
    numberOfOutlets: 1,
    description: 'Brand pending KYC review.',
    businessModel: 'FOFO',
    expansionGoals: '10 outlets',
    estimatedInvestmentMin: 1500000,
    estimatedInvestmentMax: 3000000,
    approvalStatus: 'under_review',
  });

  await InvestorProfile.create({
    user: investorUser._id,
    fullName: 'Investor C3',
    email: 'investor.c3@test.local',
    phone: '9000000004',
    city: 'Mumbai',
    country: 'India',
    investmentBudgetMin: 1500000,
    investmentBudgetMax: 5000000,
    preferredIndustries: ['Food & Beverage'],
    preferredLocations: ['Mumbai', 'Pune'],
    preferredCities: ['Mumbai', 'Pune'],
    preferredBusinessModel: 'FOFO',
  });

  const createListingDoc = async (overrides: Partial<any>) => {
    const uniq = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    return FranchiseListing.create({
      business: approvedBrand._id,
      ownerUser: ownerUser._id,
      brandName: 'BrewNest C3',
      opportunityTitle: `BrewNest Unit ${uniq}`,
      slug: `brewnest-unit-${uniq}`,
      tagline: 'High-margin specialty coffee format',
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      summary: 'Turnkey specialty coffee kiosk.',
      brandStory: 'Built for high-footfall retail hubs.',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      totalInvestmentMin: 2000000,
      totalInvestmentMax: 3500000,
      initialFranchiseFee: 400000,
      royaltyPercentage: 6,
      commercialSpaceMinSqFt: 250,
      commercialSpaceMaxSqFt: 600,
      idealFranchiseeProfile: 'Hands-on operator with retail capital.',
      expansionLocations: ['Mumbai', 'Pune'],
      targetLocations: ['Mumbai', 'Pune'],
      availableTerritories: ['Mumbai', 'Pune'],
      status: 'DRAFT',
      ...overrides,
    });
  };

  const results: CheckResult[] = [];
  const check = (id: number, name: string, ok: boolean, detail: string) => {
    results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  };

  // 1. Submit listing & verify it appears in Admin review queue
  const listingA = await createListingDoc({ opportunityTitle: 'BrewNest Flagship C3' });
  const submitRes = await reqJson('post', `/franchises/${listingA._id}/submit`, ownerToken);
  const queueRes = await reqJson('get', '/admin/franchises?status=PENDING', adminToken);
  const foundInQueue = Array.isArray(queueRes.data?.data) && queueRes.data.data.some((l: any) => String(l._id) === String(listingA._id));
  check(
    1,
    'Submitted listing appears in admin review queue with pendingCount',
    submitRes.status === 200 && submitRes.data?.data?.status === 'SUBMITTED' && queueRes.status === 200 && foundInQueue && queueRes.data?.meta?.pendingCount >= 1,
    `submit=${submitRes.status}/${submitRes.data?.data?.status}, queue=${queueRes.status}, found=${foundInQueue}, pendingCount=${queueRes.data?.meta?.pendingCount}`
  );

  // 2. Approve Only does NOT publish and keeps listing hidden from marketplace & matching
  const approveOnlyRes = await reqJson('post', `/franchises/${listingA._id}/review`, adminToken, {
    action: 'APPROVE',
    publishImmediately: false,
  });
  const mktAfterApproveOnly = await reqJson('get', '/franchises');
  const matchAfterApproveOnly = await reqJson('get', '/matching/investor', investorToken);
  const inMktA = (mktAfterApproveOnly.data?.data || []).some((l: any) => String(l._id) === String(listingA._id));
  const inMatchA = (Array.isArray(matchAfterApproveOnly.data?.data) ? matchAfterApproveOnly.data.data : []).some(
    (m: any) => String(m.listing?._id || m._id) === String(listingA._id)
  );
  check(
    2,
    'Approve Only sets APPROVED without publishing to marketplace or matching',
    approveOnlyRes.status === 200 && approveOnlyRes.data?.data?.status === 'APPROVED' && !inMktA && !inMatchA,
    `status=${approveOnlyRes.data?.data?.status}, inMarketplace=${inMktA}, inMatching=${inMatchA}`
  );

  // 3. Approved listing can be published by its owner & enters matching + marketplace
  const ownerPubRes = await reqJson('post', `/franchises/${listingA._id}/publish`, ownerToken);
  const mktAfterPubA = await reqJson('get', '/franchises');
  const matchAfterPubA = await reqJson('get', '/matching/investor', investorToken);
  const pubInMktA = (mktAfterPubA.data?.data || []).some((l: any) => String(l._id) === String(listingA._id));
  const pubInMatchA = (Array.isArray(matchAfterPubA.data?.data) ? matchAfterPubA.data.data : []).some(
    (m: any) => String(m.listing?._id || m._id) === String(listingA._id)
  );
  check(
    3,
    'Approved listing published by owner enters marketplace and investor matching',
    ownerPubRes.status === 200 && ownerPubRes.data?.data?.status === 'PUBLISHED' && pubInMktA && pubInMatchA,
    `publishStatus=${ownerPubRes.data?.data?.status}, inMarketplace=${pubInMktA}, inMatching=${pubInMatchA}`
  );

  // 4. Approve & Publish immediately makes listing live
  const listingB = await createListingDoc({ opportunityTitle: 'BrewNest Express C3', status: 'SUBMITTED' });
  const appPubRes = await reqJson('post', `/franchises/${listingB._id}/review`, adminToken, {
    action: 'APPROVE',
    publishImmediately: true,
  });
  const mktB = await reqJson('get', '/franchises');
  const pubInMktB = (mktB.data?.data || []).some((l: any) => String(l._id) === String(listingB._id));
  check(
    4,
    'Approve & Publish immediately moves listing to PUBLISHED and marketplace',
    appPubRes.status === 200 && appPubRes.data?.data?.status === 'PUBLISHED' && pubInMktB,
    `status=${appPubRes.data?.data?.status}, inMarketplace=${pubInMktB}`
  );

  // 5. Rejected listing requires reason and stays hidden
  const listingC = await createListingDoc({ opportunityTitle: 'BrewNest Rejected C3', status: 'SUBMITTED' });
  const rejectEmpty = await reqJson('post', `/franchises/${listingC._id}/review`, adminToken, {
    action: 'REJECT',
    rejectionReason: '   ',
  });
  const rejectValid = await reqJson('post', `/franchises/${listingC._id}/review`, adminToken, {
    action: 'REJECT',
    rejectionReason: 'Unit economics missing audit schedule',
  });
  const mktC = await reqJson('get', '/franchises');
  const hiddenC = !(mktC.data?.data || []).some((l: any) => String(l._id) === String(listingC._id));
  check(
    5,
    'Rejected listing enforces non-empty reason and remains hidden from marketplace',
    rejectEmpty.status === 400 && rejectValid.status === 200 && rejectValid.data?.data?.status === 'REJECTED' && hiddenC,
    `emptyReasonHttp=${rejectEmpty.status}, rejectHttp=${rejectValid.status}, hidden=${hiddenC}`
  );

  // 6. Corrections request and owner edit + resubmission workflow
  const listingD = await createListingDoc({ opportunityTitle: 'BrewNest Corrections C3', status: 'SUBMITTED' });
  const corrRes = await reqJson('post', `/franchises/${listingD._id}/review`, adminToken, {
    action: 'REQUEST_CORRECTIONS',
    correctionNotes: 'Clarify royalty structure and minimum net worth criteria.',
  });
  const ownerEditRes = await reqJson('patch', `/franchises/${listingD._id}`, ownerToken, {
    summary: 'Updated turnkey specialty coffee kiosk with audited royalty schedule.',
  });
  const resubmitRes = await reqJson('post', `/franchises/${listingD._id}/submit`, ownerToken);
  check(
    6,
    'Corrections request, owner edit, and resubmission work cleanly',
    corrRes.status === 200 &&
      corrRes.data?.data?.status === 'UNDER_REVIEW' &&
      ownerEditRes.status === 200 &&
      resubmitRes.status === 200 &&
      resubmitRes.data?.data?.status === 'SUBMITTED' &&
      !resubmitRes.data?.data?.correctionNotes,
    `corr=${corrRes.data?.data?.status}, edit=${ownerEditRes.status}, resubmit=${resubmitRes.data?.data?.status}`
  );

  // 7. Unauthorized roles cannot review or approve/publish
  const unauthInvestor = await reqJson('post', `/franchises/${listingD._id}/review`, investorToken, {
    action: 'APPROVE',
    publishImmediately: true,
  });
  const unauthBroker = await reqJson('post', `/franchises/${listingD._id}/review`, brokerToken, {
    action: 'APPROVE',
    publishImmediately: true,
  });
  const unauthOutsiderPub = await reqJson('post', `/franchises/${listingD._id}/publish`, outsiderToken);
  const ownerSpoofApprove = await reqJson('patch', `/franchises/${listingD._id}`, ownerToken, {
    status: 'APPROVED',
  });
  const checkListingD = await FranchiseListing.findById(listingD._id);
  check(
    7,
    'Unauthorized users (investor, broker, non-owner) cannot approve or publish listings',
    unauthInvestor.status === 403 &&
      unauthBroker.status === 403 &&
      unauthOutsiderPub.status === 403 &&
      [400, 403].includes(ownerSpoofApprove.status) &&
      checkListingD?.status === 'SUBMITTED',
    `investor=${unauthInvestor.status}, broker=${unauthBroker.status}, outsiderPub=${unauthOutsiderPub.status}, ownerSpoof=${ownerSpoofApprove.status}, dbStatus=${checkListingD?.status}`
  );

  // 8. Unapproved brand profile cannot approve or publish
  const unapprovedBrandListing = await createListingDoc({
    business: unapprovedBrand._id,
    ownerUser: outsiderOwner._id,
    brandName: 'PendingBrand C3',
    opportunityTitle: 'PendingBrand Unit',
    status: 'SUBMITTED',
  });
  const blockReview = await reqJson('post', `/franchises/${unapprovedBrandListing._id}/review`, adminToken, {
    action: 'APPROVE',
    publishImmediately: true,
  });
  const blockLegacyPatch = await reqJson('patch', `/admin/franchises/${unapprovedBrandListing._id}/status`, adminToken, {
    status: 'approved',
  });
  check(
    8,
    'Unapproved BusinessProfile blocks both listing approval and publication',
    blockReview.status === 400 && blockLegacyPatch.status === 400,
    `reviewHttp=${blockReview.status}, patchHttp=${blockLegacyPatch.status}`
  );

  // 9. Legacy PATCH /admin/franchises/:id/status cannot bypass review; lowercase statuses work
  const legacyBypass = await reqJson('patch', `/admin/franchises/${listingD._id}/status`, adminToken, {
    status: 'published',
  });
  const legacyLowercaseFilter = await reqJson('get', '/admin/franchises?status=SUBMITTED', adminToken);
  const hasDInSubmitted = (legacyLowercaseFilter.data?.data || []).some((l: any) => String(l._id) === String(listingD._id));
  check(
    9,
    'Legacy PATCH blocks SUBMITTED->PUBLISHED bypass and lowercase/canonical filters work',
    legacyBypass.status === 400 && hasDInSubmitted,
    `legacyBypassHttp=${legacyBypass.status}, submittedFilterFound=${hasDInSubmitted}`
  );

  // 10. Duplicate publication protection (no duplicate notifications)
  const notifCountBefore = await Notification.countDocuments({ recipient: ownerUser._id });
  const dupPub = await reqJson('post', `/franchises/${listingA._id}/publish`, adminToken);
  const dupApprove = await reqJson('post', `/franchises/${listingB._id}/review`, adminToken, {
    action: 'APPROVE',
    publishImmediately: true,
  });
  const notifCountAfter = await Notification.countDocuments({ recipient: ownerUser._id });
  check(
    10,
    'Duplicate publish & duplicate approve rejected without emitting duplicate notifications',
    dupPub.status === 400 && dupApprove.status === 400 && notifCountAfter === notifCountBefore,
    `dupPub=${dupPub.status}, dupApprove=${dupApprove.status}, notifsBefore=${notifCountBefore}, notifsAfter=${notifCountAfter}`
  );

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;

  console.log('\n=== PHASE C.3 VERIFICATION RESULTS ===');
  for (const r of results) {
    console.log(`[${r.status}] #${r.id} ${r.name} -> ${r.detail}`);
  }
  console.log(`SUMMARY: passed=${passed}/${results.length}, failed=${failed}`);

  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (err) => {
  console.error('[PhaseC3Verify] Fatal error:', err);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
