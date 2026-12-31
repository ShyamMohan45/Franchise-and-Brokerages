/**
 * Phase B Comprehensive Live Runtime Verification Suite (Isolated Test DB Only)
 * Exercises live Express HTTP endpoints, Zod validation, RBAC privacy, MongoDB partial unique
 * index concurrency, payment verification, refunds/reversals, Admin/Broker/Analytics/CSV sync,
 * and historical dry-run reconciliation against a freshly spawned local mongod instance.
 */
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { PlatformSettings } from '../models/PlatformSettings';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { AuditLog } from '../models/AuditLog';
import { DealRoom } from '../models/DealRoom';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { syncDealRoomAndCrmClosure } from '../utils/dealCompliance';
import { PaymentService } from '../services/paymentService';
import { hashPassword } from '../utils/password';
import { runFinancialReconciliationReport } from './reconcileFinancials';

interface CheckResult {
  id: number;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

async function reqJson(
  _baseUrl: string,
  method: string,
  path: string,
  token?: string,
  body?: any
): Promise<{ status: number; data: any; rawText: string }> {
  const m = method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
  let agent = request(app)[m](`/api/v1${path}`);
  if (token) agent = agent.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) {
    agent = agent.set('Content-Type', 'application/json').send(body);
  }
  const res = await agent;
  const rawText = res.text || JSON.stringify(res.body || '');
  return {
    status: res.status,
    data: res.body && Object.keys(res.body).length > 0 ? res.body : rawText,
    rawText,
  };
}

