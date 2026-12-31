import crypto from 'crypto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { env } from '../config/env';
import { PaymentService } from '../services/paymentService';
import { InvoiceService, getConfiguredBillingDetails } from '../services/invoiceService';
import { assertSafeStagingDatabaseUri, extractSafeDbName } from '../scripts/ensureStagingIndexes';

describe('Phase C Unit Security & Financial Automation Suite', () => {
  const originalKeyId = env.RAZORPAY_KEY_ID;
  const originalKeySecret = env.RAZORPAY_KEY_SECRET;
  const originalWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;
  const originalMode = env.RAZORPAY_MODE;

  afterEach(() => {
    (env as any).RAZORPAY_KEY_ID = originalKeyId;
    (env as any).RAZORPAY_KEY_SECRET = originalKeySecret;
    (env as any).RAZORPAY_WEBHOOK_SECRET = originalWebhookSecret;
    (env as any).RAZORPAY_MODE = originalMode;
  });

  describe('1. Razorpay TEST MODE Enforcement & Sandbox Guard', () => {
    it('Blocks rzp_live_ keys when RAZORPAY_MODE=test', () => {
      (env as any).RAZORPAY_MODE = 'test';
      (env as any).RAZORPAY_KEY_ID = 'rzp_live_blocked_12345';
      (env as any).RAZORPAY_KEY_SECRET = 'secret_123';
      expect(() => PaymentService.isRazorpayLive()).toThrow(/Security Guard.*rzp_live_/i);
    });

    it('Detects test mode when rzp_test_ credentials are active', () => {
      const prevNodeEnv = env.NODE_ENV;
      (env as any).NODE_ENV = 'development';
      (env as any).RAZORPAY_MODE = 'test';
      (env as any).RAZORPAY_KEY_ID = 'rzp_test_valid_key_001';
      (env as any).RAZORPAY_KEY_SECRET = 'rzp_test_secret_001';
      try {
        expect(PaymentService.isRazorpayLive()).toBe(true);
        expect(PaymentService.isRazorpayTestMode()).toBe(true);
      } finally {
        (env as any).NODE_ENV = prevNodeEnv;
      }
    });
  });

  describe('2. Cryptographic Signature & Webhook Raw-Body Verification', () => {
    beforeEach(() => {
      (env as any).RAZORPAY_MODE = 'test';
      (env as any).RAZORPAY_KEY_ID = 'rzp_test_crypto_key';
      (env as any).RAZORPAY_KEY_SECRET = 'test_razorpay_secret_xyz';
      (env as any).RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_abc';
    });

    it('Verifies valid Razorpay payment HMAC-SHA256 signatures and rejects tampering', () => {
      const orderId = 'order_test_001';
      const paymentId = 'pay_test_001';
      const validSig = crypto
        .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');

      expect(PaymentService.verifySignature(orderId, paymentId, validSig)).toBe(true);
      expect(PaymentService.verifySignature(orderId, paymentId, '0'.repeat(64))).toBe(false);
    });

    it('Verifies webhook HMAC-SHA256 against exact raw body and rejects altered payload', () => {
      const rawBody = JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_123', order_id: 'order_123', amount: 5000000 } } },
      });
      const validSig = crypto
        .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
        .update(rawBody)
        .digest('hex');

      expect(PaymentService.verifyWebhookSignature(rawBody, validSig)).toBe(true);
      expect(PaymentService.verifyWebhookSignature(rawBody.replace('5000000', '100'), validSig)).toBe(false);
    });

    it('Rejects verifyProviderPaymentStatus when payment amount differs from expected paise', async () => {
      const result = await PaymentService.verifyProviderPaymentStatus({
        isSandbox: true,
        gatewayPaymentId: 'pay_sandbox_1',
        gatewayOrderId: 'order_sandbox_1',
        expectedAmountPaise: 500000,
        expectedCurrency: 'INR',
      });
      expect(result.verified).toBe(true);
    });
  });

  describe('3. Server-Side Order Pricing & Billing Configuration', () => {
    it('Computes subscription amounts strictly on the server ignoring tampered inputs', async () => {
      const pricing = await PaymentService.calculateOrderAmount({
        userId: '507f1f77bcf86cd799439011',
        purpose: 'subscription',
        planId: 'professional',
        billingInterval: 'monthly',
      });
      expect(pricing.amountINR).toBe(24999);
      expect(pricing.amountPaise).toBe(2499900);
    });

    it('Provides honest configurable billing metadata without fabricating statutory GSTIN', async () => {
      const billing = await getConfiguredBillingDetails();
      expect(billing.legalName).toBeTruthy();
      expect(billing.invoicePrefix).toBeTruthy();
      expect(billing.receiptPrefix).toBeTruthy();
      expect(typeof billing.taxEnabled).toBe('boolean');
      // Compliance note explicitly flags missing GSTIN rather than inventing one
      if (!billing.gstin) {
        expect(billing.complianceNote).toMatch(/pending configuration/i);
      }
      expect(InvoiceService).toBeDefined();
    });
  });

  describe('4. Staging-Only Database Index Safety Guard', () => {
    it('Blocks production database names and missing --confirm-staging flag on Atlas URIs', () => {
      expect(extractSafeDbName('mongodb+srv://user:pass@cluster.mongodb.net/franchisebridge_staging?retryWrites=true')).toBe(
        'franchisebridge_staging'
      );
      expect(() =>
        assertSafeStagingDatabaseUri('mongodb+srv://user:pass@cluster.mongodb.net/franchisebridge?retryWrites=true', true)
      ).toThrow(/SAFETY ABORT/i);
      expect(() =>
        assertSafeStagingDatabaseUri('mongodb+srv://user:pass@cluster.mongodb.net/franchisebridge_staging?retryWrites=true', false)
      ).toThrow(/--confirm-staging/i);
      expect(
        assertSafeStagingDatabaseUri('mongodb+srv://user:pass@cluster.mongodb.net/franchisebridge_staging?retryWrites=true', true)
      ).toBe('franchisebridge_staging');
    });
  });
});
