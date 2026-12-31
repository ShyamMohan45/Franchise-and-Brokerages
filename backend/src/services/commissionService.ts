import { Types } from 'mongoose';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { CommissionAgreement, CommissionCalculationBasis, CommissionType } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { Invoice } from '../models/Invoice';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { PlatformSettings } from '../models/PlatformSettings';

export const CANONICAL_CLOSED_WON_STAGES = ['CLOSED_WON', 'deal_closed'] as const;
export const CANONICAL_CLOSED_LOST_STAGES = ['CLOSED_LOST', 'lost_cancelled'] as const;
export const ACTIVE_AGREEMENT_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'ACTIVE',
  'COMPLETED',
] as const;

export const ELIGIBLE_EARNED_STATUSES = ['ACTIVE', 'COMPLETED'] as const;

export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value >= 0
    ? Math.floor(value + 0.5 + Number.EPSILON)
    : Math.ceil(value - 0.5 - Number.EPSILON);
}

export function toPaise(inrAmount: number | undefined | null): number {
  if (typeof inrAmount !== 'number' || !Number.isFinite(inrAmount)) return 0;
  return roundHalfUp(inrAmount * 100);
}

export function fromPaise(paise: number | undefined | null): number {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) return 0;
  return roundHalfUp(paise) / 100;
}

export function isClosedWonStage(stage?: string | null): boolean {
  if (!stage) return false;
  return CANONICAL_CLOSED_WON_STAGES.includes(stage as any);
}

export function isClosedLostStage(stage?: string | null): boolean {
  if (!stage) return false;
  return CANONICAL_CLOSED_LOST_STAGES.includes(stage as any);
}

export interface CommissionCalculationInput {
  commissionType: CommissionType | 'PERCENTAGE' | 'FIXED';
  calculationBasis?: CommissionCalculationBasis | 'TOTAL_INVESTMENT' | 'FRANCHISE_FEE' | 'CUSTOM_BASE';
  commissionRate?: number; // percentage e.g. 5 for 5%
  fixedAmount?: number; // INR
  baseAmount?: number; // INR explicit override
  dealValue?: number; // INR
  franchiseFee?: number; // INR
}

export interface CommissionCalculationResult {
  commissionType: CommissionType;
  calculationBasis: CommissionCalculationBasis;
  commissionRate: number;
  baseAmount: number;
  baseAmountPaise: number;
  fixedAmount: number;
  fixedAmountPaise: number;
  expectedCommission: number;
  expectedCommissionPaise: number;
}