async function main() {
  const mongoUri = process.argv[2] || 'mongodb://127.0.0.1:27098/franchisebridge_phase_b_test';
  console.log(`[PhaseBVerify] Connecting to ${mongoUri}...`);
  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });
  console.log('[PhaseBVerify] Connected to MongoDB, resetting test database...');
  await mongoose.connection.dropDatabase();

  // Ensure MongoDB indexes (especially partial unique index uniq_active_commission_per_deal) are built
  await Promise.all([
    CommissionAgreement.syncIndexes(),
    CommissionPayment.syncIndexes(),
    BrokerageDeal.syncIndexes(),
  ]);
  console.log('[PhaseBVerify] Indexes synced.');

  const baseUrl = '/api/v1';

  const results: CheckResult[] = [];
  const record = (id: number, name: string, passed: boolean, detail: string) => {
    results.push({ id, name, status: passed ? 'PASS' : 'FAIL', detail });
  };

  try {
    // Seed PlatformSettings with 5% default commission
    await PlatformSettings.create({
      defaultCommissionRate: 0.05,
      defaultGstRate: 0.18,
    });

    // Provision users
    console.log('[PhaseBVerify] Provisioning test accounts...');
    const password = 'TestUser@2026!';
    const hashed = await hashPassword(password);
    const regBrand = await reqJson(baseUrl, 'POST', '/auth/register', undefined, {
      fullName: 'Brand Owner A',
      email: 'branda@test.local',
      password,
      phone: '9876543210',
      role: 'business_owner',
    });
    const regBrand2 = await reqJson(baseUrl, 'POST', '/auth/register', undefined, {
      fullName: 'Brand Owner B',
      email: 'brandb@test.local',
      password,
      phone: '9876543211',
      role: 'business_owner',
    });
    const regInv = await reqJson(baseUrl, 'POST', '/auth/register', undefined, {
      fullName: 'Investor Test',
      email: 'investor@test.local',
      password,
      phone: '9876543212',
      role: 'investor',
    });

    // Admin, Broker 1, Broker 2 provisioned directly in test DB with hashed password
    const adminUser = await User.create({
      fullName: 'Financial Admin',
      email: 'admin@test.local',
      passwordHash: hashed,
      role: 'admin',
      status: 'active',
      emailVerified: true,
    });
    const brokerUser = await User.create({
      fullName: 'Broker One',
      email: 'broker1@test.local',
      passwordHash: hashed,
      role: 'broker',
      status: 'active',
      emailVerified: true,
    });
    const broker2User = await User.create({
      fullName: 'Broker Two',
      email: 'broker2@test.local',
      passwordHash: hashed,
      role: 'broker',
      status: 'active',
      emailVerified: true,
    });

    await User.updateMany({}, { $set: { emailVerified: true, status: 'active' } });

    const loginAdmin = await reqJson(baseUrl, 'POST', '/auth/login', undefined, {
      email: 'admin@test.local',
      password,
    });
    const loginBroker = await reqJson(baseUrl, 'POST', '/auth/login', undefined, {
      email: 'broker1@test.local',
      password,
    });
    const loginBroker2 = await reqJson(baseUrl, 'POST', '/auth/login', undefined, {
      email: 'broker2@test.local',
      password,
    });
    const loginBrandA = await reqJson(baseUrl, 'POST', '/auth/login', undefined, {
      email: 'branda@test.local',
      password,
    });
    const loginBrandB = await reqJson(baseUrl, 'POST', '/auth/login', undefined, {
      email: 'brandb@test.local',
      password,
    });
    const loginInvestor = await reqJson(baseUrl, 'POST', '/auth/login', undefined, {
      email: 'investor@test.local',
      password,
    });

    const extractTok = (r: any) => r.data?.data?.token || r.data?.data?.accessToken;
    const adminToken = extractTok(loginAdmin);
    const brokerToken = extractTok(loginBroker);
    const broker2Token = extractTok(loginBroker2);
    const brandAToken = extractTok(loginBrandA);
    const brandBToken = extractTok(loginBrandB);
    const investorToken = extractTok(loginInvestor);

    if (!adminToken || !brokerToken || !brandAToken || !investorToken) {
      throw new Error(
        `Login token extraction failed: admin=${Boolean(adminToken)} broker=${Boolean(brokerToken)} brandA=${Boolean(brandAToken)} inv=${Boolean(investorToken)}`
      );
    }
    console.log('[PhaseBVerify] Tokens ready, executing Tests 1-28...');

    const brandAId = regBrand.data?.data?.user?.id;
    const investorId = regInv.data?.data?.user?.id;

    // Seed Listing & Deals
    const bp = await BusinessProfile.create({
      user: brandAId,
      businessName: 'Royal Brew Foods Pvt Ltd',
      brandName: 'Royal Brew Cafe',
      slug: 'royal-brew-foods-test',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      founderName: 'Aarav Mehta',
      contactEmail: 'branda@test.local',
      contactPhone: '9876543210',
      establishedYear: 2019,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'Specialty coffee chain seeking multi-city franchise partners.',
      businessModel: 'FOFO',
      expansionGoals: 'Expand 25 stores across Tier-1 Indian metros.',
      estimatedInvestmentMin: 2500000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'APPROVED',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      ownerUser: brandAId,
      brandName: 'Royal Brew Cafe',
      slug: 'royal-brew-cafe-test',
      tagline: 'Artisanal Coffee Franchise Network',
      industry: 'Food & Beverage',
      summary: 'Test cafe franchise opportunity',
      brandStory: 'Built in Mumbai with standardized supply chain and training.',
      initialFranchiseFee: 500000,
      royaltyPercentage: 6,
      totalInvestmentMin: 2500000,
      totalInvestmentMax: 3500000,
      commercialSpaceMinSqFt: 400,
      commercialSpaceMaxSqFt: 1200,
      idealFranchiseeProfile: 'Experienced retail operator or investor',
      status: 'PUBLISHED',
    });

    const dealFixed = await BrokerageDeal.create({
      dealTitle: 'Fixed Fee Outlet Deal',
      franchiseListing: listing._id,
      businessOwner: brandAId,
      investor: investorId,
      stage: 'AGREEMENT',
      dealValue: 2000000,
      franchiseFee: 400000,
      commissionType: 'fixed',
      commissionRate: 0,
      expectedCommission: 100000,
      assignedBroker: brokerUser._id,
    });

    const dealPct = await BrokerageDeal.create({
      dealTitle: 'Mumbai Flagship Deal (30L @ 5%)',
      franchiseListing: listing._id,
      businessOwner: brandAId,
      investor: investorId,
      stage: 'AGREEMENT',
      dealValue: 3000000,
      franchiseFee: 500000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 150000,
      assignedBroker: brokerUser._id,
    });

    const dealRounding = await BrokerageDeal.create({
      dealTitle: 'Rounding Deal',
      franchiseListing: listing._id,
      businessOwner: brandAId,
      investor: investorId,
      stage: 'NEGOTIATION',
      dealValue: 100001,
      franchiseFee: 50000,
      commissionType: 'percentage',
      commissionRate: 0.0333,
      expectedCommission: 3330,
      assignedBroker: brokerUser._id,
    });

    const dealClosureNoPay = await BrokerageDeal.create({
      dealTitle: 'Closure Without Payment Deal',
      franchiseListing: listing._id,
      businessOwner: brandAId,
      investor: investorId,
      stage: 'AGREEMENT',
      dealValue: 4000000,
      franchiseFee: 500000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 200000,
      assignedBroker: brokerUser._id,
    });

    // Test 1: Fixed commission agreement creation
    const resT1 = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealFixed._id.toString(),
      commissionType: 'fixed',
      fixedAmount: 100000,
      payer: 'brand',
      calculationBasis: 'fixed',
      submitForApproval: false,
    });
    const fixedAg = resT1.data?.data;
    record(
      1,
      'Fixed commission agreement creation',
      resT1.status === 201 &&
        fixedAg?.expectedCommission === 100000 &&
        fixedAg?.earnedCommission === 0 &&
        fixedAg?.status === 'DRAFT',
      `status=${resT1.status}, expected=${fixedAg?.expectedCommission}, statusField=${fixedAg?.status}`
    );

    // Test 2 & 6: Percentage commission agreement creation (₹30,00,000 @ 5% = ₹1,50,000)
    const resT2 = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealPct._id.toString(),
      commissionType: 'percentage',
      commissionRate: 5,
      payer: 'brand',
      calculationBasis: 'deal_value',
      submitForApproval: false,
    });
    const pctAg = resT2.data?.data;
    record(
      2,
      'Percentage commission agreement creation',
      resT2.status === 201 &&
        pctAg?.expectedCommission === 150000 &&
        pctAg?.expectedCommissionPaise === 15000000 &&
        pctAg?.earnedCommission === 0,
      `status=${resT2.status}, expected=${pctAg?.expectedCommission}, paise=${pctAg?.expectedCommissionPaise}`
    );
    record(
      6,
      'Correct percentage calculation (30L @ 5% = 1.5L)',
      pctAg?.expectedCommission === 150000 && pctAg?.pendingCommission === 150000,
      `expected=${pctAg?.expectedCommission}, earned=${pctAg?.earnedCommission}, received=${pctAg?.receivedRevenue}`
    );

    // Test 3: Commission approval workflow (Broker submit -> Admin approve -> ACTIVE)
    const brokerSelfApprove = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${pctAg._id}/status`,
      brokerToken,
      { status: 'APPROVED' }
    );
    const brokerSubmit = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${pctAg._id}/status`,
      brokerToken,
      { status: 'PENDING_APPROVAL', notes: 'Ready for admin signoff' }
    );
    const adminApprove = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${pctAg._id}/status`,
      adminToken,
      { status: 'APPROVED', notes: 'Approved by finance' }
    );
    const adminActivate = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${pctAg._id}/status`,
      adminToken,
      { status: 'ACTIVE', notes: 'Commission eligibility activated' }
    );
    record(
      3,
      'Commission approval workflow (Broker blocked self-approve; Submit -> Approve -> Active)',
      brokerSelfApprove.status === 403 &&
        brokerSubmit.status === 200 &&
        adminApprove.status === 200 &&
        adminActivate.status === 200 &&
        adminActivate.data?.data?.earnedCommission === 150000 &&
        adminActivate.data?.data?.receivedRevenue === 0,
      `brokerSelfApprove=${brokerSelfApprove.status}, submit=${brokerSubmit.status}, approve=${adminApprove.status}, activeEarned=${adminActivate.data?.data?.earnedCommission}, recv=${adminActivate.data?.data?.receivedRevenue}`
    );

    // Test 4: Duplicate agreement prevention
    const resDup = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealPct._id.toString(),
      commissionType: 'percentage',
      commissionRate: 5,
    });
    record(
      4,
      'Duplicate agreement prevention',
      resDup.status === 409,
      `status=${resDup.status}, msg=${resDup.data?.message}`
    );

    // Test 5: Concurrent duplicate agreement prevention (MongoDB partial unique index)
    const dealConc = await BrokerageDeal.create({
      dealTitle: 'Concurrency Test Deal',
      franchiseListing: listing._id,
      businessOwner: brandAId,
      investor: investorId,
      stage: 'NEGOTIATION',
      dealValue: 1000000,
      franchiseFee: 200000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 50000,
      assignedBroker: brokerUser._id,
    });
    const [conc1, conc2] = await Promise.all([
      reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
        dealId: dealConc._id.toString(),
        commissionType: 'percentage',
        commissionRate: 5,
      }),
      reqJson(baseUrl, 'POST', '/commissions/agreements', adminToken, {
        dealId: dealConc._id.toString(),
        commissionType: 'percentage',
        commissionRate: 5,
      }),
    ]);
    const concStatuses = [conc1.status, conc2.status].sort();
    record(
      5,
      'Concurrent duplicate agreement prevention',
      concStatuses[0] === 201 && concStatuses[1] === 409,
      `statuses=${concStatuses.join(',')}`
    );

    // Test 7: Monetary rounding
    const resRound = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealRounding._id.toString(),
      commissionType: 'percentage',
      commissionRate: 3.33,
      calculationBasis: 'deal_value',
    });
    record(
      7,
      'Monetary rounding (HALF_UP integer paise)',
      resRound.status === 201 &&
        resRound.data?.data?.expectedCommissionPaise === 333003 &&
        resRound.data?.data?.expectedCommission === 3330.03,
      `expected=${resRound.data?.data?.expectedCommission}, paise=${resRound.data?.data?.expectedCommissionPaise}`
    );

    // Test 8: Zero-value validation
    const resZeroRate = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealRounding._id.toString(),
      commissionType: 'percentage',
      commissionRate: 0,
    });
    const resZeroFixed = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealRounding._id.toString(),
      commissionType: 'fixed',
      fixedAmount: 0,
    });
    record(
      8,
      'Zero-value validation',
      [400, 422].includes(resZeroRate.status) && [400, 422].includes(resZeroFixed.status),
      `zeroRate=${resZeroRate.status}, zeroFixed=${resZeroFixed.status}`
    );

    // Test 9: Negative payment rejection
    const resNegPay = await reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
      agreementId: pctAg._id,
      paymentReference: 'UTR-NEG-001',
      amount: -5000,
      paymentMethod: 'NEFT',
      payerName: 'Brand Owner A',
    });
    record(
      9,
      'Negative payment rejection',
      [400, 422].includes(resNegPay.status),
      `status=${resNegPay.status}`
    );

    // Test 10 & 20: Partial payment (₹50,000) submitted -> SUBMITTED_FOR_VERIFICATION -> Admin Verify
    const resPartSubmit = await reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
      agreementId: pctAg._id,
      paymentReference: 'UTR-TEST-PART-01',
      amount: 50000,
      paymentMethod: 'RTGS',
      payerName: 'Brand Owner A',
    });
    const payPartId = resPartSubmit.data?.data?._id;
    const brokerTryVerify = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/payments/${payPartId}/verify`,
      brokerToken,
      { action: 'VERIFY' }
    );
    const agBeforeVerify = await reqJson(
      baseUrl,
      'GET',
      `/commissions/agreements/${pctAg._id}`,
      brokerToken
    );
    const adminVerifyPart = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/payments/${payPartId}/verify`,
      adminToken,
      { action: 'VERIFY', notes: 'HDFC statement confirmed' }
    );
    const agAfterPart = await reqJson(
      baseUrl,
      'GET',
      `/commissions/agreements/${pctAg._id}`,
      brokerToken
    );
    record(
      20,
      'Manual payment verification (starts SUBMITTED_FOR_VERIFICATION; Broker blocked verify)',
      resPartSubmit.status === 201 &&
        resPartSubmit.data?.data?.status === 'SUBMITTED_FOR_VERIFICATION' &&
        brokerTryVerify.status === 403 &&
        agBeforeVerify.data?.data?.receivedRevenue === 0 &&
        adminVerifyPart.status === 200,
      `submitStatus=${resPartSubmit.data?.data?.status}, beforeVerifyRecv=${agBeforeVerify.data?.data?.receivedRevenue}, brokerVerify=${brokerTryVerify.status}, adminVerify=${adminVerifyPart.status}`
    );
    record(
      10,
      'Partial payment (₹50,000 verified -> Received ₹50,000, Outstanding ₹1,00,000, Earned ₹1,50,000)',
      agAfterPart.data?.data?.receivedRevenue === 50000 &&
        agAfterPart.data?.data?.pendingCommission === 100000 &&
        agAfterPart.data?.data?.earnedCommission === 150000,
      `earned=${agAfterPart.data?.data?.earnedCommission}, recv=${agAfterPart.data?.data?.receivedRevenue}, pending=${agAfterPart.data?.data?.pendingCommission}`
    );

    // Test 12: Duplicate payment prevention
    const resDupPay = await reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
      agreementId: pctAg._id,
      paymentReference: 'UTR-TEST-PART-01',
      amount: 10000,
      paymentMethod: 'NEFT',
      payerName: 'Brand Owner A',
    });
    record(
      12,
      'Duplicate payment prevention (unique paymentReference)',
      resDupPay.status === 409,
      `status=${resDupPay.status}`
    );

    // Test 14: Overpayment handling (attempt ₹1,10,000 when only ₹1,00,000 pending)
    const resOverpay = await reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
      agreementId: pctAg._id,
      paymentReference: 'UTR-OVERPAY-01',
      amount: 110000,
      paymentMethod: 'RTGS',
      payerName: 'Brand Owner A',
    });
    record(
      14,
      'Overpayment rejection',
      resOverpay.status === 400,
      `status=${resOverpay.status}, msg=${resOverpay.data?.message}`
    );

    // Test 13: Concurrent payment submissions (two parallel ₹60,000 when ₹1,00,000 left -> 1 succeeds, 1 rejected)
    const [pConc1, pConc2] = await Promise.all([
      reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
        agreementId: pctAg._id,
        paymentReference: 'UTR-CONC-A',
        amount: 60000,
        paymentMethod: 'IMPS',
        payerName: 'Brand Owner A',
      }),
      reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
        agreementId: pctAg._id,
        paymentReference: 'UTR-CONC-B',
        amount: 60000,
        paymentMethod: 'IMPS',
        payerName: 'Brand Owner A',
      }),
    ]);
    const pConcSorted = [pConc1.status, pConc2.status].sort();
    // Cleanly reject the single surviving concurrent ₹60,000 submission so we can run exact ₹1,00,000 Full Payment acceptance test
    const survivingConcId = pConc1.status === 201 ? pConc1.data?.data?._id : pConc2.data?.data?._id;
    if (survivingConcId) {
      await reqJson(baseUrl, 'PATCH', `/commissions/payments/${survivingConcId}/verify`, adminToken, {
        action: 'REJECT',
        rejectionReason: 'Replaced by ₹1,00,000 RTGS final settlement',
      });
    }
    record(
      13,
      'Concurrent payment submissions (overpayment race blocked cleanly)',
      pConcSorted[0] === 201 && pConcSorted[1] === 400,
      `statuses=${pConcSorted.join(',')}`
    );

    // Test 11, 15, 19: Second verified payment (₹1,00,000) -> Received ₹1,50,000, Outstanding ₹0, Earned stays ₹1,50,000 (NO double counting!)
    const resFullSubmit = await reqJson(baseUrl, 'POST', '/commissions/payments', brokerToken, {
      agreementId: pctAg._id,
      paymentReference: 'UTR-TEST-FULL-02',
      amount: 100000,
      paymentMethod: 'RTGS',
      payerName: 'Brand Owner A',
    });
    const payFullId = resFullSubmit.data?.data?._id;
    await reqJson(baseUrl, 'PATCH', `/commissions/payments/${payFullId}/verify`, adminToken, {
      action: 'VERIFY',
    });
    const agAfterFull = await reqJson(
      baseUrl,
      'GET',
      `/commissions/agreements/${pctAg._id}`,
      adminToken
    );
    const dealAfterFull = await BrokerageDeal.findById(dealPct._id).lean();
    record(
      11,
      'Full payment acceptance test (₹50k + ₹1L = ₹1.5L received, ₹0 outstanding, COMPLETED)',
      agAfterFull.data?.data?.receivedRevenue === 150000 &&
        agAfterFull.data?.data?.pendingCommission === 0 &&
        agAfterFull.data?.data?.status === 'COMPLETED',
      `recv=${agAfterFull.data?.data?.receivedRevenue}, pending=${agAfterFull.data?.data?.pendingCommission}, status=${agAfterFull.data?.data?.status}`
    );
    record(
      19,
      'Commission double-counting prevention (Earned stays ₹1,50,000, never ₹3,00,000)',
      agAfterFull.data?.data?.earnedCommission === 150000 &&
        dealAfterFull?.actualCommissionEarned === 150000 &&
        dealAfterFull?.paymentStatus === 'paid',
      `agEarned=${agAfterFull.data?.data?.earnedCommission}, dealEarned=${dealAfterFull?.actualCommissionEarned}, payStatus=${dealAfterFull?.paymentStatus}`
    );

    // Test 15 & 16: Refund handling (Partial refund ₹25,000 -> Received ₹1,25,000, Outstanding ₹25,000, re-opened to ACTIVE)
    const resRefund = await reqJson(
      baseUrl,
      'POST',
      `/commissions/payments/${payFullId}/refund`,
      adminToken,
      { amount: 25000, type: 'refund', reason: 'Partial credit adjustment' }
    );
    const agAfterRefund = resRefund.data?.data?.ledger;
    record(
      16,
      'Refund handling (partial refund reduces net received, restores balance, re-opens ACTIVE)',
      resRefund.status === 200 &&
        agAfterRefund?.receivedRevenue === 125000 &&
        agAfterRefund?.refundedAmount === 25000 &&
        agAfterRefund?.outstandingBalance === 25000 &&
        agAfterRefund?.status === 'ACTIVE' &&
        agAfterRefund?.earnedCommission === 150000,
      `recv=${agAfterRefund?.receivedRevenue}, refunded=${agAfterRefund?.refundedAmount}, out=${agAfterRefund?.outstandingBalance}, status=${agAfterRefund?.status}`
    );

    // Test 17: Payment reversal handling (reverse full ₹50,000 first payment -> net received becomes ₹75,000, outstanding ₹75,000)
    const resReversal = await reqJson(
      baseUrl,
      'POST',
      `/commissions/payments/${payPartId}/refund`,
      adminToken,
      { type: 'reversal', reason: 'NEFT return / bank reversal' }
    );
    const agAfterRev = resReversal.data?.data?.ledger;
    record(
      15,
      'Outstanding balance calculation after refunds & reversals (150k - (150k - 75k) = 75k)',
      agAfterRev?.receivedRevenue === 75000 && agAfterRev?.outstandingBalance === 75000,
      `recv=${agAfterRev?.receivedRevenue}, outstanding=${agAfterRev?.outstandingBalance}`
    );
    record(
      17,
      'Payment reversal handling (REVERSED status & ledger recalculation)',
      resReversal.status === 200 &&
        resReversal.data?.data?.payment?.status === 'REVERSED' &&
        agAfterRev?.refundedAmount === 75000 &&
        agAfterRev?.earnedCommission === 150000,
      `payStatus=${resReversal.data?.data?.payment?.status}, refunded=${agAfterRev?.refundedAmount}, recv=${agAfterRev?.receivedRevenue}, earned=${agAfterRev?.earnedCommission}`
    );

    // Test 18: Deal closure without payment
    const resClosureAg = await reqJson(baseUrl, 'POST', '/commissions/agreements', brokerToken, {
      dealId: dealClosureNoPay._id.toString(),
      commissionType: 'percentage',
      commissionRate: 5,
      submitForApproval: true,
    });
    const closureAgId = resClosureAg.data?.data?._id;
    await reqJson(baseUrl, 'PATCH', `/commissions/agreements/${closureAgId}/status`, adminToken, {
      status: 'APPROVED',
    });
    const dr = await DealRoom.create({
      roomName: 'Closure Test Room',
      targetTerritory: 'Mumbai',
      deal: dealClosureNoPay._id,
      franchiseListing: listing._id,
      investor: investorId,
      franchisor: brandAId,
      broker: brokerUser._id,
      assignedBroker: brokerUser._id,
      stage: 'out_for_signature',
      signatureRequest: { agreementVersion: 1, participants: [] },
    });
    await DueDiligenceChecklist.create({
      dealRoom: dr._id,
      deal: dealClosureNoPay._id,
      franchiseListing: listing._id,
      investor: investorId,
      items: [],
    });
    await syncDealRoomAndCrmClosure({
      room: dr,
      dealId: dealClosureNoPay._id,
      actorId: adminUser._id,
      actorRole: 'admin',
      actorEmail: 'admin@test.local',
      source: 'crm_stage_update',
    });
    const closedDealDoc = await BrokerageDeal.findById(dealClosureNoPay._id).lean();
    const closedAgDoc = await CommissionAgreement.findById(closureAgId).lean();
    record(
      18,
      'Deal closure without payment (CLOSED_WON earns commission, Received=0, paymentStatus=pending)',
      closedDealDoc?.stage === 'CLOSED_WON' &&
        closedDealDoc?.actualCommissionEarned === 200000 &&
        closedDealDoc?.paymentStatus === 'pending' &&
        closedAgDoc?.status === 'ACTIVE' &&
        closedAgDoc?.earnedCommission === 200000 &&
        closedAgDoc?.receivedRevenue === 0,
      `stage=${closedDealDoc?.stage}, earned=${closedAgDoc?.earnedCommission}, recv=${closedAgDoc?.receivedRevenue}, payStatus=${closedDealDoc?.paymentStatus}`
    );

    // Test 21 & 22: Admin, Broker CRM, Analytics, and CSV Synchronization
    const [adminDash, crmMetrics, analyticsDash, dealsCsv, commCsv] = await Promise.all([
      reqJson(baseUrl, 'GET', '/admin/dashboard', adminToken),
      reqJson(baseUrl, 'GET', '/crm/metrics', adminToken),
      reqJson(baseUrl, 'GET', '/analytics/dashboard', adminToken),
      reqJson(baseUrl, 'GET', '/analytics/reports/deals/csv', adminToken),
      reqJson(baseUrl, 'GET', '/analytics/reports/commissions/csv', adminToken),
    ]);
    const adm = adminDash.data?.data?.crmPipeline;
    const crm = crmMetrics.data?.data;
    const ana = analyticsDash.data?.data?.summary;

    const metricsMatch =
      adm?.expectedCommission === crm?.expectedCommission &&
      crm?.expectedCommission === ana?.expectedCommission &&
      adm?.earnedCommission === crm?.totalCommissionEarned &&
      crm?.totalCommissionEarned === ana?.earnedCommission &&
      adm?.receivedCommission === crm?.receivedCommission &&
      crm?.receivedCommission === ana?.receivedRevenue &&
      adm?.outstandingCommission === crm?.outstandingCommission &&
      adm?.refundedAmount === crm?.refundedAmount;

    record(
      21,
      'Admin dashboard accuracy & consistency with CRM & Analytics',
      adminDash.status === 200 &&
        metricsMatch &&
        adm?.earnedCommission === 350000 && // 150k + 200k
        adm?.receivedCommission === 75000 &&
        adm?.refundedAmount === 75000,
      `expected=${adm?.expectedCommission}, earned=${adm?.earnedCommission}, recv=${adm?.receivedCommission}, refund=${adm?.refundedAmount}, match=${metricsMatch}`
    );
    record(
      22,
      'Broker CRM & Analytics & CSV synchronization',
      crmMetrics.status === 200 &&
        analyticsDash.status === 200 &&
        dealsCsv.status === 200 &&
        commCsv.status === 200 &&
        String(dealsCsv.rawText).includes('Earned Commission (INR)') &&
        String(commCsv.rawText).includes('Refunded Amount (INR)'),
      `crmEarned=${crm?.totalCommissionEarned}, anaEarned=${ana?.earnedCommission}, csvOk=${dealsCsv.status === 200 && commCsv.status === 200}`
    );

    // Test 23-25: Financial RBAC (Investor blocked, Brand read-only own, Broker assigned-only, AuditLogs)
    const invConfig = await reqJson(baseUrl, 'GET', '/commissions/config', investorToken);
    const invAg = await reqJson(baseUrl, 'GET', '/commissions/agreements', investorToken);
    const brandList = await reqJson(baseUrl, 'GET', '/commissions/agreements', brandAToken);
    const brandBViewA = await reqJson(
      baseUrl,
      'GET',
      `/commissions/agreements/${pctAg._id}`,
      brandBToken
    );
    const brandCreate = await reqJson(baseUrl, 'POST', '/commissions/agreements', brandAToken, {
      dealId: dealFixed._id.toString(),
      commissionType: 'fixed',
      fixedAmount: 1000,
    });
    const broker2ViewB1 = await reqJson(
      baseUrl,
      'GET',
      `/commissions/agreements/${pctAg._id}`,
      broker2Token
    );
    const cfgRes = await reqJson(baseUrl, 'GET', '/commissions/config', brokerToken);
    const stmtRes = await reqJson(
      baseUrl,
      'GET',
      `/commissions/agreements/${pctAg._id}/statement`,
      brandAToken
    );
    const auditCount = await AuditLog.countDocuments({
      entityId: { $in: [pctAg._id, payPartId, payFullId] },
    });

    record(
      23,
      'Configurable commission rate endpoint & statement access',
      cfgRes.status === 200 &&
        cfgRes.data?.data?.defaultCommissionRatePercent === 5 &&
        stmtRes.status === 200 &&
        stmtRes.data?.data?.financialSummary?.refundedAmount === 75000,
      `cfgRate=${cfgRes.data?.data?.defaultCommissionRatePercent}, stmtRefund=${stmtRes.data?.data?.financialSummary?.refundedAmount}`
    );
    record(
      24,
      'Financial RBAC privacy (Investor 403, Brand own read-only 200/403, Broker isolated 403)',
      invConfig.status === 403 &&
        invAg.status === 403 &&
        brandList.status === 200 &&
        brandList.data?.count > 0 &&
        brandBViewA.status === 403 &&
        brandCreate.status === 403 &&
        broker2ViewB1.status === 403,
      `inv=${invAg.status}, brandOwn=${brandList.status}, crossBrand=${brandBViewA.status}, brandMut=${brandCreate.status}, otherBroker=${broker2ViewB1.status}`
    );
    record(
      25,
      'Immutable financial AuditLog trail recorded',
      auditCount >= 6,
      `auditEntries=${auditCount}`
    );

    // Test 26: Cancel uncollected agreement & preserve history + allow new agreement on deal
    const cancelUncollected = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${fixedAg._id}/status`,
      adminToken,
      { status: 'CANCELLED', notes: 'Superseded by revised mandate' }
    );
    const cancelWithRev = await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${pctAg._id}/status`,
      adminToken,
      { status: 'CANCELLED' }
    );
    const recreateAfterCancel = await reqJson(
      baseUrl,
      'POST',
      '/commissions/agreements',
      brokerToken,
      {
        dealId: dealFixed._id.toString(),
        commissionType: 'fixed',
        fixedAmount: 120000,
      }
    );
    record(
      26,
      'Agreement cancellation preserves history & blocks cancellation when verified revenue exists',
      cancelUncollected.status === 200 &&
        cancelWithRev.status === 400 &&
        recreateAfterCancel.status === 201,
      `cancelEmpty=${cancelUncollected.status}, cancelPaid=${cancelWithRev.status}, recreate=${recreateAfterCancel.status}`
    );

    // Test 27: Historical dry-run reconciliation script detects planted anomalies without modifying DB
    const anomalyDeal = await BrokerageDeal.create({
      dealTitle: 'Planted Double-Counted Anomaly Deal',
      franchiseListing: listing._id,
      businessOwner: brandAId,
      investor: investorId,
      stage: 'deal_closed',
      dealValue: 1000000,
      franchiseFee: 100000,
      commissionType: 'percentage',
      commissionRate: 5, // unit mismatch (>= 1)
      expectedCommission: 50000,
      actualCommissionEarned: 150000, // planted double count
      paymentStatus: 'paid', // planted false paid without verified payment
      assignedBroker: brokerUser._id,
    });
    const reconReport = await runFinancialReconciliationReport();
    const anomalyAfter = await BrokerageDeal.findById(anomalyDeal._id).lean();
    const foundCats = new Set(reconReport.findings.map((f) => f.category));
    record(
      27,
      'Dry-run financial reconciliation detects anomalies without mutating DB',
      reconReport.dryRun === true &&
        foundCats.has('DOUBLE_COUNTED_COMMISSION') &&
        foundCats.has('INCORRECT_PAID_STATUS') &&
        foundCats.has('CURRENCY_UNIT_MISMATCH') &&
        foundCats.has('STAGE_INCONSISTENCY') &&
        anomalyAfter?.actualCommissionEarned === 150000 &&
        anomalyAfter?.paymentStatus === 'paid',
      `findings=${reconReport.counts.totalFindings}, categories=${Array.from(foundCats).join(',')}`
    );

    // Test 28: Live Phase A Regression Check (Public admin/broker registration blocked)
    const regAdminAttempt = await reqJson(baseUrl, 'POST', '/auth/register', undefined, {
      fullName: 'Hacker Admin',
      email: 'hackadmin@test.local',
      password,
      role: 'admin',
    });
    const regBrokerAttempt = await reqJson(baseUrl, 'POST', '/auth/register', undefined, {
      fullName: 'Hacker Broker',
      email: 'hackbroker@test.local',
      password,
      role: 'broker',
    });
    record(
      28,
      'Phase A Regression: Public admin & broker registration rejected',
      regAdminAttempt.status >= 400 && regBrokerAttempt.status >= 400,
      `adminReg=${regAdminAttempt.status}, brokerReg=${regBrokerAttempt.status}`
    );

    // Test 29: Razorpay gateway commission payment & refund ledger synchronization
    const gwTx = await PaymentTransaction.create({
      transactionReference: 'TXN-COMM-GW-01',
      idempotencyKey: 'idem-comm-gw-01',
      user: brandAId,
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: recreateAfterCancel.data?.data?._id,
      amount: 120000,
      amountPaise: 12000000,
      baseAmount: 120000,
      gstRate: 0.18,
      gstAmount: 0,
      currency: 'INR',
      status: 'created',
      gatewayMode: 'sandbox',
      gatewayOrderId: 'order_comm_gw_01',
    });
    await reqJson(
      baseUrl,
      'PATCH',
      `/commissions/agreements/${recreateAfterCancel.data?.data?._id}/status`,
      adminToken,
      { status: 'ACTIVE' }
    );
    await PaymentService.captureAndFulfill({
      transactionId: gwTx._id,
      gatewayPaymentId: 'pay_comm_gw_01',
      gatewaySignature: 'sandbox_verified',
    });
    const agAfterGwPay = await CommissionAgreement.findById(recreateAfterCancel.data?.data?._id).lean();
    await PaymentService.processRefund(
      gwTx._id,
      'Sandbox gateway partial refund check',
      adminUser._id,
      20000
    );
    const agAfterGwRefund = await CommissionAgreement.findById(recreateAfterCancel.data?.data?._id).lean();
    record(
      29,
      'Razorpay gateway capture & refund ledger sync (no double counting)',
      agAfterGwPay?.receivedRevenue === 120000 &&
        agAfterGwPay?.earnedCommission === 120000 &&
        agAfterGwPay?.status === 'COMPLETED' &&
        agAfterGwRefund?.receivedRevenue === 100000 &&
        agAfterGwRefund?.refundedAmount === 20000 &&
        agAfterGwRefund?.pendingCommission === 20000 &&
        agAfterGwRefund?.earnedCommission === 120000 &&
        agAfterGwRefund?.status === 'ACTIVE',
      `paidRecv=${agAfterGwPay?.receivedRevenue}, postRefundRecv=${agAfterGwRefund?.receivedRevenue}, earned=${agAfterGwRefund?.earnedCommission}, status=${agAfterGwRefund?.status}`
    );
  } finally {
    try {
      await mongoose.connection.dropDatabase();
    } catch {}
    try {
      await mongoose.disconnect();
    } catch {}
  }

  console.log('\n=== PHASE B LIVE RUNTIME VERIFICATION RESULTS ===');
  let passed = 0;
  let failed = 0;
  for (const r of results.sort((a, b) => a.id - b.id)) {
    if (r.status === 'PASS') passed++;
    else failed++;
    console.log(`[${r.status}] Test ${r.id}: ${r.name} -> ${r.detail}`);
  }
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed (total ${results.length})`);

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal error running Phase B verification:', err);
  process.exit(1);
});
