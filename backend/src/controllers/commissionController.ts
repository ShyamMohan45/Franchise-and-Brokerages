import { Request, Response } from 'express';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { Invoice } from '../models/Invoice';
import { AuditLog } from '../models/AuditLog';
import { Notification } from '../models/Notification';
import {
  calculateCommissionTerms,
  checkSplitPayerAllocationLimit,
  computeAgreementPaymentSummary,
  fromPaise,
  getConfiguredCommissionDefaults,
  recalculateAgreementLedger,
  reserveCommissionCollectionPaise,
  roundHalfUp,
  toPaise,
} from '../services/commissionService';
import { getConfiguredBillingDetails } from '../services/invoiceService';
import { BrokerCompensationService } from '../services/brokerCompensationService';
import { EmailService } from '../services/emailService';
import { env } from '../config/env';

function isFinancialAdmin(user: any): boolean {
  return user?.role === 'admin' || user?.role === 'super_admin';
}

function isBrandRole(user: any): boolean {
  return user?.role === 'business_owner' || user?.role === 'brand_owner';
}

function canReadCommissionRecords(user: any): boolean {
  return isFinancialAdmin(user) || user?.role === 'broker' || isBrandRole(user);
}

function canManageBrokerageCommissions(user: any): boolean {
  return isFinancialAdmin(user) || user?.role === 'broker';
}

function extractId(ref: any): string {
  if (!ref) return '';
  if (typeof ref === 'string') return ref;
  if (ref._id) return ref._id.toString();
  return ref.toString();
}

function buildDefaultMilestones(expectedCommissionPaise: number) {
  const m1Paise = roundHalfUp(expectedCommissionPaise * 0.25);
  const m2Paise = roundHalfUp(expectedCommissionPaise * 0.25);
  const m3Paise = Math.max(0, expectedCommissionPaise - m1Paise - m2Paise);

  return [
    {
      title: 'LOI & Brand Matching Milestone',
      percentage: 25,
      amount: fromPaise(m1Paise),
      amountPaise: m1Paise,
      triggerStage: 'BRAND_MATCHING',
      status: 'PENDING' as const,
      paidAmount: 0,
      paidAmountPaise: 0,
    },
    {
      title: 'Due Diligence & FDD Disclosure Milestone',
      percentage: 25,
      amount: fromPaise(m2Paise),
      amountPaise: m2Paise,
      triggerStage: 'DUE_DILIGENCE',
      status: 'PENDING' as const,
      paidAmount: 0,
      paidAmountPaise: 0,
    },
    {
      title: 'Final Franchise Agreement Execution & Closing',
      percentage: 50,
      amount: fromPaise(m3Paise),
      amountPaise: m3Paise,
      triggerStage: 'CLOSED_WON',
      status: 'PENDING' as const,
      paidAmount: 0,
      paidAmountPaise: 0,
    },
  ];
}

/**
 * 0. GET /api/v1/commissions/config
 * Returns configurable backend default commission & GST rates
 */
export const getCommissionConfig = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!canReadCommissionRecords(user)) {
      res.status(403).json({
        success: false,
        message: 'Access denied. Commission configuration is restricted from investor accounts.',
      });
      return;
    }

    const defaults = await getConfiguredCommissionDefaults();
    res.json({ success: true, data: defaults });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 1. GET /api/v1/commissions/agreements
 * List commission agreements scoped strictly by RBAC
 */