export function calculateCommissionTerms(
  input: CommissionCalculationInput
): CommissionCalculationResult {
  const normalizedType: CommissionType =
    String(input.commissionType).toLowerCase() === 'fixed' ? 'fixed' : 'percentage';

  const rawBasis = String(input.calculationBasis || (normalizedType === 'fixed' ? 'fixed' : 'deal_value')).toLowerCase();
  const calculationBasis: CommissionCalculationBasis =
    rawBasis === 'franchise_fee'
      ? 'franchise_fee'
      : rawBasis === 'fixed'
      ? 'fixed'
      : 'deal_value';

  if (normalizedType === 'fixed') {
    const fixedAmount = Number(input.fixedAmount);
    if (!Number.isFinite(fixedAmount) || fixedAmount <= 0) {
      throw new Error('Fixed commission fee must be greater than ₹0');
    }
    const fixedAmountPaise = toPaise(fixedAmount);
    const baseSource =
      calculationBasis === 'franchise_fee'
        ? Number(input.franchiseFee || input.baseAmount || fixedAmount)
        : Number(input.baseAmount !== undefined ? input.baseAmount : fixedAmount || input.dealValue || 0);
    const baseAmountPaise = Math.max(0, toPaise(baseSource));

    return {
      commissionType: 'fixed',
      calculationBasis: calculationBasis === 'deal_value' ? 'fixed' : calculationBasis,
      commissionRate: 0,
      baseAmount: fromPaise(baseAmountPaise),
      baseAmountPaise,
      fixedAmount: fromPaise(fixedAmountPaise),
      fixedAmountPaise,
      expectedCommission: fromPaise(fixedAmountPaise),
      expectedCommissionPaise: fixedAmountPaise,
    };
  }

  const commissionRate = Number(input.commissionRate);
  if (!Number.isFinite(commissionRate) || commissionRate <= 0 || commissionRate > 100) {
    throw new Error('Percentage commission rate must be greater than 0 and at most 100');
  }

  let rawBase = 0;
  if (typeof input.baseAmount === 'number' && Number.isFinite(input.baseAmount) && input.baseAmount >= 0) {
    rawBase = input.baseAmount;
  } else if (calculationBasis === 'franchise_fee') {
    rawBase = Number(input.franchiseFee || 0);
  } else {
    rawBase = Number(input.dealValue || 0);
  }

  if (!Number.isFinite(rawBase) || rawBase <= 0) {
    throw new Error('Commission calculation base amount must be greater than ₹0');
  }

  const baseAmountPaise = toPaise(rawBase);
  // Deterministic HALF_UP integer-paise percentage rounding supporting 0.01% precision:
  // expectedCommissionPaise = roundHalfUp((baseAmountPaise * roundHalfUp(commissionRate * 100)) / 10000)
  const rateHundredths = roundHalfUp(commissionRate * 100);
  const expectedCommissionPaise = roundHalfUp((baseAmountPaise * rateHundredths) / 10000);

  if (expectedCommissionPaise <= 0) {
    throw new Error('Calculated commission amount must be greater than ₹0');
  }

  return {
    commissionType: 'percentage',
    calculationBasis,
    commissionRate: Number(commissionRate.toFixed(4)),
    baseAmount: fromPaise(baseAmountPaise),
    baseAmountPaise,
    fixedAmount: 0,
    fixedAmountPaise: 0,
    expectedCommission: fromPaise(expectedCommissionPaise),
    expectedCommissionPaise,
  };
}

export async function getConfiguredCommissionDefaults(): Promise<{
  defaultCommissionRatePercent: number;
  defaultCommissionRateDecimal: number;
  defaultGstRatePercent: number;
  currency: string;
}> {
  const settings = await PlatformSettings.findOne().sort({ updatedAt: -1 }).lean();
  const decimalRate =
    typeof settings?.defaultCommissionRate === 'number' && settings.defaultCommissionRate > 0
      ? settings.defaultCommissionRate
      : 0.05;
  const gstDecimal =
    typeof settings?.defaultGstRate === 'number' && settings.defaultGstRate >= 0
      ? settings.defaultGstRate
      : 0.18;

  return {
    defaultCommissionRatePercent: Number((decimalRate * 100).toFixed(2)),
    defaultCommissionRateDecimal: decimalRate,
    defaultGstRatePercent: Number((gstDecimal * 100).toFixed(2)),
    currency: 'INR',
  };
}

export interface AgreementLedgerSnapshot {
  agreementId: string;
  dealId: string;
  dealValue: number;
  dealValuePaise: number;
  expectedCommission: number;
  expectedCommissionPaise: number;
  earnedCommission: number;
  earnedCommissionPaise: number;
  invoicedAmount: number;
  invoicedAmountPaise: number;
  grossVerifiedAmount: number;
  grossVerifiedAmountPaise: number;
  refundedAmount: number;
  refundedAmountPaise: number;
  receivedRevenue: number;
  receivedRevenuePaise: number;
  inFlightCommissionPaise: number;
  outstandingBalance: number;
  outstandingBalancePaise: number;
  pendingCommission: number;
  pendingCommissionPaise: number;
  status: string;
  dealPaymentStatus: 'pending' | 'invoiced' | 'partially_paid' | 'paid' | 'waived';
}

export interface AgreementPaymentSummary {
  principalTotalPaise: number;
  principalTotalINR: number;
  applicableGstRate: number;
  applicableGstRatePercent: number;
  taxEnabled: boolean;
  gstAmountPaise: number;
  gstAmountINR: number;
  grossTotalPaise: number;
  grossTotalINR: number;
  previouslyPaidPrincipalPaise: number;
  previouslyPaidINR: number;
  outstandingPrincipalPaise: number;
  outstandingPrincipalINR: number;
  outstandingGrossPaise: number;
  outstandingGrossINR: number;
  actualCheckoutPaise: number;
  actualCheckoutINR: number;
  linkedInvoiceId?: string;
  linkedInvoiceNumber?: string;
  linkedInvoiceStatus?: string;
}

