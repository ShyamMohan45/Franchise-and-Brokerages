import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { PaymentService } from '../services/paymentService';
import { EntitlementService } from '../services/entitlementService';
import { InvoiceService, getConfiguredBillingDetails } from '../services/invoiceService';
import {
  computeAgreementPaymentSummary,
  getFinancialSummaryAggregation,
} from '../services/commissionService';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { Invoice } from '../models/Invoice';
import { Subscription } from '../models/Subscription';
import { FranchiseListing } from '../models/FranchiseListing';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { WebhookEvent } from '../models/WebhookEvent';
import {
  PlatformSettings,
  DEFAULT_SUBSCRIPTION_PLANS,
  DEFAULT_FEATURED_PACKAGES,
} from '../models/PlatformSettings';
import { sendSuccess, sendError } from '../utils/response';
import { AuditLog } from '../models/AuditLog';

function isAdminUser(user: any): boolean {
  return user?.role === 'admin' || user?.role === 'super_admin';
}

// ----------------------------------------------------------------------------
// 1. PAYMENT ORDERS, CHECKOUT, FAILURE & RETRY
// ----------------------------------------------------------------------------

export async function createPaymentOrder(req: Request, res: Response): Promise<any> {
  const {
    purpose,
    planId,
    packageId,
    entityId,
    entityType,
    invoiceId,
    billingInterval,
    customAmountINR,
    metadata,
  } = req.body;

  if (!purpose) {
    return sendError(res, 'Payment purpose is required.', 400);
  }

  // Pre-checkout entitlement & ownership validation
  if (purpose === 'subscription') {
    if (!planId) return sendError(res, 'Subscription planId is required.', 400);
  } else if (purpose === 'featured_listing') {
    if (!entityId) return sendError(res, 'Franchise listing ID (entityId) is required for featured placement.', 400);
    const listing = await FranchiseListing.findById(entityId);
    if (!listing) return sendError(res, 'Franchise listing not found.', 404);
    if (listing.ownerUser.toString() !== req.user!._id.toString() && !isAdminUser(req.user)) {
      return sendError(res, 'Unauthorized: You do not own this franchise listing.', 403);
    }
  } else if (purpose === 'commission' && !entityId) {
    return sendError(res, 'Commission agreement ID (entityId) is required for commission payments.', 400);
  }

  try {
    const orderData = await PaymentService.createOrder({
      userId: req.user!._id,
      actorRole: req.user!.role,
      purpose,
      entityType,
      entityId,
      invoiceId,
      planId,
      packageId,
      billingInterval,
      customAmountINR,
      idempotencyKey: req.headers['idempotency-key'] as string,
      metadata,
    });

    return sendSuccess(res, orderData, 'Payment order created successfully.', 201);
  } catch (err: any) {
    const statusCode = err?.statusCode || 400;
    return sendError(res, err.message || 'Failed to create payment order.', statusCode);
  }
}

