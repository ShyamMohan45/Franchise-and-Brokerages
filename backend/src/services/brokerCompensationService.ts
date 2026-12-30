import mongoose, { Types } from 'mongoose';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  BrokerCompensationPolicy,
  CompensationScope,
  CompensationType,
  IBrokerCompensationPolicy,
} from '../models/BrokerCompensationPolicy';
import { BrokerWallet, IBrokerWallet } from '../models/BrokerWallet';
import { BrokerEarningLedger } from '../models/BrokerEarningLedger';
import {
  BrokerPayoutRequest,
  IBrokerPayoutRequest,
  PayoutSettlementMethod,
} from '../models/BrokerPayoutRequest';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { AuditLog } from '../models/AuditLog';
import { User } from '../models/User';
import { NotificationService } from './notificationService';
import { EmailService } from './emailService';
import { getStorageService } from './storageService';
import { env } from '../config/env';
import { toPaise, fromPaise } from './commissionService';

export function maskBankAccountNumber(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, '');
  if (!cleaned) return undefined;
  if (cleaned.length <= 4) return '****';
  return `****${cleaned.slice(-4)}`;
}

export function maskUpiId(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return undefined;
  const handle = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = handle.slice(0, Math.min(2, handle.length));
  return `${prefix}***@${domain}`;
}

// Every balance change commits with its ledger, audit and payout records.
// The driver may replay the callback. Run external side effects once after commit.
mongoose.set('transactionAsyncLocalStorage', true);
type AfterCommit = (effect: () => Promise<void>) => void;
async function atomic<T>(work: (afterCommit: AfterCommit) => Promise<T>): Promise<T> {
  const effects: Array<() => Promise<void>> = [];
  const result = await mongoose.connection.transaction(async () => {
    effects.length = 0;
    return work((effect) => effects.push(effect));
  });
  for (const effect of effects) await effect();
  return result;
}

function fraction(value: number, numerator: number, denominator: number) {
  if (![value, numerator, denominator].every(Number.isSafeInteger) || denominator <= 0)
    throw new Error('Invalid financial amount');
  return Number((BigInt(value) * BigInt(numerator) + BigInt(denominator) / 2n) / BigInt(denominator));
}

export class BrokerCompensationService {
  // Persist work on the same document write as verification. A missing policy
  // deliberately creates no job. Never infer work from historical records.
  static async verificationFields(agreement: {assignedBroker?: Types.ObjectId; deal: Types.ObjectId}, at: Date) {
    if (!agreement.assignedBroker) return {};
    const policy = await this.resolveEffectivePolicy({
      brokerId: agreement.assignedBroker, dealId: agreement.deal, atDate: at,
    });
    return policy ? { postingBroker: agreement.assignedBroker, postingPolicy: policy._id,
      creditPending: true, postingDue: at } : {};
  }

  static async postPending(id: Types.ObjectId | string) {
    try {
      const payment = await CommissionPayment.findOne({_id:id, postingDue:{$exists:true}}).lean();
      if (!payment) return true;
      if (payment.creditPending) {
        if (!payment.postingPolicy || !payment.postingBroker) throw new Error('Incomplete posting metadata');
        const credit = await this.creditEarningsForVerifiedPayment({
          commissionPaymentId:id, actorId:payment.verifiedBy,
        });
        if (!credit.credited && credit.reason !== 'DUPLICATE_IDEMPOTENT') throw new Error('Credit pending');
        await CommissionPayment.updateOne({_id:id}, {$unset:{creditPending:1}});
      }
      for (const refundId of payment.pendingRefunds || []) {
        const refund = payment.refunds.find(r=>r.refundId===refundId);
        if (!refund) throw new Error('Refund missing');
        if (refund.amountPaise > 0) {
          const result = await this.reverseEarningsForRefund({
            commissionPaymentId:id, refundId, refundPrincipalPaise:refund.amountPaise,
            actorId:refund.processedBy, reason:refund.reason,
          });
          if (!result.reversed && result.reason !== 'DUPLICATE_IDEMPOTENT' &&
              !(result.reason === 'NO_PRIOR_EARNING' && !payment.postingPolicy))
            throw new Error('Reversal pending');
        }
        await CommissionPayment.updateOne({_id:id}, {$pull:{pendingRefunds:refundId}});
      }
      // A concurrent refund may have appended more work while we were posting.
      await CommissionPayment.updateOne({_id:id, creditPending:{$ne:true}, 'pendingRefunds.0':{$exists:false}},
        {$unset:{postingDue:1}});
      return true;
    } catch {
      console.error('[BrokerCompensation] Posting deferred for automatic retry');
      return false;
    }
  }

  static async recoverPostings() {
    const due = await CommissionPayment.find({postingDue:{$lte:new Date()}})
      .sort({postingDue:1}).limit(50).select('_id').lean();
    let deferred = 0;
    for (const item of due) {
      if (!(await this.postPending(item._id))) {
        deferred++;
        await CommissionPayment.updateOne({_id:item._id, postingDue:{$lte:new Date()}},
          {$set:{postingDue:new Date(Date.now()+60000)}});
      }
    }
    return { scanned:due.length, deferred };
  }

  private static async checkPendingRefunds(broker: Types.ObjectId) {
    const pending = await CommissionPayment.find({postingDue:{$exists:true},'pendingRefunds.0':{$exists:true}})
      .select('_id postingBroker').lean();
    if (pending.some(p=>String(p.postingBroker)===String(broker)) ||
      (pending.length && await BrokerEarningLedger.exists({broker,entryType:'EARNING_CREDIT',
        commissionPayment:{$in:pending.map(p=>p._id)}})))
      throw Object.assign(new Error('Refund reconciliation pending. Retry after reconciliation.'),{statusCode:409});
  }

  /**
   * Ensure a BrokerWallet document exists for a broker without fabricating balances.
   */
  public static async ensureWallet(brokerId: Types.ObjectId | string): Promise<IBrokerWallet> {
    const wallet = await BrokerWallet.findOneAndUpdate(
      { broker: new Types.ObjectId(brokerId.toString()) },
      { $setOnInsert: { broker: new Types.ObjectId(brokerId.toString()), currency: 'INR' } },
      { upsert: true, new: true },
    );
    return wallet!;
  }