export function computeAgreementPaymentSummary(params: {
  agreement: any;
  openInvoices?: any[];
  gstRateDecimal: number;
  taxEnabled?: boolean;
  actorRole?: string;
}): AgreementPaymentSummary {
  const { agreement, openInvoices = [], gstRateDecimal, taxEnabled = true, actorRole } = params;
  const principalTotalPaise =
    agreement.expectedCommissionPaise && agreement.expectedCommissionPaise > 0
      ? Number(agreement.expectedCommissionPaise)
      : toPaise(Number(agreement.expectedCommission || 0));
  const previouslyPaidPrincipalPaise =
    agreement.receivedRevenuePaise !== undefined && agreement.receivedRevenuePaise !== null
      ? Number(agreement.receivedRevenuePaise)
      : toPaise(Number(agreement.receivedRevenue || 0));
  const outstandingPrincipalPaise = Math.max(0, principalTotalPaise - previouslyPaidPrincipalPaise);

  const openInv = openInvoices.find(
    (inv: any) =>
      inv &&
      ['issued', 'partially_paid', 'overdue'].includes(inv.status) &&
      (inv.outstandingBalancePaise || toPaise(inv.outstandingBalance || 0)) > 0
  );

  const effectiveGstRate = openInv
    ? typeof openInv.gstRate === 'number'
      ? openInv.gstRate
      : 0
    : taxEnabled
      ? Math.max(0, gstRateDecimal)
      : 0;

  const gstAmountPaise = openInv
    ? openInv.gstAmountPaise !== undefined
      ? Number(openInv.gstAmountPaise)
      : toPaise(Number(openInv.gstAmount || 0))
    : roundHalfUp(principalTotalPaise * effectiveGstRate);

  const grossTotalPaise = openInv
    ? openInv.totalAmountPaise !== undefined
      ? Number(openInv.totalAmountPaise)
      : toPaise(Number(openInv.totalAmount || 0))
    : principalTotalPaise + gstAmountPaise;

  const outstandingGrossPaise = openInv
    ? openInv.outstandingBalancePaise !== undefined
      ? Number(openInv.outstandingBalancePaise)
      : toPaise(Number(openInv.outstandingBalance || 0))
    : outstandingPrincipalPaise + roundHalfUp(outstandingPrincipalPaise * effectiveGstRate);

  const previouslyPaidGrossPaise = Math.max(0, grossTotalPaise - outstandingGrossPaise);

  let actualCheckoutPaise = outstandingGrossPaise;
  if (agreement.payer === 'split' && agreement.splitAllocation && actorRole) {
    const isInvestor = actorRole === 'investor';
    const isBrand = actorRole === 'business_owner' || actorRole === 'brand_owner';
    if (isInvestor || isBrand) {
      const sharePrincipalPaise = isInvestor
        ? Number(agreement.splitAllocation.investorSharePaise || 0)
        : Number(agreement.splitAllocation.brandSharePaise || 0);
      const shareGrossPaise = sharePrincipalPaise + roundHalfUp(sharePrincipalPaise * effectiveGstRate);
      actualCheckoutPaise = Math.min(outstandingGrossPaise, shareGrossPaise);
    }
  }

  return {
    principalTotalPaise,
    principalTotalINR: fromPaise(principalTotalPaise),
    applicableGstRate: effectiveGstRate,
    applicableGstRatePercent: Number((effectiveGstRate * 100).toFixed(2)),
    taxEnabled: effectiveGstRate > 0,
    gstAmountPaise,
    gstAmountINR: fromPaise(gstAmountPaise),
    grossTotalPaise,
    grossTotalINR: fromPaise(grossTotalPaise),
    previouslyPaidPrincipalPaise,
    previouslyPaidINR: openInv
      ? fromPaise(previouslyPaidGrossPaise)
      : fromPaise(previouslyPaidPrincipalPaise),
    outstandingPrincipalPaise,
    outstandingPrincipalINR: fromPaise(outstandingPrincipalPaise),
    outstandingGrossPaise,
    outstandingGrossINR: fromPaise(outstandingGrossPaise),
    actualCheckoutPaise,
    actualCheckoutINR: fromPaise(actualCheckoutPaise),
    ...(openInv
      ? {
          linkedInvoiceId: openInv._id?.toString(),
          linkedInvoiceNumber: openInv.invoiceNumber,
          linkedInvoiceStatus: openInv.status,
        }
      : {}),
  };
}

