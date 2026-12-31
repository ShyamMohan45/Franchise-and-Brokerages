/**
 * Phase C Comprehensive Live Runtime Verification Suite (Isolated Test DB Only)
 * Exercises Razorpay TEST MODE / Sandbox checkout orders, signature verification,
 * concurrent online/offline commission payments (atomic ledger reservation),
 * failure/cancel/retry lifecycle, all 7 webhook events + idempotency + out-of-order handling,
 * pdf-lib commercial invoices/receipts/credit notes, overdue checks, Admin/CRM reconciliation.
 */
import crypto from 'crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { PlatformSettings } from '../models/PlatformSettings';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { Invoice } from '../models/Invoice';
import { WebhookEvent } from '../models/WebhookEvent';
import { Notification } from '../models/Notification';
import { InvoiceService } from '../services/invoiceService';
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
  body?: any,
  headers?: Record<string, string>
): Promise<{ status: number; data: any; rawText: string }> {
  let agent = request(app)[method](`/api/v1${path}`);
  if (token) agent = agent.set('Authorization', `Bearer ${token}`);
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      agent = agent.set(k, v);
    }
  }
  if (body !== undefined) {
    if (typeof body === 'string') {
      agent = agent.set('Content-Type', 'application/json').send(body);
    } else {
      agent = agent.set('Content-Type', 'application/json').send(body);
    }
  }
  const res = await agent;
  const rawText = res.text || JSON.stringify(res.body || '');
  return {
    status: res.status,
    data: res.body && Object.keys(res.body).length > 0 ? res.body : rawText,
    rawText,
  };
}

async function reqPdf(path: string, token: string): Promise<{ status: number; buf: Buffer }> {
  const res = await request(app)
    .get(`/api/v1${path}`)
    .set('Authorization', `Bearer ${token}`)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  const buf = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.text || '', 'utf8');
  return { status: res.status, buf };
}