  /**
   * Resolve effective compensation policy with precedence:
   *   Deal override > Broker policy > Global policy
   * Returns null if no explicit enabled policy exists (never activates an arbitrary default).
   */
  public static async resolveEffectivePolicy(params: {
    brokerId: Types.ObjectId | string;
    dealId?: Types.ObjectId | string;
    atDate?: Date;
  }): Promise<IBrokerCompensationPolicy | null> {
    const at = params.atDate || new Date();
    const dateFilter = {
      effectiveFrom: { $lte: at },
      $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: at } }],
    };

    if (params.dealId) {
      const dealPolicy = await BrokerCompensationPolicy.findOne({
        scope: 'deal',
        deal: new Types.ObjectId(params.dealId.toString()),
        ...dateFilter,
      }).sort({ version: -1 });
      if (dealPolicy) {
        return dealPolicy.isEnabled ? dealPolicy : null;
      }
    }

    const brokerPolicy = await BrokerCompensationPolicy.findOne({
      scope: 'broker',
      broker: new Types.ObjectId(params.brokerId.toString()),
      ...dateFilter,
    }).sort({ version: -1 });
    if (brokerPolicy) {
      return brokerPolicy.isEnabled ? brokerPolicy : null;
    }

    const globalPolicy = await BrokerCompensationPolicy.findOne({
      scope: 'global',
      ...dateFilter,
    }).sort({ version: -1 });
    if (globalPolicy) {
      return globalPolicy.isEnabled ? globalPolicy : null;
    }

    return null;
  }

  /**
   * Resolve configured minimum withdrawal threshold (in paise) from active global/broker policy.
   */
  public static async getMinWithdrawalPaise(brokerId?: Types.ObjectId | string): Promise<number> {
    const at = new Date();
    const valid = {
      effectiveFrom: { $lte: at },
      $or: [{ effectiveTo: null }, { effectiveTo: { $gte: at } }],
    };
    if (brokerId) {
      const brokerPolicy = await BrokerCompensationPolicy.findOne({
        scope: 'broker',
        broker: brokerId,
        ...valid,
      })
        .sort({ version: -1 })
        .lean();
      if (brokerPolicy) return brokerPolicy.minWithdrawalPaise;
    }
    const globalPolicy = await BrokerCompensationPolicy.findOne({
      scope: 'global',
      ...valid,
    })
      .sort({ version: -1 })
      .lean();
    if (globalPolicy) return globalPolicy.minWithdrawalPaise;
    return 50000; // ₹500 fallback once earnings exist
  }

  /**
   * Super Admin: Create or update versioned compensation policy.
   */
  public static async upsertPolicy(params: {
    actorId: Types.ObjectId | string;
    actorRole: string;
    actorEmail?: string;
    expectedPolicyId?: string;
    scope: CompensationScope;
    brokerId?: string;
    dealId?: string;
    commissionAgreementId?: string;
    compensationType: CompensationType;
    percentageRate?: number;
    fixedAmountINR?: number;
    minWithdrawalINR?: number;
    isEnabled?: boolean;
    effectiveFrom?: Date;
    effectiveTo?: Date;
    notes?: string;
  }): Promise<IBrokerCompensationPolicy> {
    return atomic(async (afterCommit) => {
      if (params.actorRole !== 'super_admin') throw new Error('Super Admin required.');
      if (
        params.compensationType === 'percentage' &&
        (!Number.isFinite(params.percentageRate) ||
          params.percentageRate! < 0 ||
          params.percentageRate! > 100 ||
          !/^\d+(\.\d{1,6})?$/.test(String(params.percentageRate)))
      )
        throw new Error('Enter 0 to 100 percent, at most six decimals.');
      if (
        params.compensationType === 'fixed' &&
        (!Number.isSafeInteger(toPaise(params.fixedAmountINR!)) || !(params.fixedAmountINR! > 0))
      )
        throw new Error('Invalid fixed compensation.');
      if (
        params.minWithdrawalINR !== undefined &&
        (!Number.isSafeInteger(toPaise(params.minWithdrawalINR)) || !(params.minWithdrawalINR >= 0))
      )
        throw new Error('Invalid minimum withdrawal.');
      if (params.effectiveTo && params.effectiveTo <= (params.effectiveFrom || new Date()))
        throw new Error('End date must be after the start date.');
      const scopeFilter: any = { scope: params.scope };
      if (params.scope === 'broker') {
        if (!params.brokerId) throw new Error('Broker ID is required for broker-scoped policy.');
        scopeFilter.broker = new Types.ObjectId(params.brokerId);
      } else if (params.scope === 'deal') {
        if (!params.dealId) throw new Error('Deal ID is required for deal-scoped policy override.');
        scopeFilter.deal = new Types.ObjectId(params.dealId);
      } else {
        scopeFilter.broker = { $exists: false };
        scopeFilter.deal = { $exists: false };
      }

      const latest = await BrokerCompensationPolicy.findOne(scopeFilter).sort({ version: -1 }).lean();
      if (params.expectedPolicyId && String(latest?._id) !== params.expectedPolicyId)
        throw new Error('Policy changed. Refresh before editing.');
      const nextVersion = latest ? Number(latest.version || 1) + 1 : 1;

      const start = params.effectiveFrom || new Date();
      if (latest && (!latest.effectiveTo || latest.effectiveTo >= start)) {
        await BrokerCompensationPolicy.updateOne(
          { _id: latest._id },
          { $set: { effectiveTo: new Date(start.getTime() - 1) } },
        );
      }
      await BrokerCompensationPolicy.updateMany(
        { ...scopeFilter, isActive: true },
        { $set: { isActive: false, updatedBy: new Types.ObjectId(params.actorId.toString()) } },
      );

      const fixedAmountPaise =
        params.compensationType === 'fixed' ? toPaise(Number(params.fixedAmountINR || 0)) : 0;
      const minWithdrawalPaise =
        params.minWithdrawalINR !== undefined ? toPaise(Number(params.minWithdrawalINR)) : 50000;

      const policy = await BrokerCompensationPolicy.create({
        scope: params.scope,
        ...(params.scope === 'broker' && params.brokerId
          ? { broker: new Types.ObjectId(params.brokerId) }
          : {}),
        ...(params.scope === 'deal' && params.dealId ? { deal: new Types.ObjectId(params.dealId) } : {}),
        ...(params.commissionAgreementId
          ? { commissionAgreement: new Types.ObjectId(params.commissionAgreementId) }
          : {}),
        compensationType: params.compensationType,
        percentageRate:
          params.compensationType === 'percentage' ? Number(params.percentageRate || 0) : undefined,
        fixedAmountPaise: params.compensationType === 'fixed' ? fixedAmountPaise : undefined,
        fixedAmountINR: params.compensationType === 'fixed' ? fromPaise(fixedAmountPaise) : undefined,
        minWithdrawalPaise,
        minWithdrawalINR: fromPaise(minWithdrawalPaise),
        isEnabled: params.isEnabled !== undefined ? Boolean(params.isEnabled) : true,
        isActive: true,
        version: nextVersion,
        effectiveFrom: start,
        ...(params.effectiveTo ? { effectiveTo: params.effectiveTo } : {}),
        notes: params.notes,
        createdBy: new Types.ObjectId(params.actorId.toString()),
        updatedBy: new Types.ObjectId(params.actorId.toString()),
      });

      await AuditLog.create({
        actor: new Types.ObjectId(params.actorId.toString()),
        actorRole: params.actorRole,
        actorEmail: params.actorEmail,
        action: 'BROKER_COMPENSATION_POLICY_UPSERTED',
        entityType: 'BrokerCompensationPolicy',
        entityId: policy._id.toString(),
        details: {
          scope: policy.scope,
          version: policy.version,
          compensationType: policy.compensationType,
          percentageRate: policy.percentageRate,
          fixedAmountPaise: policy.fixedAmountPaise,
          isEnabled: policy.isEnabled,
          effectiveFrom: policy.effectiveFrom,
        },
      });

      return policy;
    });
  }

  /**
   * Credit broker earnings from a verified commission principal payment (strictly excluding GST).
   * Idempotent per commissionPaymentId via unique BrokerEarningLedger.idempotencyKey.
   */
  public static async creditEarningsForVerifiedPayment(params: {
    commissionPaymentId: Types.ObjectId | string;
    actorId?: Types.ObjectId | string;
  }): Promise<{ credited: boolean; amountPaise: number; reason?: string }> {
    return atomic(async (afterCommit) => {
      const idempotencyKey = `credit:${params.commissionPaymentId.toString()}`;
      if (await BrokerEarningLedger.exists({ idempotencyKey }))
        return { credited: false, amountPaise: 0, reason: 'DUPLICATE_IDEMPOTENT' };
      const payment = await CommissionPayment.findById(params.commissionPaymentId);
      if (!payment || (!['VERIFIED', 'PARTIALLY_REFUNDED'].includes(payment.status) &&
          !(payment.creditPending && payment.verifiedAt && ['REFUNDED','REVERSED'].includes(payment.status)))) {
        return { credited: false, amountPaise: 0, reason: 'PAYMENT_NOT_VERIFIED' };
      }

      const agreement = await CommissionAgreement.findById(payment.agreement);
      if (!agreement || !(payment.postingBroker || agreement.assignedBroker)) {
        return { credited: false, amountPaise: 0, reason: 'NO_ASSIGNED_BROKER' };
      }

      const brokerId = payment.postingBroker || agreement.assignedBroker!;
      const collectedPrincipalPaise = payment.amountPaise || toPaise(payment.amount || 0);
      if (collectedPrincipalPaise <= 0) {
        return { credited: false, amountPaise: 0, reason: 'ZERO_PRINCIPAL' };
      }

      let gstExcludedPaise = 0;
      if (payment.paymentTransactionRef) {
        const tx = await PaymentTransaction.findById(payment.paymentTransactionRef)
          .select('amountPaise')
          .lean();
        if (tx && tx.amountPaise > collectedPrincipalPaise) {
          gstExcludedPaise = tx.amountPaise - collectedPrincipalPaise;
        }
      }

      const policy = payment.postingPolicy ? await BrokerCompensationPolicy.findById(payment.postingPolicy) : await this.resolveEffectivePolicy({
        brokerId,
        dealId: agreement.deal,
        atDate: payment.verifiedAt || payment.paymentDate || new Date(),
      });
      if (!policy) {
        return { credited: false, amountPaise: 0, reason: 'NO_ACTIVE_POLICY' };
      }

      let earnedPaise = 0;
      if (policy.compensationType === 'percentage') {
        const rate = Number(policy.percentageRate || 0);
        earnedPaise = fraction(collectedPrincipalPaise, Math.round(rate * 1000000), 100000000);
      } else if (policy.compensationType === 'fixed') {
        const fixedCapPaise = Number(policy.fixedAmountPaise || 0);
        const expectedPaise = Math.max(
          1,
          agreement.expectedCommissionPaise || toPaise(agreement.expectedCommission || 0),
        );
        const priorCredits = await BrokerEarningLedger.find({
          commissionAgreement: agreement._id,
          entryType: 'EARNING_CREDIT',
        })
          .select('amountPaise collectedPrincipalPaise')
          .lean();
        const priorEarnedPaise = priorCredits.reduce((s, e) => s + Number(e.amountPaise || 0), 0);
        const priorCollectedPaise = priorCredits.reduce(
          (s, e) => s + Number(e.collectedPrincipalPaise || 0),
          0,
        );
        const cumulativeCollectedPaise = priorCollectedPaise + collectedPrincipalPaise;
        const targetTotalPaise = Math.min(
          fixedCapPaise,
          fraction(
            Math.min(fixedCapPaise, expectedPaise),
            Math.min(cumulativeCollectedPaise, expectedPaise),
            expectedPaise,
          ),
        );
        earnedPaise = Math.min(collectedPrincipalPaise, Math.max(0, targetTotalPaise - priorEarnedPaise));
      }

      // Keep zero-share installments in the cumulative fixed-award base.

      const platformRetainedPaise = Math.max(0, collectedPrincipalPaise - earnedPaise);

      await BrokerEarningLedger.create({
        broker: brokerId,
        entryType: 'EARNING_CREDIT',
        deal: agreement.deal,
        commissionAgreement: agreement._id,
        commissionPayment: payment._id,
        amountPaise: earnedPaise,
        amountINR: fromPaise(earnedPaise),
        collectedPrincipalPaise,
        gstExcludedPaise,
        platformRetainedPaise,
        policySnapshot: {
          policyId: policy._id.toString(),
          scope: policy.scope,
          version: policy.version,
          compensationType: policy.compensationType,
          percentageRate: policy.percentageRate,
          fixedAmountPaise: policy.fixedAmountPaise,
          effectiveFrom: policy.effectiveFrom,
        },
        description: `Broker share credited for ${agreement.agreementNumber} (${payment.paymentReference})`,
        idempotencyKey,
        ...(params.actorId ? { createdBy: new Types.ObjectId(params.actorId.toString()) } : {}),
      });

      await BrokerWallet.findOneAndUpdate(
        { broker: brokerId },
        {
          $inc: {
            totalEarnedPaise: earnedPaise,
            availableBalancePaise: earnedPaise,
          },
          $set: { lastLedgerEntryAt: new Date(), currency: 'INR' },
        },
        { upsert: true, new: true },
      );

      afterCommit(async () => {
        try {
          const brokerUser = await User.findById(brokerId).select('fullName email').lean();
          await NotificationService.createNotification({
            recipient: brokerId,
            type: 'broker_earning_credited',
            title: `Earnings Credited: ₹${fromPaise(earnedPaise).toLocaleString('en-IN')}`,
            message: `Your broker compensation of ₹${fromPaise(earnedPaise).toLocaleString('en-IN')} from ${agreement.agreementNumber} (Principal ₹${fromPaise(collectedPrincipalPaise).toLocaleString('en-IN')}, excl. GST) is now available for payout.`,
            actionUrl: '/dashboard/brokerage',
          });
          if (brokerUser?.email) {
            await EmailService.sendFinancialEventEmail({
              to: brokerUser.email,
              subject: `FranchiseBridge Earnings Credited: ₹${fromPaise(earnedPaise).toLocaleString('en-IN')}`,
              headline: 'Broker Commission Share Credited',
              summary: `Verified commission collection on ${agreement.agreementNumber} has accrued to your available payout balance.`,
              details: [
                { label: 'Agreement', value: agreement.agreementNumber },
                {
                  label: 'Collected Principal (Excl. GST)',
                  value: `INR ${fromPaise(collectedPrincipalPaise).toLocaleString('en-IN')}`,
                },
                {
                  label: 'Broker Earnings Credited',
                  value: `INR ${fromPaise(earnedPaise).toLocaleString('en-IN')}`,
                },
              ],
              ctaUrl: `${env.CLIENT_URL}/dashboard/brokerage`,
              ctaLabel: 'View My Earnings',
            });
          }
        } catch {
          // Never roll back ledger credit on notification failure
        }
      });

      return { credited: true, amountPaise: earnedPaise };
    });
  }

  /**
   * Proportionally reverse broker earnings when a customer commission payment is refunded.
   * Preserves existing settled payouts; creates negative balance / clawback liability when already paid out.
   */
  public static async reverseEarningsForRefund(params: {
    commissionPaymentId: Types.ObjectId | string;
    refundId: string;
    refundPrincipalPaise: number;
    reason: string;
    actorId?: Types.ObjectId | string;
  }): Promise<{ reversed: boolean; amountPaise: number; reason?: string }> {
    return atomic(async (afterCommit) => {
      const idempotencyKey = `reversal:${params.commissionPaymentId.toString()}:${params.refundId}`;
      if (await BrokerEarningLedger.exists({ idempotencyKey }))
        return { reversed: false, amountPaise: 0, reason: 'DUPLICATE_IDEMPOTENT' };
      const originalCredit = await BrokerEarningLedger.findOne({
        commissionPayment: new Types.ObjectId(params.commissionPaymentId.toString()),
        entryType: 'EARNING_CREDIT',
      }).lean();

      if (!originalCredit || originalCredit.amountPaise < 0) {
        return { reversed: false, amountPaise: 0, reason: 'NO_PRIOR_EARNING' };
      }

      const priorReversals = await BrokerEarningLedger.find({
        commissionPayment: new Types.ObjectId(params.commissionPaymentId.toString()),
        entryType: 'REFUND_REVERSAL',
      })
        .select('amountPaise collectedPrincipalPaise')
        .lean();
      const alreadyReversedPaise = priorReversals.reduce(
        (s, e) => s + Math.abs(Number(e.amountPaise || 0)),
        0,
      );
      const maxReversiblePaise = Math.max(0, originalCredit.amountPaise - alreadyReversedPaise);
      if (maxReversiblePaise < 0) {
        return { reversed: false, amountPaise: 0, reason: 'ALREADY_FULLY_REVERSED' };
      }

      const basePrincipal = Math.max(
        1,
        Number(originalCredit.collectedPrincipalPaise || params.refundPrincipalPaise),
      );
      const previousPrincipal = priorReversals.reduce(
        (sum, row) => sum + (row.collectedPrincipalPaise || 0),
        0,
      );
      const refunded = previousPrincipal + params.refundPrincipalPaise;
      if (!Number.isSafeInteger(refunded) || params.refundPrincipalPaise <= 0 || refunded > basePrincipal)
        throw new Error('Refund exceeds remaining principal or is invalid.');
      // Cumulative rounding keeps split refunds identical to a single full refund.
      const reversalPaise = Math.max(
        0,
        Math.min(
          maxReversiblePaise,
          fraction(originalCredit.amountPaise, refunded, basePrincipal) - alreadyReversedPaise,
        ),
      );

      await BrokerEarningLedger.create({
        broker: originalCredit.broker,
        entryType: 'REFUND_REVERSAL',
        deal: originalCredit.deal,
        commissionAgreement: originalCredit.commissionAgreement,
        commissionPayment: originalCredit.commissionPayment,
        amountPaise: -reversalPaise,
        amountINR: -fromPaise(reversalPaise),
        collectedPrincipalPaise: params.refundPrincipalPaise,
        description: `Proportional refund reversal (${params.refundId}): ${params.reason}`,
        idempotencyKey,
        ...(params.actorId ? { createdBy: new Types.ObjectId(params.actorId.toString()) } : {}),
        metadata: { refundId: params.refundId },
      });

      const updatedWallet = await BrokerWallet.findOneAndUpdate(
        { broker: originalCredit.broker },
        {
          $inc: {
            refundAdjustmentPaise: reversalPaise,
            availableBalancePaise: -reversalPaise,
          },
          $set: { lastLedgerEntryAt: new Date() },
        },
        { upsert: true, new: true },
      );

      afterCommit(async () => {
        try {
          const brokerUser = await User.findById(originalCredit.broker).select('fullName email').lean();
          const hasDeficit = (updatedWallet?.availableBalancePaise || 0) < 0;
          await NotificationService.createNotification({
            recipient: originalCredit.broker,
            type: 'broker_refund_adjustment',
            title: `Refund Adjustment: -₹${fromPaise(reversalPaise).toLocaleString('en-IN')}`,
            message: `A proportional reversal of ₹${fromPaise(reversalPaise).toLocaleString('en-IN')} was recorded due to a customer commission refund (${params.refundId}).${hasDeficit ? ' Your wallet currently carries a negative clawback balance.' : ''}`,
            actionUrl: '/dashboard/brokerage',
          });
          if (brokerUser?.email) {
            await EmailService.sendFinancialEventEmail({
              to: brokerUser.email,
              subject: `FranchiseBridge Refund Adjustment: -₹${fromPaise(reversalPaise).toLocaleString('en-IN')}`,
              headline: 'Broker Earnings Reversal Recorded',
              summary: `A customer refund (${params.refundId}) triggered a proportional broker share adjustment.`,
              details: [
                { label: 'Refund Reference', value: params.refundId },
                {
                  label: 'Adjustment Amount',
                  value: `-INR ${fromPaise(reversalPaise).toLocaleString('en-IN')}`,
                },
                {
                  label: 'Updated Available Balance',
                  value: `INR ${fromPaise(updatedWallet?.availableBalancePaise || 0).toLocaleString('en-IN')}`,
                },
              ],
              ctaUrl: `${env.CLIENT_URL}/dashboard/brokerage`,
              ctaLabel: 'Review Earnings Ledger',
            });
          }
        } catch {
          // Do not fail reversal on notification error
        }
      });

      return { reversed: true, amountPaise: reversalPaise };
    });
  }

  /**
   * Broker: Submit a full or partial payout request with atomic wallet balance reservation.
   */
  public static async requestPayout(params: {
    brokerId: Types.ObjectId | string;
    actorEmail?: string;
    amountINR: number;
    bankDetails: {
      accountHolderName: string;
      bankName?: string;
      accountNumber?: string;
      ifscCode?: string;
      upiId?: string;
    };
    notes?: string;
    idempotencyKey?: string;
  }): Promise<IBrokerPayoutRequest> {
    return atomic(async (afterCommit) => {
      const brokerObjId = new Types.ObjectId(params.brokerId.toString());
      const requestedAmountPaise = toPaise(Number(params.amountINR || 0));
      if (!Number.isSafeInteger(requestedAmountPaise) || requestedAmountPaise <= 0) {
        const err: any = new Error('Payout request amount must be greater than ₹0.');
        err.statusCode = 400;
        throw err;
      }

      const minWithdrawalPaise = await this.getMinWithdrawalPaise(brokerObjId);
      if (requestedAmountPaise < minWithdrawalPaise) {
        const err: any = new Error(
          `Minimum withdrawal amount is ₹${fromPaise(minWithdrawalPaise).toLocaleString('en-IN')}.`,
        );
        err.statusCode = 400;
        err.code = 'BELOW_MIN_WITHDRAWAL';
        throw err;
      }

      if (params.idempotencyKey) {
        const existing = await BrokerPayoutRequest.findOne({
          broker: brokerObjId,
          idempotencyKey: params.idempotencyKey.trim(),
        });
        if (existing) {
          if (
            existing.requestedAmountPaise !== requestedAmountPaise ||
            existing.bankDetailsSnapshot.accountNumberMasked !==
              maskBankAccountNumber(params.bankDetails.accountNumber) ||
            existing.bankDetailsSnapshot.upiIdMasked !== maskUpiId(params.bankDetails.upiId)
          )
            throw Object.assign(new Error('Request key already used with another amount.'), {
              statusCode: 409,
            });
          return existing;
        }
      }

      // Atomic balance check & reservation: prevents concurrent requests from exceeding available balance
      await this.checkPendingRefunds(brokerObjId);
      const reservedWallet = await BrokerWallet.findOneAndUpdate(
        {
          broker: brokerObjId,
          availableBalancePaise: { $gte: requestedAmountPaise },
        },
        {
          $inc: {
            availableBalancePaise: -requestedAmountPaise,
            pendingPayoutPaise: requestedAmountPaise,
          },
          $set: { lastLedgerEntryAt: new Date() },
        },
        { new: true },
      );

      if (!reservedWallet) {
        const err: any = new Error('Insufficient available broker balance for this payout request.');
        err.statusCode = 400;
        err.code = 'INSUFFICIENT_AVAILABLE_BALANCE';
        throw err;
      }

      const payoutNumber = 'PO-' + new Types.ObjectId().toHexString().toUpperCase();
      const payout = await BrokerPayoutRequest.create({
        payoutNumber,
        broker: brokerObjId,
        requestedAmountPaise,
        requestedAmountINR: fromPaise(requestedAmountPaise),
        currency: 'INR',
        status: 'REQUESTED',
        bankDetailsSnapshot: {
          accountHolderName: params.bankDetails.accountHolderName.trim(),
          bankName: params.bankDetails.bankName?.trim(),
          accountNumberMasked: maskBankAccountNumber(params.bankDetails.accountNumber),
          ifscCode: params.bankDetails.ifscCode?.trim().toUpperCase(),
          upiIdMasked: maskUpiId(params.bankDetails.upiId),
        },
        notes: params.notes?.trim(),
        ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey.trim() } : {}),
      });
      await BrokerEarningLedger.create({
        broker: brokerObjId,
        entryType: 'PAYOUT_RESERVE',
        payoutRequest: payout._id,
        amountPaise: -requestedAmountPaise,
        amountINR: -fromPaise(requestedAmountPaise),
        description: `Payout balance reserved (${payout.payoutNumber})`,
        idempotencyKey: `payout_reserve:${payout._id.toString()}`,
        createdBy: brokerObjId,
      });

      const brokerUser = await User.findById(brokerObjId).select('fullName email').lean();
      await AuditLog.create({
        actor: brokerObjId,
        actorRole: 'broker',
        actorEmail: params.actorEmail || brokerUser?.email || 'broker@franchisebridge.com',
        action: 'BROKER_PAYOUT_REQUESTED',
        entityType: 'BrokerPayoutRequest',
        entityId: payout._id.toString(),
        details: {
          payoutNumber: payout.payoutNumber,
          requestedAmountPaise,
          accountNumberMasked: payout.bankDetailsSnapshot.accountNumberMasked,
        },
      });

      afterCommit(async () => {
        try {
          await NotificationService.createNotification({
            recipient: brokerObjId,
            type: 'payout_requested',
            title: `Payout Requested: ${payout.payoutNumber}`,
            message: `Your withdrawal request of ₹${fromPaise(requestedAmountPaise).toLocaleString('en-IN')} has been submitted for administrative review.`,
            actionUrl: '/dashboard/brokerage',
          });
          if (brokerUser?.email) {
            await EmailService.sendFinancialEventEmail({
              to: brokerUser.email,
              subject: `Payout Request Received: ${payout.payoutNumber}`,
              headline: `Payout Request ${payout.payoutNumber} Submitted`,
              summary: 'Your broker payout request is queued for admin review.',
              details: [
                { label: 'Payout Number', value: payout.payoutNumber },
                {
                  label: 'Amount Requested',
                  value: `INR ${fromPaise(requestedAmountPaise).toLocaleString('en-IN')}`,
                },
              ],
              ctaUrl: `${env.CLIENT_URL}/dashboard/brokerage`,
              ctaLabel: 'Track Payout',
            });
          }
        } catch {
          // Non-fatal
        }
      });

      return payout;
    });
  }

  /**
   * Broker cancels own REQUESTED payout before approval, atomically releasing reserved balance.
   */
  public static async cancelPayoutRequest(params: {
    payoutId: string;
    brokerId: Types.ObjectId | string;
    actorEmail?: string;
    reason?: string;
  }): Promise<IBrokerPayoutRequest> {
    return atomic(async (afterCommit) => {
      const updated = await BrokerPayoutRequest.findOneAndUpdate(
        {
          _id: new Types.ObjectId(params.payoutId),
          broker: new Types.ObjectId(params.brokerId.toString()),
          status: 'REQUESTED',
        },
        {
          $set: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: params.reason?.trim() || 'Cancelled by broker before approval',
          },
        },
        { new: true },
      );
      if (!updated) {
        const err: any = new Error('Payout request not found or can no longer be cancelled.');
        err.statusCode = 409;
        throw err;
      }

      const movement = await BrokerWallet.updateOne(
        { broker: updated.broker, pendingPayoutPaise: { $gte: updated.requestedAmountPaise } },
        {
          $inc: {
            pendingPayoutPaise: -updated.requestedAmountPaise,
            availableBalancePaise: updated.requestedAmountPaise,
          },
          $set: { lastLedgerEntryAt: new Date() },
        },
      );
      if (movement.matchedCount !== 1) throw new Error('Insufficient reserved payout balance.');

      await BrokerEarningLedger.create({
        broker: updated.broker,
        entryType: 'PAYOUT_RELEASE',
        payoutRequest: updated._id,
        amountPaise: updated.requestedAmountPaise,
        amountINR: fromPaise(updated.requestedAmountPaise),
        description: `Payout reservation released on cancellation (${updated.payoutNumber})`,
        idempotencyKey: `payout_release:${updated._id.toString()}`,
        createdBy: new Types.ObjectId(params.brokerId.toString()),
      });

      const brokerUser = await User.findById(params.brokerId).select('email').lean();
      await AuditLog.create({
        actor: new Types.ObjectId(params.brokerId.toString()),
        actorRole: 'broker',
        actorEmail: params.actorEmail || brokerUser?.email || 'broker@franchisebridge.com',
        action: 'BROKER_PAYOUT_CANCELLED',
        entityType: 'BrokerPayoutRequest',
        entityId: updated._id.toString(),
        details: { payoutNumber: updated.payoutNumber, reason: updated.cancelReason },
      });

      return updated;
    });
  }

  /**
   * Admin / Super Admin approves a REQUESTED payout, checking no refund clawback deficit exists.
   */
  public static async approvePayoutRequest(params: {
    payoutId: string;
    actorId: Types.ObjectId | string;
    actorRole: string;
    actorEmail?: string;
    notes?: string;
  }): Promise<IBrokerPayoutRequest> {
    return atomic(async (afterCommit) => {
      if (!params.notes?.trim()) throw new Error('Approval reason is required.');
      const existing = await BrokerPayoutRequest.findById(params.payoutId);
      if (!existing || existing.status !== 'REQUESTED') {
        const err: any = new Error('Payout request is not in REQUESTED status.');
        err.statusCode = 409;
        throw err;
      }

      await this.checkPendingRefunds(existing.broker);
      const wallet = await this.ensureWallet(existing.broker);
      if (wallet.availableBalancePaise < 0) {
        const err: any = new Error(
          `Cannot approve payout while broker has a refund clawback deficit of ₹${fromPaise(
            Math.abs(wallet.availableBalancePaise),
          ).toLocaleString('en-IN')}. Reject the request to release funds against the deficit.`,
        );
        err.statusCode = 409;
        err.code = 'REFUND_CLAWBACK_DEFICIT';
        throw err;
      }

      const approved = await BrokerPayoutRequest.findOneAndUpdate(
        { _id: existing._id, status: 'REQUESTED' },
        {
          $set: {
            status: 'APPROVED',
            reviewedBy: new Types.ObjectId(params.actorId.toString()),
            reviewedAt: new Date(),
            ...(params.notes ? { approvalNotes: params.notes.trim() } : {}),
          },
        },
        { new: true },
      );
      if (!approved) {
        const err: any = new Error('Payout request was already processed concurrently.');
        err.statusCode = 409;
        throw err;
      }

      const movement = await BrokerWallet.updateOne(
        { broker: approved.broker, pendingPayoutPaise: { $gte: approved.requestedAmountPaise } },
        {
          $inc: {
            pendingPayoutPaise: -approved.requestedAmountPaise,
            approvedPayoutPaise: approved.requestedAmountPaise,
          },
        },
      );
      if (movement.matchedCount !== 1) throw new Error('Insufficient reserved payout balance.');

      await AuditLog.create({
        actor: new Types.ObjectId(params.actorId.toString()),
        actorRole: params.actorRole,
        actorEmail: params.actorEmail,
        action: 'BROKER_PAYOUT_APPROVED',
        entityType: 'BrokerPayoutRequest',
        entityId: approved._id.toString(),
        details: { payoutNumber: approved.payoutNumber, amountPaise: approved.requestedAmountPaise },
      });

      afterCommit(async () => {
        try {
          const brokerUser = await User.findById(approved.broker).select('fullName email').lean();
          await NotificationService.createNotification({
            recipient: approved.broker,
            type: 'payout_approved',
            title: `Payout Approved: ${approved.payoutNumber}`,
            message: `Your payout request of ₹${fromPaise(approved.requestedAmountPaise).toLocaleString('en-IN')} has been approved and is queued for bank settlement.`,
            actionUrl: '/dashboard/brokerage',
          });
          if (brokerUser?.email) {
            await EmailService.sendFinancialEventEmail({
              to: brokerUser.email,
              subject: `Payout Approved: ${approved.payoutNumber}`,
              headline: `Payout Request ${approved.payoutNumber} Approved`,
              summary: 'Your withdrawal request has been approved for manual bank settlement.',
              details: [
                { label: 'Payout Number', value: approved.payoutNumber },
                {
                  label: 'Approved Amount',
                  value: `INR ${fromPaise(approved.requestedAmountPaise).toLocaleString('en-IN')}`,
                },
              ],
              ctaUrl: `${env.CLIENT_URL}/dashboard/brokerage`,
              ctaLabel: 'View Payout Status',
            });
          }
        } catch {
          // Non-fatal
        }
      });

      return approved;
    });
  }

  /**
   * Admin / Super Admin rejects a REQUESTED or APPROVED payout with mandatory reason and releases balance.
   */
  public static async rejectPayoutRequest(params: {
    payoutId: string;
    actorId: Types.ObjectId | string;
    actorRole: string;
    actorEmail?: string;
    reason: string;
  }): Promise<IBrokerPayoutRequest> {
    return atomic(async (afterCommit) => {
      if (!params.reason || !params.reason.trim()) {
        const err: any = new Error('Rejection reason is mandatory.');
        err.statusCode = 400;
        throw err;
      }

      const prev = await BrokerPayoutRequest.findOneAndUpdate(
        { _id: new Types.ObjectId(params.payoutId), status: { $in: ['REQUESTED', 'APPROVED'] } },
        {
          $set: {
            status: 'REJECTED',
            reviewedBy: new Types.ObjectId(params.actorId.toString()),
            reviewedAt: new Date(),
            rejectionReason: params.reason.trim(),
          },
        },
        { new: false },
      );
      if (!prev) {
        const err: any = new Error('Payout request not found or already finalized.');
        err.statusCode = 409;
        throw err;
      }

      const decField = prev.status === 'APPROVED' ? 'approvedPayoutPaise' : 'pendingPayoutPaise';
      const movement = await BrokerWallet.updateOne(
        { broker: prev.broker, [decField]: { $gte: prev.requestedAmountPaise } },
        {
          $inc: {
            [decField]: -prev.requestedAmountPaise,
            availableBalancePaise: prev.requestedAmountPaise,
          },
          $set: { lastLedgerEntryAt: new Date() },
        },
      );
      if (movement.matchedCount !== 1) throw new Error('Insufficient reserved payout balance.');

      await BrokerEarningLedger.create({
        broker: prev.broker,
        entryType: 'PAYOUT_RELEASE',
        payoutRequest: prev._id,
        amountPaise: prev.requestedAmountPaise,
        amountINR: fromPaise(prev.requestedAmountPaise),
        description: `Payout reservation released on rejection (${prev.payoutNumber}): ${params.reason.trim()}`,
        idempotencyKey: `payout_release:${prev._id.toString()}`,
        createdBy: new Types.ObjectId(params.actorId.toString()),
      });

      await AuditLog.create({
        actor: new Types.ObjectId(params.actorId.toString()),
        actorRole: params.actorRole,
        actorEmail: params.actorEmail,
        action: 'BROKER_PAYOUT_REJECTED',
        entityType: 'BrokerPayoutRequest',
        entityId: prev._id.toString(),
        details: { payoutNumber: prev.payoutNumber, reason: params.reason.trim() },
      });

      const updated = (await BrokerPayoutRequest.findById(prev._id))!;
      afterCommit(async () => {
        try {
          const brokerUser = await User.findById(prev.broker).select('fullName email').lean();
          await NotificationService.createNotification({
            recipient: prev.broker,
            type: 'payout_rejected',
            title: `Payout Rejected: ${prev.payoutNumber}`,
            message: `Your payout request of ₹${fromPaise(prev.requestedAmountPaise).toLocaleString('en-IN')} was rejected: ${params.reason.trim()}`,
            actionUrl: '/dashboard/brokerage',
          });
          if (brokerUser?.email) {
            await EmailService.sendFinancialEventEmail({
              to: brokerUser.email,
              subject: `Payout Rejected: ${prev.payoutNumber}`,
              headline: `Payout Request ${prev.payoutNumber} Rejected`,
              summary: `Reason: ${params.reason.trim()}`,
              details: [
                { label: 'Payout Number', value: prev.payoutNumber },
                {
                  label: 'Amount Returned to Available Balance',
                  value: `INR ${fromPaise(prev.requestedAmountPaise).toLocaleString('en-IN')}`,
                },
              ],
              ctaUrl: `${env.CLIENT_URL}/dashboard/brokerage`,
              ctaLabel: 'View My Earnings',
            });
          }
        } catch {
          // Non-fatal
        }
      });

      return updated;
    });
  }

  /**
   * Admin / Super Admin records manual bank settlement (UTR / reference) for an APPROVED payout.
   * Enforces duplicate UTR protection and generates private Payout Receipt PDF.
   */
  public static async settlePayoutRequest(params: {
    payoutId: string;
    actorId: Types.ObjectId | string;
    actorRole: string;
    actorEmail?: string;
    settlementMethod: PayoutSettlementMethod;
    settlementReference: string;
    settlementNotes?: string;
  }): Promise<IBrokerPayoutRequest> {
    return atomic(async (afterCommit) => {
      if (!['NEFT', 'RTGS', 'IMPS', 'UPI', 'BANK_TRANSFER'].includes(params.settlementMethod))
        throw new Error('Invalid settlement method.');
      const normalizedUtr = (params.settlementReference || '').trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_-]{3,63}$/.test(normalizedUtr)) {
        const err: any = new Error('A valid bank reference / UTR (min 4 characters) is required.');
        err.statusCode = 400;
        throw err;
      }

      const existingPayout = await BrokerPayoutRequest.findById(params.payoutId);
      if (!existingPayout || existingPayout.status !== 'APPROVED') {
        const err: any = new Error('Only APPROVED payout requests can be settled.');
        err.statusCode = 409;
        throw err;
      }

      await this.checkPendingRefunds(existingPayout.broker);
      const wallet = await this.ensureWallet(existingPayout.broker);
      if (wallet.availableBalancePaise < 0) {
        const err: any = new Error(
          'Cannot settle payout while broker wallet has an unresolved refund clawback deficit.',
        );
        err.statusCode = 409;
        err.code = 'REFUND_CLAWBACK_DEFICIT';
        throw err;
      }

      const dupUtr = await BrokerPayoutRequest.findOne({
        status: 'SETTLED',
        settlementReference: normalizedUtr,
      }).lean();
      if (dupUtr) {
        const err: any = new Error(
          `Settlement UTR ${normalizedUtr} has already been used for ${dupUtr.payoutNumber}.`,
        );
        err.statusCode = 409;
        err.code = 'DUPLICATE_SETTLEMENT_UTR';
        throw err;
      }

      const receiptNumber = `PR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(
        1000 + Math.random() * 9000,
      )}`;

      let settled: IBrokerPayoutRequest | null = null;
      try {
        settled = await BrokerPayoutRequest.findOneAndUpdate(
          { _id: existingPayout._id, status: 'APPROVED' },
          {
            $set: {
              status: 'SETTLED',
              settledBy: new Types.ObjectId(params.actorId.toString()),
              settledAt: new Date(),
              settlementMethod: params.settlementMethod,
              settlementReference: normalizedUtr,
              ...(params.settlementNotes ? { settlementNotes: params.settlementNotes.trim() } : {}),
              receiptNumber,
            },
          },
          { new: true },
        );
      } catch (err: any) {
        if (err?.code === 11000) {
          const dupErr: any = new Error(
            `Settlement UTR ${normalizedUtr} is already recorded on another payout.`,
          );
          dupErr.statusCode = 409;
          dupErr.code = 'DUPLICATE_SETTLEMENT_UTR';
          throw dupErr;
        }
        throw err;
      }

      if (!settled) {
        const err: any = new Error('Payout request was already settled or modified concurrently.');
        err.statusCode = 409;
        throw err;
      }

      const movement = await BrokerWallet.updateOne(
        { broker: settled.broker, approvedPayoutPaise: { $gte: settled.requestedAmountPaise } },
        {
          $inc: {
            approvedPayoutPaise: -settled.requestedAmountPaise,
            settledPayoutPaise: settled.requestedAmountPaise,
          },
          $set: { lastLedgerEntryAt: new Date() },
        },
      );
      if (movement.matchedCount !== 1) throw new Error('Insufficient reserved payout balance.');

      await BrokerEarningLedger.create({
        broker: settled.broker,
        entryType: 'PAYOUT_SETTLED',
        payoutRequest: settled._id,
        amountPaise: 0, // Reservation already deducted from availableBalancePaise
        amountINR: fromPaise(settled.requestedAmountPaise),
        description: `Payout settled (${settled.payoutNumber} via ${params.settlementMethod}, UTR: ${normalizedUtr})`,
        idempotencyKey: `payout_settled:${settled._id.toString()}`,
        createdBy: new Types.ObjectId(params.actorId.toString()),
        metadata: {
          settledAmountPaise: settled.requestedAmountPaise,
          settlementMethod: params.settlementMethod,
          settlementReference: normalizedUtr,
        },
      });

      // Generate private PDF receipt
      afterCommit(async () => {
        try {
          const storageKey = await this.generateAndStorePayoutReceiptPdf(settled);
          if (storageKey) {
            settled.receiptStorageKey = storageKey;
            await BrokerPayoutRequest.updateOne(
              { _id: settled._id },
              { $set: { receiptStorageKey: storageKey } },
            );
          }
        } catch {
          // Do not fail settlement if PDF rendering fails; PDF can be regenerated on demand
        }
      });

      await AuditLog.create({
        actor: new Types.ObjectId(params.actorId.toString()),
        actorRole: params.actorRole,
        actorEmail: params.actorEmail,
        action: 'BROKER_PAYOUT_SETTLED',
        entityType: 'BrokerPayoutRequest',
        entityId: settled._id.toString(),
        details: {
          payoutNumber: settled.payoutNumber,
          amountPaise: settled.requestedAmountPaise,
          settlementMethod: params.settlementMethod,
          settlementReference: normalizedUtr,
          manuallyVerified: true,
          receiptNumber,
        },
      });

      afterCommit(async () => {
        try {
          const brokerUser = await User.findById(settled.broker).select('fullName email').lean();
          await NotificationService.createNotification({
            recipient: settled.broker,
            type: 'payout_settled',
            title: `Payout Settled: ${settled.payoutNumber}`,
            message: `₹${fromPaise(settled.requestedAmountPaise).toLocaleString('en-IN')} has been settled via ${params.settlementMethod} (Ref: ${normalizedUtr}).`,
            actionUrl: '/dashboard/brokerage',
          });
          if (brokerUser?.email) {
            await EmailService.sendFinancialEventEmail({
              to: brokerUser.email,
              subject: `Payout Settled: ${settled.payoutNumber} (${normalizedUtr})`,
              headline: `Payout ${settled.payoutNumber} Settled`,
              summary: 'Your manual bank settlement has been recorded.',
              details: [
                { label: 'Payout Number', value: settled.payoutNumber },
                {
                  label: 'Amount Settled',
                  value: `INR ${fromPaise(settled.requestedAmountPaise).toLocaleString('en-IN')}`,
                },
                { label: 'Method', value: params.settlementMethod },
                { label: 'UTR / Bank Reference', value: normalizedUtr },
              ],
              ctaUrl: `${env.CLIENT_URL}/dashboard/brokerage`,
              ctaLabel: 'Download Payout Receipt',
            });
          }
        } catch {
          // Non-fatal
        }
      });

      return settled;
    });
  }

  /**
   * Render and store a private Payout Receipt PDF for a SETTLED payout.
   */
  public static async generateAndStorePayoutReceiptPdf(payout: IBrokerPayoutRequest): Promise<string> {
    const brokerUser = await User.findById(payout.broker).select('fullName email').lean();
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const navy = rgb(0.08, 0.14, 0.23);
    const slate = rgb(0.39, 0.45, 0.55);
    const borderGray = rgb(0.89, 0.91, 0.94);

    // Structured Dealbranzo Header Banner
    page.drawRectangle({ x: 0, y: 740, width: 595.28, height: 101.89, color: navy });
    page.drawText('DEALBRANZO', { x: 48, y: 798, size: 18, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText('BROKERAGE PAYOUT RECEIPT | www.dealbranzo.cv', {
      x: 48,
      y: 780,
      size: 8.5,
      font: fontBold,
      color: rgb(0.58, 0.72, 0.98),
    });

    if (!env.isProduction || env.RAZORPAY_MODE !== 'live') {
      page.drawRectangle({ x: 48, y: 746, width: 255, height: 18, color: rgb(0.96, 0.62, 0.04) });
      page.drawText('TEST / STAGING - SIMULATED DOCUMENT', {
        x: 54,
        y: 751,
        size: 9,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1),
      });
    }

    let y = 708;
    const drawLine = (text: string, bold = false, size = 11, color = rgb(0.12, 0.17, 0.27)) => {
      page.drawText(text, { x: 48, y, size, font: bold ? fontBold : fontRegular, color });
      y -= size + 8;
    };

    drawLine('Brokerage Payout Settlement Receipt', true, 16, navy);
    drawLine(`Receipt Number: ${payout.receiptNumber || payout.payoutNumber}`);
    drawLine(`Payout Reference: ${payout.payoutNumber}`);
    drawLine(`Settlement Date: ${(payout.settledAt || new Date()).toISOString().split('T')[0]}`);
    y -= 6;
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: borderGray });
    y -= 18;

    drawLine('Payee Details', true, 13, navy);
    drawLine(`Broker Name: ${brokerUser?.fullName || payout.bankDetailsSnapshot.accountHolderName}`);
    drawLine(`Account Holder: ${payout.bankDetailsSnapshot.accountHolderName}`);
    if (payout.bankDetailsSnapshot.bankName) drawLine(`Bank: ${payout.bankDetailsSnapshot.bankName}`);
    if (payout.bankDetailsSnapshot.accountNumberMasked) {
      drawLine(`Account: ${payout.bankDetailsSnapshot.accountNumberMasked}`);
    }
    if (payout.bankDetailsSnapshot.ifscCode) drawLine(`IFSC: ${payout.bankDetailsSnapshot.ifscCode}`);
    if (payout.bankDetailsSnapshot.upiIdMasked) drawLine(`UPI: ${payout.bankDetailsSnapshot.upiIdMasked}`);
    y -= 6;
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: borderGray });
    y -= 18;

    drawLine('Settlement Summary', true, 13, navy);
    drawLine(`Amount Settled: INR ${fromPaise(payout.requestedAmountPaise).toLocaleString('en-IN')}`, true, 12);
    drawLine(`Payment Method: ${payout.settlementMethod || 'BANK_TRANSFER'}`);
    drawLine(`UTR / Bank Reference: ${payout.settlementReference || 'N/A'}`);
    drawLine(`Status: ${payout.status}`);
    if (payout.settlementNotes) drawLine(`Notes: ${payout.settlementNotes}`);
    y -= 18;
    drawLine(
      'System-generated payout settlement receipt from Dealbranzo (www.dealbranzo.cv).',
      false,
      9,
      slate,
    );

    const pdfBytes = await pdfDoc.save();
    const pdfBuffer = Buffer.from(pdfBytes);

    const storageKey = `fb_payout_receipt_${payout.payoutNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    const storage = getStorageService();
    await storage.saveFile(storageKey, pdfBuffer, 'application/pdf');
    return storageKey;
  }
}