/**
 * Atomic database-level reservation preventing concurrent online Razorpay checkouts
 * AND manual UTR submissions from ever exceeding expectedCommissionPaise.
 */
export async function releaseCommissionReservationPaise(
  agreementId: Types.ObjectId | string,
  amountPaise: number
): Promise<void> {
  if (!Number.isFinite(amountPaise) || amountPaise <= 0) return;
  const released = await CommissionAgreement.findOneAndUpdate(
    {
      _id: agreementId,
      inFlightCommissionPaise: { $gte: amountPaise },
    },
    {
      $inc: { inFlightCommissionPaise: -amountPaise },
    }
  );
  if (!released) {
    await CommissionAgreement.findByIdAndUpdate(agreementId, {
      $set: { inFlightCommissionPaise: 0 },
    });
  }
}

export async function checkSplitPayerAllocationLimit(params: {
  agreementId: Types.ObjectId | string;
  payerRole: 'brand' | 'investor';
  amountPaise: number;
}): Promise<{ allowed: boolean; reason?: string }> {
  const agreement = await CommissionAgreement.findById(params.agreementId).lean();
  if (!agreement) {
    return { allowed: false, reason: 'Commission agreement not found.' };
  }

  if (agreement.payer === 'brand' && params.payerRole === 'investor') {
    return {
      allowed: false,
      reason: 'This commission agreement is payable exclusively by the Franchisor / Brand.',
    };
  }
  if (agreement.payer === 'investor' && params.payerRole === 'brand') {
    return {
      allowed: false,
      reason: 'This commission agreement is payable exclusively by the Investor.',
    };
  }

  if (agreement.payer === 'split' && agreement.splitAllocation) {
    const capPaise =
      params.payerRole === 'brand'
        ? agreement.splitAllocation.brandSharePaise
        : agreement.splitAllocation.investorSharePaise;
    const priorPayments = await CommissionPayment.find({
      agreement: agreement._id,
      payerRole: params.payerRole,
      status: { $in: ['PENDING', 'VERIFIED'] },
    })
      .select('amountPaise refundedAmountPaise')
      .lean();
    const committedPaise = priorPayments.reduce(
      (sum, p: any) => sum + Math.max(0, (p.amountPaise || 0) - (p.refundedAmountPaise || 0)),
      0
    );
    if (committedPaise + params.amountPaise > capPaise) {
      const remainingINR = Math.max(0, capPaise - committedPaise) / 100;
      return {
        allowed: false,
        reason: `Payment exceeds your allocated split share. Remaining ${params.payerRole} liability is ₹${remainingINR.toLocaleString('en-IN')}.`,
      };
    }
  }

  return { allowed: true };
}