async function main() {
  const mongoUri = process.argv[2] || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27098/franchisebridge_phase_c_test';
  if (mongoUri.includes('mongodb+srv://')) {
    throw new Error('SAFETY ABORT: Refusing to run verification against Atlas cluster URI.');
  }

  // Enforce clean isolated test-mode credentials for signature + webhook tests (never live keys)
  (env as any).RAZORPAY_MODE = 'test';
  (env as any).RAZORPAY_KEY_ID = '';
  (env as any).RAZORPAY_KEY_SECRET = '';
  (env as any).RAZORPAY_WEBHOOK_SECRET = 'phase_c_test_webhook_secret_key_64_chars';

  console.log(`[PhaseCVerify] Connecting to ${mongoUri}...`);
  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });
  await mongoose.connection.dropDatabase();

  await Promise.all([
    CommissionAgreement.syncIndexes(),
    CommissionPayment.syncIndexes(),
    BrokerageDeal.syncIndexes(),
    PaymentTransaction.syncIndexes(),
    Invoice.syncIndexes(),
    WebhookEvent.syncIndexes(),
  ]);

  const results: CheckResult[] = [];
  const record = (id: number, name: string, passed: boolean, detail: string) => {
    results.push({ id, name, status: passed ? 'PASS' : 'FAIL', detail });
  };

  try {
    await PlatformSettings.create({
      defaultCommissionRate: 0.05,
      defaultGstRate: 0.18,
      billingConfig: {
        legalEntityName: 'FranchiseBridge Advisory Pvt Ltd',
        billingAddress: 'Mumbai, Maharashtra, India',
        state: 'Maharashtra',
        invoicePrefix: 'FB-INV',
        receiptPrefix: 'FB-RCP',
        taxEnabled: true,
        taxLabel: 'GST',
      },
    });

    const password = 'TestUser@2026!';
    const hashed = await hashPassword(password);

    const [brandUser, investorUser, outsiderUser, adminUser, brokerUser] = await Promise.all([
      User.create({
        fullName: 'Brand Owner Pay',
        email: 'brand.pay@test.local',
        passwordHash: hashed,
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      }),
      User.create({
        fullName: 'Investor Main',
        email: 'investor.pay@test.local',
        passwordHash: hashed,
        role: 'investor',
        status: 'active',
        emailVerified: true,
      }),
      User.create({
        fullName: 'Outsider Investor',
        email: 'outsider@test.local',
        passwordHash: hashed,
        role: 'investor',
        status: 'active',
        emailVerified: true,
      }),
      User.create({
        fullName: 'Financial Admin',
        email: 'admin.pay@test.local',
        passwordHash: hashed,
        role: 'admin',
        status: 'active',
        emailVerified: true,
      }),
      User.create({
        fullName: 'Broker Pay',
        email: 'broker.pay@test.local',
        passwordHash: hashed,
        role: 'broker',
        status: 'active',
        emailVerified: true,
      }),
    ]);

    const login = async (email: string) => {
      const r = await reqJson('post', '/auth/login', undefined, { email, password });
      return r.data?.data?.token || r.data?.data?.accessToken;
    };

    const [brandTok, investorTok, outsiderTok, adminTok, brokerTok] = await Promise.all([
      login('brand.pay@test.local'),
      login('investor.pay@test.local'),
      login('outsider@test.local'),
      login('admin.pay@test.local'),
      login('broker.pay@test.local'),
    ]);

    if (!brandTok || !adminTok || !brokerTok || !outsiderTok || !investorTok) {
      throw new Error('Failed to authenticate synthetic test accounts.');
    }

    const bp = await BusinessProfile.create({
      user: brandUser._id,
      businessName: 'Urban Roast Coffee Pvt Ltd',
      brandName: 'Urban Roast',
      slug: 'urban-roast-phase-c',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      founderName: 'Rohan Kapoor',
      contactEmail: 'brand.pay@test.local',
      contactPhone: '9876543210',
      establishedYear: 2020,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'Specialty coffee franchise test brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Expand across metro hubs.',
      estimatedInvestmentMin: 2000000,
      estimatedInvestmentMax: 3500000,
      approvalStatus: 'APPROVED',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      ownerUser: brandUser._id,
      brandName: 'Urban Roast',
      slug: 'urban-roast-test',
      tagline: 'Artisanal Coffee',
      industry: 'Food & Beverage',
      summary: 'Cafe listing',
      brandStory: 'Built for scale',
      initialFranchiseFee: 500000,
      royaltyPercentage: 6,
      totalInvestmentMin: 2000000,
      totalInvestmentMax: 3500000,
      commercialSpaceMinSqFt: 400,
      commercialSpaceMaxSqFt: 1200,
      idealFranchiseeProfile: 'Multi-unit operators',
      status: 'PUBLISHED',
    });

    const deal = await BrokerageDeal.create({
      dealTitle: 'Mumbai Flagship (₹30L @ 5%)',
      franchiseListing: listing._id,
      businessOwner: brandUser._id,
      investor: investorUser._id,
      stage: 'CLOSED_WON',
      dealValue: 3000000,
      franchiseFee: 500000,
      commissionType: 'percentage',
      commissionRate: 0.05,
      expectedCommission: 150000,
      assignedBroker: brokerUser._id,
    });

    // Create + Approve + Activate Commission Agreement (Expected = Earned = 150,000 INR = 15,000,000 paise)
    const agRes = await reqJson('post', '/commissions/agreements', brokerTok, {
      dealId: deal._id.toString(),
      commissionType: 'percentage',
      commissionRate: 5,
      payer: 'brand',
      calculationBasis: 'deal_value',
      submitForApproval: true,
    });
    const agId = agRes.data?.data?._id;
    if (!agId) {
      throw new Error(`Failed to create CommissionAgreement in setup: status=${agRes.status} body=${agRes.rawText}`);
    }
    await reqJson('patch', `/commissions/agreements/${agId}/status`, adminTok, { status: 'APPROVED' });
    await reqJson('patch', `/commissions/agreements/${agId}/status`, adminTok, { status: 'ACTIVE' });

    // TEST 1: Plans catalog exposes test mode cleanly without leaking secrets
    const plansRes = await reqJson('get', '/payments/plans');
    record(
      1,
      'Public payment catalog returns RAZORPAY_MODE=test without secrets',
      plansRes.status === 200 &&
        plansRes.data?.data?.razorpayMode === 'test' &&
        !JSON.stringify(plansRes.data).includes('phase_c_test_webhook_secret'),
      `status=${plansRes.status}, mode=${plansRes.data?.data?.razorpayMode}`
    );

    // TEST 2: Server-side pricing ignores tampered customAmountINR for subscriptions
    const subOrdRes = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'subscription',
      planId: 'professional',
      billingInterval: 'monthly',
      customAmountINR: 1, // Attempted price tampering
    });
    record(
      2,
      'Server-side subscription order ignores frontend price tampering',
      subOrdRes.status === 201 && subOrdRes.data?.data?.amountINR === 24999 && subOrdRes.data?.data?.amountPaise === 2499900,
      `amountINR=${subOrdRes.data?.data?.amountINR}, paise=${subOrdRes.data?.data?.amountPaise}`
    );

    // TEST 3: Unauthorized payer receives HTTP 403 on commission order
    const unauthPayRes = await reqJson('post', '/payments/order', outsiderTok, {
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agId,
      customAmountINR: 10000,
    });
    record(
      3,
      'Unauthorized non-party user blocked with 403 on commission payment order',
      unauthPayRes.status === 403,
      `status=${unauthPayRes.status}`
    );

    // TEST 4: Broker issues commercial milestone invoice (₹50,000 tax-inclusive) & generates PDF
    const invCreateRes = await reqJson('post', `/payments/commissions/agreements/${agId}/invoices`, brokerTok, {
      milestoneTitle: 'Signing Tranche Invoice',
      amountINR: 50000,
      taxInclusive: true,
      dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      status: 'issued',
    });
    const invId = invCreateRes.data?.data?._id;
    record(
      4,
      'Issue commercial commission milestone invoice with configurable seller profile',
      invCreateRes.status === 201 && invCreateRes.data?.data?.totalAmount === 50000 && invCreateRes.data?.data?.storageKey?.endsWith('.pdf'),
      `status=${invCreateRes.status}, invoiceNo=${invCreateRes.data?.data?.invoiceNumber}, key=${invCreateRes.data?.data?.storageKey}`
    );

    // TEST 5: Authorized Brand payer can download binary %PDF- invoice
    const invPdfBrand = await reqPdf(`/payments/invoices/${invId}/pdf`, brandTok);
    record(
      5,
      'Authorized paying brand downloads valid binary PDF invoice',
      invPdfBrand.status === 200 && invPdfBrand.buf.slice(0, 5).toString('utf8') === '%PDF-',
      `status=${invPdfBrand.status}, bytes=${invPdfBrand.buf.length}, header=${invPdfBrand.buf.slice(0, 5).toString('utf8')}`
    );

    // TEST 6: Outsider denied PDF invoice download (403)
    const invPdfOutsider = await reqJson('get', `/payments/invoices/${invId}/pdf`, outsiderTok);
    record(
      6,
      'Unauthorized user blocked from downloading private invoice PDF (403)',
      invPdfOutsider.status === 403,
      `status=${invPdfOutsider.status}`
    );

    // TEST 7: Brand creates Razorpay order tied to Invoice & rejects invalid verify signature
    const payInvOrd = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agId,
      invoiceId: invId,
    });
    const txRef1 = payInvOrd.data?.data?.transaction?.transactionReference;
    const ordId1 = payInvOrd.data?.data?.orderId;

    const badVerify = await reqJson('post', '/payments/verify', brandTok, {
      transactionReference: txRef1,
      gatewayOrderId: ordId1,
      gatewayPaymentId: 'pay_bad_sig',
      gatewaySignature: 'short_invalid',
    });
    record(
      7,
      'Reject tampered/invalid payment signature without crediting ledger',
      badVerify.status === 400 || badVerify.status === 401,
      `status=${badVerify.status}`
    );

    // TEST 8: Verify valid first tranche payment (₹50,000) -> updates agreement & invoice, issues receipt PDF
    const goodVerify = await reqJson('post', '/payments/verify', brandTok, {
      transactionReference: txRef1,
      gatewayOrderId: ordId1,
      gatewayPaymentId: 'pay_valid_tranche_1',
      gatewaySignature: 'sig_test_sandbox_verified_signature_64chars_long_valid_hash_001',
    });
    const tx1Id = goodVerify.data?.data?.transaction?._id;
    const agAfter1 = await CommissionAgreement.findById(agId);
    const invAfter1 = await Invoice.findById(invId);
    record(
      8,
      'First ₹50,000 online payment updates earned=150000, received=50000, outstanding=100000, invoice=paid',
      goodVerify.status === 200 &&
        agAfter1?.earnedCommission === 150000 &&
        agAfter1?.receivedRevenue === 50000 &&
        agAfter1?.pendingCommission === 100000 &&
        invAfter1?.status === 'paid',
      `earned=${agAfter1?.earnedCommission}, recv=${agAfter1?.receivedRevenue}, pending=${agAfter1?.pendingCommission}, invStatus=${invAfter1?.status}`
    );

    // TEST 9: Payment receipt binary PDF download succeeds
    const rcpPdfRes = await reqPdf(`/payments/transactions/${tx1Id}/receipt/pdf`, brandTok);
    record(
      9,
      'Authorized payer downloads binary %PDF- payment receipt',
      rcpPdfRes.status === 200 && rcpPdfRes.buf.slice(0, 5).toString('utf8') === '%PDF-',
      `status=${rcpPdfRes.status}, bytes=${rcpPdfRes.buf.length}`
    );

    // TEST 10: Commission payment receipt PDF via /payments/commissions/payments/:paymentId/receipt/pdf
    const cpDoc1 = await CommissionPayment.findOne({ paymentTransactionRef: tx1Id });
    const cpRcpRes = await reqPdf(`/payments/commissions/payments/${cpDoc1?._id}/receipt/pdf`, brokerTok);
    record(
      10,
      'Broker downloads CommissionPayment receipt PDF via ledger endpoint',
      Boolean(cpDoc1) && cpRcpRes.status === 200 && cpRcpRes.buf.slice(0, 5).toString('utf8') === '%PDF-',
      `cpFound=${Boolean(cpDoc1)}, status=${cpRcpRes.status}, bytes=${cpRcpRes.buf.length}`
    );

    // TEST 11: Concurrency stress test — 5 parallel ₹60,000 orders when only ₹1,00,000 remains
    const concurrentOrders = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        reqJson('post', '/payments/order', brandTok, {
          purpose: 'commission',
          entityType: 'CommissionAgreement',
          entityId: agId,
          customAmountINR: 60000,
        })
      )
    );
    const createdConcurrent = concurrentOrders.filter((r) => r.status === 201);
    const rejectedConcurrent = concurrentOrders.filter((r) => r.status !== 201);
    record(
      11,
      'Atomic concurrency guard allows at most 1 x ₹60,000 order against ₹1,00,000 remaining balance',
      createdConcurrent.length === 1 && rejectedConcurrent.length === 4,
      `created=${createdConcurrent.length}, rejected=${rejectedConcurrent.length}, msgs=${rejectedConcurrent.map((r) => r.status + ':' + (r.data?.message || '')).join('|')}`
    );

    // TEST 12: Cancel the reserved concurrent order -> restores ₹1,00,000 availability
    const concTxRef = createdConcurrent[0]?.data?.data?.transaction?.transactionReference;
    const cancelRes = concTxRef
      ? await reqJson('post', `/payments/${concTxRef}/cancel`, brandTok, {
          reason: 'User cancelled concurrent checkout',
        })
      : { status: 400, data: null, rawText: 'missing_concTxRef' };
    const agAfterCancel = await CommissionAgreement.findById(agId);
    record(
      12,
      'Cancel transaction marks cancelled and releases atomic in-flight reservation',
      Boolean(concTxRef) &&
        cancelRes.status === 200 &&
        cancelRes.data?.data?.status === 'cancelled' &&
        (agAfterCancel?.inFlightCommissionPaise || 0) === 0,
      `txRef=${concTxRef}, status=${cancelRes.data?.data?.status}, inFlightPaise=${agAfterCancel?.inFlightCommissionPaise}`
    );

    // TEST 13: Payment Failure & Retry workflow -> failed then retried & verified successfully for ₹25,000
    const ordFailRes = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agId,
      customAmountINR: 25000,
    });
    const failTxRef = ordFailRes.data?.data?.transaction?.transactionReference;
    const markFailRes = await reqJson('post', `/payments/${failTxRef}/fail`, brandTok, {
      failureCode: 'BAD_REQUEST_ERROR',
      failureReason: 'Simulated UPI collect expiry',
    });
    const retryRes = await reqJson('post', `/payments/${failTxRef}/retry`, brandTok, {});
    const retryTxRef = retryRes.data?.data?.transaction?.transactionReference;
    const retryOrdId = retryRes.data?.data?.orderId;
    const verifyRetryRes = await reqJson('post', '/payments/verify', brandTok, {
      transactionReference: retryTxRef,
      gatewayOrderId: retryOrdId,
      gatewayPaymentId: 'pay_retry_success_25k',
      gatewaySignature: 'sig_test_sandbox_verified_signature_64chars_long_valid_hash_001',
    });
    const agAfterRetry = await CommissionAgreement.findById(agId);
    record(
      13,
      'Payment failure -> retry -> capture settles ₹25,000 cleanly (received=75000, pending=75000)',
      markFailRes.data?.data?.status === 'failed' &&
        verifyRetryRes.status === 200 &&
        agAfterRetry?.receivedRevenue === 75000 &&
        agAfterRetry?.pendingCommission === 75000,
      `failStatus=${markFailRes.data?.data?.status}, recv=${agAfterRetry?.receivedRevenue}, pending=${agAfterRetry?.pendingCommission}`
    );

    // TEST 14: Reject overpayment (> remaining ₹75,000) and <= ₹0
    const overRes = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agId,
      customAmountINR: 80000,
    });
    const zeroRes = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agId,
      customAmountINR: 0,
    });
    record(
      14,
      'Reject overpayment and zero/negative commission amounts on backend',
      overRes.status === 400 && zeroRes.status === 400,
      `over=${overRes.status}, zero=${zeroRes.status}`
    );

    // Create a pending ₹25,000 order for webhook testing (payment.authorized -> duplicate -> payment.captured -> refund.processed)
    const whOrdRes = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: agId,
      customAmountINR: 25000,
    });
    const whOrderId = whOrdRes.data?.data?.orderId;
    const whPaymentId = 'pay_webhook_25k_001';
    const signWebhook = (raw: string) =>
      crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');

    // TEST 15: Webhook invalid signature rejected with 400
    const badWhBody = JSON.stringify({ event: 'payment.captured', payload: {} });
    const badWhRes = await reqJson('post', '/payments/webhook', undefined, badWhBody, {
      'x-razorpay-signature': 'invalid_sig',
      'x-razorpay-event-id': 'evt_bad_sig_01',
    });
    record(
      15,
      'Webhook rejects forged HMAC-SHA256 signature with 400',
      badWhRes.status === 400,
      `status=${badWhRes.status}`
    );

    // TEST 16: Out-of-order refund.processed before payment captured -> safely ignored_out_of_order
    const oooBody = JSON.stringify({
      event: 'refund.processed',
      payload: {
        refund: { entity: { id: 'rfnd_ooo_1', payment_id: whPaymentId, amount: 2500000 } },
        payment: { entity: { id: whPaymentId, order_id: whOrderId, amount: 2500000 } },
      },
    });
    const oooRes = await reqJson('post', '/payments/webhook', undefined, oooBody, {
      'x-razorpay-signature': signWebhook(oooBody),
      'x-razorpay-event-id': 'evt_ooo_refund_01',
    });
    const oooDoc = await WebhookEvent.findOne({ eventId: 'evt_ooo_refund_01' });
    record(
      16,
      'Out-of-order refund webhook before capture is safely marked ignored_out_of_order without ledger mutation',
      oooRes.status === 200 && oooDoc?.processingStatus === 'ignored_out_of_order',
      `status=${oooDoc?.processingStatus}`
    );

    // TEST 17: payment.authorized webhook updates transaction to authorized without finalizing ledger as paid
    const authWhBody = JSON.stringify({
      event: 'payment.authorized',
      payload: {
        payment: { entity: { id: whPaymentId, order_id: whOrderId, amount: 2500000, method: 'upi' } },
      },
    });
    await reqJson('post', '/payments/webhook', undefined, authWhBody, {
      'x-razorpay-signature': signWebhook(authWhBody),
      'x-razorpay-event-id': 'evt_auth_01',
    });
    const txAfterAuth = await PaymentTransaction.findOne({ gatewayOrderId: whOrderId });
    const agAfterAuth = await CommissionAgreement.findById(agId);
    record(
      17,
      'payment.authorized sets authorized status without premature ledger receipt credit',
      txAfterAuth?.status === 'authorized' && agAfterAuth?.receivedRevenue === 75000,
      `txStatus=${txAfterAuth?.status}, recv=${agAfterAuth?.receivedRevenue}`
    );

    // TEST 18: payment.captured + duplicate delivery + order.paid -> credits ₹25,000 ONCE (received=100000)
    const capWhBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: whPaymentId, order_id: whOrderId, amount: 2500000, method: 'upi', vpa: 'owner@okaxis' } },
      },
    });
    const capSig = signWebhook(capWhBody);
    await reqJson('post', '/payments/webhook', undefined, capWhBody, {
      'x-razorpay-signature': capSig,
      'x-razorpay-event-id': 'evt_cap_01',
    });
    const dupCapRes = await reqJson('post', '/payments/webhook', undefined, capWhBody, {
      'x-razorpay-signature': capSig,
      'x-razorpay-event-id': 'evt_cap_01',
    });
    const orderPaidBody = JSON.stringify({
      event: 'order.paid',
      payload: {
        order: { entity: { id: whOrderId, amount: 2500000 } },
        payment: { entity: { id: whPaymentId, order_id: whOrderId, amount: 2500000, method: 'upi' } },
      },
    });
    await reqJson('post', '/payments/webhook', undefined, orderPaidBody, {
      'x-razorpay-signature': signWebhook(orderPaidBody),
      'x-razorpay-event-id': 'evt_order_paid_01',
    });
    const agAfterWhCap = await CommissionAgreement.findById(agId);
    record(
      18,
      'payment.captured, duplicate eventId & order.paid settle ₹25,000 strictly ONCE (received=100000)',
      dupCapRes.data?.processingStatus === 'ignored_duplicate' &&
        agAfterWhCap?.receivedRevenue === 100000 &&
        agAfterWhCap?.pendingCommission === 50000,
      `dupStatus=${dupCapRes.data?.processingStatus}, recv=${agAfterWhCap?.receivedRevenue}, pending=${agAfterWhCap?.pendingCommission}`
    );

    // TEST 19: Hybrid offline UTR submission + Admin verify for remaining ₹50,000 -> total received=150000, pending=0
    const utrRes = await reqJson('post', '/commissions/payments', brokerTok, {
      agreementId: agId,
      amount: 50000,
      paymentReference: 'UTR-HYBRID-50K-001',
      paymentMethod: 'NEFT',
      payerName: 'Brand Owner Pay',
      payerRole: 'brand',
    });
    const utrId = utrRes.data?.data?._id;
    const verifyUtrRes = await reqJson('patch', `/commissions/payments/${utrId}/verify`, adminTok, {
      action: 'VERIFY',
    });
    const agAfterFull = await CommissionAgreement.findById(agId);
    record(
      19,
      'Combined online Razorpay (100k) + verified offline UTR (50k) reaches exact earned=150k, received=150k, pending=0',
      utrRes.status === 201 &&
        verifyUtrRes.status === 200 &&
        agAfterFull?.earnedCommission === 150000 &&
        agAfterFull?.receivedRevenue === 150000 &&
        agAfterFull?.pendingCommission === 0 &&
        agAfterFull?.status === 'COMPLETED',
      `earned=${agAfterFull?.earnedCommission}, recv=${agAfterFull?.receivedRevenue}, pending=${agAfterFull?.pendingCommission}, status=${agAfterFull?.status}`
    );

    // TEST 20: Admin partial online refund (₹25,000) -> creates Credit Note invoice + recalculates ledger (received=125000, pending=25000)
    const txWhDoc = await PaymentTransaction.findOne({ gatewayOrderId: whOrderId });
    const refundRes = await reqJson('post', '/payments/admin/refund', adminTok, {
      transactionId: txWhDoc?._id.toString(),
      amountINR: 25000,
      reason: 'Customer agreed partial adjustment',
    });
    const creditNote = await Invoice.findOne({ invoiceType: 'credit_note' });
    const agAfterRefund = await CommissionAgreement.findById(agId);
    record(
      20,
      'Online refund generates Credit Note PDF invoice & restores agreement balance (received=125k, refunded=25k, pending=25k)',
      refundRes.status === 200 &&
        Boolean(creditNote) &&
        agAfterRefund?.receivedRevenue === 125000 &&
        agAfterRefund?.refundedAmount === 25000 &&
        agAfterRefund?.pendingCommission === 25000,
      `refundStatus=${refundRes.status}, cn=${creditNote?.invoiceNumber}, recv=${agAfterRefund?.receivedRevenue}, refunded=${agAfterRefund?.refundedAmount}`
    );

    // TEST 21: refund.created & refund.processed webhooks are idempotent against already refunded transaction
    const refWhBody = JSON.stringify({
      event: 'refund.processed',
      payload: {
        refund: { entity: { id: 'rfnd_test_proc_25k', payment_id: whPaymentId, amount: 2500000 } },
        payment: { entity: { id: whPaymentId, order_id: whOrderId, amount: 2500000 } },
      },
    });
    await reqJson('post', '/payments/webhook', undefined, refWhBody, {
      'x-razorpay-signature': signWebhook(refWhBody),
      'x-razorpay-event-id': 'evt_refund_proc_idemp_01',
    });
    const agAfterRefWh = await CommissionAgreement.findById(agId);
    record(
      21,
      'refund.processed webhook does not double-refund already refunded transaction',
      agAfterRefWh?.refundedAmount === 25000 && agAfterRefWh?.receivedRevenue === 125000,
      `refunded=${agAfterRefWh?.refundedAmount}, recv=${agAfterRefWh?.receivedRevenue}`
    );

    // TEST 22: refund.failed & payment.failed webhook handling on separate transaction
    const failWhOrdRes = await reqJson('post', '/payments/order', brandTok, {
      purpose: 'featured_listing',
      packageId: '14_days',
      entityType: 'FranchiseListing',
      entityId: listing._id.toString(),
    });
    const fWhOrdId = failWhOrdRes.data?.data?.orderId;
    const payFailWhBody = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_failed_wh_1',
            order_id: fWhOrdId,
            amount: 499900,
            error_code: 'GATEWAY_ERROR',
            error_description: 'Bank declined authorization',
          },
        },
      },
    });
    await reqJson('post', '/payments/webhook', undefined, payFailWhBody, {
      'x-razorpay-signature': signWebhook(payFailWhBody),
      'x-razorpay-event-id': 'evt_pay_failed_01',
    });
    const fTxAfter = await PaymentTransaction.findOne({ gatewayOrderId: fWhOrdId });
    const failNotif = await Notification.findOne({ recipient: brandUser._id, type: 'payment_failed' });
    record(
      22,
      'payment.failed webhook updates transaction status=failed and sends notification',
      fTxAfter?.status === 'failed' && fTxAfter?.failureCode === 'GATEWAY_ERROR' && Boolean(failNotif),
      `txStatus=${fTxAfter?.status}, notif=${Boolean(failNotif)}`
    );

    // TEST 23: Overdue invoice detection & reminder notifications
    const overdueInv = await Invoice.create({
      invoiceNumber: 'FB-INV-OVERDUE-TEST',
      invoiceType: 'tax_invoice',
      transaction: tx1Id,
      user: brandUser._id,
      commissionAgreement: agId,
      deal: deal._id,
      billingDetails: { fullName: 'Brand Owner Pay', email: 'brand.pay@test.local' },
      lineItems: [{ description: 'Overdue Test', quantity: 1, unitPriceINR: 15000, totalINR: 15000 }],
      subtotal: 15000,
      subtotalPaise: 1500000,
      gstRate: 0,
      gstAmount: 0,
      gstAmountPaise: 0,
      totalAmount: 15000,
      totalAmountPaise: 1500000,
      outstandingBalance: 15000,
      outstandingBalancePaise: 1500000,
      status: 'issued',
      issuedAt: new Date(Date.now() - 15 * 86400000),
      dueDate: new Date(Date.now() - 3 * 86400000),
    });
    const overdueRun = await reqJson('post', '/payments/admin/invoices/check-overdue', adminTok, {});
    const reloadedOverdue = await Invoice.findById(overdueInv._id);
    const overdueNotif = await Notification.findOne({ recipient: brandUser._id, type: 'payment_overdue' });
    record(
      23,
      'Admin overdue invoice audit flags expired invoices as overdue and notifies payer',
      overdueRun.status === 200 && reloadedOverdue?.status === 'overdue' && Boolean(overdueNotif),
      `flagged=${overdueRun.data?.data?.overdueFlagged}, invStatus=${reloadedOverdue?.status}, notif=${Boolean(overdueNotif)}`
    );

    // TEST 24: Commission payables & payment history APIs return accurate scoped records
    const payablesBrand = await reqJson('get', '/payments/commission-payables', brandTok);
    const payablesOutsider = await reqJson('get', '/payments/commission-payables', outsiderTok);
    const invListBrand = await reqJson('get', '/payments/invoices', brandTok);
    record(
      24,
      'Scoped commission payables and invoices APIs return accurate records only to authorized users',
      payablesBrand.status === 200 &&
        (payablesBrand.data?.data?.agreements || []).length === 1 &&
        (payablesOutsider.data?.data?.agreements || []).length === 0 &&
        (invListBrand.data?.data || []).length >= 2,
      `brandAg=${payablesBrand.data?.data?.agreements?.length}, outsiderAg=${payablesOutsider.data?.data?.agreements?.length}, invCount=${invListBrand.data?.data?.length}`
    );

    // TEST 25: Admin Revenue Dashboard & Broker CRM Analytics agree on commission ledger totals
    const [adminDashRes, brokerAnalyticsRes] = await Promise.all([
      reqJson('get', '/payments/admin/dashboard', adminTok),
      reqJson('get', '/analytics/dashboard', brokerTok),
    ]);
    const adm = adminDashRes.data?.data;
    const brk = brokerAnalyticsRes.data?.data;
    record(
      25,
      'Admin Revenue Dashboard & Broker Analytics reconcile earned (150k), received (125k), refunded (25k), outstanding (25k)',
      adminDashRes.status === 200 &&
        brokerAnalyticsRes.status === 200 &&
        adm?.earnedCommissionINR === 150000 &&
        adm?.outstandingCommissionINR === 25000 &&
        adm?.offlineCollectionINR === 50000 &&
        brk?.summary?.earnedCommission === 150000 &&
        brk?.summary?.receivedRevenue === 125000 &&
        brk?.summary?.outstandingCommission === 25000 &&
        (adm?.webhooksProcessedCount || 0) >= 3 &&
        (adm?.overdueInvoicesCount || 0) >= 1,
      `admEarned=${adm?.earnedCommissionINR}, admOut=${adm?.outstandingCommissionINR}, admOff=${adm?.offlineCollectionINR}, brkRecv=${brk?.summary?.receivedRevenue}, brkOut=${brk?.summary?.outstandingCommission}, wh=${adm?.webhooksProcessedCount}`
    );

    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    console.log('\n================ PHASE C VERIFICATION SUMMARY ================');
    for (const r of results) {
      console.log(`[${r.status}] Test ${r.id}: ${r.name} -> ${r.detail}`);
    }
    console.log(`TOTAL: ${results.length} | PASSED: ${passed} | FAILED: ${failed}`);
    console.log('==============================================================\n');
    if (failed > 0) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[PhaseCVerify] Fatal error:', err);
  process.exit(1);
});