export async function verifyPayment(req: Request, res: Response): Promise<any> {
  const { transactionReference, gatewayOrderId, gatewayPaymentId, gatewaySignature, billingDetails } = req.body;

  if (!transactionReference || !gatewayOrderId || !gatewayPaymentId || !gatewaySignature) {
    return sendError(
      res,
      'transactionReference, gatewayOrderId, gatewayPaymentId, and gatewaySignature are required.',
      400
    );
  }

  const isValidSig = PaymentService.verifySignature(gatewayOrderId, gatewayPaymentId, gatewaySignature);
  if (!isValidSig) {
    return sendError(res, 'Payment signature verification failed. Untrusted response.', 400);
  }

  try {
    let methodFromProvider: string | undefined;
    let methodDetails: Record<string, any> | undefined;

    if (mongoose.connection.readyState === 1) {
      const tx = await PaymentTransaction.findOne({ transactionReference });
      if (!tx) {
        return sendError(res, 'Payment transaction record not found.', 404);
      }

      if (
        req.user &&
        tx.user.toString() !== req.user._id.toString() &&
        !isAdminUser(req.user)
      ) {
        return sendError(res, 'Forbidden: You do not own this payment transaction.', 403);
      }

      if (tx.gatewayOrderId && tx.gatewayOrderId !== gatewayOrderId) {
        return sendError(res, 'Order ID mismatch against stored transaction.', 400);
      }

      const providerCheck = await PaymentService.verifyProviderPaymentStatus({
        orderId: gatewayOrderId,
        paymentId: gatewayPaymentId,
        expectedAmountPaise: tx.amountPaise,
      });
      if (!providerCheck.verified) {
        await PaymentService.markPaymentFailed({
          transactionReference: tx.transactionReference,
          actorId: req.user?._id,
          actorRole: req.user?.role,
          failureCode: 'PROVIDER_VERIFICATION_FAILED',
          failureReason: providerCheck.reason || 'Razorpay payment state mismatch',
        });
        return sendError(res, providerCheck.reason || 'Razorpay payment verification failed.', 400);
      }

      methodFromProvider = providerCheck.method;
      methodDetails = providerCheck.methodDetails;
    }

    const result = await PaymentService.captureAndFulfill({
      transactionReference,
      gatewayOrderId,
      gatewayPaymentId,
      gatewaySignature,
      paymentMethod: methodFromProvider,
      paymentMethodDetails: methodDetails,
      billingDetails,
    });

    return sendSuccess(res, result, 'Payment verified and fulfilled successfully.', 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Payment fulfillment failed.', err?.statusCode || 400);
  }
}

export async function cancelPaymentTransaction(req: Request, res: Response): Promise<any> {
  try {
    const tx = await PaymentService.markPaymentCancelled({
      transactionReference: req.params.transactionReference,
      actorId: req.user!._id,
      actorRole: req.user!.role,
      reason: req.body?.reason,
    });
    return sendSuccess(res, tx, 'Payment transaction cancelled and reservation released.', 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Failed to cancel payment transaction.', err?.statusCode || 400);
  }
}

export async function failPaymentTransaction(req: Request, res: Response): Promise<any> {
  try {
    const tx = await PaymentService.markPaymentFailed({
      transactionReference: req.params.transactionReference,
      actorId: req.user!._id,
      actorRole: req.user!.role,
      failureCode: req.body?.failureCode,
      failureReason: req.body?.failureReason,
    });
    return sendSuccess(res, tx, 'Payment failure recorded and reservation released.', 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Failed to record payment failure.', err?.statusCode || 400);
  }
}

export async function retryPaymentTransaction(req: Request, res: Response): Promise<any> {
  try {
    const oldTx = await PaymentTransaction.findOne({
      transactionReference: req.params.transactionReference,
    });
    if (!oldTx) {
      return sendError(res, 'Original payment transaction not found.', 404);
    }
    if (oldTx.user.toString() !== req.user!._id.toString() && !isAdminUser(req.user)) {
      return sendError(res, 'Forbidden: Cannot retry another user payment.', 403);
    }
    if (!['failed', 'cancelled'].includes(oldTx.status)) {
      return sendError(res, `Only failed or cancelled payments can be retried (current status: ${oldTx.status}).`, 400);
    }

    const orderData = await PaymentService.createOrder({
      userId: req.user!._id,
      actorRole: req.user!.role,
      purpose: oldTx.purpose,
      entityType: oldTx.entityType,
      entityId: oldTx.entityId,
      invoiceId: oldTx.invoiceId,
      planId: oldTx.metadata?.planId,
      packageId: oldTx.metadata?.packageId,
      billingInterval: oldTx.metadata?.billingInterval,
      customAmountINR: oldTx.amount,
      idempotencyKey: `retry_${oldTx.transactionReference}_${Date.now()}`,
      retriedFromTransactionId: oldTx._id as any,
      metadata: oldTx.metadata,
    });

    return sendSuccess(res, orderData, 'Retry payment order created successfully.', 201);
  } catch (err: any) {
    return sendError(res, err.message || 'Failed to retry payment.', err?.statusCode || 400);
  }
}

export async function handleWebhook(req: Request, res: Response): Promise<any> {
  const signature = req.headers['x-razorpay-signature'] as string;
  const eventId = req.headers['x-razorpay-event-id'] as string | undefined;
  const rawBody = (req as any).rawBody || JSON.stringify(req.body);

  let signatureVerified = false;
  if (env.isProduction || env.RAZORPAY_WEBHOOK_SECRET) {
    if (!signature) {
      return sendError(res, 'Missing required X-Razorpay-Signature header.', 401);
    }
    const isValid = PaymentService.verifyWebhookSignature(rawBody, signature);
    if (!isValid) {
      return sendError(res, 'Invalid webhook signature.', 400);
    }
    signatureVerified = true;
  } else if (signature) {
    const isValid = PaymentService.verifyWebhookSignature(rawBody, signature);
    if (!isValid) {
      return sendError(res, 'Invalid webhook signature.', 400);
    }
    signatureVerified = true;
  }

  const { event, payload } = req.body;
  if (!event || !payload) {
    return sendError(res, 'Invalid webhook event format.', 400);
  }

  try {
    const outcome = await PaymentService.handleWebhookEvent(event, payload, {
      eventId,
      signatureVerified,
    });
    return res.status(200).json({ status: 'ok', processingStatus: outcome.status, eventId: outcome.eventId });
  } catch (err: any) {
    console.error('[paymentController] Webhook processing error:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
}

// ----------------------------------------------------------------------------
// 2. USER SUBSCRIPTIONS & COMMISSION PAYABLES
// ----------------------------------------------------------------------------

export async function getSubscriptionPlans(req: Request, res: Response): Promise<any> {
  const settings = await PlatformSettings.findOne();
  const plans = settings?.subscriptionPlans?.length ? settings.subscriptionPlans : DEFAULT_SUBSCRIPTION_PLANS;
  const featuredPackages = settings?.featuredListingPackages?.length
    ? settings.featuredListingPackages
    : DEFAULT_FEATURED_PACKAGES;

  return sendSuccess(
    res,
    {
      plans,
      featuredPackages,
      razorpayMode: env.RAZORPAY_MODE,
      gatewayConfigured: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    },
    'Subscription plans and packages retrieved',
    200
  );
}

export async function getCommissionPayables(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const uid = user._id;

  const filter: any = {
    status: { $in: ['APPROVED', 'ACTIVE', 'COMPLETED'] },
  };

  if (isAdminUser(user)) {
    // Admin sees all payable commission agreements
  } else if (user.role === 'broker') {
    filter.assignedBroker = uid;
  } else if (user.role === 'business_owner' || user.role === 'brand_owner') {
    filter.brand = uid;
    filter.payer = { $in: ['brand', 'split'] };
  } else if (user.role === 'investor') {
    filter.investor = uid;
    filter.payer = { $in: ['investor', 'split'] };
  } else {
    return sendError(res, 'Access denied.', 403);
  }

  const agreements = await CommissionAgreement.find(filter)
    .populate('deal', 'dealTitle stage dealValue paymentStatus')
    .populate('franchiseListing', 'brandName slug')
    .populate('brand', 'fullName email')
    .populate('investor', 'fullName email')
    .populate('assignedBroker', 'fullName email')
    .sort({ createdAt: -1 })
    .lean();

  const agIds = agreements.map((a) => a._id);
  const [invoices, transactions, billingCfg] = await Promise.all([
    Invoice.find({ commissionAgreement: { $in: agIds } }).sort({ createdAt: -1 }).lean(),
    PaymentTransaction.find({ purpose: 'commission', entityId: { $in: agIds } })
      .sort({ createdAt: -1 })
      .lean(),
    getConfiguredBillingDetails(),
  ]);

  const enrichedAgreements = agreements.map((ag: any) => {
    const agInvoices = invoices.filter(
      (inv: any) => inv.commissionAgreement?.toString() === ag._id.toString()
    );
    return {
      ...ag,
      paymentSummary: computeAgreementPaymentSummary({
        agreement: ag,
        openInvoices: agInvoices,
        gstRateDecimal: billingCfg.defaultGstRate,
        taxEnabled: billingCfg.taxEnabled,
        actorRole: user.role,
      }),
    };
  });

  return sendSuccess(
    res,
    { agreements: enrichedAgreements, invoices, transactions },
    'Commission payables retrieved',
    200
  );
}

export async function getCurrentSubscription(req: Request, res: Response): Promise<any> {
  const isInvestor = req.user!.role === 'investor';
  const sub = isInvestor
    ? await EntitlementService.getOrCreateInvestorSubscription(req.user!._id)
    : await EntitlementService.getOrCreateFranchisorSubscription(req.user!._id);

  if (!isInvestor) {
    await EntitlementService.refreshFranchisorUsage(req.user!._id);
  }

  return sendSuccess(res, sub, 'Current subscription retrieved', 200);
}

export async function cancelSubscription(req: Request, res: Response): Promise<any> {
  const sub = await Subscription.findOne({
    user: req.user!._id,
    status: 'active',
  });

  if (!sub) {
    return sendError(res, 'No active subscription found to cancel.', 404);
  }

  if (sub.planId === 'free') {
    return sendError(res, 'Cannot cancel default free tier.', 400);
  }

  sub.cancelAtPeriodEnd = true;
  sub.canceledAt = new Date();
  await sub.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'SUBSCRIPTION_CANCELED',
    entityType: 'Subscription',
    entityId: sub._id.toString(),
    details: {
      planId: sub.planId,
      expiresAt: sub.currentPeriodEnd,
    },
  });

  return sendSuccess(res, sub, 'Subscription will be canceled at the end of the billing period.', 200);
}

/**
 * Activate or switch to the Free Starter plan directly without creating a ₹0 Razorpay order
 */
export async function activateFreeSubscription(req: Request, res: Response): Promise<any> {
  const userId = req.user!._id;
  const sub = await EntitlementService.getOrCreateFranchisorSubscription(userId);
  sub.planId = 'free';
  sub.planName = 'Free Starter';
  sub.status = 'active';
  sub.cancelAtPeriodEnd = false;
  await sub.save();

  await AuditLog.create({
    actor: userId,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'SUBSCRIPTION_FREE_ACTIVATED',
    entityType: 'Subscription',
    entityId: sub._id.toString(),
  });

  return sendSuccess(res, sub, 'Free Starter plan activated.', 200);
}

// ----------------------------------------------------------------------------
// 3. FEATURED LISTINGS
// ----------------------------------------------------------------------------

export async function applyFeaturedSlot(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const listing = await FranchiseListing.findById(id);
  if (!listing) return sendError(res, 'Franchise listing not found', 404);

  if (listing.ownerUser.toString() !== req.user!._id.toString() && !isAdminUser(req.user)) {
    return sendError(res, 'Unauthorized: You do not own this listing', 403);
  }

  const check = await EntitlementService.canApplyFeaturedSlotFromSubscription(req.user!._id);
  if (!check.allowed) {
    return sendError(res, check.reason || 'No available featured slots in your subscription.', 403);
  }

  const sub = await EntitlementService.getOrCreateFranchisorSubscription(req.user!._id);
  listing.isFeatured = true;
  listing.featuredPackageId = 'subscription_slot';
  listing.featuredUntil = sub.currentPeriodEnd;
  listing.featuredApprovedBy = req.user!._id;
  await listing.save();

  await EntitlementService.refreshFranchisorUsage(req.user!._id);

  return sendSuccess(res, listing, 'Featured listing slot applied successfully from subscription.', 200);
}

// ----------------------------------------------------------------------------
// 4. USER PAYMENT HISTORY, INVOICES & AUTHORIZED PDF DOWNLOADS
// ----------------------------------------------------------------------------

export async function getUserPaymentHistory(req: Request, res: Response): Promise<any> {
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 20;

  const total = await PaymentTransaction.countDocuments({ user: req.user!._id });
  const transactions = await PaymentTransaction.find({ user: req.user!._id })
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit);

  return sendSuccess(res, transactions, 'Payment history retrieved', 200, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
}

async function canAccessInvoice(user: any, invoice: any): Promise<boolean> {
  if (isAdminUser(user)) return true;
  if (invoice.user?.toString() === user._id.toString()) return true;
  if (invoice.commissionAgreement) {
    const ag = await CommissionAgreement.findById(invoice.commissionAgreement).lean();
    if (ag) {
      if (user.role === 'broker' && ag.assignedBroker?.toString() === user._id.toString()) return true;
      if ((user.role === 'business_owner' || user.role === 'brand_owner') && ag.brand?.toString() === user._id.toString()) {
        return true;
      }
      if (user.role === 'investor' && ag.payer !== 'brand' && ag.investor?.toString() === user._id.toString()) {
        return true;
      }
    }
  }
  return false;
}

export async function getUserInvoices(req: Request, res: Response): Promise<any> {
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 20;
  const user = req.user!;

  let filter: any = { user: user._id };
  if (isAdminUser(user)) {
    filter = {};
  } else if (user.role === 'broker') {
    const brokerAgs = await CommissionAgreement.find({ assignedBroker: user._id }).distinct('_id');
    filter = { $or: [{ user: user._id }, { commissionAgreement: { $in: brokerAgs } }] };
  }

  const total = await Invoice.countDocuments(filter);
  const invoices = await Invoice.find(filter)
    .populate('commissionAgreement', 'agreementNumber status')
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit);

  return sendSuccess(res, invoices, 'Invoices retrieved', 200, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
}

export async function getInvoiceById(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
  const query = isObjectId ? { _id: id } : { invoiceNumber: id };

  const invoice = await Invoice.findOne(query);
  if (!invoice) return sendError(res, 'Invoice not found', 404);

  if (!(await canAccessInvoice(req.user!, invoice))) {
    return sendError(res, 'Access denied', 403);
  }

  return sendSuccess(res, invoice, 'Invoice retrieved successfully', 200);
}

export async function downloadInvoicePdf(req: Request, res: Response): Promise<any> {
  try {
    const { id } = req.params;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
    const invoice = await Invoice.findOne(isObjectId ? { _id: id } : { invoiceNumber: id });
    if (!invoice) return sendError(res, 'Invoice not found', 404);

    if (!(await canAccessInvoice(req.user!, invoice))) {
      return sendError(res, 'Forbidden: Unauthorized to download this invoice.', 403);
    }

    const { buffer, filename } = await InvoiceService.ensureInvoicePdf(invoice._id as any);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(buffer);
  } catch (err: any) {
    return sendError(res, err.message || 'Unable to generate invoice PDF.', 400);
  }
}

export async function downloadTransactionReceiptPdf(req: Request, res: Response): Promise<any> {
  try {
    const { txId } = req.params;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(txId);
    const tx = await PaymentTransaction.findOne(
      isObjectId ? { _id: txId } : { transactionReference: txId }
    );
    if (!tx) return sendError(res, 'Payment transaction not found.', 404);

    if (tx.user.toString() !== req.user!._id.toString() && !isAdminUser(req.user)) {
      let authorized = false;
      if (tx.purpose === 'commission' && tx.entityId) {
        const ag = await CommissionAgreement.findById(tx.entityId).lean();
        if (ag && req.user!.role === 'broker' && ag.assignedBroker?.toString() === req.user!._id.toString()) {
          authorized = true;
        }
      }
      if (!authorized) {
        return sendError(res, 'Forbidden: Unauthorized to download this payment receipt.', 403);
      }
    }

    const { buffer, filename } = await InvoiceService.generateReceiptPdf({
      transactionId: tx._id as any,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(buffer);
  } catch (err: any) {
    return sendError(res, err.message || 'Unable to generate receipt PDF.', 400);
  }
}

export async function downloadCommissionPaymentReceiptPdf(req: Request, res: Response): Promise<any> {
  try {
    const payment = await CommissionPayment.findById(req.params.paymentId);
    if (!payment) return sendError(res, 'Commission payment not found.', 404);

    const ag = await CommissionAgreement.findById(payment.agreement).lean();
    if (!ag) return sendError(res, 'Linked commission agreement not found.', 404);

    const uid = req.user!._id.toString();
    const allowed =
      isAdminUser(req.user) ||
      (req.user!.role === 'broker' && ag.assignedBroker?.toString() === uid) ||
      ((req.user!.role === 'business_owner' || req.user!.role === 'brand_owner') &&
        ag.brand?.toString() === uid);

    if (!allowed) {
      return sendError(res, 'Forbidden: Unauthorized to download this commission receipt.', 403);
    }

    const { buffer, filename } = await InvoiceService.generateReceiptPdf({
      commissionPaymentId: payment._id as any,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(buffer);
  } catch (err: any) {
    return sendError(res, err.message || 'Unable to generate receipt PDF.', 400);
  }
}

export async function issueAgreementInvoice(req: Request, res: Response): Promise<any> {
  try {
    const user = req.user!;
    if (!isAdminUser(user) && user.role !== 'broker') {
      return sendError(res, 'Forbidden: Only Financial Admins or assigned Brokers can issue invoices.', 403);
    }

    const ag = await CommissionAgreement.findById(req.params.agreementId).lean();
    if (!ag) return sendError(res, 'Commission agreement not found.', 404);
    if (user.role === 'broker' && ag.assignedBroker?.toString() !== user._id.toString()) {
      return sendError(res, 'Forbidden: Brokers can only issue invoices for assigned deals.', 403);
    }

    const invoice = await InvoiceService.issueCommissionInvoice({
      agreementId: ag._id,
      actorId: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      milestoneTitle: req.body?.milestoneTitle,
      amountINR: req.body?.amountINR ? Number(req.body.amountINR) : undefined,
      dueDate: req.body?.dueDate ? new Date(req.body.dueDate) : undefined,
      status: req.body?.status === 'draft' ? 'draft' : 'issued',
      taxInclusive: Boolean(req.body?.taxInclusive),
      gstRateOverride:
        typeof req.body?.gstRateOverride === 'number' ? req.body.gstRateOverride : undefined,
      notes: req.body?.notes,
    });

    return sendSuccess(res, invoice, `Invoice ${invoice.invoiceNumber} created.`, 201);
  } catch (err: any) {
    if (err?.code) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code,
        message: err.message || 'Failed to issue invoice.',
      });
    }
    return sendError(res, err.message || 'Failed to issue invoice.', err?.statusCode || 400);
  }
}

// ----------------------------------------------------------------------------
// 5. ADMIN REVENUE DASHBOARD, INVOICES, WEBHOOKS & SETTINGS
// ----------------------------------------------------------------------------

export async function getAdminRevenueDashboard(req: Request, res: Response): Promise<any> {
  const [metrics, phaseBSummary] = await Promise.all([
    PaymentService.getRevenueDashboardMetrics(),
    mongoose.connection.readyState === 1 ? getFinancialSummaryAggregation() : Promise.resolve(null),
  ]);
  return sendSuccess(
    res,
    {
      ...metrics,
      ledgerSummary: phaseBSummary,
    },
    'Admin revenue metrics retrieved',
    200
  );
}

export async function adminUpdateInvoiceStatus(req: Request, res: Response): Promise<any> {
  try {
    const { status, reason } = req.body;
    if (!['draft', 'issued', 'overdue', 'cancelled', 'void'].includes(status)) {
      return sendError(res, 'Unsupported invoice status transition.', 400);
    }

    const inv = await Invoice.findById(req.params.id);
    if (!inv) return sendError(res, 'Invoice not found.', 404);
    if (inv.status === 'paid' && status === 'cancelled') {
      return sendError(res, 'Paid invoices cannot be cancelled; process a refund/credit note instead.', 400);
    }

    inv.status = status;
    if (status === 'cancelled' || status === 'void') {
      inv.openCommissionSlot = undefined;
    }
    if (status === 'cancelled') {
      inv.cancelledAt = new Date();
      inv.cancelReason = reason || 'Cancelled by Financial Admin';
    }
    await inv.save();

    if (status === 'issued' || status === 'cancelled') {
      await InvoiceService.ensureInvoicePdf(inv._id as any).catch(() => null);
    }

    return sendSuccess(res, inv, `Invoice updated to ${status}.`, 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Failed to update invoice.', 400);
  }
}

export async function adminRunOverdueCheck(req: Request, res: Response): Promise<any> {
  try {
    const summary = await InvoiceService.checkAndNotifyDueInvoices();
    return sendSuccess(res, summary, 'Due and overdue invoice checks completed.', 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Overdue check failed.', 500);
  }
}

export async function adminReconcileStaleOrders(req: Request, res: Response): Promise<any> {
  try {
    const maxAgeMinutes = req.body?.maxAgeMinutes ? Number(req.body.maxAgeMinutes) : 15;
    const summary = await PaymentService.reconcileStalePendingOrders({
      maxAgeMinutes,
      actorId: req.user!._id,
      actorRole: req.user!.role,
    });
    return sendSuccess(res, summary, 'Stale pending order reconciliation completed.', 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Failed to reconcile stale pending orders.', 400);
  }
}

export async function getAdminWebhooks(req: Request, res: Response): Promise<any> {
  const events = await WebhookEvent.find().sort({ createdAt: -1 }).limit(50).lean();
  return sendSuccess(res, events, 'Webhook events retrieved.', 200);
}

export async function processAdminRefund(req: Request, res: Response): Promise<any> {
  const { transactionId, reason, amountINR } = req.body;

  if (!transactionId || !reason) {
    return sendError(res, 'transactionId and reason are required.', 400);
  }

  try {
    const transaction = await PaymentService.processRefund(
      transactionId,
      reason,
      req.user!._id,
      amountINR
    );
    return sendSuccess(res, transaction, 'Refund processed and recorded successfully.', 200);
  } catch (err: any) {
    return sendError(res, err.message || 'Refund processing failed.', 400);
  }
}

export async function updateRevenueSettings(req: Request, res: Response): Promise<any> {
  const {
    subscriptionPlans,
    featuredListingPackages,
    defaultCommissionRate,
    defaultGstRate,
    billingConfig,
  } = req.body;

  let settings = await PlatformSettings.findOne();
  if (!settings) {
    settings = new PlatformSettings();
  }

  if (subscriptionPlans && Array.isArray(subscriptionPlans)) {
    settings.subscriptionPlans = subscriptionPlans;
  }
  if (featuredListingPackages && Array.isArray(featuredListingPackages)) {
    settings.featuredListingPackages = featuredListingPackages;
  }
  if (typeof defaultCommissionRate === 'number') {
    settings.defaultCommissionRate = defaultCommissionRate;
  }
  if (typeof defaultGstRate === 'number') {
    settings.defaultGstRate = defaultGstRate;
  }
  if (billingConfig && typeof billingConfig === 'object') {
    settings.billingConfig = {
      ...(settings.billingConfig || {}),
      ...billingConfig,
    };
  }

  settings.updatedBy = req.user!._id;
  await settings.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'REVENUE_SETTINGS_UPDATED',
    entityType: 'PlatformSettings',
    entityId: settings._id.toString(),
    details: {
      defaultCommissionRate: settings.defaultCommissionRate,
      defaultGstRate: settings.defaultGstRate,
      plansCount: settings.subscriptionPlans.length,
      packagesCount: settings.featuredListingPackages.length,
      billingConfigUpdated: Boolean(billingConfig),
    },
  });

  return sendSuccess(res, settings, 'Platform revenue settings updated successfully.', 200);
}