export async function reserveCommissionCollectionPaise(
  agreementId: Types.ObjectId | string,
  amountPaise: number
): Promise<{ reserved: boolean; agreement: any | null; reason?: string }> {
  if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
    return { reserved: false, agreement: null, reason: 'Payment amount must be greater than ₹0.' };
  }

  const locked = await CommissionAgreement.findOneAndUpdate(
    {
      _id: agreementId,
      status: { $in: ['APPROVED', 'ACTIVE'] },
      $expr: {
        $lte: [
          {
            $add: [
              { $ifNull: ['$receivedRevenuePaise', 0] },
              { $ifNull: ['$inFlightCommissionPaise', 0] },
              amountPaise,
            ],
          },
          { $ifNull: ['$expectedCommissionPaise', 0] },
        ],
      },
    },
    {
      $inc: { inFlightCommissionPaise: amountPaise },
    },
    { new: true }
  );

  if (!locked) {
    const current = await CommissionAgreement.findById(agreementId).lean();
    if (!current) {
      return { reserved: false, agreement: null, reason: 'Commission agreement not found.' };
    }
    if (!['APPROVED', 'ACTIVE'].includes(current.status)) {
      return {
        reserved: false,
        agreement: current,
        reason: `Payments are only permitted on APPROVED or ACTIVE agreements (current status: ${current.status}).`,
      };
    }
    const remainingPaise = Math.max(
      0,
      (current.expectedCommissionPaise || 0) -
        ((current.receivedRevenuePaise || 0) + (current.inFlightCommissionPaise || 0))
    );
    return {
      reserved: false,
      agreement: current,
      reason: `Overpayment rejected: Payment of ₹${fromPaise(amountPaise).toLocaleString('en-IN')} exceeds remaining unreserved balance of ₹${fromPaise(remainingPaise).toLocaleString('en-IN')}.`,
    };
  }

  return { reserved: true, agreement: locked };
}

/**
 * Single source of truth for recalculating a CommissionAgreement's ledger from
 * verified CommissionPayment rows and linked Invoices.
 *
 * Guarantees:
 * - Receiving a payment NEVER increases earnedCommission.
 * - Closing a deal NEVER increases receivedRevenue or marks paymentStatus='paid'.
 * - Refunds & reversals deduct cleanly from net receivedRevenue and restore outstandingBalance.
 */
