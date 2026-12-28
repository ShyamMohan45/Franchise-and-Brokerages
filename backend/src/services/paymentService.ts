import crypto from 'crypto';
import mongoose, { Types } from 'mongoose';
import { env } from '../config/env';
import { PaymentTransaction, IPaymentTransaction, PaymentPurpose, PaymentStatus, IRefundDetail } from '../models/PaymentTransaction';
import { Subscription, ISubscription } from '../models/Subscription';
import { Invoice, IInvoice } from '../models/Invoice';
import { FranchiseListing } from '../models/FranchiseListing';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { PlatformSettings, DEFAULT_SUBSCRIPTION_PLANS, DEFAULT_FEATURED_PACKAGES } from '../models/PlatformSettings';
import { AuditLog } from '../models/AuditLog';
import { User } from '../models/User';
import { EntitlementService } from './entitlementService';
import {
  checkSplitPayerAllocationLimit,
  fromPaise,
  getConfiguredCommissionDefaults,
  recalculateAgreementLedger,
  releaseCommissionReservationPaise,
  reserveCommissionCollectionPaise,
  roundHalfUp,
  toPaise,
} from './commissionService';
import { InvoiceService, getConfiguredBillingDetails } from './invoiceService';
import { BrokerCompensationService } from './brokerCompensationService';
import { NotificationService } from './notificationService';
import { EmailService } from './emailService';
import { WebhookEvent } from '../models/WebhookEvent';

export interface CreateOrderParams {
  userId: string | Types.ObjectId;
  actorRole?: string;
  purpose: PaymentPurpose;
  entityType?: 'Subscription' | 'FranchiseListing' | 'CommissionAgreement';
  entityId?: string | Types.ObjectId;
  invoiceId?: string | Types.ObjectId;
  planId?: string;
  packageId?: string;
  billingInterval?: 'monthly' | 'yearly';
  customAmountINR?: number;
  idempotencyKey?: string;
  retriedFromTransactionId?: string | Types.ObjectId;
  metadata?: Record<string, any>;
}

export interface VerifyPaymentParams {
  userId: string | Types.ObjectId;
  transactionReference: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  gatewaySignature: string;
  billingDetails?: {
    fullName: string;
    email: string;
    phone?: string;
    companyName?: string;
    billingAddress?: string;
    city?: string;
    state?: string;
    country?: string;
    gstin?: string;
  };
}

export interface RazorpayWebhookPayload {
  event: string;
  payload: {
    payment?: {
      entity: {
        id: string;
        order_id: string;
        amount: number;
        currency: string;
        status: string;
        method?: string;
        error_code?: string;
        error_description?: string;
        notes?: Record<string, any>;
      };
    };
    order?: {
      entity: {
        id: string;
        amount: number;
        currency: string;
        receipt: string;
        status: string;
        notes?: Record<string, any>;
      };
    };
    refund?: {
      entity: {
        id: string;
        payment_id: string;
        amount: number;
        currency: string;
        status: string;
        notes?: Record<string, any>;
      };
    };
  };
}

export class PaymentService {
  /**
   * Determine whether live Razorpay REST API calls should be made using configured keys.
   * When RAZORPAY_MODE='test' (default in Phase C), live keys (rzp_live_) are blocked.
   */
  public static isRazorpayLive(): boolean {
    const keyId = env.RAZORPAY_KEY_ID || '';
    const keySecret = env.RAZORPAY_KEY_SECRET || '';
    if (env.RAZORPAY_MODE === 'test' && keyId.startsWith('rzp_live_')) {
      throw new Error('Security Guard: Live Razorpay key (rzp_live_) is blocked while RAZORPAY_MODE=test.');
    }
    if (env.NODE_ENV === 'test') {
      return false;
    }
    if (!keyId || !keySecret) return false;
    return true;
  }

  public static isRazorpayTestMode(): boolean {
    return env.RAZORPAY_MODE !== 'live';
  }

  /**
   * Generates a unique transaction reference (e.g. TXN-202611-ABC123)
   */
  public static generateTransactionReference(): string {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `TXN-${dateStr}-${rand}`;
  }

