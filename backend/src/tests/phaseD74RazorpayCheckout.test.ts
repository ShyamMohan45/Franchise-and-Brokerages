import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { app } from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { BrokerCompensationPolicy } from '../models/BrokerCompensationPolicy';
import { BrokerEarningLedger } from '../models/BrokerEarningLedger';
import { BrokerWallet } from '../models/BrokerWallet';
import { Invoice } from '../models/Invoice';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { WebhookEvent } from '../models/WebhookEvent';
import { PlatformSettings } from '../models/PlatformSettings';
import { generateToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { InvoiceService, getConfiguredBillingDetails } from '../services/invoiceService';
import { PaymentService } from '../services/paymentService';

describe('Phase D.7.4 — Razorpay Checkout, GST Invoice Settlement, Payer Auth & Recovery Suite', () => {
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
  let invoiceId = '';

  const originalRazorpayKeyId = env.RAZORPAY_KEY_ID;
  const originalRazorpayKeySecret = env.RAZORPAY_KEY_SECRET;
  const originalWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;
  const originalRazorpayMode = env.RAZORPAY_MODE;

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_d74_test';
    if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[a-zA-Z0-9_-]*test(?:\?|$)/i.test(uri)) {
      throw new Error('D74 requires a disposable local database ending in test');
    }
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    dbReady = true;
    await Promise.all([BrokerCompensationPolicy.init(), BrokerEarningLedger.init(), BrokerWallet.init()]);

    vi.spyOn(EmailService, 'sendEmail' as any).mockResolvedValue({ success: true, messageId: 'mock-d74' } as any);

    await User.deleteMany({ email: /phased74\.test/i });

    const ts = Date.now();
    const [inv, own, bro, adm] = await Promise.all([
      User.create({
        fullName: 'D74 Investor',
        email: `phased74.test.inv.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'investor',
        status: 'active',
        emailVerified: true,
        phone: `94001${String(ts).slice(-5)}`,
        normalizedPhone: `94001${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D74 Franchisor',
        email: `phased74.test.own.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
        phone: `94002${String(ts).slice(-5)}`,
        normalizedPhone: `94002${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D74 Broker',
        email: `phased74.test.bro.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `94003${String(ts).slice(-5)}`,
        normalizedPhone: `94003${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D74 Admin',
        email: `phased74.test.adm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'admin',
        status: 'active',
        emailVerified: true,
        phone: `94004${String(ts).slice(-5)}`,
        normalizedPhone: `94004${String(ts).slice(-5)}`,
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

    await PlatformSettings.findOneAndUpdate(
      {},
      { $set: { defaultCommissionRate: 0.05, defaultGstRate: 0.18 } },
      { upsert: true, sort: { updatedAt: -1 } }
    );

    const bp = await BusinessProfile.create({
      user: own._id,
      ownerUser: own._id,
      businessName: `D74 BrewNest ${ts}`,
      slug: `d74-brewnest-${ts}`,
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: own.phone,
      establishedYear: 2020,
      headquarters: { city: 'Jaipur', state: 'Rajasthan', country: 'India' },
      description: 'D74 test franchise.',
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
      brandName: `D74 BrewNest ${ts}`,
      tagline: 'Jaipur Cafe',
      slug: `d74-brewnest-listing-${ts}`,
      opportunityTitle: 'D74 Expansion',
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
      dealTitle: 'D74 CA-165656-350 Deal',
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
      agreementNumber: `CA-D74-${ts}`,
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

    const invDoc = await InvoiceService.issueCommissionInvoice({
      agreementId,
      milestoneTitle: 'Success Fee Full Milestone',
      amountINR: 15000,
      actorId: adminId,
      actorRole: 'admin',
      actorEmail: adm.email,
      status: 'issued',
    });
    invoiceId = invDoc._id.toString();
  });

  afterAll(async () => {
    env.RAZORPAY_KEY_ID = originalRazorpayKeyId;
    env.RAZORPAY_KEY_SECRET = originalRazorpayKeySecret;
    env.RAZORPAY_WEBHOOK_SECRET = originalWebhookSecret;
    env.RAZORPAY_MODE = originalRazorpayMode;
    vi.restoreAllMocks();
    if (!dbReady) return;
    await Promise.all([
      WebhookEvent.deleteMany({ eventId: 'evt_d74_001' }),
      BrokerCompensationPolicy.deleteMany({ broker: brokerId }),
      BrokerWallet.deleteMany({ broker: brokerId }),
      BrokerEarningLedger.collection.deleteMany({ broker: new mongoose.Types.ObjectId(brokerId) }),
      PaymentTransaction.deleteMany({ entityId: agreementId || undefined }),
      Invoice.deleteMany({ commissionAgreement: agreementId || undefined }),
      CommissionAgreement.deleteMany({ _id: agreementId || undefined }),
      BrokerageDeal.deleteMany({ _id: dealId || undefined }),
      FranchiseListing.deleteMany({ _id: listingId || undefined }),
      BusinessProfile.deleteMany({ _id: businessId || undefined }),
      User.deleteMany({ _id: { $in: [investorId, ownerId, brokerId, adminId].filter(Boolean) } }),
    ]);
  });

  it('brands new Investor Pro transactions and keeps configured seller identities', async () => {
    const plan = await PaymentService.calculateOrderAmount({
      userId: investorId, purpose: 'investor_premium', planId: 'investor_premium',
    });
    expect(plan.description).toMatch(/^Dealbranzo .*Monthly Subscription/);
    const seller = vi.spyOn(PlatformSettings, 'findOne');
    const previous = { name: env.BILLING_LEGAL_NAME, mode: env.RAZORPAY_MODE, gst: env.BILLING_GSTIN };
    try {
      env.BILLING_LEGAL_NAME = 'Dealbranzo Advisory Desk';
      env.BILLING_GSTIN = '';
      env.RAZORPAY_MODE = 'test';
      const settings = { billingConfig: { legalEntityName: 'FranchiseBridge Advisory Desk' } };
      seller.mockReturnValue({ lean: async () => settings } as any);
      expect((await getConfiguredBillingDetails()).legalName).toBe('Dealbranzo Advisory Desk');
      env.RAZORPAY_MODE = 'live';
      expect((await getConfiguredBillingDetails()).legalName).toBe(settings.billingConfig.legalEntityName);
      env.RAZORPAY_MODE = 'test';
      settings.billingConfig.legalEntityName = 'Example Seller Ltd';
      expect((await getConfiguredBillingDetails()).legalName).toBe('Example Seller Ltd');
    } finally {
      seller.mockRestore();
      env.BILLING_LEGAL_NAME = previous.name;
      env.BILLING_GSTIN = previous.gst;
      env.RAZORPAY_MODE = previous.mode;
    }
  });

  it('enforces payer authorization, prevents double GST & duplicate pending reservations, and recovers cleanly on provider timeout/errors', async () => {
    if (!dbReady) return;

    // 1. Unauthorized investor blocked from paying brand-only agreement (403)
    const unauthRes = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreementId,
        invoiceId,
      });
    expect(unauthRes.status).toBe(403);

    // 2. Provider timeout during live Razorpay order creation releases reservePaise cleanly
    const liveSpy = vi.spyOn(PaymentService, 'isRazorpayLive').mockReturnValue(true);
    env.RAZORPAY_MODE = 'test';
    env.RAZORPAY_KEY_ID = 'rzp_test_mock_key_id';
    env.RAZORPAY_KEY_SECRET = 'rzp_test_mock_secret';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('The operation timed out'));

    const timeoutRes = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreementId,
        invoiceId,
      });
    expect(timeoutRes.status).toBe(400);
    const afterTimeoutCa = await CommissionAgreement.findById(agreementId).lean();
    expect(afterTimeoutCa?.inFlightCommissionPaise || 0).toBe(0);
    fetchSpy.mockRestore();

    // 3. Successful GST-inclusive order creation (₹17,700 total, ₹15,000 principal reserved, no double GST)
    const mockFetchOrder = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'order_d74_live_001', amount: 1770000, currency: 'INR' }),
    } as any);

    const order1 = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreementId,
        invoiceId,
      });
    expect(order1.status).toBe(201);
    expect(order1.body.data.amountPaise).toBe(1770000);
    expect(order1.body.data.orderId).toBe('order_d74_live_001');

    // 4. Duplicate click / retry within 15 mins reuses existing pending order without double-reserving!
    const order2 = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreementId,
        invoiceId,
      });
    expect(order2.status).toBe(201);
    expect(order2.body.data.orderId).toBe('order_d74_live_001');
    const caAfterOrders = await CommissionAgreement.findById(agreementId).lean();
    expect(caAfterOrders?.inFlightCommissionPaise).toBe(1500000);

    // 5. Cancellation releases reservation without fabricating payment
    const txRef = order1.body.data.transaction.transactionReference;
    const cancelRes = await request(app)
      .post(`/api/v1/payments/${txRef}/cancel`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'User dismissed modal' });
    expect(cancelRes.status).toBe(200);
    const caAfterCancel = await CommissionAgreement.findById(agreementId).lean();
    expect(caAfterCancel?.inFlightCommissionPaise || 0).toBe(0);
    expect(caAfterCancel?.receivedRevenuePaise || 0).toBe(0);

    mockFetchOrder.mockRestore();
    liveSpy.mockRestore();
  });

  it('supports partial GST-inclusive invoice checkout, provider verification, idempotent webhook, and refund credit note', async () => {
    if (!dbReady) return;

    const liveSpy = vi.spyOn(PaymentService, 'isRazorpayLive').mockReturnValue(true);
    env.RAZORPAY_MODE = 'test';
    env.RAZORPAY_KEY_ID = 'rzp_test_mock_key_id';
    env.RAZORPAY_KEY_SECRET = 'rzp_test_mock_secret';
    env.RAZORPAY_WEBHOOK_SECRET = 'whsec_d74_test_secret';

    await BrokerCompensationPolicy.create({
      scope: 'broker', broker: brokerId, compensationType: 'percentage',
      percentageRate: 30, createdBy: adminId, effectiveFrom: new Date(Date.now() - 1000),
    });

    // Partial GST-inclusive payment of ₹8,850 (₹7,500 principal + ₹1,350 GST)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/v1/orders')) {
        return {
          ok: true,
          json: async () => ({ id: 'order_d74_partial_001', amount: 885000, currency: 'INR' }),
        } as any;
      }
      if (urlStr.includes('/refund')) {
        return {
          ok: true,
          json: async () => ({
            id: 'rfnd_d74_001',
            amount: 442500,
            status: 'processed',
          }),
        } as any;
      }
      if (urlStr.includes('/v1/payments/')) {
        return {
          ok: true,
          json: async () => ({
            id: 'pay_d74_partial_001',
            order_id: 'order_d74_partial_001',
            amount: 885000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
          }),
        } as any;
      }
      return { ok: false, json: async () => ({}) } as any;
    });

    const partialOrder = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: agreementId,
        invoiceId,
        customAmountINR: 8850,
      });
    expect(partialOrder.status).toBe(201);
    expect(partialOrder.body.data.amountPaise).toBe(885000);

    const txRef = partialOrder.body.data.transaction.transactionReference;
    const sig = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET!)
      .update('order_d74_partial_001|pay_d74_partial_001')
      .digest('hex');

    const verifyRes = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        transactionReference: txRef,
        gatewayOrderId: 'order_d74_partial_001',
        gatewayPaymentId: 'pay_d74_partial_001',
        gatewaySignature: sig,
      });
    expect(verifyRes.status).toBe(200);

    const caAfterPartial = await CommissionAgreement.findById(agreementId).lean();
    expect(caAfterPartial?.receivedRevenue).toBe(7500);
    expect(caAfterPartial?.pendingCommission).toBe(7500);

    // Webhook idempotency: duplicate payment.captured event is ignored cleanly
    const whPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_d74_partial_001',
            order_id: 'order_d74_partial_001',
            amount: 885000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
          },
        },
      },
    };
    const whBody = JSON.stringify(whPayload);
    const whSig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET!).update(whBody).digest('hex');

    const wh1 = await request(app)
      .post('/api/v1/payments/webhook')
      .set('x-razorpay-signature', whSig)
      .set('x-razorpay-event-id', 'evt_d74_001')
      .set('Content-Type', 'application/json')
      .send(whBody);
    expect(wh1.status).toBe(200);

    const wh2 = await request(app)
      .post('/api/v1/payments/webhook')
      .set('x-razorpay-signature', whSig)
      .set('x-razorpay-event-id', 'evt_d74_001')
      .set('Content-Type', 'application/json')
      .send(whBody);
    expect(wh2.status).toBe(200);
    expect(await WebhookEvent.countDocuments({ eventId: 'evt_d74_001' })).toBe(1);
    const caAfterWh2 = await CommissionAgreement.findById(agreementId).lean();
    expect(caAfterWh2?.receivedRevenue).toBe(7500);

    // Signed capture plus duplicate delivery must produce exactly one broker credit.
    const ledgerFilter = { broker: brokerId, commissionAgreement: agreementId };
    const credits = await BrokerEarningLedger.find({ ...ledgerFilter, entryType: 'EARNING_CREDIT' }).lean();
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({
      collectedPrincipalPaise: 750000, gstExcludedPaise: 135000,
      amountPaise: 225000, platformRetainedPaise: 525000,
    });

    // A brand-paid invoice and receipt must not be public or visible to a non-paying investor.
    for (const path of [
      `/api/v1/payments/invoices/${invoiceId}/pdf`,
      `/api/v1/payments/transactions/${partialOrder.body.data.transaction._id}/receipt/pdf`,
    ]) {
      expect((await request(app).get(path)).status).toBe(401);
      const forbidden = await request(app).get(path).set('Authorization', `Bearer ${investorToken}`);
      expect(forbidden.status).toBe(403);
      const allowed = await request(app).get(path).set('Authorization', `Bearer ${brokerToken}`);
      expect(allowed.status).toBe(200);
      expect(allowed.headers['content-type']).toContain('application/pdf');
      expect(allowed.body.subarray(0, 5).toString()).toBe('%PDF-');
    }

    // Partial refund issues credit note & updates agreement ledger cleanly
    const refundRes = await request(app)
      .post('/api/v1/payments/admin/refund')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        transactionId: partialOrder.body.data.transaction._id,
        amountINR: 4425,
        reason: 'D74 partial adjustment',
      });
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.data.status).toBe('partially_refunded');
    const reversals = await BrokerEarningLedger.find({ ...ledgerFilter, entryType: 'REFUND_REVERSAL' }).lean();
    expect(reversals).toHaveLength(1);
    expect(reversals[0].amountPaise).toBe(-112500);
    expect(await BrokerWallet.findOne({ broker: brokerId }).lean()).toMatchObject({ availableBalancePaise: 112500 });

    fetchMock.mockRestore();
    liveSpy.mockRestore();
  });
});