export async function recalculateAgreementLedger(
  agreementId: Types.ObjectId | string
): Promise<AgreementLedgerSnapshot | null> {
  const agreement = await CommissionAgreement.findById(agreementId);
  if (!agreement) return null;

  const deal = await BrokerageDeal.findById(agreement.deal);
  const [payments, invoices, pendingOnlineTx] = await Promise.all([
    CommissionPayment.find({ agreement: agreement._id }),
    Invoice.find({
      commissionAgreement: agreement._id,
      status: { $nin: ['void', 'cancelled'] },
      invoiceType: { $ne: 'credit_note' },
    }).lean(),
    PaymentTransaction.find({
      purpose: 'commission',
      entityId: agreement._id,
      status: { $in: ['created', 'authorized', 'pending'] },
    }).lean(),
  ]);

  const expectedCommissionPaise =
    typeof agreement.expectedCommissionPaise === 'number' && agreement.expectedCommissionPaise > 0
      ? agreement.expectedCommissionPaise
      : toPaise(agreement.expectedCommission);

  const dealValuePaise =
    deal && typeof deal.dealValuePaise === 'number' && deal.dealValuePaise > 0
      ? deal.dealValuePaise
      : toPaise(deal?.dealValue || agreement.baseAmount);

  let grossVerifiedAmountPaise = 0;
  let refundedAmountPaise = 0;
  let inFlightManualPaise = 0;

  for (const p of payments) {
    const pAmountPaise =
      typeof p.amountPaise === 'number' && p.amountPaise > 0 ? p.amountPaise : toPaise(p.amount);

    if (p.status === 'VERIFIED' || p.status === 'PARTIALLY_REFUNDED') {
      grossVerifiedAmountPaise += pAmountPaise;
      const pRefundPaise =
        typeof p.refundedAmountPaise === 'number' && p.refundedAmountPaise > 0
          ? p.refundedAmountPaise
          : toPaise(p.refundedAmount || 0);
      refundedAmountPaise += Math.min(pAmountPaise, Math.max(0, pRefundPaise));
    } else if (p.status === 'REFUNDED' || p.status === 'REVERSED') {
      grossVerifiedAmountPaise += pAmountPaise;
      refundedAmountPaise += pAmountPaise;
    } else if (
      p.status === 'INITIATED' ||
      p.status === 'PENDING' ||
      p.status === 'SUBMITTED_FOR_VERIFICATION'
    ) {
      if (!p.paymentTransactionRef) {
        inFlightManualPaise += pAmountPaise;
      }
    }
  }

  const inFlightOnlinePaise = pendingOnlineTx.reduce((sum, tx) => sum + (tx.amountPaise || 0), 0);
  const inFlightCommissionPaise = inFlightManualPaise + inFlightOnlinePaise;

  const netReceivedPaise = Math.max(0, grossVerifiedAmountPaise - refundedAmountPaise);
  const isCancelled = agreement.status === 'CANCELLED' || agreement.status === 'TERMINATED';
  const pendingCommissionPaise = isCancelled ? 0 : Math.max(0, expectedCommissionPaise - netReceivedPaise);

  const invoicedAmountPaise = invoices.reduce((sum, inv) => {
    const val = typeof inv.totalAmountPaise === 'number' && inv.totalAmountPaise > 0
      ? inv.totalAmountPaise
      : typeof inv.totalAmount === 'number'
      ? toPaise(inv.totalAmount)
      : 0;
    return sum + Math.max(0, val);
  }, 0);

  let nextStatus = agreement.status;
  const dealIsClosedWon = isClosedWonStage(deal?.stage);

  if (nextStatus === 'APPROVED' && (dealIsClosedWon || netReceivedPaise > 0)) {
    nextStatus = 'ACTIVE';
  }

  if (nextStatus === 'ACTIVE' && expectedCommissionPaise > 0 && netReceivedPaise >= expectedCommissionPaise) {
    nextStatus = 'COMPLETED';
  } else if (nextStatus === 'COMPLETED' && netReceivedPaise < expectedCommissionPaise) {
    nextStatus = 'ACTIVE';
  }

  const isEarnedEligible =
    !isCancelled &&
    (nextStatus === 'ACTIVE' ||
      nextStatus === 'COMPLETED' ||
      (nextStatus === 'APPROVED' && dealIsClosedWon));

  const earnedCommissionPaise = isEarnedEligible ? expectedCommissionPaise : 0;

  if (Array.isArray(agreement.milestones) && agreement.milestones.length > 0) {
    let remainingToAllocate = netReceivedPaise;
    for (const ms of agreement.milestones) {
      const msPaise =
        typeof ms.amountPaise === 'number' && ms.amountPaise > 0 ? ms.amountPaise : toPaise(ms.amount);
      if (msPaise > 0 && remainingToAllocate >= msPaise) {
        ms.paidAmountPaise = msPaise;
        ms.paidAmount = fromPaise(msPaise);
        ms.status = 'PAID';
        remainingToAllocate -= msPaise;
      } else if (msPaise > 0 && remainingToAllocate > 0) {
        ms.paidAmountPaise = remainingToAllocate;
        ms.paidAmount = fromPaise(remainingToAllocate);
        ms.status = 'PARTIALLY_PAID';
        remainingToAllocate = 0;
      } else {
        ms.paidAmountPaise = 0;
        ms.paidAmount = 0;
        ms.status = 'PENDING';
      }
    }
  }

  const updateAgreementPayload: Record<string, any> = {
    status: nextStatus,
    expectedCommissionPaise,
    expectedCommission: fromPaise(expectedCommissionPaise),
    earnedCommissionPaise,
    earnedCommission: fromPaise(earnedCommissionPaise),
    invoicedAmountPaise,
    invoicedAmount: fromPaise(invoicedAmountPaise),
    refundedAmountPaise,
    refundedAmount: fromPaise(refundedAmountPaise),
    receivedRevenuePaise: netReceivedPaise,
    receivedRevenue: fromPaise(netReceivedPaise),
    pendingCommissionPaise,
    pendingCommission: fromPaise(pendingCommissionPaise),
    inFlightCommissionPaise: isCancelled ? 0 : inFlightCommissionPaise,
  };
  if (Array.isArray(agreement.milestones) && agreement.milestones.length > 0) {
    updateAgreementPayload.milestones = agreement.milestones;
  }

  await CommissionAgreement.findByIdAndUpdate(agreement._id, {
    $set: updateAgreementPayload,
  });

  let dealPaymentStatus: 'pending' | 'invoiced' | 'partially_paid' | 'paid' | 'waived' = 'pending';
  if (isCancelled) {
    dealPaymentStatus = deal?.paymentStatus === 'waived' ? 'waived' : 'pending';
  } else if (netReceivedPaise >= expectedCommissionPaise && expectedCommissionPaise > 0) {
    dealPaymentStatus = 'paid';
  } else if (netReceivedPaise > 0) {
    dealPaymentStatus = 'partially_paid';
  } else if (invoicedAmountPaise > 0) {
    dealPaymentStatus = 'invoiced';
  } else {
    dealPaymentStatus = 'pending';
  }

  if (deal) {
    const dealUpdate: Record<string, any> = !isCancelled
      ? {
          expectedCommissionPaise,
          expectedCommission: fromPaise(expectedCommissionPaise),
          actualCommissionEarnedPaise: earnedCommissionPaise,
          actualCommissionEarned: fromPaise(earnedCommissionPaise),
          commissionType: agreement.commissionType === 'fixed' ? 'fixed' : 'percentage',
          paymentStatus: dealPaymentStatus,
          ...(agreement.commissionType === 'percentage' && agreement.commissionRate
            ? { commissionRate: Number((agreement.commissionRate / 100).toFixed(6)) }
            : {}),
        }
      : {
          actualCommissionEarnedPaise: 0,
          actualCommissionEarned: 0,
          paymentStatus: dealPaymentStatus,
        };
    await BrokerageDeal.findByIdAndUpdate(deal._id, { $set: dealUpdate });
  }

  return {
    agreementId: agreement._id.toString(),
    dealId: agreement.deal.toString(),
    dealValue: fromPaise(dealValuePaise),
    dealValuePaise,
    expectedCommission: fromPaise(expectedCommissionPaise),
    expectedCommissionPaise,
    earnedCommission: fromPaise(earnedCommissionPaise),
    earnedCommissionPaise,
    invoicedAmount: fromPaise(invoicedAmountPaise),
    invoicedAmountPaise,
    grossVerifiedAmount: fromPaise(grossVerifiedAmountPaise),
    grossVerifiedAmountPaise,
    refundedAmount: fromPaise(refundedAmountPaise),
    refundedAmountPaise,
    receivedRevenue: fromPaise(netReceivedPaise),
    receivedRevenuePaise: netReceivedPaise,
    inFlightCommissionPaise: isCancelled ? 0 : inFlightCommissionPaise,
    outstandingBalance: fromPaise(pendingCommissionPaise),
    outstandingBalancePaise: pendingCommissionPaise,
    pendingCommission: fromPaise(pendingCommissionPaise),
    pendingCommissionPaise,
    status: nextStatus,
    dealPaymentStatus,
  };
}

