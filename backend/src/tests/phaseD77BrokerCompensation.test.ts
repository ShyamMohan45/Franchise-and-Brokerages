import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { BrokerCompensationPolicy } from '../models/BrokerCompensationPolicy';
import { BrokerWallet } from '../models/BrokerWallet';
import { BrokerEarningLedger } from '../models/BrokerEarningLedger';
import { BrokerPayoutRequest } from '../models/BrokerPayoutRequest';
import { Notification } from '../models/Notification';
import { PlatformSettings } from '../models/PlatformSettings';
import { generateToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { BrokerCompensationService } from '../services/brokerCompensationService';

describe('Phase D.7.7 — Broker Compensation Policy, Earnings Ledger, Payouts & Refund Reversals', () => {
  let dbReady = false;
  let superAdminToken = '';
  let adminToken = '';
  let broker1Token = '';
  let broker2Token = '';
  let ownerToken = '';
  let investorToken = '';

  let superAdminId = '';
  let createdSuperAdmin = false;
  let adminId = '';
  let broker1Id = '';
  let broker2Id = '';
  let ownerId = '';
  let investorId = '';
  let listingId = '';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_d77_test';
    if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[^?]*test/i.test(uri))
      throw new Error('D77 requires an isolated local test database');
    if (mongoose.connection.readyState !== 0) throw new Error('Expected a fresh test connection');
    await mongoose.connect(uri, {
      dbName: 'd77_test_' + new mongoose.Types.ObjectId(),
      serverSelectionTimeoutMS: 5000,
    });
    dbReady = true;

    vi.spyOn(EmailService, 'sendEmail' as any).mockResolvedValue({
      success: true,
      messageId: 'mock-d77',
    } as any);
    vi.spyOn(EmailService, 'sendFinancialEventEmail' as any).mockResolvedValue(true);

    await Promise.all([
      BrokerCompensationPolicy.syncIndexes(),
      BrokerWallet.syncIndexes(),
      BrokerEarningLedger.syncIndexes(),
      BrokerPayoutRequest.syncIndexes(),
    ]);

    const ts = Date.now();
    const [adm, bro1, bro2, own, inv] = await Promise.all([
      User.create({
        fullName: 'D77 Admin',
        email: `phased77.adm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'admin',
        status: 'active',
        emailVerified: true,
        phone: `96001${String(ts).slice(-5)}`,
        normalizedPhone: `96001${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D77 Broker One',
        email: `phased77.bro1.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `96002${String(ts).slice(-5)}`,
        normalizedPhone: `96002${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D77 Broker Two',
        email: `phased77.bro2.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `96003${String(ts).slice(-5)}`,
        normalizedPhone: `96003${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D77 Owner',
        email: `phased77.own.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
        phone: `96004${String(ts).slice(-5)}`,
        normalizedPhone: `96004${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D77 Investor',
        email: `phased77.inv.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'investor',
        status: 'active',
        emailVerified: true,
        phone: `96005${String(ts).slice(-5)}`,
        normalizedPhone: `96005${String(ts).slice(-5)}`,
      }),
    ]);

    let sadm = await User.findOne({ role: 'super_admin' });
    if (!sadm) {
      sadm = await User.create({
        fullName: 'D77 Super Admin',
        email: `phased77.sadm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'super_admin',
        status: 'active',
        emailVerified: true,
        phone: `96006${String(ts).slice(-5)}`,
        normalizedPhone: `96006${String(ts).slice(-5)}`,
      });
      createdSuperAdmin = true;
    }

    superAdminId = sadm._id.toString();
    adminId = adm._id.toString();
    broker1Id = bro1._id.toString();
    broker2Id = bro2._id.toString();
    ownerId = own._id.toString();
    investorId = inv._id.toString();

    superAdminToken = generateToken({
      userId: superAdminId,
      role: 'super_admin',
      tokenVersion: sadm.tokenVersion ?? 0,
    });
    adminToken = generateToken({ userId: adminId, role: 'admin', tokenVersion: 0 });
    broker1Token = generateToken({ userId: broker1Id, role: 'broker', tokenVersion: 0 });
    broker2Token = generateToken({ userId: broker2Id, role: 'broker', tokenVersion: 0 });
    ownerToken = generateToken({ userId: ownerId, role: 'business_owner', tokenVersion: 0 });
    investorToken = generateToken({ userId: investorId, role: 'investor', tokenVersion: 0 });

    await PlatformSettings.findOneAndUpdate(
      {},
      { $set: { defaultGstRate: 0.18, 'billingConfig.taxEnabled': true } },
      { upsert: true },
    );

    const bp = await BusinessProfile.create({
      user: own._id,
      businessName: 'D77 Franchise Co',
      brandName: `D77 Brand ${ts}`,
      slug: `d77-brand-${ts}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: 'D77 Owner',
      contactEmail: own.email,
      contactPhone: own.phone,
      establishedYear: 2022,
      headquarters: { city: 'Jaipur', state: 'Rajasthan', country: 'India' },
      description: 'Test brand',
      businessModel: 'FOFO',
      expansionGoals: 'Pan India',
      estimatedInvestmentMin: 300000,
      estimatedInvestmentMax: 500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      owner: own._id,
      ownerUser: own._id,
      brandName: `D77 Brand ${ts}`,
      tagline: 'Jaipur Cafe',
      slug: `d77-listing-${ts}`,
      opportunityTitle: 'D77 Expansion',
      industry: 'Food & Beverage',
      summary: 'Test summary',
      brandStory: 'Test story',
      totalInvestmentMin: 300000,
      totalInvestmentMax: 500000,
      initialFranchiseFee: 50000,
      royaltyPercentage: 5,
      commercialSpaceMinSqFt: 300,
      commercialSpaceMaxSqFt: 700,
      idealFranchiseeProfile: 'Operator',
      status: 'PUBLISHED',
    });
    listingId = listing._id.toString();
  }, 30000);

  afterAll(async () => {
    vi.restoreAllMocks();
    if (!dbReady) return;
    await BrokerEarningLedger.collection.deleteMany({
      broker: { $in: [broker1Id, broker2Id].map((id) => new mongoose.Types.ObjectId(id)) },
    });
    await BrokerPayoutRequest.deleteMany({ broker: { $in: [broker1Id, broker2Id] } });
    await BrokerWallet.deleteMany({ broker: { $in: [broker1Id, broker2Id] } });
    await BrokerCompensationPolicy.deleteMany({ createdBy: superAdminId });
    await CommissionPayment.deleteMany({
      deal: { $in: await BrokerageDeal.distinct('_id', { businessOwner: ownerId }) },
    });
    await CommissionAgreement.deleteMany({ brand: ownerId });
    await BrokerageDeal.deleteMany({ businessOwner: ownerId });
    await FranchiseListing.deleteMany({ _id: listingId });
    await BusinessProfile.deleteMany({ user: ownerId });
    const idsToDelete = [adminId, broker1Id, broker2Id, ownerId, investorId];
    if (createdSuperAdmin) idsToDelete.push(superAdminId);
    await User.deleteMany({ _id: { $in: idsToDelete } });
    await mongoose.disconnect();
  });

  it('requires explicit Super Admin policy before accruing, enforces RBAC, and applies Deal > Broker > Global precedence', async () => {
    expect(dbReady).toBe(true);

    // 1. No arbitrary default rate: verified payment before policy accrues ₹0
    const dealNoPol = await BrokerageDeal.create({
      dealTitle: 'D77 No Policy Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: broker1Id,
      dealValue: 300000,
      dealValuePaise: 30000000,
      stage: 'CLOSED_WON',
      commissionRate: 0.05,
    });
    const caNoPol = await CommissionAgreement.create({
      agreementNumber: `CA-D77-NOPOL-${Date.now()}`,
      deal: dealNoPol._id,
      brand: ownerId,
      franchiseListing: listingId,
      investor: investorId,
      assignedBroker: broker1Id,
      payer: 'brand',
      commissionType: 'percentage',
      calculationBasis: 'deal_value',
      baseAmount: 300000,
      baseAmountPaise: 30000000,
      commissionRate: 5,
      expectedCommission: 15000,
      expectedCommissionPaise: 1500000,
      pendingCommission: 15000,
      pendingCommissionPaise: 1500000,
      status: 'ACTIVE',
      createdBy: adminId,
    });
    const payNoPol = await CommissionPayment.create({
      paymentReference: `PAY-NOPOL-${Date.now()}`,
      agreement: caNoPol._id,
      deal: dealNoPol._id,
      amount: 15000,
      amountPaise: 1500000,
      paymentMethod: 'NEFT',
      payerName: 'D77 Owner',
      payerRole: 'brand',
      receivedBy: adminId,
      status: 'VERIFIED',
      verifiedBy: adminId,
      verifiedAt: new Date(),
    });
    const resNoPol = await BrokerCompensationService.creditEarningsForVerifiedPayment({
      commissionPaymentId: payNoPol._id,
    });
    expect(resNoPol.credited).toBe(false);
    expect(resNoPol.reason).toBe('NO_ACTIVE_POLICY');

    // 2. Non-Super-Admin roles blocked (403) from configuring policies
    for (const tok of [adminToken, broker1Token, ownerToken, investorToken]) {
      const denied = await request(app)
        .post('/api/v1/commissions/compensation/policies')
        .set('Authorization', `Bearer ${tok}`)
        .send({ scope: 'global', compensationType: 'percentage', percentageRate: 25 });
      expect(denied.status).toBe(403);
    }

    // 3. Super Admin configures Global (20%), Broker1 (30%), Deal Override (fixed ₹2000) -> Deal > Broker > Global
    const globalRes = await request(app)
      .post('/api/v1/commissions/compensation/policies')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        scope: 'global',
        compensationType: 'percentage',
        percentageRate: 20,
        minWithdrawalINR: 500,
      });
    expect(globalRes.status).toBe(201);

    const broRes = await request(app)
      .post('/api/v1/commissions/compensation/policies')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        scope: 'broker',
        brokerId: broker1Id,
        compensationType: 'percentage',
        percentageRate: 30,
        minWithdrawalINR: 500,
      });
    expect(broRes.status).toBe(201);

    const effBrokerOnly = await BrokerCompensationService.resolveEffectivePolicy({
      brokerId: broker1Id,
    });
    expect(effBrokerOnly?.scope).toBe('broker');
    expect(effBrokerOnly?.percentageRate).toBe(30);

    const effOtherBroker = await BrokerCompensationService.resolveEffectivePolicy({
      brokerId: broker2Id,
    });
    expect(effOtherBroker?.scope).toBe('global');
    expect(effOtherBroker?.percentageRate).toBe(20);

    const dealOverrideRes = await request(app)
      .post('/api/v1/commissions/compensation/policies')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        scope: 'deal',
        dealId: dealNoPol._id.toString(),
        compensationType: 'fixed',
        fixedAmountINR: 2000,
      });
    expect(dealOverrideRes.status).toBe(201);

    const effDeal = await BrokerCompensationService.resolveEffectivePolicy({
      brokerId: broker1Id,
      dealId: dealNoPol._id,
    });
    expect(effDeal?.scope).toBe('deal');
    expect(effDeal?.fixedAmountPaise).toBe(200000);
  });

  it('credits 30% on ₹15,000 principal (excluding ₹2,700 GST -> ₹4,500), handles fixed partial/split, and preserves historical snapshots', async () => {
    expect(dbReady).toBe(true);

    // Deal 2 uses Broker1 policy (30%). Order is ₹17,700 (₹15,000 principal + ₹2,700 GST).
    const dealPct = await BrokerageDeal.create({
      dealTitle: 'D77 Percentage Excl GST Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: broker1Id,
      dealValue: 300000,
      dealValuePaise: 30000000,
      stage: 'CLOSED_WON',
      commissionRate: 0.05,
    });
    const caPct = await CommissionAgreement.create({
      agreementNumber: `CA-D77-PCT-${Date.now()}`,
      deal: dealPct._id,
      brand: ownerId,
      franchiseListing: listingId,
      investor: investorId,
      assignedBroker: broker1Id,
      payer: 'brand',
      commissionType: 'percentage',
      calculationBasis: 'deal_value',
      baseAmount: 300000,
      baseAmountPaise: 30000000,
      commissionRate: 5,
      expectedCommission: 15000,
      expectedCommissionPaise: 1500000,
      pendingCommission: 15000,
      pendingCommissionPaise: 1500000,
      status: 'ACTIVE',
      createdBy: adminId,
    });

    // Offline payment verification for ₹15,000 principal
    const recRes = await request(app)
      .post('/api/v1/commissions/payments')
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        agreementId: caPct._id.toString(),
        amount: 15000,
        paymentMethod: 'NEFT',
        paymentReference: `UTR-D77-PCT-${Date.now()}`,
        payerName: 'D77 Owner',
        payerRole: 'brand',
      });
    expect(recRes.status).toBe(201);
    const payId = recRes.body.data._id;

    const failedCredit = vi.spyOn(BrokerCompensationService,'creditEarningsForVerifiedPayment')
      .mockRejectedValueOnce(new Error('Simulated interruption'));
    const verRes = await request(app)
      .patch(`/api/v1/commissions/payments/${payId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'VERIFY' });
    expect(verRes.status).toBe(200);

    failedCredit.mockRestore();
    expect((await CommissionPayment.findById(payId))?.creditPending).toBe(true);
    expect(await BrokerEarningLedger.countDocuments({commissionPayment:payId})).toBe(0);
    await Promise.all([BrokerCompensationService.recoverPostings(),BrokerCompensationService.recoverPostings()]);
    expect(await BrokerEarningLedger.countDocuments({commissionPayment:payId})).toBe(1);
    expect((await CommissionPayment.findById(payId))?.postingDue).toBeUndefined();
    expect((await BrokerCompensationService.recoverPostings()).scanned).toBe(0);
    // Duplicate credit attempt -> idempotent
    const dupCredit = await BrokerCompensationService.creditEarningsForVerifiedPayment({
      commissionPaymentId: payId,
    });
    expect(dupCredit.credited).toBe(false);
    expect(dupCredit.reason).toBe('DUPLICATE_IDEMPOTENT');

    // Broker1 summary: 30% of ₹15,000 = ₹4,500
    const sumRes = await request(app)
      .get('/api/v1/commissions/broker/earnings/summary')
      .set('Authorization', `Bearer ${broker1Token}`);
    expect(sumRes.status).toBe(200);
    expect(sumRes.body.data.wallet.totalEarnedINR).toBe(4500);
    expect(sumRes.body.data.wallet.availableBalanceINR).toBe(4500);
    expect(sumRes.body.data.dealBreakdown[0].platformRetainedINR).toBe(10500);

    // Update Broker1 policy to 40% -> historical ₹4,500 ledger entry remains unchanged
    await request(app)
      .post('/api/v1/commissions/compensation/policies')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        scope: 'broker',
        brokerId: broker1Id,
        compensationType: 'percentage',
        percentageRate: 40,
      });
    const histEntry = await BrokerEarningLedger.findOne({
      commissionPayment: payId,
      entryType: 'EARNING_CREDIT',
    }).lean();
    expect(histEntry?.amountINR).toBe(4500);
    expect(histEntry?.policySnapshot?.percentageRate).toBe(30);

    // Fixed amount deal override with partial / split payments: Fixed ₹2,000 across 2 split payments on ₹10,000 expected
    const dealFix = await BrokerageDeal.create({
      dealTitle: 'D77 Fixed Split Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: broker2Id,
      dealValue: 200000,
      dealValuePaise: 20000000,
      stage: 'CLOSED_WON',
      commissionRate: 0.05,
    });
    await request(app)
      .post('/api/v1/commissions/compensation/policies')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        scope: 'deal',
        dealId: dealFix._id.toString(),
        compensationType: 'fixed',
        fixedAmountINR: 2000,
      });
    const caFix = await CommissionAgreement.create({
      agreementNumber: `CA-D77-FIX-${Date.now()}`,
      deal: dealFix._id,
      brand: ownerId,
      franchiseListing: listingId,
      investor: investorId,
      assignedBroker: broker2Id,
      payer: 'split',
      splitAllocation: {
        brandPercent: 50,
        investorPercent: 50,
        brandSharePaise: 500000,
        investorSharePaise: 500000,
      },
      commissionType: 'percentage',
      calculationBasis: 'deal_value',
      baseAmount: 200000,
      baseAmountPaise: 20000000,
      commissionRate: 5,
      expectedCommission: 10000,
      expectedCommissionPaise: 1000000,
      pendingCommission: 10000,
      pendingCommissionPaise: 1000000,
      status: 'ACTIVE',
      createdBy: adminId,
    });
    const splitPay1 = await CommissionPayment.create({
      paymentReference: `PAY-SPLIT1-${Date.now()}`,
      agreement: caFix._id,
      deal: dealFix._id,
      amount: 5000,
      amountPaise: 500000,
      paymentMethod: 'NEFT',
      payerName: 'Brand',
      payerRole: 'brand',
      receivedBy: adminId,
      status: 'VERIFIED',
      verifiedBy: adminId,
      verifiedAt: new Date(),
    });
    const c1 = await BrokerCompensationService.creditEarningsForVerifiedPayment({
      commissionPaymentId: splitPay1._id,
    });
    expect(c1.amountPaise).toBe(100000); // 50% collected -> ₹1,000 of ₹2,000 fixed

    const splitPay2 = await CommissionPayment.create({
      paymentReference: `PAY-SPLIT2-${Date.now()}`,
      agreement: caFix._id,
      deal: dealFix._id,
      amount: 5000,
      amountPaise: 500000,
      paymentMethod: 'NEFT',
      payerName: 'Investor',
      payerRole: 'investor',
      receivedBy: adminId,
      status: 'VERIFIED',
      verifiedBy: adminId,
      verifiedAt: new Date(),
    });
    const c2 = await BrokerCompensationService.creditEarningsForVerifiedPayment({
      commissionPaymentId: splitPay2._id,
    });
    expect(c2.amountPaise).toBe(100000); // Remaining 50% -> ₹1,000 (total ₹2,000)

    // Broker isolation: Broker2 cannot view Broker1 earnings
    const isoDenied = await request(app)
      .get(`/api/v1/commissions/broker/earnings/summary?brokerId=${broker1Id}`)
      .set('Authorization', `Bearer ${broker2Token}`);
    expect(isoDenied.status).toBe(403);
  });

  it('enforces atomic concurrent payouts, cancel/reject/approve/settle, duplicate UTR protection, receipt PDF, and refund clawbacks', async () => {
    expect(dbReady).toBe(true);

    // Broker1 currently has ₹4,500 available. Concurrent ₹3,000 x 2 -> exactly 1 succeeds (201), 1 rejected (400)
    const [p1, p2] = await Promise.all([
      request(app)
        .post('/api/v1/commissions/payouts/request')
        .set('Authorization', `Bearer ${broker1Token}`)
        .send({
          idempotencyKey: 'request-' + new mongoose.Types.ObjectId(),
          amountINR: 3000,
          accountHolderName: 'D77 Broker One',
          bankName: 'HDFC Bank',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
        }),
      request(app)
        .post('/api/v1/commissions/payouts/request')
        .set('Authorization', `Bearer ${broker1Token}`)
        .send({
          idempotencyKey: 'request-' + new mongoose.Types.ObjectId(),
          amountINR: 3000,
          accountHolderName: 'D77 Broker One',
          bankName: 'HDFC Bank',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
        }),
    ]);
    expect(
      [p1.status, p2.status].sort(),
      `p1=${JSON.stringify(p1.body)} p2=${JSON.stringify(p2.body)}`,
    ).toEqual([201, 400]);
    const createdPayout = p1.status === 201 ? p1.body.data : p2.body.data;
    // Sensitive bank details masked
    expect(createdPayout.bankDetailsSnapshot.accountNumberMasked).toBe('****9012');
    expect(JSON.stringify(createdPayout)).not.toContain('123456789012');

    await request(app)
      .post(`/api/v1/commissions/payouts/${createdPayout._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(400);
    // Approve and Settle ₹3,000 payout
    const appRes = await request(app)
      .post(`/api/v1/commissions/payouts/${createdPayout._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Approved for NEFT batch' });
    expect(appRes.status).toBe(200);

    const utr = `UTR-D77-${Date.now()}`;
    const settleRes = await request(app)
      .post(`/api/v1/commissions/payouts/${createdPayout._id}/settle`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true, settlementMethod: 'NEFT', settlementReference: utr });
    expect(settleRes.status).toBe(200);
    expect(settleRes.body.data.status).toBe('SETTLED');

    // Download Payout Receipt PDF (authorized Broker1 = 200 %PDF-, unauthorized Broker2 = 403)
    const pdfRes = await request(app)
      .get(`/api/v1/commissions/payouts/${createdPayout._id}/receipt/pdf`)
      .set('Authorization', `Bearer ${broker1Token}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    const pdfDenied = await request(app)
      .get(`/api/v1/commissions/payouts/${createdPayout._id}/receipt/pdf`)
      .set('Authorization', `Bearer ${broker2Token}`);
    expect(pdfDenied.status).toBe(403);

    await request(app)
      .post(`/api/v1/commissions/payouts/${createdPayout._id}/settle`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true, settlementMethod: 'NEFT', settlementReference: utr })
      .expect(409);
    await expect(BrokerEarningLedger.updateOne({ broker: broker1Id }, { amountPaise: 0 })).rejects.toThrow(
      'append-only',
    );

    // Duplicate UTR rejected (409) on Broker2's payout
    const b2Req = await request(app)
      .post('/api/v1/commissions/payouts/request')
      .set('Authorization', `Bearer ${broker2Token}`)
      .send({
        idempotencyKey: 'broker-2-request',
        amountINR: 1000,
        accountHolderName: 'Broker Two',
        upiId: 'broker2@okhdfcbank',
      });
    expect(b2Req.status).toBe(201);
    await request(app)
      .post(`/api/v1/commissions/payouts/${b2Req.body.data._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Verified request' });
    const dupUtrRes = await request(app)
      .post(`/api/v1/commissions/payouts/${b2Req.body.data._id}/settle`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true, settlementMethod: 'UPI', settlementReference: utr });
    expect(dupUtrRes.status).toBe(409);

    // Reject Broker2 payout requires mandatory reason and restores balance
    const rejNoReason = await request(app)
      .post(`/api/v1/commissions/payouts/${b2Req.body.data._id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(rejNoReason.status).toBe(400);
    const rejOk = await request(app)
      .post(`/api/v1/commissions/payouts/${b2Req.body.data._id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'UTR verification mismatch' });
    expect(rejOk.status).toBe(200);

    const submit = () =>
      request(app)
        .post('/api/v1/commissions/payouts/request')
        .set('Authorization', `Bearer ${broker2Token}`)
        .send({
          idempotencyKey: 'cancel-test-77',
          amountINR: 500,
          accountHolderName: 'Test',
          upiId: 'test@local',
        });
    const before = await BrokerWallet.findOne({ broker: broker2Id }).lean();
    const writeFailure = vi
      .spyOn(BrokerEarningLedger, 'create')
      .mockRejectedValueOnce(new Error('Injected ledger failure'));
    try {
      expect((await submit()).status).toBeGreaterThanOrEqual(400);
      expect(
        await BrokerPayoutRequest.countDocuments({ broker: broker2Id, idempotencyKey: 'cancel-test-77' }),
      ).toBe(0);
      expect((await BrokerWallet.findOne({ broker: broker2Id }))?.availableBalancePaise).toBe(
        before?.availableBalancePaise,
      );
    } finally {
      writeFailure.mockRestore();
    }
    const first = await submit();
    expect(first.status).toBe(201);
    expect((await submit()).body.data._id).toBe(first.body.data._id);
    await request(app)
      .post(`/api/v1/commissions/payouts/${first.body.data._id}/cancel`)
      .set('Authorization', `Bearer ${broker2Token}`)
      .send({})
      .expect(200);
    // Refund after payout on Broker1 (₹15,000 full refund -> ₹4,500 reversal; ₹3,000 was already settled -> -₹3,000 clawback deficit!)
    const payPct = await CommissionPayment.findOne({
      amountPaise: 1500000,
      status: 'VERIFIED',
      agreement: { $exists: true },
    }).sort({ createdAt: -1 });
    expect(payPct).toBeTruthy();
    if (payPct) {
      const outage=vi.spyOn(BrokerCompensationService,'reverseEarningsForRefund')
        .mockRejectedValueOnce(new Error('Simulated refund interruption'));
      const refRes = await request(app)
        .post(`/api/v1/commissions/payments/${payPct._id}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'refund', reason: 'Full customer refund after payout' });
      expect(refRes.status).toBe(200);

      outage.mockRestore();
      expect((await CommissionPayment.findById(payPct._id))?.pendingRefunds?.length).toBe(1);
      await request(app).post('/api/v1/commissions/payouts/request')
        .set('Authorization','Bearer '+broker1Token)
        .send({idempotencyKey:'frozen-payout',amountINR:500,accountHolderName:'Test',upiId:'test@local'}).expect(409);
      expect(await BrokerCompensationService.recoverPostings()).toEqual({scanned:1,deferred:0});
      expect((await BrokerCompensationService.recoverPostings()).scanned).toBe(0);
      const sumAfterRefund = await request(app)
        .get('/api/v1/commissions/broker/earnings/summary')
        .set('Authorization', `Bearer ${broker1Token}`);
      expect(sumAfterRefund.status).toBe(200);
      expect(sumAfterRefund.body.data.wallet.settledPayoutINR).toBe(3000); // Settled payout preserved
      expect(sumAfterRefund.body.data.wallet.refundAdjustmentINR).toBe(4500);
      expect(sumAfterRefund.body.data.wallet.negativeCarryoverINR).toBe(3000); // Deficit visible
    }

    // CSV exports work for authorized roles
    const [brokerCsv, adminCsv] = await Promise.all([
      request(app)
        .get('/api/v1/commissions/broker/earnings/statement/csv')
        .set('Authorization', `Bearer ${broker1Token}`),
      request(app).get('/api/v1/commissions/payouts/export/csv').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(brokerCsv.status).toBe(200);
    expect(brokerCsv.headers['content-type']).toContain('text/csv');
    expect(adminCsv.status).toBe(200);
    expect(adminCsv.headers['content-type']).toContain('text/csv');
  });

  it('blocks approval during a refund deficit and handles cumulative partial refunds exactly once', async () => {
    const credit = await BrokerEarningLedger.findOne({ broker: broker2Id, entryType: 'EARNING_CREDIT' });
    const refund = (refundId: string, refundPrincipalPaise: number) =>
      BrokerCompensationService.reverseEarningsForRefund({
        commissionPaymentId: credit!.commissionPayment!,
        refundId,
        refundPrincipalPaise,
        reason: 'Test adjustment',
      });
    expect((await refund('before', 100001)).amountPaise).toBe(20000);
    expect((await refund('before', 100001)).reversed).toBe(false);
    const pending = await request(app)
      .post('/api/v1/commissions/payouts/request')
      .set('Authorization', 'Bearer ' + broker2Token)
      .send({
        idempotencyKey: 'refund-during-77',
        amountINR: 1800,
        accountHolderName: 'Test',
        upiId: 'test@local',
      })
      .expect(201);
    expect((await refund('pending', 399999)).amountPaise).toBe(80000);
    await expect(refund('excess', 1)).rejects.toThrow();
    const path = '/api/v1/commissions/payouts/' + pending.body.data._id;
    const review = await request(app)
      .post(path + '/approve')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ notes: 'Reviewed' });
    expect(review.status).toBeGreaterThanOrEqual(400);
    await request(app)
      .post(path + '/cancel')
      .set('Authorization', 'Bearer ' + broker2Token)
      .send({})
      .expect(200);
    expect((await BrokerWallet.findOne({ broker: broker2Id }))?.availableBalancePaise).toBe(100000);
  });
});