  /**
   * Generates a sequential, audit-compliant invoice number
   */
  public static generateInvoiceNumber(): string {
    const yearMonth = new Date().toISOString().slice(0, 7).replace('-', '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `INV-${yearMonth}-${rand}`;
  }

  /**
   * Calculate pricing in INR and integer paise based on purpose and package/plan
   */
  public static async calculateOrderAmount(params: CreateOrderParams): Promise<{
    amountINR: number;
    amountPaise: number;
    commissionBasePaise?: number;
    resolvedInvoiceId?: string;
    description: string;
    planName?: string;
    durationDays?: number;
  }> {
    let settings: any = null;
    if (mongoose.connection.readyState === 1) {
      try {
        settings = await PlatformSettings.findOne();
      } catch {
        settings = null;
      }
    }
    const plans = settings?.subscriptionPlans?.length ? settings.subscriptionPlans : DEFAULT_SUBSCRIPTION_PLANS;
    const featuredPackages = settings?.featuredListingPackages?.length
      ? settings.featuredListingPackages
      : DEFAULT_FEATURED_PACKAGES;

    if (params.purpose === 'subscription' || params.purpose === 'investor_premium') {
      const plan = plans.find((p: any) => p.id === (params.planId || 'basic'));
      if (!plan) throw new Error(`Invalid subscription plan: ${params.planId}`);

      const interval = params.billingInterval || 'monthly';
      const amountINR = interval === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
      const amountPaise = Math.round(amountINR * 100);

      return {
        amountINR,
        amountPaise,
        description: `FranchiseBridge ${plan.name} (${interval === 'yearly' ? 'Annual' : 'Monthly'} Subscription)`,
        planName: plan.name,
      };
    }

    if (params.purpose === 'featured_listing') {
      const pkg = featuredPackages.find((p: any) => p.id === (params.packageId || '30_days'));
      if (!pkg) throw new Error(`Invalid featured listing package: ${params.packageId}`);

      const amountINR = pkg.priceINR;
      const amountPaise = Math.round(amountINR * 100);

      return {
        amountINR,
        amountPaise,
        description: `Featured Listing Placement (${pkg.name} - ${pkg.durationDays} Days)`,
        durationDays: pkg.durationDays,
      };
    }

    if (params.purpose === 'commission') {
      if (params.customAmountINR !== undefined && params.customAmountINR <= 0 && !params.invoiceId) {
        throw new Error('Custom amount in INR is required for brokerage commission transactions.');
      }
      if (!params.entityId && mongoose.connection.readyState === 1) {
        throw new Error('Commission agreement ID (entityId) is required for brokerage commission payments.');
      }

      if (params.entityId && mongoose.connection.readyState === 1) {
        const agreement = await CommissionAgreement.findById(params.entityId);
        if (!agreement) {
          throw new Error('Commission agreement not found.');
        }
        if (!['APPROVED', 'ACTIVE'].includes(agreement.status)) {
          throw new Error(
            `Online commission payment is only allowed on APPROVED or ACTIVE agreements (current status: ${agreement.status}).`
          );
        }

        // Strict authorization check: only designated paying party or financial admin can pay
        const callerId = params.userId.toString();
        const isAdminActor = params.actorRole === 'admin' || params.actorRole === 'super_admin';
        const isBrandPayer = agreement.brand?.toString() === callerId;
        const isInvestorPayer = agreement.investor?.toString() === callerId;
        const authorizedPayer =
          isAdminActor ||
          (agreement.payer === 'brand' && isBrandPayer) ||
          (agreement.payer === 'investor' && isInvestorPayer) ||
          (agreement.payer === 'split' && (isBrandPayer || isInvestorPayer));

        if (!authorizedPayer) {
          const authErr: any = new Error(
            'Forbidden: Only the authorized paying party for this commission agreement can initiate online payment.'
          );
          authErr.statusCode = 403;
          throw authErr;
        }

        const expectedPaise =
          agreement.expectedCommissionPaise && agreement.expectedCommissionPaise > 0
            ? agreement.expectedCommissionPaise
            : toPaise(agreement.expectedCommission);
        const receivedPaise = agreement.receivedRevenuePaise || toPaise(agreement.receivedRevenue || 0);
        const outstandingPaise = Math.max(0, expectedPaise - receivedPaise);

        if (outstandingPaise <= 0) {
          throw new Error('This commission agreement has no remaining outstanding balance.');
        }

        let linkedInvoice: any = null;
        if (params.invoiceId) {
          linkedInvoice = await Invoice.findById(params.invoiceId).lean();
          if (!linkedInvoice || linkedInvoice.commissionAgreement?.toString() !== agreement._id.toString()) {
            throw new Error('Linked invoice does not belong to this commission agreement.');
          }
          if (['cancelled', 'void', 'paid', 'refunded'].includes(linkedInvoice.status)) {
            throw new Error(`Cannot pay invoice in '${linkedInvoice.status}' state.`);
          }
        } else {
          // Automatically link eligible open invoice for this agreement if one exists
          linkedInvoice = await Invoice.findOne({
            commissionAgreement: agreement._id,
            invoiceType: 'tax_invoice',
            status: { $in: ['issued', 'partially_paid', 'overdue'] },
            outstandingBalancePaise: { $gt: 0 },
          })
            .sort({ createdAt: 1 })
            .lean();
        }

        let targetPaise = outstandingPaise;
        let commissionBasePaise = outstandingPaise;
        if (linkedInvoice) {
          const invoiceOutstandingPaise =
            linkedInvoice.outstandingBalancePaise || toPaise(linkedInvoice.totalAmount);
          targetPaise =
            params.customAmountINR !== undefined && params.customAmountINR !== null
              ? Math.min(toPaise(Number(params.customAmountINR)), invoiceOutstandingPaise)
              : invoiceOutstandingPaise;
          const taxRatio =
            (linkedInvoice.subtotalPaise || 0) > 0
              ? (linkedInvoice.gstAmountPaise || 0) / linkedInvoice.subtotalPaise
              : linkedInvoice.gstRate || 0;
          commissionBasePaise = Math.min(
            outstandingPaise,
            roundHalfUp(targetPaise / (1 + taxRatio))
          );
        } else {
          // Server-authoritative GST calculation from configured PlatformSettings (never trust client GST flags)
          const billingCfg = await getConfiguredBillingDetails();
          const gstDecimal = billingCfg.taxEnabled ? Math.max(0, billingCfg.defaultGstRate) : 0;
          const outstandingGrossPaise = outstandingPaise + roundHalfUp(outstandingPaise * gstDecimal);

          targetPaise =
            params.customAmountINR !== undefined && params.customAmountINR !== null
              ? toPaise(Number(params.customAmountINR))
              : outstandingGrossPaise;
          commissionBasePaise = roundHalfUp(targetPaise / (1 + gstDecimal));
          if (targetPaise > outstandingGrossPaise && commissionBasePaise > outstandingPaise) {
            throw new Error(
              `Overpayment rejected: Checkout amount ₹${fromPaise(targetPaise).toLocaleString('en-IN')} exceeds remaining GST-inclusive balance of ₹${fromPaise(outstandingGrossPaise).toLocaleString('en-IN')}.`
            );
          }
          commissionBasePaise = Math.min(outstandingPaise, commissionBasePaise);
        }

        if (targetPaise <= 0 || commissionBasePaise <= 0) {
          throw new Error('Payment amount must be greater than ₹0.');
        }
        if (commissionBasePaise > outstandingPaise) {
          throw new Error(
            `Overpayment rejected: Commission principal ₹${fromPaise(commissionBasePaise).toLocaleString('en-IN')} exceeds remaining balance of ₹${fromPaise(outstandingPaise).toLocaleString('en-IN')}.`
          );
        }

        return {
          amountINR: fromPaise(targetPaise),
          amountPaise: targetPaise,
          commissionBasePaise,
          resolvedInvoiceId: linkedInvoice?._id?.toString(),
          description: `FranchiseBridge Commission Settlement (${agreement.agreementNumber})`,
        };
      }

      if (!params.customAmountINR || params.customAmountINR <= 0) {
        throw new Error('Custom amount in INR is required for brokerage commission transactions.');
      }
      const amountINR = params.customAmountINR;
      const amountPaise = Math.round(amountINR * 100);

      return {
        amountINR,
        amountPaise,
        description: 'Franchise Expansion Brokerage Commission Settlement',
      };
    }

    if (!params.customAmountINR || params.customAmountINR <= 0) {
      throw new Error(`Custom amount required for payment purpose: ${params.purpose}`);
    }

    return {
      amountINR: params.customAmountINR,
      amountPaise: Math.round(params.customAmountINR * 100),
      description: `FranchiseBridge Service Payout (${params.purpose})`,
    };
  }

  /**
   * 1. Create Checkout Order
   * Creates an order with Razorpay REST API or Sandbox deterministic order when unconfigured.
   */
  public static async createOrder(params: CreateOrderParams): Promise<{
    transaction: IPaymentTransaction;
    orderId: string;
    keyId: string;
    amountINR: number;
    amountPaise: number;
    currency: string;
    isSandbox: boolean;
  }> {
    const { amountINR, amountPaise, commissionBasePaise, resolvedInvoiceId, description } =
      (await this.calculateOrderAmount(params)) as any;
    const effectiveInvoiceId = params.invoiceId || resolvedInvoiceId;
    const reservePaise = commissionBasePaise ?? amountPaise;

    const idempotencyKey = params.idempotencyKey || `idemp_${params.userId}_${Date.now()}_${Math.random()}`;

    // Check for existing transaction under this idempotency key
    const existing = await PaymentTransaction.findOne({ idempotencyKey });
    if (existing) {
      return {
        transaction: existing,
        orderId: existing.gatewayOrderId || `order_${existing.transactionReference}`,
        keyId: env.RAZORPAY_KEY_ID || 'rzp_test_placeholder_key',
        amountINR: existing.amount,
        amountPaise: existing.amountPaise,
        currency: existing.currency,
        isSandbox: existing.isSandbox,
      };
    }

    const isLive = this.isRazorpayLive();

    // Reuse active pending ('created') order for the same commission/amount within 15 minutes
    // to prevent duplicate balance reservations and duplicate Razorpay orders on retries/double-clicks.
    if (params.purpose === 'commission' && params.entityId && mongoose.connection.readyState === 1) {
      const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);
      const pendingOrderQuery: Record<string, any> = {
        user: params.userId,
        purpose: 'commission',
        entityId: params.entityId,
        status: 'created',
        amountPaise,
        isSandbox: !isLive,
        createdAt: { $gte: fifteenMinsAgo },
      };
      if (params.invoiceId) {
        pendingOrderQuery.invoiceId = params.invoiceId;
      }
      const existingPending = await PaymentTransaction.findOne(pendingOrderQuery).sort({ createdAt: -1 });
      if (existingPending && existingPending.gatewayOrderId) {
        return {
          transaction: existingPending,
          orderId: existingPending.gatewayOrderId,
          keyId: env.RAZORPAY_KEY_ID || 'rzp_test_placeholder_key',
          amountINR: existingPending.amount,
          amountPaise: existingPending.amountPaise,
          currency: existingPending.currency,
          isSandbox: existingPending.isSandbox,
        };
      }
    }

    // Atomic balance reservation for commission collections across online & offline channels
    let commissionReserved = false;
    if (params.purpose === 'commission' && params.entityId && mongoose.connection.readyState === 1) {
      const payerRoleHint: 'brand' | 'investor' =
        params.actorRole === 'investor' ? 'investor' : 'brand';
      const splitCheck = await checkSplitPayerAllocationLimit({
        agreementId: params.entityId,
        payerRole: payerRoleHint,
        amountPaise: reservePaise,
      });
      if (!splitCheck.allowed) {
        throw new Error(splitCheck.reason || 'Payment exceeds allocated payer share.');
      }
      const reservation = await reserveCommissionCollectionPaise(params.entityId, reservePaise);
      if (!reservation.reserved) {
        throw new Error(reservation.reason || 'Unable to reserve commission payment amount.');
      }
      commissionReserved = true;
    }

    const txRef = this.generateTransactionReference();
    let gatewayOrderId = '';

    if (isLive) {
      try {
        // Real Razorpay Orders REST API (TEST MODE enforced when RAZORPAY_MODE=test)
        const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
        const res = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: authHeader,
          },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            amount: amountPaise,
            currency: 'INR',
            receipt: txRef,
            notes: {
              userId: params.userId.toString(),
              purpose: params.purpose,
              entityId: params.entityId ? params.entityId.toString() : '',
              planId: params.planId || '',
              packageId: params.packageId || '',
              description,
              mode: env.RAZORPAY_MODE,
            },
          }),
        });

        if (!res.ok) {
          const errData: any = await res.json().catch(() => ({}));
          throw new Error(errData?.error?.description || `Razorpay order creation failed with status ${res.status}`);
        }

        const orderData: any = await res.json();
        gatewayOrderId = orderData.id;
      } catch (err: any) {
        if (commissionReserved && params.entityId) {
          await releaseCommissionReservationPaise(params.entityId, reservePaise).catch(() => null);
        }
        console.error('[PaymentService] Razorpay Order API Error:', err.message);
        throw err;
      }
    } else {
      if (env.isProduction) {
        if (commissionReserved && params.entityId) {
          await releaseCommissionReservationPaise(params.entityId, reservePaise).catch(() => null);
        }
        throw new Error('Payment gateway credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are unconfigured in production.');
      }
      // Configuration-ready sandbox test mode for local development/automated tests
      gatewayOrderId = `order_test_${Date.now()}_${Math.random().toString(36).substring(4, 10)}`;
    }

    let transaction: IPaymentTransaction;
    try {
      transaction = await PaymentTransaction.create({
        transactionReference: txRef,
        user: params.userId,
        purpose: params.purpose,
        entityType: params.entityType || (params.purpose === 'commission' ? 'CommissionAgreement' : undefined),
        entityId: params.entityId ? new Types.ObjectId(params.entityId.toString()) : undefined,
        amount: amountINR,
        amountPaise,
        currency: 'INR',
        status: 'created',
        gateway: 'razorpay',
        gatewayOrderId,
        idempotencyKey,
        retriedFromTransactionId: params.retriedFromTransactionId
          ? new Types.ObjectId(params.retriedFromTransactionId.toString())
          : undefined,
        invoiceId: effectiveInvoiceId ? new Types.ObjectId(effectiveInvoiceId.toString()) : undefined,
        isSandbox: !isLive,
        metadata: {
          description,
          planId: params.planId,
          packageId: params.packageId,
          billingInterval: params.billingInterval || 'monthly',
          razorpayMode: env.RAZORPAY_MODE,
          ...(commissionBasePaise ? { commissionBasePaise } : {}),
          ...params.metadata,
        },
      });
    } catch (createErr) {
      if (commissionReserved && params.entityId) {
        await releaseCommissionReservationPaise(params.entityId, reservePaise).catch(() => null);
      }
      throw createErr;
    }

    return {
      transaction,
      orderId: gatewayOrderId,
      keyId: env.RAZORPAY_KEY_ID || 'rzp_test_placeholder_key',
      amountINR,
      amountPaise,
      currency: 'INR',
      isSandbox: !isLive,
    };
  }

  /**
   * 2. Verify Payment Cryptographic Signature
   * Validates Razorpay payment signature using HMAC SHA-256.
   * In sandbox mode (when keys are unset), validates against sandbox signature format.
   */
  public static verifySignature(orderId: string, paymentId: string, signature: string): boolean {
    const isLive = this.isRazorpayLive();

    if (env.isProduction && !isLive) {
      // In production, missing credentials cannot verify payments
      return false;
    }

    if (isLive) {
      try {
        const generated = crypto
          .createHmac('sha256', env.RAZORPAY_KEY_SECRET!)
          .update(`${orderId}|${paymentId}`)
          .digest('hex');
        return crypto.timingSafeEqual(Buffer.from(generated), Buffer.from(signature));
      } catch {
        return false;
      }
    }

    // In sandbox test mode, verify deterministic HMAC SHA-256 using sandbox secret or configured key secret
    try {
      const secret = env.RAZORPAY_KEY_SECRET || env.JWT_SECRET || 'franchisebridge_sandbox_secret';
      const generated = crypto
        .createHmac('sha256', secret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');

      if (signature === generated) return true;
      if (env.NODE_ENV === 'test' && signature.startsWith('sig_test_')) return true;
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Verify Razorpay provider-side payment state via REST API when live/test keys are configured.
   * Ensures amount, currency, order_id, and provider capture state match the server transaction.
   */
  public static async verifyProviderPaymentStatus(params: {
    orderId: string;
    paymentId: string;
    expectedAmountPaise: number;
  }): Promise<{
    verified: boolean;
    method?: string;
    methodDetails?: Record<string, any>;
    status?: string;
    reason?: string;
  }> {
    if (!this.isRazorpayLive()) {
      return { verified: true };
    }

    try {
      const authHeader =
        'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}`, {
        method: 'GET',
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        return { verified: false, reason: `Provider lookup returned HTTP ${res.status}` };
      }

      const rp: any = await res.json();
      if (rp.order_id && rp.order_id !== params.orderId) {
        return { verified: false, reason: 'Provider payment order_id mismatch' };
      }
      if (Number(rp.amount) !== Number(params.expectedAmountPaise)) {
        return { verified: false, reason: 'Provider payment amount mismatch' };
      }
      if (String(rp.currency || '').toUpperCase() !== 'INR') {
        return { verified: false, reason: 'Provider currency mismatch' };
      }

      if (rp.status === 'authorized') {
        // Capture authorized payment explicitly in paise
        const capRes = await fetch(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}/capture`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: authHeader,
            },
            signal: AbortSignal.timeout(15000),
            body: JSON.stringify({
              amount: params.expectedAmountPaise,
              currency: 'INR',
            }),
          }
        );
        if (!capRes.ok) {
          return { verified: false, reason: 'Failed to capture authorized Razorpay payment' };
        }
      } else if (rp.status !== 'captured') {
        return { verified: false, reason: `Unexpected Razorpay payment status: ${rp.status}` };
      }

      return {
        verified: true,
        method: rp.method,
        status: 'captured',
        methodDetails: {
          method: rp.method,
          bank: rp.bank,
          wallet: rp.wallet,
          vpa: rp.vpa ? String(rp.vpa).replace(/(.{2}).+(@.+)/, '$1***$2') : undefined,
          cardLast4: rp.card?.last4,
          cardNetwork: rp.card?.network,
        },
      };
    } catch (err: any) {
      return { verified: false, reason: err?.message || 'Razorpay verification request failed' };
    }
  }

  /**
   * 3. Verify Webhook HMAC Signature
   */
  public static verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const secret = env.RAZORPAY_WEBHOOK_SECRET || (env.isProduction ? '' : env.JWT_SECRET);
    if (!secret || !signature) return false;

    try {
      const expected = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');

      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    } catch {
      return false;
    }
  }

  /**
   * 4. Fulfill & Capture Payment
   * Executed upon verified signature or valid webhook delivery.
   * Never marks payment successful based only on unverified frontend response.
   */
  public static async captureAndFulfill(params: {
    transactionId?: string | Types.ObjectId;
    transactionReference?: string;
    gatewayOrderId?: string;
    gatewayPaymentId: string;
    gatewaySignature?: string;
    paymentMethod?: string;
    paymentMethodDetails?: Record<string, any>;
    fromWebhook?: boolean;
    billingDetails?: any;
  }): Promise<{ transaction: IPaymentTransaction; invoice?: IInvoice }> {
    const query: any = {};
    if (params.transactionId) query._id = params.transactionId;
    else if (params.transactionReference) query.transactionReference = params.transactionReference;
    else throw new Error('Transaction identifier required to capture payment.');

    if (params.gatewayOrderId) {
      query.gatewayOrderId = params.gatewayOrderId;
    }

    const allowedSourceStatuses = params.fromWebhook
      ? ['created', 'authorized', 'pending', 'cancelled', 'failed']
      : ['created', 'authorized', 'pending'];

    // ------------------------------------------------------------------------
    // Atomic compare-and-swap to guarantee idempotency under concurrent webhook delivery
    // ------------------------------------------------------------------------
    const lockedTransaction = await PaymentTransaction.findOneAndUpdate(
      { ...query, status: { $in: allowedSourceStatuses } },
      {
        $set: {
          status: 'captured',
          gatewayPaymentId: params.gatewayPaymentId,
          ...(params.gatewaySignature ? { gatewaySignature: params.gatewaySignature } : {}),
          ...(params.paymentMethod ? { paymentMethod: params.paymentMethod } : {}),
          ...(params.paymentMethodDetails ? { paymentMethodDetails: params.paymentMethodDetails } : {}),
        },
      },
      { new: true }
    );

    if (!lockedTransaction) {
      // Either transaction does not exist, or it was ALREADY captured by a concurrent request
      const existing = await PaymentTransaction.findOne(query);
      if (!existing) throw new Error('Payment transaction record not found.');
      if (existing.status === 'captured') {
        const existingInvoice = existing.invoiceId ? await Invoice.findById(existing.invoiceId) : null;
        return { transaction: existing, invoice: existingInvoice || undefined };
      }
      throw new Error(`Cannot fulfill transaction in state: ${existing.status}`);
    }

    const transaction = lockedTransaction;
    const user = await User.findById(transaction.user);

    // ------------------------------------------------------------------------
    // Fulfill Entitlements Based on Purpose
    // ------------------------------------------------------------------------
    let subscriptionRef: Types.ObjectId | undefined;
    let commissionAgreementRef: Types.ObjectId | undefined;

    if (transaction.purpose === 'subscription' || transaction.purpose === 'investor_premium') {
      const planId = (transaction.metadata?.planId as any) || (transaction.purpose === 'investor_premium' ? 'investor_premium' : 'basic');
      const interval = (transaction.metadata?.billingInterval as any) || 'monthly';
      const planConfig = await EntitlementService.getPlanConfig(planId);

      const now = new Date();
      const periodEnd = new Date(now);
      if (interval === 'yearly') periodEnd.setFullYear(now.getFullYear() + 1);
      else periodEnd.setDate(now.getDate() + 30);

      const sub = await Subscription.findOneAndUpdate(
        { user: transaction.user, planType: planConfig.role },
        {
          user: transaction.user,
          planId: planConfig.id,
          planName: planConfig.name,
          planType: planConfig.role,
          status: 'active',
          billingInterval: interval,
          price: transaction.amount,
          pricePaise: transaction.amountPaise,
          currency: transaction.currency,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          limits: {
            maxBrands: planConfig.maxBrands,
            maxListings: planConfig.maxListings,
            monthlyLeadsLimit: planConfig.monthlyLeadsLimit,
            featuredListingSlots: planConfig.featuredListingSlots,
            analyticsTier: planConfig.analyticsTier,
            hasAdvancedFilters: planConfig.id === 'investor_premium',
            hasSavedSearches: planConfig.id === 'investor_premium',
            hasFddInsights: planConfig.id === 'investor_premium',
          },
          latestPaymentId: transaction._id,
          paymentMethod: 'razorpay',
        },
        { upsert: true, new: true }
      );

      subscriptionRef = sub._id as Types.ObjectId;
      await EntitlementService.refreshFranchisorUsage(transaction.user);
    } else if (transaction.purpose === 'featured_listing' && transaction.entityId) {
      // Activate featured listing entitlement
      const packageId = (transaction.metadata?.packageId as string) || '30_days';
      const settings = await PlatformSettings.findOne();
      const packages = settings?.featuredListingPackages?.length
        ? settings.featuredListingPackages
        : DEFAULT_FEATURED_PACKAGES;
      const pkg = packages.find((p: any) => p.id === packageId) || packages[1]; // default 30 days

      const now = new Date();
      const currentListing = await FranchiseListing.findById(transaction.entityId);
      const currentUntil = currentListing?.featuredUntil ? new Date(currentListing.featuredUntil) : null;
      const baseTime = (currentListing?.isFeatured && currentUntil && currentUntil.getTime() > now.getTime())
        ? currentUntil.getTime()
        : now.getTime();
      const featuredUntil = new Date(baseTime + pkg.durationDays * 24 * 60 * 60 * 1000);

      await FranchiseListing.findByIdAndUpdate(transaction.entityId, {
        isFeatured: true,
        featuredPackageId: pkg.id,
        featuredUntil,
        featuredApprovedBy: transaction.user,
        featuredPaymentId: transaction._id,
      });
    } else if (transaction.purpose === 'commission' && transaction.entityId) {
      // Link commission agreement settlement via single ledger source of truth
      const agreement = await CommissionAgreement.findById(transaction.entityId);
      if (agreement) {
        const existingRefPayment = await CommissionPayment.findOne({
          paymentReference: transaction.transactionReference,
        });
        const commissionCreditPaise =
          Number(transaction.metadata?.commissionBasePaise || 0) > 0
            ? Number(transaction.metadata?.commissionBasePaise)
            : transaction.amountPaise;

        let verifiedPaymentId: any = existingRefPayment?._id;
        if (!existingRefPayment) {
          const createdPay = await CommissionPayment.create({
            paymentReference: transaction.transactionReference,
            agreement: agreement._id,
            deal: agreement.deal,
            amount: fromPaise(commissionCreditPaise),
            amountPaise: commissionCreditPaise,
            currency: transaction.currency || 'INR',
            paymentMethod: 'RAZORPAY',
            paymentDate: new Date(),
            payerName: user?.fullName || 'Franchise Partner',
            payerRole: agreement.payer === 'investor' ? 'investor' : 'brand',
            receivedBy: transaction.user,
            status: 'VERIFIED',
            notes: `Settled via digital payment ${transaction.gatewayPaymentId || transaction.transactionReference}`,
            verifiedBy: transaction.user,
            verifiedAt: new Date(),
            paymentTransactionRef: transaction._id,
          });
          verifiedPaymentId = createdPay._id;
        }

        await recalculateAgreementLedger(agreement._id);
        if (verifiedPaymentId) {
          await BrokerCompensationService.creditEarningsForVerifiedPayment({
            commissionPaymentId: verifiedPaymentId,
            actorId: transaction.user,
          }).catch(() => console.error('[BrokerCompensation] Posting failed. Reconciliation required.'));
        }
        commissionAgreementRef = agreement._id as Types.ObjectId;
      }
    }

    // ------------------------------------------------------------------------
    // Generate / Synchronize Configurable Tax Invoice & Private PDF Receipt
    // ------------------------------------------------------------------------
    const sellerCfg = await getConfiguredBillingDetails();
    const gstRate = sellerCfg.taxEnabled ? sellerCfg.defaultGstRate : 0;
    const baseAmountPaise = roundHalfUp(transaction.amountPaise / (1 + gstRate));
    const baseAmount = fromPaise(baseAmountPaise);
    const gstAmountPaise = Math.max(0, transaction.amountPaise - baseAmountPaise);
    const gstAmount = fromPaise(gstAmountPaise);

    const billing = params.billingDetails || {
      fullName: user?.fullName || 'Platform Member',
      email: user?.email || 'billing@franchisebridge.com',
      phone: user?.phone || '',
      companyName: (transaction.metadata?.companyName as string) || '',
      billingAddress: sellerCfg.billingAddress || 'Registered Business Office',
      city: 'Mumbai',
      state: 'Maharashtra',
      country: 'India',
    };

    let invoice: IInvoice | null = null;
    if (transaction.invoiceId && mongoose.connection.readyState === 1) {
      const existingInv = await Invoice.findById(transaction.invoiceId);
      if (existingInv) {
        const newReceivedPaise = Math.min(
          existingInv.totalAmountPaise || toPaise(existingInv.totalAmount),
          (existingInv.amountReceivedPaise || 0) + transaction.amountPaise
        );
        const totalInvPaise = existingInv.totalAmountPaise || toPaise(existingInv.totalAmount);
        const newOutstandingPaise = Math.max(0, totalInvPaise - newReceivedPaise);
        existingInv.amountReceivedPaise = newReceivedPaise;
        existingInv.amountReceived = fromPaise(newReceivedPaise);
        existingInv.outstandingBalancePaise = newOutstandingPaise;
        existingInv.outstandingBalance = fromPaise(newOutstandingPaise);
        existingInv.paymentReference = transaction.gatewayPaymentId || transaction.transactionReference;
        existingInv.status = newOutstandingPaise === 0 ? 'paid' : 'partially_paid';
        if (newOutstandingPaise === 0) {
          existingInv.paidDate = new Date();
          existingInv.openCommissionSlot = undefined;
        }
        await existingInv.save();
        invoice = existingInv;
      }
    }

    if (!invoice) {
      invoice = await Invoice.create({
        invoiceNumber: this.generateInvoiceNumber(),
        invoiceType: 'tax_invoice',
        user: transaction.user,
        transaction: transaction._id,
        subscription: subscriptionRef,
        commissionAgreement: commissionAgreementRef,
        billingDetails: billing,
        sellerDetails: {
          legalName: sellerCfg.legalName,
          billingAddress: sellerCfg.billingAddress,
          state: sellerCfg.state,
          gstin: sellerCfg.gstin,
          taxLabel: sellerCfg.taxLabel,
          complianceNote: sellerCfg.complianceNote,
        },
        items: [
          {
            description: (transaction.metadata?.description as string) || `FranchiseBridge Service (${transaction.purpose})`,
            quantity: 1,
            unitPrice: baseAmount,
            unitPricePaise: baseAmountPaise,
            amount: baseAmount,
            amountPaise: baseAmountPaise,
          },
        ],
        subtotal: baseAmount,
        subtotalPaise: baseAmountPaise,
        gstRate,
        gstAmount,
        gstAmountPaise,
        totalAmount: transaction.amount,
        totalAmountPaise: transaction.amountPaise,
        amountReceived: transaction.amount,
        amountReceivedPaise: transaction.amountPaise,
        outstandingBalance: 0,
        outstandingBalancePaise: 0,
        paymentReference: transaction.gatewayPaymentId || transaction.transactionReference,
        currency: transaction.currency,
        status: 'paid',
        issuedDate: new Date(),
        paidDate: new Date(),
        notes: sellerCfg.complianceNote,
      });

      transaction.invoiceId = invoice._id as Types.ObjectId;
      await transaction.save();
    }

    // Generate PDF invoice & receipt in private storage when DB connected
    if (mongoose.connection.readyState === 1) {
      try {
        await InvoiceService.ensureInvoicePdf(invoice._id as Types.ObjectId);
        await InvoiceService.generateReceiptPdf({ transactionId: transaction._id as Types.ObjectId });
      } catch (pdfErr: any) {
        console.warn('[PaymentService] Non-fatal PDF generation notice:', pdfErr?.message);
      }

      try {
        await NotificationService.createNotification({
          recipient: transaction.user,
          type: 'payment_successful',
          title: 'Payment Captured & Receipt Ready',
          message: `Payment of INR ${transaction.amount.toLocaleString('en-IN')} (${transaction.transactionReference}) succeeded. Receipt & invoice ${invoice.invoiceNumber} are available for download.`,
          actionUrl: '/payments',
        });

        if (user?.email) {
          await EmailService.sendFinancialEventEmail({
            to: user.email,
            subject: `FranchiseBridge Payment Receipt: ${invoice.invoiceNumber}`,
            headline: 'Payment Successful',
            summary: `We have received your payment for ${transaction.metadata?.description || transaction.purpose}.`,
            details: [
              { label: 'Transaction Ref', value: transaction.transactionReference },
              { label: 'Invoice Number', value: invoice.invoiceNumber },
              { label: 'Amount Paid', value: `INR ${transaction.amount.toLocaleString('en-IN')}` },
              { label: 'Mode', value: transaction.isSandbox ? 'Test Sandbox' : 'Razorpay Test Checkout' },
            ],
            ctaUrl: `${env.CLIENT_URL}/payments`,
            ctaLabel: 'Download Receipt & Invoice',
          });
        }
      } catch {
        // Never fail capture on email transport error
      }
    }

    // Audit Log Entry
    await AuditLog.create({
      actor: transaction.user,
      actorRole: user?.role || 'user',
      actorEmail: user?.email || 'system@franchisebridge.internal',
      action: 'PAYMENT_CAPTURED',
      entityType: 'PaymentTransaction',
      entityId: transaction._id.toString(),
      details: {
        amount: transaction.amount,
        currency: transaction.currency,
        purpose: transaction.purpose,
        invoiceNumber: invoice.invoiceNumber,
        gatewayPaymentId: transaction.gatewayPaymentId,
      },
    });

    return { transaction, invoice };
  }

  /**
   * 4B. Mark payment cancelled cleanly and release any atomic commission reservation.
   */
  public static async markPaymentCancelled(params: {
    transactionReference: string;
    actorId: Types.ObjectId | string;
    actorRole: string;
    reason?: string;
  }): Promise<IPaymentTransaction> {
    const tx = await PaymentTransaction.findOne({ transactionReference: params.transactionReference });
    if (!tx) throw new Error('Payment transaction not found.');
    if (
      tx.user.toString() !== params.actorId.toString() &&
      params.actorRole !== 'admin' &&
      params.actorRole !== 'super_admin'
    ) {
      const err: any = new Error('Forbidden: Cannot cancel another user transaction.');
      err.statusCode = 403;
      throw err;
    }
    if (['captured', 'refunded', 'partially_refunded'].includes(tx.status)) {
      throw new Error(`Cannot cancel transaction already in '${tx.status}' state.`);
    }

    tx.status = 'cancelled';
    tx.cancelledAt = new Date();
    tx.cancellationReason = params.reason || 'Checkout dismissed by paying user';
    await tx.save();

    if (tx.purpose === 'commission' && tx.entityId && mongoose.connection.readyState === 1) {
      await recalculateAgreementLedger(tx.entityId);
    }

    const cancelActor = await User.findById(params.actorId).select('email').lean();
    await AuditLog.create({
      actor: params.actorId,
      actorRole: params.actorRole,
      actorEmail: cancelActor?.email || 'user@franchisebridge.internal',
      action: 'PAYMENT_CANCELLED',
      entityType: 'PaymentTransaction',
      entityId: tx._id.toString(),
      details: { transactionReference: tx.transactionReference, reason: tx.cancellationReason },
    });

    return tx;
  }

  /**
   * 4C. Mark payment failed cleanly, release reservation, and send failure alerts.
   */
  public static async markPaymentFailed(params: {
    transactionReference: string;
    actorId?: Types.ObjectId | string;
    actorRole?: string;
    failureCode?: string;
    failureReason?: string;
  }): Promise<IPaymentTransaction> {
    const tx = await PaymentTransaction.findOne({ transactionReference: params.transactionReference });
    if (!tx) throw new Error('Payment transaction not found.');

    if (
      params.actorId &&
      tx.user.toString() !== params.actorId.toString() &&
      params.actorRole !== 'admin' &&
      params.actorRole !== 'super_admin'
    ) {
      const err: any = new Error('Forbidden: Cannot update another user transaction.');
      err.statusCode = 403;
      throw err;
    }

    if (['captured', 'refunded', 'partially_refunded'].includes(tx.status)) {
      return tx;
    }

    tx.status = 'failed';
    tx.failureCode = params.failureCode || 'PAYMENT_FAILED';
    tx.failureReason = params.failureReason || 'Payment failed at gateway';
    await tx.save();

    if (tx.purpose === 'commission' && tx.entityId && mongoose.connection.readyState === 1) {
      await recalculateAgreementLedger(tx.entityId);
    }

    let failedActorEmail = 'webhook@razorpay.internal';
    if (mongoose.connection.readyState === 1) {
      const u = await User.findById(tx.user).lean();
      if (u?.email) failedActorEmail = u.email;
      await NotificationService.createNotification({
        recipient: tx.user,
        type: 'payment_failed',
        title: 'Payment Failed',
        message: `Your payment of INR ${tx.amount.toLocaleString('en-IN')} (${tx.transactionReference}) failed: ${tx.failureReason}. You may retry from your Payments dashboard.`,
        actionUrl: '/payments',
      });
      if (u?.email) {
        await EmailService.sendFinancialEventEmail({
          to: u.email,
          subject: `FranchiseBridge Payment Failed: ${tx.transactionReference}`,
          headline: 'Payment Attempt Unsuccessful',
          summary: 'Your recent payment attempt did not complete. No funds were credited.',
          details: [
            { label: 'Reference', value: tx.transactionReference },
            { label: 'Amount', value: `INR ${tx.amount.toLocaleString('en-IN')}` },
            { label: 'Reason', value: tx.failureReason || 'Declined by provider' },
          ],
          ctaUrl: `${env.CLIENT_URL}/payments`,
          ctaLabel: 'Retry Payment',
        });
      }
    }

    await AuditLog.create({
      actor: params.actorId || tx.user,
      actorRole: params.actorRole || 'user',
      actorEmail: failedActorEmail,
      action: 'PAYMENT_FAILED',
      entityType: 'PaymentTransaction',
      entityId: tx._id.toString(),
      details: {
        transactionReference: tx.transactionReference,
        failureCode: tx.failureCode,
        failureReason: tx.failureReason,
      },
    });

    return tx;
  }

  /**
   * 5. Hardened Idempotent Webhook Handler with event audit trail & out-of-order safety.
   * Supports: payment.authorized, payment.captured, order.paid, payment.failed,
   * refund.created, refund.processed, refund.failed.
   */
  public static async handleWebhookEvent(
    event: string,
    payload: any,
    options?: { eventId?: string; signatureVerified?: boolean }
  ): Promise<{ handled: boolean; status: string; eventId: string }> {
    const paymentEntity = payload?.payment?.entity;
    const orderEntity = payload?.order?.entity;
    const refundEntity = payload?.refund?.entity;

    const gatewayOrderId = paymentEntity?.order_id || orderEntity?.id;
    const gatewayPaymentId = paymentEntity?.id || refundEntity?.payment_id;
    const gatewayRefundId = refundEntity?.id;
    const eventId =
      options?.eventId ||
      `wh_${event}_${gatewayPaymentId || gatewayOrderId || gatewayRefundId || 'unknown'}_${
        paymentEntity?.created_at || refundEntity?.created_at || orderEntity?.created_at || Date.now()
      }`;

    let webhookRecord: any = null;
    if (mongoose.connection.readyState === 1) {
      const existingEvent = await WebhookEvent.findOne({ eventId });
      if (existingEvent && existingEvent.processingStatus === 'processed') {
        await WebhookEvent.updateOne({ _id: existingEvent._id }, { $inc: { attempts: 1 } });
        return { handled: true, status: 'ignored_duplicate', eventId };
      }

      webhookRecord =
        existingEvent ||
        (await WebhookEvent.create({
          eventId,
          provider: 'razorpay',
          eventType: event,
          signatureVerified: Boolean(options?.signatureVerified),
          processingStatus: 'received',
          gatewayOrderId,
          gatewayPaymentId,
          gatewayRefundId,
          payloadSummary: {
            event,
            amountPaise: paymentEntity?.amount || orderEntity?.amount || refundEntity?.amount,
            currency: paymentEntity?.currency || orderEntity?.currency,
            method: paymentEntity?.method,
            status: paymentEntity?.status || refundEntity?.status,
          },
        }));
    }

    const markEvent = async (
      status: 'processed' | 'ignored_duplicate' | 'ignored_out_of_order' | 'failed',
      txId?: Types.ObjectId,
      errMsg?: string
    ) => {
      if (webhookRecord) {
        webhookRecord.processingStatus = status;
        if (txId) webhookRecord.transactionRef = txId;
        if (errMsg) webhookRecord.lastError = errMsg;
        webhookRecord.processedAt = new Date();
        await webhookRecord.save();
      }
      return { handled: status !== 'failed', status, eventId };
    };

    try {
      if (event === 'payment.authorized') {
        if (!gatewayOrderId) return await markEvent('ignored_out_of_order');
        const tx = await PaymentTransaction.findOne({ gatewayOrderId });
        if (!tx) return await markEvent('ignored_out_of_order');

        // Out-of-order guard: never downgrade captured / refunded transactions
        if (['captured', 'refunded', 'partially_refunded'].includes(tx.status)) {
          return await markEvent('ignored_out_of_order', tx._id as Types.ObjectId);
        }

        tx.status = 'authorized';
        tx.gatewayPaymentId = gatewayPaymentId || tx.gatewayPaymentId;
        tx.paymentMethod = paymentEntity?.method || tx.paymentMethod;
        tx.paymentMethodDetails = {
          method: paymentEntity?.method,
          bank: paymentEntity?.bank,
          wallet: paymentEntity?.wallet,
          vpa: paymentEntity?.vpa ? String(paymentEntity.vpa).replace(/(.{2}).+(@.+)/, '$1***$2') : undefined,
        };
        if (!tx.webhookEvents?.includes(eventId)) tx.webhookEvents = [...(tx.webhookEvents || []), eventId];
        await tx.save();

        if (mongoose.connection.readyState === 1) {
          await NotificationService.createNotification({
            recipient: tx.user,
            type: 'payment_pending',
            title: 'Payment Authorized - Awaiting Capture',
            message: `Your payment ${tx.transactionReference} is authorized and awaiting capture confirmation.`,
            actionUrl: '/payments',
          });
        }
        return await markEvent('processed', tx._id as Types.ObjectId);
      }

      if (event === 'payment.captured' || event === 'order.paid') {
        const orderId = gatewayOrderId;
        const paymentId = gatewayPaymentId || `pay_wh_${Date.now()}`;
        if (!orderId) return await markEvent('ignored_out_of_order');

        const transaction = await PaymentTransaction.findOne({ gatewayOrderId: orderId });
        if (!transaction) {
          return await markEvent('ignored_out_of_order');
        }

        await this.captureAndFulfill({
          transactionId: transaction._id as Types.ObjectId,
          gatewayPaymentId: paymentId,
          paymentMethod: paymentEntity?.method,
          fromWebhook: true,
          paymentMethodDetails: paymentEntity
            ? {
                method: paymentEntity.method,
                bank: paymentEntity.bank,
                wallet: paymentEntity.wallet,
                vpa: paymentEntity.vpa
                  ? String(paymentEntity.vpa).replace(/(.{2}).+(@.+)/, '$1***$2')
                  : undefined,
              }
            : undefined,
        });

        await PaymentTransaction.updateOne(
          { _id: transaction._id },
          { $addToSet: { webhookEvents: eventId } }
        );

        return await markEvent('processed', transaction._id as Types.ObjectId);
      }

      if (event === 'payment.failed') {
        if (!gatewayOrderId) return await markEvent('ignored_out_of_order');
        const transaction = await PaymentTransaction.findOne({ gatewayOrderId });
        if (!transaction) return await markEvent('ignored_out_of_order');

        if (['captured', 'refunded', 'partially_refunded'].includes(transaction.status)) {
          return await markEvent('ignored_out_of_order', transaction._id as Types.ObjectId);
        }

        await this.markPaymentFailed({
          transactionReference: transaction.transactionReference,
          failureCode: paymentEntity?.error_code || 'GATEWAY_FAILED',
          failureReason: paymentEntity?.error_description || 'Payment rejected by bank or card issuer',
        });

        return await markEvent('processed', transaction._id as Types.ObjectId);
      }

      if (event === 'refund.created') {
        const tx = gatewayPaymentId
          ? await PaymentTransaction.findOne({ gatewayPaymentId })
          : gatewayOrderId
          ? await PaymentTransaction.findOne({ gatewayOrderId })
          : null;
        if (!tx) return await markEvent('ignored_out_of_order');

        await AuditLog.create({
          actor: tx.user,
          actorRole: 'system',
          actorEmail: 'webhook@razorpay.internal',
          action: 'WEBHOOK_REFUND_CREATED',
          entityType: 'PaymentTransaction',
          entityId: tx._id.toString(),
          details: { eventId, gatewayRefundId, amountPaise: refundEntity?.amount },
        });
        return await markEvent('processed', tx._id as Types.ObjectId);
      }

      if (event === 'refund.processed') {
        const tx = gatewayPaymentId
          ? await PaymentTransaction.findOne({ gatewayPaymentId })
          : gatewayOrderId
          ? await PaymentTransaction.findOne({ gatewayOrderId })
          : null;
        if (!tx) return await markEvent('ignored_out_of_order');

        // Out-of-order guard: if refund.processed arrives before payment.captured, fulfill capture first safely
        if (['created', 'authorized', 'pending'].includes(tx.status)) {
          await this.captureAndFulfill({
            transactionId: tx._id as Types.ObjectId,
            gatewayPaymentId: gatewayPaymentId || tx.gatewayPaymentId || `pay_wh_${Date.now()}`,
            fromWebhook: true,
          });
        }

        const refundAmount = refundEntity?.amount ? refundEntity.amount / 100 : tx.amount;
        const reason = refundEntity?.notes?.reason || 'Refund processed via Razorpay webhook';

        await this.processRefund(tx._id, reason, tx.user, refundAmount, gatewayRefundId);
        return await markEvent('processed', tx._id as Types.ObjectId);
      }

      if (event === 'refund.failed') {
        const tx = gatewayPaymentId ? await PaymentTransaction.findOne({ gatewayPaymentId }) : null;
        if (tx) {
          await AuditLog.create({
            actor: tx.user,
            actorRole: 'system',
            actorEmail: 'webhook@razorpay.internal',
            action: 'WEBHOOK_REFUND_FAILED',
            entityType: 'PaymentTransaction',
            entityId: tx._id.toString(),
            details: { eventId, gatewayRefundId, reason: refundEntity?.status },
          });
        }
        return await markEvent('processed', tx?._id as Types.ObjectId | undefined);
      }

      return await markEvent('processed');
    } catch (err: any) {
      await markEvent('failed', undefined, err?.message);
      throw err;
    }
  }

  /**
   * 6. Process Manual / Gateway Refund
   * Supports multiple partial refunds, tracking cumulative refunded amount, remaining balance,
   * gateway refund ID deduplication, and conditional entitlement revocation.
   */
  public static async processRefund(
    transactionId: string | Types.ObjectId,
    reason: string,
    adminUserId: string | Types.ObjectId,
    amountINR?: number,
    gatewayRefundId?: string
  ): Promise<IPaymentTransaction> {
    const existing = await PaymentTransaction.findById(transactionId);
    if (!existing) throw new Error('Transaction record not found');

    // 1. Idempotency: if this exact gateway refund was already recorded, return immediately
    if (gatewayRefundId) {
      if (
        existing.refunds?.some((r) => r.refundId === gatewayRefundId) ||
        existing.refund?.refundId === gatewayRefundId
      ) {
        return existing;
      }
    }

    // 2. Validate state
    if ((existing.status as string) === 'refunded') {
      return existing; // idempotent if already fully refunded
    }

    if (existing.status !== 'captured' && existing.status !== 'partially_refunded') {
      throw new Error(`Cannot refund transaction with status ${existing.status}`);
    }

    // 3. Calculate current refunded total and remaining balance
    const currentRefunded =
      existing.refundedAmount !== undefined && existing.refundedAmount > 0
        ? existing.refundedAmount
        : existing.refund?.amount || 0;

    const currentRemaining =
      existing.remainingAmount !== undefined
        ? existing.remainingAmount
        : Math.max(0, existing.amount - currentRefunded);

    if (currentRemaining <= 0) {
      return existing; // Already fully refunded
    }

    if (amountINR !== undefined) {
      if (amountINR <= 0) {
        throw new Error('Refund amount must be greater than zero.');
      }
      if (amountINR > currentRemaining) {
        throw new Error(
          `Refund amount cannot exceed captured transaction amount or remaining refundable balance of ₹${currentRemaining} (Captured: ₹${existing.amount}, Already Refunded: ₹${currentRefunded}).`
        );
      }
    }

    const thisRefundAmount = amountINR !== undefined ? amountINR : currentRemaining;
    const newRefundedAmount = Math.round((currentRefunded + thisRefundAmount) * 100) / 100;
    const newRemainingAmount = Math.max(0, Math.round((existing.amount - newRefundedAmount) * 100) / 100);
    const isFullRefund = newRemainingAmount === 0 || newRefundedAmount >= existing.amount;
    const nextStatus: PaymentStatus = isFullRefund ? 'refunded' : 'partially_refunded';

    let resolvedGatewayRefundId = gatewayRefundId;
    if (
      !resolvedGatewayRefundId &&
      this.isRazorpayLive() &&
      existing.gatewayPaymentId &&
      !existing.gatewayPaymentId.startsWith('pay_test_') &&
      !existing.gatewayPaymentId.startsWith('pay_sim_') &&
      !existing.gatewayPaymentId.startsWith('pay_wh_')
    ) {
      const authHeader =
        'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const rpRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(existing.gatewayPaymentId)}/refund`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: authHeader,
          },
          body: JSON.stringify({
            amount: Math.round(thisRefundAmount * 100),
            notes: {
              reason,
              transactionReference: existing.transactionReference,
            },
          }),
        }
      );
      if (!rpRes.ok) {
        const errBody: any = await rpRes.json().catch(() => ({}));
        throw new Error(errBody?.error?.description || `Razorpay refund failed (HTTP ${rpRes.status})`);
      }
      const rpRefundData: any = await rpRes.json();
      resolvedGatewayRefundId = rpRefundData.id;
    }

    const refundId =
      resolvedGatewayRefundId ||
      `rfnd_manual_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const refundRecord: IRefundDetail = {
      refundId,
      amount: thisRefundAmount,
      amountPaise: Math.round(thisRefundAmount * 100),
      reason,
      refundedAt: new Date(),
      refundedBy: adminUserId ? new Types.ObjectId(adminUserId.toString()) : undefined,
    };

    // 4. Atomic compare-and-swap update
    const lockedTransaction = await PaymentTransaction.findOneAndUpdate(
      {
        _id: transactionId,
        status: { $in: ['captured', 'partially_refunded'] },
      },
      {
        $set: {
          status: nextStatus,
          refundedAmount: newRefundedAmount,
          remainingAmount: newRemainingAmount,
          refund: refundRecord,
        },
        $push: {
          refunds: refundRecord,
        },
      },
      { new: true }
    );

    if (!lockedTransaction) {
      const recheck = await PaymentTransaction.findById(transactionId);
      if (recheck?.refunds?.some((r) => r.refundId === refundId)) return recheck;
      if (recheck && recheck.status === 'refunded') return recheck;
      throw new Error(`Cannot refund transaction in state: ${recheck?.status}`);
    }

    const transaction = lockedTransaction;

    // 5. Update linked invoice status & issue Credit Note when connected to live DB
    if (transaction.invoiceId) {
      await Invoice.findByIdAndUpdate(transaction.invoiceId, {
        status: isFullRefund ? 'refunded' : 'partially_refunded',
      });
      if (mongoose.connection.readyState === 1) {
        try {
          await InvoiceService.createCreditNoteForRefund({
            originalInvoiceId: transaction.invoiceId,
            refundAmountINR: thisRefundAmount,
            reason,
            actorId: adminUserId,
          });
        } catch {
          // Do not fail refund on credit note PDF side-effect
        }
      }
    }

    // 6. Entitlement & Commission Revocation: Full refund revokes entitlements; partial or full refund updates commission ledger
    if (transaction.purpose === 'commission' && transaction.entityId) {
      const linkedPayment = await CommissionPayment.findOne({
        $or: [
          { paymentTransactionRef: transaction._id },
          { paymentReference: transaction.transactionReference },
        ],
      });
      if (linkedPayment) {
        const txGrossPaise = Math.max(1, transaction.amountPaise || toPaise(transaction.amount || 1));
        const paymentPrincipalPaise = linkedPayment.amountPaise || Math.round(linkedPayment.amount * 100);
        const grossRefundPaise = Math.round(thisRefundAmount * 100);
        const refPrincipalPaise = Math.min(
          paymentPrincipalPaise,
          Math.round((paymentPrincipalPaise * grossRefundPaise) / txGrossPaise)
        );
        linkedPayment.refundedAmountPaise = Math.min(
          paymentPrincipalPaise,
          (linkedPayment.refundedAmountPaise || 0) + refPrincipalPaise
        );
        linkedPayment.refundedAmount = linkedPayment.refundedAmountPaise / 100;
        linkedPayment.refunds.push({
          refundId,
          amount: fromPaise(refPrincipalPaise),
          amountPaise: refPrincipalPaise,
          type: 'refund',
          reason: reason || 'Gateway refund processed',
          processedBy: adminUserId ? new Types.ObjectId(adminUserId.toString()) : transaction.user,
          processedAt: new Date(),
        });
        linkedPayment.status = isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        await linkedPayment.save();
        await recalculateAgreementLedger(transaction.entityId);
        await BrokerCompensationService.reverseEarningsForRefund({
          commissionPaymentId: linkedPayment._id,
          refundId,
          refundPrincipalPaise: refPrincipalPaise,
          reason: reason || 'Gateway refund processed',
          actorId: adminUserId,
        }).catch(() => console.error('[BrokerCompensation] Posting failed. Reconciliation required.'));
      }
    } else if (isFullRefund) {
      if (transaction.purpose === 'subscription' || transaction.purpose === 'investor_premium') {
        await Subscription.findOneAndUpdate(
          { user: transaction.user, status: 'active' },
          {
            planId: 'free',
            planName: 'Free Starter',
            status: 'active',
            canceledAt: new Date(),
          }
        );
      } else if (transaction.purpose === 'featured_listing' && transaction.entityId) {
        await FranchiseListing.findByIdAndUpdate(transaction.entityId, {
          isFeatured: false,
          featuredUntil: new Date(),
        });
      }
    }

    // 7. Notification, Email & Audit Log Entry
    if (mongoose.connection.readyState === 1) {
      try {
        await NotificationService.createNotification({
          recipient: transaction.user,
          type: 'refund_processed',
          title: 'Payment Refund Processed',
          message: `Refund of INR ${thisRefundAmount.toLocaleString('en-IN')} (${refundId}) for ${transaction.transactionReference} has been processed.`,
          actionUrl: '/payments',
        });
        const refundedUser = await User.findById(transaction.user).lean();
        if (refundedUser?.email) {
          await EmailService.sendFinancialEventEmail({
            to: refundedUser.email,
            subject: `FranchiseBridge Refund Processed: ${transaction.transactionReference}`,
            headline: isFullRefund ? 'Full Refund Processed' : 'Partial Refund Processed',
            summary: `Your refund has been recorded and a credit note has been issued.`,
            details: [
              { label: 'Original Transaction', value: transaction.transactionReference },
              { label: 'Refund Reference', value: refundId },
              { label: 'Refund Amount', value: `INR ${thisRefundAmount.toLocaleString('en-IN')}` },
              { label: 'Reason', value: reason },
            ],
            ctaUrl: `${env.CLIENT_URL}/payments`,
            ctaLabel: 'View Credit Note & Ledger',
          });
        }
      } catch {
        // Non-fatal notification
      }
    }

    const adminUser = adminUserId ? await User.findById(adminUserId) : null;
    await AuditLog.create({
      actor: adminUserId || new Types.ObjectId(),
      actorRole: adminUser?.role || 'system',
      actorEmail: adminUser?.email || 'system@franchisebridge.com',
      action: isFullRefund ? 'PAYMENT_REFUNDED' : 'PAYMENT_PARTIALLY_REFUNDED',
      entityType: 'PaymentTransaction',
      entityId: transaction._id.toString(),
      details: {
        refundAmount: thisRefundAmount,
        cumulativeRefunded: newRefundedAmount,
        remainingRefundable: newRemainingAmount,
        isFullRefund,
        refundId,
        reason,
        originalTransactionRef: transaction.transactionReference,
      },
    });

    return transaction;
  }

  /**
   * 7. Admin Revenue Ledger Metrics
   * Aggregates actual captured payments, successful subscription revenue, pending payments,
   * failed payments, refunds, brokerage fees, contractual success fees, and projected commissions.
   *
   * Invariants:
   * - A transaction that was captured and later refunded remains part of historical gross collections.
   * - Refunds are subtracted exactly once when calculating net collections.
   * - Pending and failed payments are excluded from revenue.
   * - Projected commissions are never included in captured revenue.
   */
  public static async getRevenueDashboardMetrics(): Promise<{
    capturedRevenueINR: number;
    grossCapturedCollectionsINR: number;
    totalRefundedINR: number;
    netCollectedAmountINR: number;
    netRevenueINR: number;
    subscriptionRevenueINR: number;
    investorPremiumRevenueINR: number;
    franchisorSubscriptionRevenueINR: number;
    brokerageRevenueINR: number;
    featuredListingRevenueINR: number;
    pendingRevenueINR: number;
    failedRevenueINR: number;
    refundedRevenueINR: number;
    projectedCommissionsINR: number;
    activeSubscriptionsCount: number;
    activeFeaturedListingsCount: number;
    recentTransactions: IPaymentTransaction[];
    // Phase C unified financial monitoring extensions
    onlineCollectionINR?: number;
    offlineCollectionINR?: number;
    earnedCommissionINR?: number;
    outstandingCommissionINR?: number;
    pendingVerificationINR?: number;
    pendingVerificationCount?: number;
    failedPaymentsCount?: number;
    overdueInvoicesCount?: number;
    overdueInvoicesAmountINR?: number;
    webhooksProcessedCount?: number;
    webhooksFailedCount?: number;
    razorpayMode?: string;
    recentInvoices?: any[];
    recentWebhooks?: any[];
    pendingOfflinePayments?: any[];
  }> {
    const transactions = await PaymentTransaction.find().sort({ createdAt: -1 });

    let grossCapturedCollectionsINR = 0;
    let subscriptionRevenueINR = 0;
    let investorPremiumRevenueINR = 0;
    let franchisorSubscriptionRevenueINR = 0;
    let brokerageRevenueINR = 0;
    let featuredListingRevenueINR = 0;
    let pendingRevenueINR = 0;
    let failedRevenueINR = 0;
    let failedPaymentsCount = 0;
    let totalRefundedINR = 0;

    for (const tx of transactions) {
      const wasCaptured =
        tx.status === 'captured' ||
        tx.status === 'partially_refunded' ||
        tx.status === 'refunded';

      if (wasCaptured) {
        grossCapturedCollectionsINR += tx.amount;

        if (tx.purpose === 'investor_premium' || tx.metadata?.planId === 'investor_premium') {
          investorPremiumRevenueINR += tx.amount;
          subscriptionRevenueINR += tx.amount;
        } else if (tx.purpose === 'subscription') {
          franchisorSubscriptionRevenueINR += tx.amount;
          subscriptionRevenueINR += tx.amount;
        } else if (tx.purpose === 'commission') {
          brokerageRevenueINR += tx.amount;
        } else if (tx.purpose === 'featured_listing') {
          featuredListingRevenueINR += tx.amount;
        }

        if (tx.refundedAmount && tx.refundedAmount > 0) {
          totalRefundedINR += tx.refundedAmount;
        } else if (tx.refund?.amount) {
          totalRefundedINR += tx.refund.amount;
        } else if (tx.status === 'refunded') {
          totalRefundedINR += tx.amount;
        }
      } else if (tx.status === 'pending' || tx.status === 'created' || tx.status === 'authorized') {
        pendingRevenueINR += tx.amount;
      } else if (tx.status === 'failed') {
        failedRevenueINR += tx.amount;
        failedPaymentsCount += 1;
      }
    }

    const netCollectedAmountINR = Math.max(0, grossCapturedCollectionsINR - totalRefundedINR);

    // Commission agreements projected, earned, outstanding & channel split
    const agreements = await CommissionAgreement.find();
    let projectedCommissionsINR = 0;
    let earnedCommissionINR = 0;
    let outstandingCommissionINR = 0;
    for (const ag of agreements) {
      if (ag.status === 'CANCELLED' || ag.status === 'TERMINATED') continue;
      projectedCommissionsINR += ag.expectedCommission || 0;
      earnedCommissionINR += ag.earnedCommission || 0;
      outstandingCommissionINR += ag.pendingCommission || 0;
      if (ag.receivedRevenue && !brokerageRevenueINR) {
        brokerageRevenueINR += ag.receivedRevenue;
      }
    }

    const activeSubscriptionsCount = await Subscription.countDocuments({
      status: 'active',
      planId: { $ne: 'free' },
    });

    const now = new Date();
    const activeFeaturedListingsCount = await FranchiseListing.countDocuments({
      isFeatured: true,
      $or: [{ featuredUntil: { $exists: false } }, { featuredUntil: { $gt: now } }],
    });

    // Live DB-backed extended metrics (skipped cleanly when running under non-DB Vitest unit mocks)
    let onlineCollectionINR = netCollectedAmountINR;
    let offlineCollectionINR = 0;
    let pendingVerificationINR = 0;
    let pendingVerificationCount = 0;
    let overdueInvoicesCount = 0;
    let overdueInvoicesAmountINR = 0;
    let webhooksProcessedCount = 0;
    let webhooksFailedCount = 0;
    let recentInvoices: any[] = [];
    let recentWebhooks: any[] = [];
    let pendingOfflinePayments: any[] = [];

    if (mongoose.connection.readyState === 1) {
      const [allCommPayments, overdueInvoices, rInv, rWh, whProc, whFail] = await Promise.all([
        CommissionPayment.find().populate('agreement', 'agreementNumber payer').sort({ createdAt: -1 }).lean(),
        Invoice.find({ status: 'overdue', invoiceType: { $ne: 'credit_note' } }).lean(),
        Invoice.find().sort({ createdAt: -1 }).limit(15).lean(),
        WebhookEvent.find().sort({ createdAt: -1 }).limit(15).lean(),
        WebhookEvent.countDocuments({ processingStatus: 'processed' }),
        WebhookEvent.countDocuments({ processingStatus: 'failed' }),
      ]);

      for (const cp of allCommPayments) {
        const isOnline = cp.paymentMethod === 'RAZORPAY' || Boolean(cp.paymentTransactionRef);
        if (['SUBMITTED_FOR_VERIFICATION', 'PENDING', 'INITIATED'].includes(cp.status)) {
          pendingVerificationINR += cp.amount || 0;
          pendingVerificationCount += 1;
          pendingOfflinePayments.push(cp);
        } else if (['VERIFIED', 'PARTIALLY_REFUNDED'].includes(cp.status) && !isOnline) {
          offlineCollectionINR += Math.max(0, (cp.amount || 0) - (cp.refundedAmount || 0));
        }
      }

      onlineCollectionINR = netCollectedAmountINR;
      overdueInvoicesCount = overdueInvoices.length;
      overdueInvoicesAmountINR = overdueInvoices.reduce(
        (sum, inv) => sum + (inv.outstandingBalance || inv.totalAmount || 0),
        0
      );
      webhooksProcessedCount = whProc;
      webhooksFailedCount = whFail;
      recentInvoices = rInv;
      recentWebhooks = rWh;
    }

    return {
      capturedRevenueINR: grossCapturedCollectionsINR,
      grossCapturedCollectionsINR,
      totalRefundedINR,
      netCollectedAmountINR,
      netRevenueINR: netCollectedAmountINR,
      subscriptionRevenueINR,
      investorPremiumRevenueINR,
      franchisorSubscriptionRevenueINR,
      brokerageRevenueINR,
      featuredListingRevenueINR,
      pendingRevenueINR,
      failedRevenueINR,
      refundedRevenueINR: totalRefundedINR,
      projectedCommissionsINR,
      activeSubscriptionsCount,
      activeFeaturedListingsCount,
      recentTransactions: transactions.slice(0, 15),
      onlineCollectionINR,
      offlineCollectionINR,
      earnedCommissionINR,
      outstandingCommissionINR,
      pendingVerificationINR,
      pendingVerificationCount,
      failedPaymentsCount,
      overdueInvoicesCount,
      overdueInvoicesAmountINR,
      webhooksProcessedCount,
      webhooksFailedCount,
      razorpayMode: env.RAZORPAY_MODE,
      recentInvoices,
      recentWebhooks,
      pendingOfflinePayments,
    };
  }

  /**
   * Format accurate gateway mode label from persisted transaction metadata.
   */
  public static getGatewayModeLabel(tx: any): 'Sandbox' | 'Razorpay Test' | 'Razorpay Live' | 'Unknown' {
    if (!tx) return 'Unknown';
    if (tx.isSandbox) return 'Sandbox';
    const mode = tx.metadata?.razorpayMode;
    if (mode === 'test') return 'Razorpay Test';
    if (mode === 'live') return 'Razorpay Live';
    return 'Unknown';
  }

  /**
   * Reconcile stale pending ('created') orders older than maxAgeMinutes.
   * Always checks Razorpay provider order/payments state before releasing any reservation.
   */
  public static async reconcileStalePendingOrders(params?: {
    maxAgeMinutes?: number;
    actorId?: Types.ObjectId | string;
    actorRole?: string;
  }): Promise<{
    scanned: number;
    reconciledPaid: number;
    expiredReleased: number;
    skippedProviderError: number;
    skippedAuthorized: number;
  }> {
    const maxAgeMinutes = Math.max(5, Number(params?.maxAgeMinutes ?? 15));
    const cutoff = new Date(Date.now() - maxAgeMinutes * 60 * 1000);
    const now = new Date();
    const leaseExpiry = new Date(now.getTime() + 2 * 60 * 1000);

    const staleOrders = await PaymentTransaction.find({
      status: 'created',
      createdAt: { $lte: cutoff },
      $or: [
        { 'metadata.reconciliationLeaseUntil': { $exists: false } },
        { 'metadata.reconciliationLeaseUntil': { $lte: now.toISOString() } },
      ],
    })
      .sort({ createdAt: 1 })
      .limit(50);

    let reconciledPaid = 0;
    let expiredReleased = 0;
    let skippedProviderError = 0;
    let skippedAuthorized = 0;

    for (const tx of staleOrders) {
      // Acquire short-lived atomic lease per transaction so concurrent sweeps cannot double-process
      const claimed = await PaymentTransaction.findOneAndUpdate(
        {
          _id: tx._id,
          status: 'created',
          $or: [
            { 'metadata.reconciliationLeaseUntil': { $exists: false } },
            { 'metadata.reconciliationLeaseUntil': { $lte: now.toISOString() } },
          ],
        },
        { $set: { 'metadata.reconciliationLeaseUntil': leaseExpiry.toISOString() } },
        { new: true }
      );
      if (!claimed) {
        continue;
      }

      try {
        let providerPayments: any[] | null = null;
        if (!claimed.isSandbox && claimed.gatewayOrderId) {
          if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
            skippedProviderError++;
            continue;
          }
          try {
            const authHeader =
              'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
            const res = await fetch(
              `https://api.razorpay.com/v1/orders/${encodeURIComponent(claimed.gatewayOrderId)}/payments`,
              {
                method: 'GET',
                headers: { Authorization: authHeader },
                signal: AbortSignal.timeout(15000),
              }
            );
            if (!res.ok) {
              skippedProviderError++;
              continue;
            }
            const data: any = await res.json().catch(() => ({}));
            providerPayments = Array.isArray(data?.items) ? data.items : [];
          } catch {
            skippedProviderError++;
            continue;
          }
        }

        const captured = providerPayments?.find((p: any) => p && p.status === 'captured');
        if (captured) {
          const fulfilled = await this.captureAndFulfill({
            transactionReference: claimed.transactionReference,
            gatewayOrderId: claimed.gatewayOrderId || captured.order_id,
            gatewayPaymentId: captured.id,
            gatewaySignature: 'reconciled_via_provider_order_check',
            paymentMethod: captured.method,
          }).catch(() => null);
          if (fulfilled) {
            reconciledPaid++;
          } else {
            skippedProviderError++;
          }
          continue;
        }

        const authorized = providerPayments?.find((p: any) => p && p.status === 'authorized');
        if (authorized) {
          // Authorized but not yet captured — never release reservation prematurely
          skippedAuthorized++;
          skippedProviderError++;
          continue;
        }

        // Atomic transition from 'created' -> 'cancelled' prevents duplicate reservation releases
        const cancelledTx = await PaymentTransaction.findOneAndUpdate(
          { _id: claimed._id, status: 'created' },
          {
            $set: {
              status: 'cancelled',
              cancelledAt: new Date(),
              failureCode: 'STALE_ORDER_EXPIRED',
              failureReason: 'Expired stale pending order after provider reconciliation.',
            },
          },
          { new: true }
        );

        if (cancelledTx) {
          if (cancelledTx.purpose === 'commission' && cancelledTx.entityId) {
            const releasePaise = Number(
              cancelledTx.metadata?.commissionBasePaise || cancelledTx.amountPaise || 0
            );
            if (releasePaise > 0) {
              await releaseCommissionReservationPaise(cancelledTx.entityId, releasePaise).catch(() => null);
            }
          }
          expiredReleased++;
        }
      } finally {
        await PaymentTransaction.updateOne(
          { _id: claimed._id },
          { $unset: { 'metadata.reconciliationLeaseUntil': '' } }
        ).catch(() => null);
      }
    }

    return {
      scanned: staleOrders.length,
      reconciledPaid,
      expiredReleased,
      skippedProviderError,
      skippedAuthorized,
    };
  }
}