export const getCommissionAgreements = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;

    if (!canReadCommissionRecords(user)) {
      res.status(403).json({
        success: false,
        message: 'Access denied. Internal commission agreements are confidential financial records.',
      });
      return;
    }

    const { status, payer, dealId } = req.query;
    const filter: any = {};

    if (user.role === 'broker') {
      filter.assignedBroker = user._id;
    } else if (isBrandRole(user)) {
      filter.brand = user._id;
    }

    if (status) filter.status = status;
    if (payer) filter.payer = payer;
    if (dealId) filter.deal = dealId;

    const agreements = await CommissionAgreement.find(filter)
      .populate('deal', 'dealTitle stage dealValue franchiseFee paymentStatus')
      .populate('brand', 'fullName email')
      .populate('investor', 'fullName email')
      .populate('assignedBroker', 'fullName email')
      .populate('createdBy', 'fullName email role')
      .populate('approvedBy', 'fullName email role')
      .populate('franchiseListing', 'brandName slug logoUrl')
      .sort({ createdAt: -1 })
      .lean();

    const agIds = agreements.map((a: any) => a._id);
    const [openInvoices, billingCfg] = await Promise.all([
      agIds.length > 0
        ? Invoice.find({
            commissionAgreement: { $in: agIds },
            invoiceType: 'tax_invoice',
            status: { $in: ['issued', 'partially_paid', 'overdue'] },
          }).lean()
        : Promise.resolve([]),
      getConfiguredBillingDetails(),
    ]);

    const enrichedAgreements = agreements.map((ag: any) => {
      const agInvs = openInvoices.filter(
        (inv: any) => inv.commissionAgreement?.toString() === ag._id.toString()
      );
      return {
        ...ag,
        paymentSummary: computeAgreementPaymentSummary({
          agreement: ag,
          openInvoices: agInvs,
          gstRateDecimal: billingCfg.defaultGstRate,
          taxEnabled: billingCfg.taxEnabled,
          actorRole: user.role,
        }),
      };
    });

    res.json({
      success: true,
      count: enrichedAgreements.length,
      data: enrichedAgreements,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 2. GET /api/v1/commissions/agreements/:id
 * Retrieve single agreement with milestone breakdown, payment history, and audit trail
 */
export const getCommissionAgreementById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    if (!canReadCommissionRecords(user)) {
      res.status(403).json({
        success: false,
        message: 'Access denied. Commission records are confidential.',
      });
      return;
    }

    const agreement = await CommissionAgreement.findById(id)
      .populate('deal')
      .populate('brand', 'fullName email phone')
      .populate('investor', 'fullName email phone')
      .populate('assignedBroker', 'fullName email phone')
      .populate('createdBy', 'fullName email role')
      .populate('approvedBy', 'fullName email role')
      .populate('approvalHistory.actionBy', 'fullName email role')
      .populate('franchiseListing');

    if (!agreement) {
      res.status(404).json({ success: false, message: 'Commission agreement not found' });
      return;
    }

    if (user.role === 'broker' && extractId(agreement.assignedBroker) !== user._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to view commission details for this deal.',
      });
      return;
    }

    if (isBrandRole(user) && extractId(agreement.brand) !== user._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Brand owners can only view authorized agreements for their own organization.',
      });
      return;
    }

    const payments = await CommissionPayment.find({ agreement: agreement._id })
      .populate('receivedBy', 'fullName email role')
      .populate('verifiedBy', 'fullName email role')
      .populate('refunds.processedBy', 'fullName email role')
      .sort({ createdAt: -1 });

    const auditEntityIds = [agreement._id.toString(), ...payments.map((p) => p._id.toString())];
    const auditHistory = await AuditLog.find({ entityId: { $in: auditEntityIds } })
      .populate('actor', 'fullName email role')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    res.json({
      success: true,
      data: {
        ...agreement.toObject(),
        payments,
        auditHistory,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 3. POST /api/v1/commissions/agreements
 * Create commission agreement (enforces 1 active agreement per deal & integer-paise math)
 */
export const createCommissionAgreement = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;

    if (!canManageBrokerageCommissions(user)) {
      res.status(403).json({
        success: false,
        message: 'Access denied. You do not have permission to create commission agreements.',
      });
      return;
    }

    const {
      dealId,
      commissionType,
      commissionRate,
      fixedAmount,
      payer,
      splitAllocation,
      calculationBasis,
      baseAmount: customBaseAmount,
      dueDate,
      submitForApproval,
      milestones: customMilestones,
      termsAndConditions,
      notes,
    } = req.body;

    const deal = await BrokerageDeal.findById(dealId);
    if (!deal) {
      res.status(404).json({ success: false, message: 'Referenced deal not found' });
      return;
    }

    if (user.role === 'broker' && deal.assignedBroker.toString() !== user._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. You can only create commission agreements for deals assigned to you.',
      });
      return;
    }

    const existingActive = await CommissionAgreement.findOne({
      deal: deal._id,
      status: { $in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'COMPLETED'] },
    }).lean();

    if (existingActive) {
      res.status(409).json({
        success: false,
        message: `An active commission agreement (${existingActive.agreementNumber}) already exists for this deal. Cancel the historical agreement before issuing a new one.`,
      });
      return;
    }

    const defaults = await getConfiguredCommissionDefaults();
    const resolvedRate =
      commissionType === 'percentage'
        ? commissionRate !== undefined
          ? Number(commissionRate)
          : deal.commissionRate &&
              deal.commissionRate > 0 &&
              Math.abs(deal.commissionRate - 0.05) >= 0.0001
            ? Number((deal.commissionRate * 100).toFixed(4))
            : defaults.defaultCommissionRatePercent
        : undefined;

    let terms;
    try {
      terms = calculateCommissionTerms({
        commissionType,
        calculationBasis,
        commissionRate: resolvedRate,
        fixedAmount,
        baseAmount: customBaseAmount,
        dealValue: deal.dealValue,
        franchiseFee: deal.franchiseFee,
      });
    } catch (calcErr: any) {
      res.status(400).json({ success: false, message: calcErr.message });
      return;
    }

    let milestones = buildDefaultMilestones(terms.expectedCommissionPaise);
    if (Array.isArray(customMilestones) && customMilestones.length > 0) {
      milestones = customMilestones.map((m: any) => {
        const mPaise = toPaise(Number(m.amount));
        return {
          title: m.title,
          percentage: Number(m.percentage),
          amount: fromPaise(mPaise),
          amountPaise: mPaise,
          triggerStage: m.triggerStage || 'CLOSED_WON',
          dueDate: m.dueDate ? new Date(m.dueDate) : undefined,
          status: 'PENDING' as const,
          paidAmount: 0,
          paidAmountPaise: 0,
        };
      });
    }

    const resolvedPayer = (payer || 'brand') as 'brand' | 'investor' | 'split';
    let resolvedSplitAllocation:
      | { brandPercent: number; investorPercent: number; brandSharePaise: number; investorSharePaise: number }
      | undefined;
    if (resolvedPayer === 'split') {
      const brandPct = splitAllocation?.brandPercent !== undefined ? Number(splitAllocation.brandPercent) : 50;
      const invPct = splitAllocation?.investorPercent !== undefined ? Number(splitAllocation.investorPercent) : 100 - brandPct;
      if (Math.abs(brandPct + invPct - 100) > 0.01 || brandPct < 0 || invPct < 0) {
        res.status(400).json({
          success: false,
          message: 'Split payer allocation percentages must total 100%.',
        });
        return;
      }
      const brandSharePaise = Math.round(terms.expectedCommissionPaise * (brandPct / 100));
      const investorSharePaise = terms.expectedCommissionPaise - brandSharePaise;
      resolvedSplitAllocation = {
        brandPercent: brandPct,
        investorPercent: invPct,
        brandSharePaise,
        investorSharePaise,
      };
    }

    const initialStatus = submitForApproval ? 'PENDING_APPROVAL' : 'DRAFT';
    const uniqueAgreementNum = `CA-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`;

    let agreement;
    try {
      agreement = await CommissionAgreement.create({
        agreementNumber: uniqueAgreementNum,
        deal: deal._id,
        brand: deal.businessOwner,
        franchiseListing: deal.franchiseListing,
        investor: deal.investor,
        assignedBroker: deal.assignedBroker,
        createdBy: user._id,
        commissionType: terms.commissionType,
        commissionRate: terms.commissionRate,
        fixedAmount: terms.fixedAmount,
        fixedAmountPaise: terms.fixedAmountPaise,
        payer: resolvedPayer,
        splitAllocation: resolvedSplitAllocation,
        calculationBasis: terms.calculationBasis,
        baseAmount: terms.baseAmount,
        baseAmountPaise: terms.baseAmountPaise,
        expectedCommission: terms.expectedCommission,
        expectedCommissionPaise: terms.expectedCommissionPaise,
        earnedCommission: 0,
        earnedCommissionPaise: 0,
        invoicedAmount: 0,
        invoicedAmountPaise: 0,
        receivedRevenue: 0,
        receivedRevenuePaise: 0,
        refundedAmount: 0,
        refundedAmountPaise: 0,
        pendingCommission: terms.expectedCommission,
        pendingCommissionPaise: terms.expectedCommissionPaise,
        currency: 'INR',
        dueDate: dueDate ? new Date(dueDate) : undefined,
        milestones,
        status: initialStatus,
        approvalHistory: [
          {
            status: initialStatus,
            actionBy: user._id,
            actionAt: new Date(),
            notes: submitForApproval
              ? 'Commission agreement drafted and submitted for approval'
              : 'Commission agreement drafted',
          },
        ],
        termsAndConditions,
        notes,
      });
    } catch (createErr: any) {
      if (createErr?.code === 11000) {
        res.status(409).json({
          success: false,
          message: 'An active commission agreement already exists for this deal (concurrent request blocked).',
        });
        return;
      }
      throw createErr;
    }

    await recalculateAgreementLedger(agreement._id);
    const refreshed = await CommissionAgreement.findById(agreement._id);

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'COMMISSION_AGREEMENT_CREATED',
      entityType: 'CommissionAgreement',
      entityId: agreement._id.toString(),
      details: {
        agreementNumber: agreement.agreementNumber,
        dealId: deal._id.toString(),
        expectedCommission: terms.expectedCommission,
        expectedCommissionPaise: terms.expectedCommissionPaise,
        commissionType: terms.commissionType,
        status: initialStatus,
      },
    });

    res.status(201).json({
      success: true,
      message: `Commission agreement created in ${initialStatus} state`,
      data: refreshed || agreement,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 4. PATCH /api/v1/commissions/agreements/:id/status
 * Enforce approval lifecycle & financial admin authorization
 */
export const updateCommissionAgreementStatus = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;
    const user = req.user!;

    if (!canManageBrokerageCommissions(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const agreement = await CommissionAgreement.findById(id);
    if (!agreement) {
      res.status(404).json({ success: false, message: 'Commission agreement not found' });
      return;
    }

    if (user.role === 'broker' && agreement.assignedBroker.toString() !== user._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Brokers can only submit their own assigned agreements.',
      });
      return;
    }

    // Brokers may only submit DRAFT -> PENDING_APPROVAL (or recall PENDING_APPROVAL -> DRAFT)
    if (user.role === 'broker' && status !== 'PENDING_APPROVAL' && status !== 'DRAFT') {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Financial administrator approval is required to approve, activate, or cancel commission agreements.',
      });
      return;
    }

    const previousStatus = agreement.status;

    if (previousStatus === 'CANCELLED' || previousStatus === 'TERMINATED') {
      res.status(400).json({
        success: false,
        message: 'Cancelled or terminated agreements are immutable historical records. Create a new agreement instead.',
      });
      return;
    }

    if (status === 'CANCELLED' || status === 'TERMINATED') {
      const verifiedPaymentsCount = await CommissionPayment.countDocuments({
        agreement: agreement._id,
        status: { $in: ['VERIFIED', 'PARTIALLY_REFUNDED'] },
      });
      if (verifiedPaymentsCount > 0 && (agreement.receivedRevenuePaise || 0) > 0) {
        res.status(400).json({
          success: false,
          message: 'Cannot cancel an agreement with unrefunded verified revenue. Refund or reverse verified payments first.',
        });
        return;
      }
    }

    if (status === 'APPROVED' || status === 'ACTIVE') {
      if (previousStatus !== 'DRAFT' && previousStatus !== 'PENDING_APPROVAL' && previousStatus !== 'APPROVED') {
        res.status(400).json({
          success: false,
          message: `Cannot transition agreement from ${previousStatus} to ${status}`,
        });
        return;
      }
      agreement.approvedBy = user._id;
      agreement.approvedAt = new Date();
    }

    agreement.status = status;
    agreement.approvalHistory.push({
      status,
      actionBy: user._id,
      actionAt: new Date(),
      notes: notes || `Agreement status updated from ${previousStatus} to ${status}`,
    });

    await agreement.save();

    const snapshot = await recalculateAgreementLedger(agreement._id);
    const updated = await CommissionAgreement.findById(agreement._id)
      .populate('deal', 'dealTitle stage dealValue franchiseFee paymentStatus')
      .populate('approvedBy', 'fullName email role');

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action:
        status === 'APPROVED' || status === 'ACTIVE'
          ? 'COMMISSION_AGREEMENT_APPROVED'
          : status === 'CANCELLED' || status === 'TERMINATED'
          ? 'COMMISSION_AGREEMENT_CANCELLED'
          : 'COMMISSION_AGREEMENT_STATUS_UPDATED',
      entityType: 'CommissionAgreement',
      entityId: agreement._id.toString(),
      details: { previousStatus, nextStatus: updated?.status || status, notes, ledger: snapshot },
    });

    res.json({
      success: true,
      message: `Commission agreement status updated to ${updated?.status || status}`,
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 5. POST /api/v1/commissions/payments
 * Submit manual payment / UTR for verification.
 * NEVER marks payment verified or increases earned/received until explicitly verified!
 */
export const recordCommissionPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;

    if (!canManageBrokerageCommissions(user)) {
      res.status(403).json({
        success: false,
        message: 'Access denied. You do not have permission to submit commission payments.',
      });
      return;
    }

    const {
      agreementId,
      paymentReference,
      amount,
      paymentMethod,
      paymentDate,
      payerName,
      payerRole,
      milestoneTitle,
      invoiceNumber,
      notes,
    } = req.body;

    const trimmedRef = paymentReference.trim();

    const existingPayment = await CommissionPayment.findOne({ paymentReference: trimmedRef });
    if (existingPayment) {
      res.status(409).json({
        success: false,
        message: `Duplicate payment error: Transaction reference '${trimmedRef}' was already submitted on ${existingPayment.paymentDate.toISOString().split('T')[0]}.`,
      });
      return;
    }

    const agreement = await CommissionAgreement.findById(agreementId);
    if (!agreement) {
      res.status(404).json({ success: false, message: 'Commission agreement not found' });
      return;
    }

    if (user.role === 'broker' && agreement.assignedBroker.toString() !== user._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. You can only submit payments for agreements assigned to you.',
      });
      return;
    }

    if (!['APPROVED', 'ACTIVE'].includes(agreement.status)) {
      res.status(400).json({
        success: false,
        message: `Payments can only be submitted on APPROVED or ACTIVE agreements (current status: ${agreement.status}).`,
      });
      return;
    }

    const paymentAmount = Number(amount);
    const amountPaise = toPaise(paymentAmount);
    if (amountPaise <= 0) {
      res.status(400).json({ success: false, message: 'Payment amount must be greater than ₹0' });
      return;
    }

    const splitCheck = await checkSplitPayerAllocationLimit({
      agreementId: agreement._id,
      payerRole: (payerRole || 'brand') as 'brand' | 'investor',
      amountPaise,
    });
    if (!splitCheck.allowed) {
      res.status(400).json({
        success: false,
        message: splitCheck.reason || 'Payment exceeds allocated payer share.',
      });
      return;
    }

    // Atomic MongoDB $expr reservation guarantees cross-channel (online + offline) overpayment immunity
    const reservation = await reserveCommissionCollectionPaise(agreement._id, amountPaise);
    if (!reservation.reserved) {
      res.status(400).json({
        success: false,
        message: reservation.reason || 'Overpayment rejected: exceeds remaining commission balance.',
      });
      return;
    }

    let payment;
    try {
      payment = await CommissionPayment.create({
        paymentReference: trimmedRef,
        agreement: agreement._id,
        deal: agreement.deal,
        milestoneTitle: milestoneTitle || undefined,
        amount: fromPaise(amountPaise),
        amountPaise,
        currency: 'INR',
        paymentMethod,
        paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
        payerName: payerName.trim(),
        payerRole: payerRole || 'brand',
        receivedBy: user._id,
        status: 'SUBMITTED_FOR_VERIFICATION',
        notes,
        invoiceNumber,
      });
    } catch (createErr: any) {
      await recalculateAgreementLedger(agreement._id);
      if (createErr?.code === 11000) {
        res.status(409).json({
          success: false,
          message: `Duplicate payment error: Transaction reference '${trimmedRef}' is already registered.`,
        });
        return;
      }
      throw createErr;
    }

    await recalculateAgreementLedger(agreement._id);

    await Notification.create({
      recipient: agreement.assignedBroker,
      type: 'payment_pending',
      title: 'Commission Payment Pending Verification',
      message: `UTR ${payment.paymentReference} for ₹${payment.amount.toLocaleString('en-IN')} (${agreement.agreementNumber}) was submitted and awaits Financial Admin verification.`,
      actionUrl: '/dashboard/brokerage',
      metadata: { agreementId: agreement._id, paymentId: payment._id, amount: payment.amount },
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'COMMISSION_PAYMENT_SUBMITTED',
      entityType: 'CommissionPayment',
      entityId: payment._id.toString(),
      details: {
        agreementId: agreement._id.toString(),
        paymentReference: payment.paymentReference,
        agreementNumber: agreement.agreementNumber,
        amount: payment.amount,
        amountPaise,
        status: payment.status,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Payment submitted for financial verification. Revenue will be credited once verified by an authorized administrator.',
      data: payment,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 6. PATCH /api/v1/commissions/payments/:paymentId/verify
 * Financial Admin reconciles (VERIFY / REJECT / FAIL) a submitted payment
 */
export const verifyCommissionPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isFinancialAdmin(user)) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Only Financial Administrators (Admin/Super Admin) can verify or reject payments.',
      });
      return;
    }

    const { paymentId } = req.params;
    const { action, notes, rejectionReason } = req.body;

    const payment = await CommissionPayment.findById(paymentId);
    if (!payment) {
      res.status(404).json({ success: false, message: 'Commission payment record not found' });
      return;
    }

    if (!['INITIATED', 'PENDING', 'SUBMITTED_FOR_VERIFICATION'].includes(payment.status)) {
      res.status(400).json({
        success: false,
        message: `Payment cannot be verified/rejected in current status '${payment.status}'.`,
      });
      return;
    }

    const agreement = await CommissionAgreement.findById(payment.agreement);
    if (!agreement) {
      res.status(404).json({ success: false, message: 'Linked commission agreement not found' });
      return;
    }

    if (action === 'VERIFY') {
      const verifiedPayments = await CommissionPayment.find({
        agreement: agreement._id,
        status: { $in: ['VERIFIED', 'PARTIALLY_REFUNDED'] },
      }).lean();

      const netVerifiedPaise = verifiedPayments.reduce((sum, p) => {
        const pAmt = p.amountPaise || toPaise(p.amount);
        const pRef = p.refundedAmountPaise || toPaise(p.refundedAmount || 0);
        return sum + Math.max(0, pAmt - pRef);
      }, 0);

      const payPaise = payment.amountPaise || toPaise(payment.amount);
      const expectedPaise = agreement.expectedCommissionPaise || toPaise(agreement.expectedCommission);

      if (netVerifiedPaise + payPaise > expectedPaise) {
        res.status(400).json({
          success: false,
          message: 'Verification rejected: verifying this payment would exceed expected commission total.',
        });
        return;
      }

      payment.status = 'VERIFIED';
      payment.verifiedBy = user._id;
      payment.verifiedAt = new Date();
      if (notes) payment.notes = notes;
      await payment.save();

      const snapshot = await recalculateAgreementLedger(agreement._id);

      await BrokerCompensationService.creditEarningsForVerifiedPayment({
        commissionPaymentId: payment._id,
        actorId: user._id,
      }).catch(() => console.error('[BrokerCompensation] Posting failed. Reconciliation required.'));

      await Notification.create({
        recipient: agreement.assignedBroker,
        type: 'payment_verified',
        title: 'Commission Payment Verified',
        message: `Verified payment of ₹${payment.amount.toLocaleString('en-IN')} credited to ${agreement.agreementNumber} (Ref: ${payment.paymentReference}).`,
        actionUrl: `/dashboard/brokerage`,
        metadata: { agreementId: agreement._id, paymentId: payment._id, amount: payment.amount },
      });

      const payerId = agreement.payer === 'investor' ? agreement.investor : agreement.brand;
      if (payerId) {
        await Notification.create({
          recipient: payerId,
          type: 'payment_verified',
          title: 'Commission Remittance Verified',
          message: `Your payment reference ${payment.paymentReference} (₹${payment.amount.toLocaleString('en-IN')}) for ${agreement.agreementNumber} has been verified.`,
          actionUrl: '/payments',
          metadata: { agreementId: agreement._id, paymentId: payment._id, amount: payment.amount },
        });
      }

      await AuditLog.create({
        actor: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'COMMISSION_PAYMENT_VERIFIED',
        entityType: 'CommissionPayment',
        entityId: payment._id.toString(),
        details: {
          agreementId: agreement._id.toString(),
          paymentReference: payment.paymentReference,
          amount: payment.amount,
          amountPaise: payPaise,
          ledger: snapshot,
        },
      });

      res.json({
        success: true,
        message: 'Commission payment verified and ledger synchronized.',
        data: { payment, ledger: snapshot },
      });
      return;
    }

    payment.status = action === 'FAIL' ? 'FAILED' : 'REJECTED';
    payment.rejectionReason = rejectionReason || notes || `Marked ${payment.status} by ${user.email}`;
    payment.verifiedBy = user._id;
    payment.verifiedAt = new Date();
    await payment.save();

    await recalculateAgreementLedger(agreement._id);

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'COMMISSION_PAYMENT_REJECTED',
      entityType: 'CommissionPayment',
      entityId: payment._id.toString(),
      details: {
        agreementId: agreement._id.toString(),
        paymentReference: payment.paymentReference,
        status: payment.status,
        reason: payment.rejectionReason,
      },
    });

    res.json({
      success: true,
      message: `Commission payment marked as ${payment.status}.`,
      data: { payment },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 7. POST /api/v1/commissions/payments/:paymentId/refund
 * Process full/partial refund or payment reversal (Financial Admin only)
 */
export const refundCommissionPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isFinancialAdmin(user)) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Only Financial Administrators can process commission refunds or reversals.',
      });
      return;
    }

    const { paymentId } = req.params;
    const { amount, type = 'refund', reason } = req.body;

    const payment = await CommissionPayment.findById(paymentId);
    if (!payment) {
      res.status(404).json({ success: false, message: 'Commission payment record not found' });
      return;
    }

    if (!['VERIFIED', 'PARTIALLY_REFUNDED'].includes(payment.status)) {
      res.status(400).json({
        success: false,
        message: `Only VERIFIED or PARTIALLY_REFUNDED payments can be refunded or reversed (current status: ${payment.status}).`,
      });
      return;
    }

    const totalPaise = payment.amountPaise || toPaise(payment.amount);
    const alreadyRefundedPaise = payment.refundedAmountPaise || toPaise(payment.refundedAmount || 0);
    const remainingPaise = Math.max(0, totalPaise - alreadyRefundedPaise);

    if (remainingPaise <= 0) {
      res.status(400).json({ success: false, message: 'Payment has already been fully refunded or reversed.' });
      return;
    }

    const requestedPaise = amount !== undefined ? toPaise(Number(amount)) : remainingPaise;
    if (requestedPaise <= 0 || requestedPaise > remainingPaise) {
      res.status(400).json({
        success: false,
        message: `Refund amount must be between ₹0.01 and remaining verified ₹${fromPaise(remainingPaise).toLocaleString('en-IN')}.`,
      });
      return;
    }

    const newRefundedPaise = alreadyRefundedPaise + requestedPaise;
    payment.refundedAmountPaise = newRefundedPaise;
    payment.refundedAmount = fromPaise(newRefundedPaise);
    payment.refunds.push({
      refundId: `REF-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
      amount: fromPaise(requestedPaise),
      amountPaise: requestedPaise,
      type,
      reason: reason.trim(),
      processedBy: user._id,
      processedAt: new Date(),
    });

    if (newRefundedPaise >= totalPaise) {
      payment.status = type === 'reversal' ? 'REVERSED' : 'REFUNDED';
    } else {
      payment.status = 'PARTIALLY_REFUNDED';
    }

    await payment.save();

    const snapshot = await recalculateAgreementLedger(payment.agreement);

    const lastRefund = payment.refunds[payment.refunds.length - 1];
    await BrokerCompensationService.reverseEarningsForRefund({
      commissionPaymentId: payment._id,
      refundId: lastRefund?.refundId || `REF-${Date.now()}`,
      refundPrincipalPaise: requestedPaise,
      reason: reason.trim(),
      actorId: user._id,
    }).catch(() => console.error('[BrokerCompensation] Posting failed. Reconciliation required.'));

    const agForNotif = await CommissionAgreement.findById(payment.agreement)
      .populate('brand', 'email fullName')
      .populate('investor', 'email fullName');
    if (agForNotif) {
      const targetUser: any = agForNotif.payer === 'investor' ? agForNotif.investor : agForNotif.brand;
      if (targetUser?._id) {
        await Notification.create({
          recipient: targetUser._id,
          type: 'refund_processed',
          title: `Commission ${type === 'reversal' ? 'Reversal' : 'Refund'} Processed`,
          message: `A ${type} of ₹${fromPaise(requestedPaise).toLocaleString('en-IN')} has been recorded on reference ${payment.paymentReference}.`,
          actionUrl: '/payments',
          metadata: { agreementId: agForNotif._id, paymentId: payment._id, amount: fromPaise(requestedPaise) },
        });
      }
      if (targetUser?.email) {
        await EmailService.sendFinancialEventEmail({
          to: targetUser.email,
          subject: `FranchiseBridge ${type === 'reversal' ? 'Reversal' : 'Refund'} Processed (${payment.paymentReference})`,
          headline: `Commission ${type === 'reversal' ? 'Reversal' : 'Refund'} Processed`,
          summary: `A ${type} has been processed for your commission settlement.`,
          details: [
            { label: 'Agreement', value: agForNotif.agreementNumber },
            { label: 'Reference', value: payment.paymentReference },
            { label: 'Amount', value: `INR ${fromPaise(requestedPaise).toLocaleString('en-IN')}` },
            { label: 'Reason', value: reason.trim() },
          ],
          ctaUrl: `${env.CLIENT_URL}/payments`,
          ctaLabel: 'View Statement',
        });
      }
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: type === 'reversal' ? 'COMMISSION_PAYMENT_REVERSED' : 'COMMISSION_PAYMENT_REFUNDED',
      entityType: 'CommissionPayment',
      entityId: payment._id.toString(),
      details: {
        agreementId: payment.agreement.toString(),
        paymentReference: payment.paymentReference,
        refundedAmount: fromPaise(requestedPaise),
        refundedAmountPaise: requestedPaise,
        reason,
        ledger: snapshot,
      },
    });

    res.json({
      success: true,
      message: `Commission payment ${type} processed successfully`,
      data: { payment, ledger: snapshot },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 8. GET /api/v1/commissions/agreements/:id/statement
 * Generate official separated financial commission statement
 */
export const getCommissionStatement = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    if (!canReadCommissionRecords(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const agreement = await CommissionAgreement.findById(id)
      .populate('deal')
      .populate('brand', 'fullName email phone')
      .populate('investor', 'fullName email phone')
      .populate('assignedBroker', 'fullName email phone')
      .populate('approvedBy', 'fullName email role')
      .populate('franchiseListing', 'brandName slug logoUrl');

    if (!agreement) {
      res.status(404).json({ success: false, message: 'Commission agreement not found' });
      return;
    }

    if (user.role === 'broker' && extractId(agreement.assignedBroker) !== user._id.toString()) {
      res.status(403).json({ success: false, message: 'Forbidden. Access restricted to assigned broker.' });
      return;
    }

    if (isBrandRole(user) && extractId(agreement.brand) !== user._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Brand owners can only view statements for their own agreements.',
      });
      return;
    }

    const payments = await CommissionPayment.find({ agreement: agreement._id })
      .populate('receivedBy verifiedBy', 'fullName email role')
      .sort({ paymentDate: 1 });

    const verifiedOnly = payments.filter((p) =>
      ['VERIFIED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'REVERSED'].includes(p.status)
    );

    const dealValue = (agreement.deal as any)?.dealValue || agreement.baseAmount || 0;

    const statement = {
      statementNumber: `STMT-${agreement.agreementNumber}`,
      generatedAt: new Date().toISOString(),
      agreementNumber: agreement.agreementNumber,
      currency: agreement.currency || 'INR',
      dealTitle: (agreement.deal as any)?.dealTitle,
      dealStage: (agreement.deal as any)?.stage,
      broker: (agreement.assignedBroker as any)?.fullName,
      payer: agreement.payer,
      dueDate: agreement.dueDate,
      summary: {
        dealValue,
        totalExpected: agreement.expectedCommission,
        totalEarned: agreement.earnedCommission || 0,
        totalInvoiced: agreement.invoicedAmount || 0,
        totalReceived: agreement.receivedRevenue,
        totalRefunded: agreement.refundedAmount || 0,
        pendingBalance: agreement.pendingCommission,
        totalExpectedPaise: agreement.expectedCommissionPaise,
        totalEarnedPaise: agreement.earnedCommissionPaise || 0,
        totalInvoicedPaise: agreement.invoicedAmountPaise || 0,
        totalReceivedPaise: agreement.receivedRevenuePaise,
        totalRefundedPaise: agreement.refundedAmountPaise || 0,
        pendingBalancePaise: agreement.pendingCommissionPaise,
      },
      financialSummary: {
        dealValue,
        baseAmount: agreement.baseAmount,
        baseAmountPaise: agreement.baseAmountPaise,
        calculationBasis: agreement.calculationBasis,
        commissionType: agreement.commissionType,
        commissionRate: agreement.commissionRate,
        expectedCommission: agreement.expectedCommission,
        expectedCommissionPaise: agreement.expectedCommissionPaise,
        earnedCommission: agreement.earnedCommission || 0,
        earnedCommissionPaise: agreement.earnedCommissionPaise || 0,
        invoicedAmount: agreement.invoicedAmount || 0,
        invoicedAmountPaise: agreement.invoicedAmountPaise || 0,
        receivedRevenue: agreement.receivedRevenue,
        receivedRevenuePaise: agreement.receivedRevenuePaise,
        refundedAmount: agreement.refundedAmount || 0,
        refundedAmountPaise: agreement.refundedAmountPaise || 0,
        pendingCommission: agreement.pendingCommission,
        pendingCommissionPaise: agreement.pendingCommissionPaise,
        paymentStatus: agreement.status,
      },
      milestones: agreement.milestones,
      approvalHistory: agreement.approvalHistory,
      payments: payments.map((p) => ({
        _id: p._id,
        paymentReference: p.paymentReference,
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        amount: p.amount,
        amountPaise: p.amountPaise,
        refundedAmount: p.refundedAmount || 0,
        payerName: p.payerName,
        status: p.status,
        notes: p.notes,
      })),
      verifiedPayments: verifiedOnly.map((p) => ({
        _id: p._id,
        paymentReference: p.paymentReference,
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        amount: p.amount,
        amountPaise: p.amountPaise,
        refundedAmount: p.refundedAmount || 0,
        payerName: p.payerName,
        status: p.status,
        notes: p.notes,
      })),
    };

    res.json({
      success: true,
      data: statement,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