export interface FinancialSummaryMetrics {
  totalDeals: number;
  activeDealsCount: number;
  closedWonDealsCount: number;
  closedLostDealsCount: number;
  pipelineValue: number;
  totalWonValue: number;
  expectedCommission: number;
  earnedCommission: number;
  invoicedAmount: number;
  receivedCommission: number;
  outstandingCommission: number;
  refundedAmount: number;
}

/**
 * Unified financial summary aggregation shared by Admin Dashboard, Broker CRM,
 * Analytics, Website, Mobile, and CSV exports so every view matches for an
 * identical deal/date/broker scope.
 */
export async function getFinancialSummaryAggregation(options?: {
  brokerId?: Types.ObjectId | string;
  brandId?: Types.ObjectId | string;
  startDate?: Date;
  endDate?: Date;
}): Promise<FinancialSummaryMetrics> {
  const dealQuery: Record<string, any> = {};
  if (options?.brokerId) dealQuery.assignedBroker = options.brokerId;
  if (options?.brandId) dealQuery.businessOwner = options.brandId;
  if (options?.startDate || options?.endDate) {
    dealQuery.createdAt = {};
    if (options.startDate) dealQuery.createdAt.$gte = options.startDate;
    if (options.endDate) dealQuery.createdAt.$lte = options.endDate;
  }

  const deals = await BrokerageDeal.find(dealQuery)
    .select('_id stage dealValue expectedCommission actualCommissionEarned')
    .lean();

  const dealIds = deals.map((d) => d._id);

  const agreementQuery: Record<string, any> = {
    status: { $nin: ['CANCELLED', 'TERMINATED'] },
  };
  if (options?.brokerId || options?.brandId || options?.startDate || options?.endDate) {
    agreementQuery.deal = { $in: dealIds };
  }

  const agreements = await CommissionAgreement.find(agreementQuery)
    .select(
      'deal expectedCommission expectedCommissionPaise earnedCommission earnedCommissionPaise invoicedAmount invoicedAmountPaise receivedRevenue receivedRevenuePaise pendingCommission pendingCommissionPaise refundedAmount refundedAmountPaise status'
    )
    .lean();

  const activeAgreementsByDeal = new Map<string, (typeof agreements)[number]>();
  for (const ag of agreements) {
    activeAgreementsByDeal.set(ag.deal.toString(), ag);
  }

  let activeDealsCount = 0;
  let closedWonDealsCount = 0;
  let closedLostDealsCount = 0;
  let pipelineValuePaise = 0;
  let totalWonValuePaise = 0;
  let expectedCommissionPaise = 0;
  let earnedCommissionPaise = 0;
  let invoicedAmountPaise = 0;
  let receivedCommissionPaise = 0;
  let outstandingCommissionPaise = 0;
  let refundedAmountPaise = 0;

  for (const deal of deals) {
    const dealValuePaise = toPaise(deal.dealValue || 0);
    const won = isClosedWonStage(deal.stage);
    const lost = isClosedLostStage(deal.stage);

    if (won) {
      closedWonDealsCount += 1;
      totalWonValuePaise += dealValuePaise;
    } else if (lost) {
      closedLostDealsCount += 1;
    } else {
      activeDealsCount += 1;
      pipelineValuePaise += dealValuePaise;
    }

    const ag = activeAgreementsByDeal.get(deal._id.toString());
    if (ag) {
      const agExpectedPaise =
        typeof ag.expectedCommissionPaise === 'number' && ag.expectedCommissionPaise > 0
          ? ag.expectedCommissionPaise
          : toPaise(ag.expectedCommission || 0);
      const agEarnedPaise =
        typeof ag.earnedCommissionPaise === 'number'
          ? ag.earnedCommissionPaise
          : toPaise(ag.earnedCommission || 0);
      const agInvoicedPaise =
        typeof ag.invoicedAmountPaise === 'number'
          ? ag.invoicedAmountPaise
          : toPaise((ag as any).invoicedAmount || 0);
      const agReceivedPaise =
        typeof ag.receivedRevenuePaise === 'number'
          ? ag.receivedRevenuePaise
          : toPaise(ag.receivedRevenue || 0);
      const agRefundedPaise =
        typeof ag.refundedAmountPaise === 'number'
          ? ag.refundedAmountPaise
          : toPaise((ag as any).refundedAmount || 0);
      const agPendingPaise =
        typeof ag.pendingCommissionPaise === 'number'
          ? ag.pendingCommissionPaise
          : Math.max(0, agExpectedPaise - agReceivedPaise);

      expectedCommissionPaise += agExpectedPaise;
      earnedCommissionPaise += agEarnedPaise;
      invoicedAmountPaise += agInvoicedPaise;
      receivedCommissionPaise += agReceivedPaise;
      outstandingCommissionPaise += agPendingPaise;
      refundedAmountPaise += agRefundedPaise;
    } else if (!lost) {
      const dExpectedPaise = toPaise(deal.expectedCommission || 0);
      expectedCommissionPaise += dExpectedPaise;
      if (won) {
        const dEarnedPaise = toPaise(deal.actualCommissionEarned || 0);
        earnedCommissionPaise += dEarnedPaise;
        outstandingCommissionPaise += dEarnedPaise;
      }
    }
  }

  return {
    totalDeals: deals.length,
    activeDealsCount,
    closedWonDealsCount,
    closedLostDealsCount,
    pipelineValue: fromPaise(pipelineValuePaise),
    totalWonValue: fromPaise(totalWonValuePaise),
    expectedCommission: fromPaise(expectedCommissionPaise),
    earnedCommission: fromPaise(earnedCommissionPaise),
    invoicedAmount: fromPaise(invoicedAmountPaise),
    receivedCommission: fromPaise(receivedCommissionPaise),
    outstandingCommission: fromPaise(outstandingCommissionPaise),
    refundedAmount: fromPaise(refundedAmountPaise),
  };
}
