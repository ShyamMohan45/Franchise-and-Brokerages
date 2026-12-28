import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { BrokerCompensationPolicy } from '../models/BrokerCompensationPolicy';
import { BrokerWallet } from '../models/BrokerWallet';
import { BrokerEarningLedger } from '../models/BrokerEarningLedger';
import { BrokerPayoutRequest } from '../models/BrokerPayoutRequest';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { AuditLog } from '../models/AuditLog';
import { User } from '../models/User';
import { BrokerCompensationService } from '../services/brokerCompensationService';
import { fromPaise } from '../services/commissionService';
import { getStorageService } from '../services/storageService';

function isAdminOrSuperAdmin(user: any): boolean {
  return user?.role === 'admin' || user?.role === 'super_admin';
}

function isSuperAdmin(user: any): boolean {
  return user?.role === 'super_admin';
}

export const getCompensationPolicies = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role === 'broker') {
      const effective = await BrokerCompensationService.resolveEffectivePolicy({
        brokerId: user._id,
        dealId: typeof req.query.dealId === 'string' ? req.query.dealId : undefined,
      });
      const minWithdrawalPaise = await BrokerCompensationService.getMinWithdrawalPaise(user._id);
      res.json({
        success: true,
        data: {
          effectivePolicy: effective,
          minWithdrawalINR: fromPaise(minWithdrawalPaise),
          policies: [],
        },
      });
      return;
    }

    if (!isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const policies = await BrokerCompensationPolicy.find()
      .populate('broker', 'fullName email')
      .populate('deal', 'dealTitle dealCode')
      .populate('createdBy', 'fullName email')
      .sort({ isActive: -1, updatedAt: -1 })
      .limit(100)
      .lean();

    res.json({
      success: true,
      data: {
        policies,
        minWithdrawalINR: fromPaise(await BrokerCompensationService.getMinWithdrawalPaise()),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const upsertCompensationPolicy = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isSuperAdmin(user)) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Only Super Admin can configure broker compensation policies.',
      });
      return;
    }

    const {
      scope,
      brokerId,
      dealId,
      commissionAgreementId,
      compensationType,
      percentageRate,
      fixedAmountINR,
      minWithdrawalINR,
      isEnabled,
      effectiveFrom,
      effectiveTo,
      notes,
    } = req.body;

    if (!['global', 'broker', 'deal'].includes(scope)) {
      res.status(400).json({ success: false, message: 'Invalid compensation policy scope.' });
      return;
    }
    if (!['percentage', 'fixed'].includes(compensationType)) {
      res.status(400).json({ success: false, message: 'Invalid compensation type.' });
      return;
    }
    if (
      compensationType === 'percentage' &&
      (percentageRate === undefined || Number(percentageRate) < 0 || Number(percentageRate) > 100)
    ) {
      res.status(400).json({ success: false, message: 'Percentage rate must be between 0 and 100.' });
      return;
    }
    if (compensationType === 'fixed' && (fixedAmountINR === undefined || Number(fixedAmountINR) < 0)) {
      res.status(400).json({ success: false, message: 'Fixed amount INR must be >= 0.' });
      return;
    }

    const policy = await BrokerCompensationService.upsertPolicy({
      actorId: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      scope,
      brokerId,
      dealId,
      commissionAgreementId,
      compensationType,
      percentageRate: percentageRate !== undefined ? Number(percentageRate) : undefined,
      fixedAmountINR: fixedAmountINR !== undefined ? Number(fixedAmountINR) : undefined,
      minWithdrawalINR: minWithdrawalINR !== undefined ? Number(minWithdrawalINR) : undefined,
      isEnabled,
      effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : new Date(),
      effectiveTo: effectiveTo ? new Date(effectiveTo) : undefined,
      notes,
    });

    res.status(201).json({
      success: true,
      message: `Broker compensation policy (${scope} v${policy.version}) saved.`,
      data: policy,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const toggleCompensationPolicy = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isSuperAdmin(user)) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Only Super Admin can toggle broker compensation policies.',
      });
      return;
    }

    const policy = await BrokerCompensationPolicy.findById(req.params.policyId);
    if (!policy) {
      res.status(404).json({ success: false, message: 'Policy not found.' });
      return;
    }

    const nextEnabled =
      req.body.isEnabled !== undefined ? Boolean(req.body.isEnabled) : !policy.isEnabled;
    policy.isEnabled = nextEnabled;
    policy.updatedBy = user._id;
    await policy.save();

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'BROKER_COMPENSATION_POLICY_TOGGLED',
      entityType: 'BrokerCompensationPolicy',
      entityId: policy._id.toString(),
      details: { scope: policy.scope, version: policy.version, isEnabled: nextEnabled },
    });

    res.json({
      success: true,
      message: `Compensation policy ${nextEnabled ? 'enabled' : 'disabled'}.`,
      data: policy,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getBrokerEarningsSummary = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role !== 'broker' && !isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const targetBrokerId =
      user.role === 'broker'
        ? user._id.toString()
        : typeof req.query.brokerId === 'string' && req.query.brokerId
        ? req.query.brokerId
        : user._id.toString();

    if (user.role === 'broker' && req.query.brokerId && req.query.brokerId !== user._id.toString()) {
      res.status(403).json({ success: false, message: 'Brokers can only view their own earnings.' });
      return;
    }

    const brokerObjId = new Types.ObjectId(targetBrokerId);
    const wallet = await BrokerCompensationService.ensureWallet(brokerObjId);
    const minWithdrawalPaise = await BrokerCompensationService.getMinWithdrawalPaise(brokerObjId);
    const effectivePolicy = await BrokerCompensationService.resolveEffectivePolicy({ brokerId: brokerObjId });

    // Pending eligibility: unpaid portion of active commission agreements assigned to this broker
    const agreements = await CommissionAgreement.find({
      assignedBroker: brokerObjId,
      status: { $in: ['ACTIVE', 'PARTIALLY_PAID', 'APPROVED'] },
    })
      .select('pendingCommissionPaise pendingCommission')
      .lean();
    const pendingCollectedCommissionPaise = agreements.reduce(
      (s, a: any) => s + Number(a.pendingCommissionPaise || Math.round((a.pendingCommission || 0) * 100)),
      0
    );

    let pendingEligibilityPaise = 0;
    if (effectivePolicy && effectivePolicy.compensationType === 'percentage') {
      pendingEligibilityPaise = Math.round(
        (pendingCollectedCommissionPaise * Number(effectivePolicy.percentageRate || 0)) / 100
      );
    } else if (effectivePolicy && effectivePolicy.compensationType === 'fixed') {
      pendingEligibilityPaise = pendingCollectedCommissionPaise > 0 ? Number(effectivePolicy.fixedAmountPaise || 0) : 0;
    }

    // Monthly & deal-wise analytics from immutable ledger
    const creditAndReversalEntries = await BrokerEarningLedger.find({
      broker: brokerObjId,
      entryType: { $in: ['EARNING_CREDIT', 'REFUND_REVERSAL'] },
    })
      .populate('deal', 'dealTitle dealCode dealValue')
      .populate('commissionAgreement', 'agreementNumber')
      .sort({ createdAt: -1 })
      .lean();

    const monthlyMap = new Map<string, { month: string; earnedPaise: number; reversedPaise: number; netPaise: number }>();
    const dealMap = new Map<
      string,
      {
        dealId: string;
        dealTitle: string;
        agreementNumber: string;
        earnedPaise: number;
        reversedPaise: number;
        netPaise: number;
        collectedPrincipalPaise: number;
        platformRetainedPaise: number;
      }
    >();

    for (const entry of creditAndReversalEntries as any[]) {
      const month = new Date(entry.createdAt).toISOString().slice(0, 7);
      const m = monthlyMap.get(month) || { month, earnedPaise: 0, reversedPaise: 0, netPaise: 0 };
      if (entry.entryType === 'EARNING_CREDIT') {
        m.earnedPaise += Number(entry.amountPaise || 0);
        m.netPaise += Number(entry.amountPaise || 0);
      } else {
        const rev = Math.abs(Number(entry.amountPaise || 0));
        m.reversedPaise += rev;
        m.netPaise -= rev;
      }
      monthlyMap.set(month, m);

      const dKey = entry.deal?._id?.toString() || entry.commissionAgreement?._id?.toString() || 'other';
      const d = dealMap.get(dKey) || {
        dealId: dKey,
        dealTitle: entry.deal?.dealTitle || 'Commission Deal',
        agreementNumber: entry.commissionAgreement?.agreementNumber || '-',
        earnedPaise: 0,
        reversedPaise: 0,
        netPaise: 0,
        collectedPrincipalPaise: 0,
        platformRetainedPaise: 0,
      };
      if (entry.entryType === 'EARNING_CREDIT') {
        d.earnedPaise += Number(entry.amountPaise || 0);
        d.netPaise += Number(entry.amountPaise || 0);
        d.collectedPrincipalPaise += Number(entry.collectedPrincipalPaise || 0);
        d.platformRetainedPaise += Number(entry.platformRetainedPaise || 0);
      } else {
        const rev = Math.abs(Number(entry.amountPaise || 0));
        d.reversedPaise += rev;
        d.netPaise -= rev;
      }
      dealMap.set(dKey, d);
    }

    const negativeCarryoverPaise = Math.max(0, -wallet.availableBalancePaise);

    res.json({
      success: true,
      data: {
        wallet: {
          totalEarnedINR: fromPaise(wallet.totalEarnedPaise),
          totalEarnedPaise: wallet.totalEarnedPaise,
          refundAdjustmentINR: fromPaise(wallet.refundAdjustmentPaise),
          refundAdjustmentPaise: wallet.refundAdjustmentPaise,
          pendingEligibilityINR: fromPaise(pendingEligibilityPaise),
          pendingEligibilityPaise,
          availableBalanceINR: fromPaise(wallet.availableBalancePaise),
          availableBalancePaise: wallet.availableBalancePaise,
          pendingPayoutINR: fromPaise(wallet.pendingPayoutPaise),
          pendingPayoutPaise: wallet.pendingPayoutPaise,
          approvedPayoutINR: fromPaise(wallet.approvedPayoutPaise),
          approvedPayoutPaise: wallet.approvedPayoutPaise,
          settledPayoutINR: fromPaise(wallet.settledPayoutPaise),
          settledPayoutPaise: wallet.settledPayoutPaise,
          negativeCarryoverINR: fromPaise(negativeCarryoverPaise),
          negativeCarryoverPaise,
        },
        minWithdrawalINR: fromPaise(minWithdrawalPaise),
        minWithdrawalPaise,
        effectivePolicy,
        monthlyAnalytics: Array.from(monthlyMap.values()).map((m) => ({
          month: m.month,
          earnedINR: fromPaise(m.earnedPaise),
          reversedINR: fromPaise(m.reversedPaise),
          netINR: fromPaise(m.netPaise),
        })),
        dealBreakdown: Array.from(dealMap.values()).map((d) => ({
          ...d,
          earnedINR: fromPaise(d.earnedPaise),
          reversedINR: fromPaise(d.reversedPaise),
          netINR: fromPaise(d.netPaise),
          collectedPrincipalINR: fromPaise(d.collectedPrincipalPaise),
          platformRetainedINR: fromPaise(d.platformRetainedPaise),
        })),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getBrokerEarningsLedger = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role !== 'broker' && !isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const filter: any = {};
    if (user.role === 'broker') {
      filter.broker = user._id;
    } else if (typeof req.query.brokerId === 'string' && req.query.brokerId) {
      filter.broker = new Types.ObjectId(req.query.brokerId);
    }

    if (typeof req.query.entryType === 'string' && req.query.entryType) {
      filter.entryType = req.query.entryType;
    }
    if (req.query.startDate || req.query.endDate) {
      filter.createdAt = {};
      if (typeof req.query.startDate === 'string' && req.query.startDate) {
        filter.createdAt.$gte = new Date(req.query.startDate);
      }
      if (typeof req.query.endDate === 'string' && req.query.endDate) {
        filter.createdAt.$lte = new Date(req.query.endDate);
      }
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    const [entries, total] = await Promise.all([
      BrokerEarningLedger.find(filter)
        .populate('broker', 'fullName email')
        .populate('deal', 'dealTitle dealCode')
        .populate('commissionAgreement', 'agreementNumber')
        .populate('payoutRequest', 'payoutNumber status settlementReference')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      BrokerEarningLedger.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        entries,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const exportBrokerEarningsCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role !== 'broker' && !isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const filter: any = {};
    if (user.role === 'broker') {
      filter.broker = user._id;
    } else if (typeof req.query.brokerId === 'string' && req.query.brokerId) {
      filter.broker = new Types.ObjectId(req.query.brokerId);
    }

    const entries = await BrokerEarningLedger.find(filter)
      .populate('broker', 'fullName')
      .populate('deal', 'dealTitle')
      .populate('commissionAgreement', 'agreementNumber')
      .sort({ createdAt: -1 })
      .lean();

    const headers = [
      'Date',
      'Broker',
      'Entry Type',
      'Deal',
      'Agreement',
      'Collected Principal (INR)',
      'GST Excluded (INR)',
      'Broker Amount (INR)',
      'Platform Retained (INR)',
      'Description',
    ];

    const rows = entries.map((e: any) => [
      `"${new Date(e.createdAt).toISOString().split('T')[0]}"`,
      `"${(e.broker?.fullName || '').replace(/"/g, '""')}"`,
      `"${e.entryType}"`,
      `"${(e.deal?.dealTitle || '').replace(/"/g, '""')}"`,
      `"${e.commissionAgreement?.agreementNumber || ''}"`,
      fromPaise(e.collectedPrincipalPaise || 0),
      fromPaise(e.gstExcludedPaise || 0),
      e.amountINR || 0,
      fromPaise(e.platformRetainedPaise || 0),
      `"${(e.description || '').replace(/"/g, '""')}"`,
    ]);

    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="broker-earnings-${Date.now()}.csv"`);
    res.status(200).send(csv);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const listPayoutRequests = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role !== 'broker' && !isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const filter: any = {};
    if (user.role === 'broker') {
      filter.broker = user._id;
    } else if (typeof req.query.brokerId === 'string' && req.query.brokerId) {
      filter.broker = new Types.ObjectId(req.query.brokerId);
    }

    if (typeof req.query.status === 'string' && req.query.status && req.query.status !== 'ALL') {
      filter.status = req.query.status;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ payoutNumber: rx }, { settlementReference: rx }];
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));

    const [payouts, total] = await Promise.all([
      BrokerPayoutRequest.find(filter)
        .populate('broker', 'fullName email')
        .populate('reviewedBy', 'fullName email')
        .populate('settledBy', 'fullName email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      BrokerPayoutRequest.countDocuments(filter),
    ]);

    let adminOverview: any = undefined;
    if (isAdminOrSuperAdmin(user)) {
      const [wallets, ledgerCredits] = await Promise.all([
        BrokerWallet.find().populate('broker', 'fullName email status').lean(),
        BrokerEarningLedger.find({ entryType: 'EARNING_CREDIT' })
          .select('platformRetainedPaise collectedPrincipalPaise amountPaise')
          .lean(),
      ]);
      const totalBrokerEarnedPaise = wallets.reduce((s, w) => s + Number(w.totalEarnedPaise || 0), 0);
      const pendingPayoutsPaise = wallets.reduce(
        (s, w) => s + Number(w.pendingPayoutPaise || 0) + Number(w.approvedPayoutPaise || 0),
        0
      );
      const totalSettledPaise = wallets.reduce((s, w) => s + Number(w.settledPayoutPaise || 0), 0);
      const refundLiabilitiesPaise = wallets.reduce(
        (s, w) => s + Math.max(0, -Number(w.availableBalancePaise || 0)),
        0
      );
      const platformRetainedPaise = ledgerCredits.reduce(
        (s, e) => s + Number(e.platformRetainedPaise || 0),
        0
      );

      adminOverview = {
        totalBrokerEarnedINR: fromPaise(totalBrokerEarnedPaise),
        pendingPayoutsINR: fromPaise(pendingPayoutsPaise),
        totalSettledINR: fromPaise(totalSettledPaise),
        refundLiabilitiesINR: fromPaise(refundLiabilitiesPaise),
        platformRetainedINR: fromPaise(platformRetainedPaise),
        brokerWallets: wallets.map((w: any) => ({
          broker: w.broker,
          totalEarnedINR: fromPaise(w.totalEarnedPaise),
          refundAdjustmentINR: fromPaise(w.refundAdjustmentPaise),
          availableBalanceINR: fromPaise(w.availableBalancePaise),
          pendingPayoutINR: fromPaise(w.pendingPayoutPaise),
          approvedPayoutINR: fromPaise(w.approvedPayoutPaise),
          settledPayoutINR: fromPaise(w.settledPayoutPaise),
          negativeCarryoverINR: fromPaise(Math.max(0, -w.availableBalancePaise)),
        })),
      };
    }

    res.json({
      success: true,
      data: {
        payouts,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
        ...(adminOverview ? { adminOverview } : {}),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const requestBrokerPayout = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role !== 'broker') {
      res.status(403).json({
        success: false,
        message: 'Forbidden. Only active brokers can request payouts against their earnings.',
      });
      return;
    }

    const { amountINR, accountHolderName, bankName, accountNumber, ifscCode, upiId, notes, idempotencyKey } =
      req.body;

    if (!accountHolderName || !String(accountHolderName).trim()) {
      res.status(400).json({ success: false, message: 'Account holder name is required.' });
      return;
    }
    if (!accountNumber && !upiId) {
      res.status(400).json({ success: false, message: 'Bank account number or UPI ID is required.' });
      return;
    }

    const payout = await BrokerCompensationService.requestPayout({
      brokerId: user._id,
      actorEmail: user.email,
      amountINR: Number(amountINR),
      bankDetails: {
        accountHolderName: String(accountHolderName),
        bankName: bankName ? String(bankName) : undefined,
        accountNumber: accountNumber ? String(accountNumber) : undefined,
        ifscCode: ifscCode ? String(ifscCode) : undefined,
        upiId: upiId ? String(upiId) : undefined,
      },
      notes: notes ? String(notes) : undefined,
      idempotencyKey: idempotencyKey ? String(idempotencyKey) : undefined,
    });

    res.status(201).json({
      success: true,
      message: `Payout request ${payout.payoutNumber} submitted.`,
      data: payout,
    });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({
      success: false,
      code: err?.code,
      message: err.message,
    });
  }
};

export const cancelBrokerPayout = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (user.role !== 'broker') {
      res.status(403).json({ success: false, message: 'Only brokers can cancel their payout requests.' });
      return;
    }
    const payout = await BrokerCompensationService.cancelPayoutRequest({
      payoutId: req.params.id,
      brokerId: user._id,
      actorEmail: user.email,
      reason: req.body?.reason,
    });
    res.json({ success: true, message: 'Payout request cancelled and balance restored.', data: payout });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
};

export const approveBrokerPayout = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Admin authorization required.' });
      return;
    }
    const payout = await BrokerCompensationService.approvePayoutRequest({
      payoutId: req.params.id,
      actorId: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      notes: req.body?.notes,
    });
    res.json({ success: true, message: 'Payout request approved.', data: payout });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
};

export const rejectBrokerPayout = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Admin authorization required.' });
      return;
    }
    const payout = await BrokerCompensationService.rejectPayoutRequest({
      payoutId: req.params.id,
      actorId: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      reason: req.body?.reason,
    });
    res.json({ success: true, message: 'Payout request rejected and funds released.', data: payout });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
};

export const settleBrokerPayout = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Admin authorization required.' });
      return;
    }
    const { settlementMethod = 'NEFT', settlementReference, settlementNotes } = req.body;
    const payout = await BrokerCompensationService.settlePayoutRequest({
      payoutId: req.params.id,
      actorId: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      settlementMethod,
      settlementReference,
      settlementNotes,
    });
    res.json({ success: true, message: 'Payout settled and receipt generated.', data: payout });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
};

export const downloadPayoutReceiptPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const payout = await BrokerPayoutRequest.findById(req.params.id);
    if (!payout) {
      res.status(404).json({ success: false, message: 'Payout request not found.' });
      return;
    }
    const isOwner = user.role === 'broker' && payout.broker.toString() === user._id.toString();
    if (!isOwner && !isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    if (payout.status !== 'SETTLED') {
      res.status(400).json({ success: false, message: 'Receipt PDF is only available for SETTLED payouts.' });
      return;
    }

    let storageKey = payout.receiptStorageKey;
    if (!storageKey) {
      storageKey = await BrokerCompensationService.generateAndStorePayoutReceiptPdf(payout);
      payout.receiptStorageKey = storageKey;
      await payout.save();
    }

    const storage = getStorageService();
    if (!(await storage.fileExists(storageKey))) {
      storageKey = await BrokerCompensationService.generateAndStorePayoutReceiptPdf(payout);
      payout.receiptStorageKey = storageKey;
      await payout.save();
    }
    const { stream, size } = await storage.getFileStream(storageKey);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', `attachment; filename="${payout.payoutNumber}-receipt.pdf"`);
    stream.pipe(res);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const exportPayoutsCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    if (!isAdminOrSuperAdmin(user)) {
      res.status(403).json({ success: false, message: 'Admin authorization required.' });
      return;
    }
    const payouts = await BrokerPayoutRequest.find()
      .populate('broker', 'fullName email')
      .sort({ createdAt: -1 })
      .lean();

    const headers = [
      'Payout Number',
      'Broker Name',
      'Amount (INR)',
      'Status',
      'Account Holder',
      'Masked Account',
      'Settlement Method',
      'UTR Reference',
      'Requested Date',
      'Settled Date',
    ];
    const rows = payouts.map((p: any) => [
      `"${p.payoutNumber}"`,
      `"${(p.broker?.fullName || '').replace(/"/g, '""')}"`,
      p.requestedAmountINR || 0,
      `"${p.status}"`,
      `"${(p.bankDetailsSnapshot?.accountHolderName || '').replace(/"/g, '""')}"`,
      `"${p.bankDetailsSnapshot?.accountNumberMasked || p.bankDetailsSnapshot?.upiIdMasked || ''}"`,
      `"${p.settlementMethod || ''}"`,
      `"${p.settlementReference || ''}"`,
      `"${new Date(p.createdAt).toISOString().split('T')[0]}"`,
      `"${p.settledAt ? new Date(p.settledAt).toISOString().split('T')[0] : ''}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="broker-payouts-${Date.now()}.csv"`);
    res.status(200).send(csv);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};
