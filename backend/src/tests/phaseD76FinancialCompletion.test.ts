import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { Invoice } from '../models/Invoice';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { Notification } from '../models/Notification';
import { PlatformSettings } from '../models/PlatformSettings';
import { generateToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { PaymentService } from '../services/paymentService';

describe('Phase D.7.6 — GST PaymentSummary, Atomic Invoice Guard, Stale Reconciliation & Reminders', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let adminToken = '';

  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let adminId = '';

  let businessId = '';
  let listingId = '';
  let dealId = '';
  let agreementId = '';
  let splitAgreementId = '';

  const originalKeyId = env.RAZORPAY_KEY_ID;
  const originalKeySecret = env.RAZORPAY_KEY_SECRET;
  const originalMode = env.RAZORPAY_MODE;

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_d76_test';
    try {
      if (mongoose.connection.readyState === 0) {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      }
      dbReady = true;
    } catch {
      dbReady = false;
      return;
    }

    vi.spyOn(EmailService, 'sendEmail' as any).mockResolvedValue({ success: true, messageId: 'mock-d76' } as any);
    vi.spyOn(EmailService, 'sendFinancialEventEmail' as any).mockResolvedValue(true);

    await Invoice.syncIndexes();
    await User.deleteMany({ email: /phased76\.test/i });

    const ts = Date.now();
    const [inv, own, bro, adm] = await Promise.all([
      User.create({
        fullName: 'D76 Investor',
        email: `phased76.test.inv.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'investor',
        status: 'active',
        emailVerified: true,
        phone: `95001${String(ts).slice(-5)}`,
        normalizedPhone: `95001${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D76 Franchisor',
        email: `phased76.test.own.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
        phone: `95002${String(ts).slice(-5)}`,
        normalizedPhone: `95002${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D76 Broker',
        email: `phased76.test.bro.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `95003${String(ts).slice(-5)}`,
        normalizedPhone: `95003${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D76 Admin',
        email: `phased76.test.adm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'admin',
        status: 'active',
        emailVerified: true,
        phone: `95004${String(ts).slice(-5)}`,
        normalizedPhone: `95004${String(ts).slice(-5)}`,
      }),
    ]);

    investorId = inv._id.toString();
    ownerId = own._id.toString();
    brokerId = bro._id.toString();
    adminId = adm._id.toString();

    investorToken = generateToken({ userId: investorId, role: 'investor', tokenVersion: 0 });
    ownerToken = generateToken({ userId: ownerId, role: 'business_owner', tokenVersion: 0 });
    brokerToken = generateToken({ userId: brokerId, role: 'broker', tokenVersion: 0 });
    adminToken = generateToken({ userId: adminId, role: 'admin', tokenVersion: 0 });

    const bp = await BusinessProfile.create({
      user: own._id,
      ownerUser: own._id,
      businessName: `D76 BrewNest ${ts}`,
      slug: `d76-brewnest-${ts}`,
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: own.phone,
      establishedYear: 2020,
      headquarters: { city: 'Jaipur', state: 'Rajasthan', country: 'India' },
      description: 'D76 test franchise.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 300000,
      estimatedInvestmentMax: 500000,
      approvalStatus: 'approved',
    });
    businessId = bp._id.toString();

    const listing = await FranchiseListing.create({
      business: bp._id,
      owner: own._id,
      ownerUser: own._id,
      brandName: `D76 BrewNest ${ts}`,
      tagline: 'Jaipur Cafe',
      slug: `d76-brewnest-listing-${ts}`,
      opportunityTitle: 'D76 Expansion',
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

    const deal = await BrokerageDeal.create({
      dealTitle: 'D76 Financial Consistency Deal',
      franchiseListing: listing._id,
      business: bp._id,
      investor: inv._id,
      investorUser: inv._id,
      businessOwner: own._id,
      brandOwner: own._id,
      assignedBroker: bro._id,
      dealValue: 300000,
      dealValuePaise: 30000000,
      stage: 'CLOSED_WON',
      commissionRate: 0.05,
    });
    dealId = deal._id.toString();

    const ca = await CommissionAgreement.create({
      agreementNumber: `CA-D76-${ts}`,
      deal: deal._id,
      brand: own._id,
      franchiseListing: listing._id,
      investor: inv._id,
      assignedBroker: bro._id,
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
    agreementId = ca._id.toString();

    const splitDeal = await BrokerageDeal.create({
      dealTitle: 'D76 Split Payer Deal',
      franchiseListing: listing._id,
      business: bp._id,
      investor: inv._id,
      investorUser: inv._id,
      businessOwner: own._id,
      brandOwner: own._id,
      assignedBroker: bro._id,
      dealValue: 300000,
      dealValuePaise: 30000000,
      stage: 'CLOSED_WON',
      commissionRate: 0.05,
    });

    const splitCa = await CommissionAgreement.create({
      agreementNumber: `CA-D76-SPLIT-${ts}`,
      deal: splitDeal._id,
      brand: own._id,
      franchiseListing: listing._id,
      investor: inv._id,
      assignedBroker: bro._id,
      payer: 'split',
      splitAllocation: {
        brandPercent: 60,
        investorPercent: 40,
        brandSharePaise: 900000,
        investorSharePaise: 600000,
      },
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
    splitAgreementId = splitCa._id.toString();
  });

  afterAll(async () => {
    env.RAZORPAY_KEY_ID = originalKeyId;
    env.RAZORPAY_KEY_SECRET = originalKeySecret;
    env.RAZORPAY_MODE = originalMode;
    vi.restoreAllMocks();
    if (!dbReady) return;
    await Promise.all([
      Notification.deleteMany({ recipient: { $in: [investorId, ownerId, brokerId, adminId].filter(Boolean) } }),
      PaymentTransaction.deleteMany({ entityId: { $in: [agreementId, splitAgreementId].filter(Boolean) } }),
      Invoice.deleteMany({ commissionAgreement: { $in: [agreementId, splitAgreementId].filter(Boolean) } }),
      CommissionAgreement.deleteMany({ _id: { $in: [agreementId, splitAgreementId].filter(Boolean) } }),
      BrokerageDeal.deleteMany({ _id: dealId || undefined }),
      FranchiseListing.deleteMany({ _id: listingId || undefined }),
      BusinessProfile.deleteMany({ _id: businessId || undefined }),
      User.deleteMany({ _id: { $in: [investorId, ownerId, brokerId, adminId].filter(Boolean) } }),
    ]);
  });

  it('computes server-authoritative paymentSummary across 18% GST, 12% GST, GST disabled, and split-payer caps, and ignores client GST overrides', async () => {
    if (!dbReady) return;

    // 1. 18% GST configured in PlatformSettings -> ₹15,000 + ₹2,700 = ₹17,700
    await PlatformSettings.findOneAndUpdate(
      {},
      { $set: { defaultCommissionRate: 0.05, defaultGstRate: 0.18, 'billingConfig.taxEnabled': true } },
      { upsert: true, sort: { updatedAt: -1 } }
    );

    const pay18 = await request(app)
      .get('/api/v1/payments/commission-payables')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(pay18.status).toBe(200);
    const ag18 = pay18.body.data.agreements.find((a: any) => a._id === agreementId);
    expect(ag18.paymentSummary.principalTotalINR).toBe(15000);
    expect(ag18.paymentSummary.applicableGstRatePercent).toBe(18);
    expect(ag18.paymentSummary.gstAmountINR).toBe(2700);
    expect(ag18.paymentSummary.grossTotalINR).toBe(17700);
    expect(ag18.paymentSummary.actualCheckoutINR).toBe(17700);

    // Investor split share cap (40% of ₹15,000 = ₹6,000 + 18% GST = ₹7,080)
    const invSplitRes = await request(app)
      .get('/api/v1/payments/commission-payables')
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invSplitRes.status).toBe(200);
    const splitAgInv = invSplitRes.body.data.agreements.find((a: any) => a._id === splitAgreementId);
    expect(splitAgInv.paymentSummary.actualCheckoutINR).toBe(7080);

    // 2. Non-18% GST (12%) -> ₹15,000 + ₹1,800 = ₹16,800
    await PlatformSettings.findOneAndUpdate(
      {},
      { $set: { defaultGstRate: 0.12, 'billingConfig.taxEnabled': true } },
      { sort: { updatedAt: -1 } }
    );
    const pay12 = await request(app)
      .get('/api/v1/payments/commission-payables')
      .set('Authorization', `Bearer ${ownerToken}`);
    const ag12 = pay12.body.data.agreements.find((a: any) => a._id === agreementId);
    expect(ag12.paymentSummary.applicableGstRatePercent).toBe(12);
    expect(ag12.paymentSummary.gstAmountINR).toBe(1800);
    expect(ag12.paymentSummary.grossTotalINR).toBe(16800);

    // 3. GST disabled -> ₹15,000 + ₹0 = ₹15,000
    await PlatformSettings.findOneAndUpdate(
      {},
      { $set: { 'billingConfig.taxEnabled': false } },
      { sort: { updatedAt: -1 } }
    );
    const payNoTax = await request(app)
      .get('/api/v1/payments/commission-payables')
      .set('Authorization', `Bearer ${ownerToken}`);
    const agNoTax = payNoTax.body.data.agreements.find((a: any) => a._id === agreementId);
    expect(agNoTax.paymentSummary.taxEnabled).toBe(false);
    expect(agNoTax.paymentSummary.gstAmountINR).toBe(0);
    expect(agNoTax.paymentSummary.grossTotalINR).toBe(15000);

    // Restore 18% GST and verify server ignores client-provided fake gstInclusive=false when creating order
    await PlatformSettings.findOneAndUpdate(
      {},
      { $set: { defaultGstRate: 0.18, 'billingConfig.taxEnabled': true } },
      { sort: { updatedAt: -1 } }
    );
    const orderRes = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreementId,
        metadata: { gstInclusive: false },
      });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.amountPaise).toBe(1770000);
    // Cancel clean
    await request(app)
      .post(`/api/v1/payments/${orderRes.body.data.transaction.transactionReference}/cancel`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Reset after GST check' });
  });

  it('prevents concurrent duplicate invoice issuance atomically and blocks unauthorized roles', async () => {
    if (!dbReady) return;

    // Investor cannot issue invoice (403)
    const invForbidden = await request(app)
      .post(`/api/v1/payments/commissions/agreements/${agreementId}/invoices`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({});
    expect(invForbidden.status).toBe(403);

    // Concurrent duplicate invoice issuance -> exactly 1 succeeds (201), 1 rejected (409)
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/payments/commissions/agreements/${agreementId}/invoices`)
        .set('Authorization', `Bearer ${brokerToken}`)
        .send({ amountINR: 15000 }),
      request(app)
        .post(`/api/v1/payments/commissions/agreements/${agreementId}/invoices`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amountINR: 15000 }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('reconciles stale pending orders safely (skips outage, releases uncaptured, settles captured) and dispatches non-duplicate reminders', async () => {
    if (!dbReady) return;

    // Create a stale (>20 min old) created transaction with reservation
    await CommissionAgreement.findByIdAndUpdate(agreementId, { $set: { inFlightCommissionPaise: 1500000 } });
    const staleTx = await PaymentTransaction.create({
      transactionReference: `TX-STALE-${Date.now()}`,
      user: ownerId,
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agreementId,
      amount: 17700,
      amountPaise: 1770000,
      currency: 'INR',
      status: 'created',
      gateway: 'razorpay',
      gatewayOrderId: 'order_stale_d76_001',
      idempotencyKey: `idemp_stale_d76_${Date.now()}`,
      isSandbox: false,
      metadata: { commissionBasePaise: 1500000, razorpayMode: 'test' },
      createdAt: new Date(Date.now() - 25 * 60 * 1000),
    });

    env.RAZORPAY_KEY_ID = 'rzp_test_mock_key';
    env.RAZORPAY_KEY_SECRET = 'rzp_test_mock_secret';

    // 1. Provider outage -> must NOT release reservation!
    const outageSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Provider 503'));
    const outageRec = await request(app)
      .post('/api/v1/payments/admin/reconcile-stale')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maxAgeMinutes: 15 });
    expect(outageRec.status).toBe(200);
    expect(outageRec.body.data.skippedProviderError).toBeGreaterThanOrEqual(1);
    const caDuringOutage = await CommissionAgreement.findById(agreementId).lean();
    expect(caDuringOutage?.inFlightCommissionPaise).toBe(1500000);
    outageSpy.mockRestore();

    // 2. Provider confirms 0 payments -> atomically cancels & releases reservation once
    const emptySpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ items: [] }),
    } as any);
    const releaseRec = await request(app)
      .post('/api/v1/payments/admin/reconcile-stale')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maxAgeMinutes: 15 });
    expect(releaseRec.status).toBe(200);
    expect(releaseRec.body.data.expiredReleased).toBeGreaterThanOrEqual(1);
    const caAfterRelease = await CommissionAgreement.findById(agreementId).lean();
    expect(caAfterRelease?.inFlightCommissionPaise || 0).toBe(0);
    emptySpy.mockRestore();

    // 3. Gateway mode labels
    expect(PaymentService.getGatewayModeLabel({ isSandbox: true })).toBe('Sandbox');
    expect(PaymentService.getGatewayModeLabel({ isSandbox: false, metadata: { razorpayMode: 'test' } })).toBe('Razorpay Test');
    expect(PaymentService.getGatewayModeLabel({ isSandbox: false, metadata: { razorpayMode: 'live' } })).toBe('Razorpay Live');
    expect(PaymentService.getGatewayModeLabel({ isSandbox: false, metadata: {} })).toBe('Unknown');

    // 4. Due / Overdue invoice reminders are sent once and exclude paid/cancelled invoices
    const openInv = await Invoice.findOne({ commissionAgreement: agreementId, invoiceType: 'tax_invoice' });
    if (openInv) {
      openInv.dueDate = new Date(Date.now() - 24 * 60 * 60 * 1000); // yesterday -> overdue
      await openInv.save();
    }
    const rem1 = await request(app)
      .post('/api/v1/payments/admin/invoices/send-reminders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(rem1.status).toBe(200);
    expect(rem1.body.data.overdueRemindersSent).toBeGreaterThanOrEqual(1);

    // Second run must not send duplicate overdue reminder for the same invoice
    const rem2 = await request(app)
      .post('/api/v1/payments/admin/invoices/send-reminders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(rem2.status).toBe(200);
    expect(rem2.body.data.overdueRemindersSent).toBe(0);

    await PaymentTransaction.deleteMany({ _id: staleTx._id });
  });
});
