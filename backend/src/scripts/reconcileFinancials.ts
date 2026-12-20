/**
 * Phase B Historical Financial Reconciliation Script (READ-ONLY DRY-RUN DEFAULT)
 *
 * Inspects MongoDB financial records without mutating production data:
 * 1. Duplicate non-cancelled CommissionAgreements per BrokerageDeal
 * 2. Double-counted deals where deal.actualCommissionEarned > agreement.expectedCommission or exceeds expected
 * 3. False 'paid' / 'partially_paid' BrokerageDeal statuses without verified CommissionPayments
 * 4. CommissionAgreement totals (receivedRevenue / pendingCommission / earnedCommission) mismatched against CommissionPayment rows
 * 5. Orphaned CommissionAgreements or CommissionPayments missing deal references
 * 6. Mismatched currency/rate units (e.g., BrokerageDeal.commissionRate >= 1 stored as percentage instead of decimal, or missing *Paise fields)
 * 7. Obsolete/non-canonical deal stages (e.g., deal_closed, lost_cancelled) or Admin vs CRM stage inconsistencies
 * 8. Legacy/unverified payments needing administrative reconciliation
 *
 * Usage:
 *   npx tsx src/scripts/reconcileFinancials.ts --uri="mongodb://127.0.0.1:27097/fb_test" [--out="reconciliation_report.json"]
 */
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { Invoice } from '../models/Invoice';
import {
  CANONICAL_CLOSED_WON_STAGES,
  isClosedWonStage,
  toPaise,
} from '../services/commissionService';

export interface ReconciliationFinding {
  category:
    | 'DUPLICATE_AGREEMENT'
    | 'DOUBLE_COUNTED_COMMISSION'
    | 'INCORRECT_PAID_STATUS'
    | 'AGREEMENT_LEDGER_MISMATCH'
    | 'MISSING_DEAL_REFERENCE'
    | 'CURRENCY_UNIT_MISMATCH'
    | 'STAGE_INCONSISTENCY'
    | 'UNVERIFIED_PAYMENT';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  entityType: 'BrokerageDeal' | 'CommissionAgreement' | 'CommissionPayment';
  entityId: string;
  details: Record<string, any>;
  recommendedAction: string;
}

export interface ReconciliationReport {
  generatedAt: string;
  dryRun: true;
  databaseName: string;
  counts: {
    dealsScanned: number;
    agreementsScanned: number;
    paymentsScanned: number;
    invoicesScanned: number;
    totalFindings: number;
    byCategory: Record<string, number>;
  };
  findings: ReconciliationFinding[];
  migrationPlan: string[];
  rollbackPlan: string[];
}

export async function runFinancialReconciliationReport(): Promise<ReconciliationReport> {
  const [deals, agreements, payments, invoices] = await Promise.all([
    BrokerageDeal.find().lean(),
    CommissionAgreement.find().lean(),
    CommissionPayment.find().lean(),
    Invoice.find().lean(),
  ]);

  const dealMap = new Map<string, any>(deals.map((d) => [d._id.toString(), d]));
  const agreementMap = new Map<string, any>(agreements.map((a) => [a._id.toString(), a]));

  const findings: ReconciliationFinding[] = [];

  // 1. Check duplicate active agreements per deal
  const activeAgreementsByDeal = new Map<string, any[]>();
  for (const ag of agreements) {
    const dealId = ag.deal?.toString();
    if (!dealId || !dealMap.has(dealId)) {
      findings.push({
        category: 'MISSING_DEAL_REFERENCE',
        severity: 'HIGH',
        entityType: 'CommissionAgreement',
        entityId: ag._id.toString(),
        details: { agreementNumber: ag.agreementNumber, dealId: dealId || null },
        recommendedAction: 'Link agreement to valid BrokerageDeal or archive orphaned record.',
      });
      continue;
    }

    if (!['CANCELLED', 'TERMINATED'].includes(ag.status)) {
      const list = activeAgreementsByDeal.get(dealId) || [];
      list.push(ag);
      activeAgreementsByDeal.set(dealId, list);
    }
  }

  for (const [dealId, agList] of activeAgreementsByDeal.entries()) {
    if (agList.length > 1) {
      findings.push({
        category: 'DUPLICATE_AGREEMENT',
        severity: 'HIGH',
        entityType: 'BrokerageDeal',
        entityId: dealId,
        details: {
          agreementCount: agList.length,
          agreementNumbers: agList.map((a) => a.agreementNumber),
          agreementIds: agList.map((a) => a._id.toString()),
        },
        recommendedAction:
          'Cancel duplicate historical draft/redundant agreements so partial unique index uniq_active_commission_per_deal can enforce 1 active agreement per deal.',
      });
    }
  }

  // Group payments by agreement and check orphan deal refs + unverified rows
  const paymentsByAgreement = new Map<string, any[]>();
  for (const p of payments) {
    const agId = p.agreement?.toString();
    const dealId = p.deal?.toString();

    if (!dealId || !dealMap.has(dealId)) {
      findings.push({
        category: 'MISSING_DEAL_REFERENCE',
        severity: 'HIGH',
        entityType: 'CommissionPayment',
        entityId: p._id.toString(),
        details: { paymentReference: p.paymentReference, dealId: dealId || null, agreementId: agId || null },
        recommendedAction: 'Backfill missing deal ObjectId from linked CommissionAgreement.deal.',
      });
    }

    if (agId) {
      const list = paymentsByAgreement.get(agId) || [];
      list.push(p);
      paymentsByAgreement.set(agId, list);
    }

    if (['INITIATED', 'PENDING', 'SUBMITTED_FOR_VERIFICATION', 'RECORDED'].includes(p.status)) {
      findings.push({
        category: 'UNVERIFIED_PAYMENT',
        severity: 'MEDIUM',
        entityType: 'CommissionPayment',
        entityId: p._id.toString(),
        details: {
          paymentReference: p.paymentReference,
          amount: p.amount,
          status: p.status,
          agreementId: agId,
        },
        recommendedAction: 'Review bank UTR and confirm VERIFIED or REJECTED via Admin verification endpoint.',
      });
    }

    if (typeof p.amountPaise !== 'number' || p.amountPaise === 0) {
      findings.push({
        category: 'CURRENCY_UNIT_MISMATCH',
        severity: 'LOW',
        entityType: 'CommissionPayment',
        entityId: p._id.toString(),
        details: { paymentReference: p.paymentReference, amount: p.amount, amountPaise: p.amountPaise ?? null },
        recommendedAction: 'Populate integer amountPaise = Math.round(amount * 100) without altering amount.',
      });
    }
  }

  // 2. Validate CommissionAgreement ledger vs verified CommissionPayments & linked deal
  for (const ag of agreements) {
    const agPayments = paymentsByAgreement.get(ag._id.toString()) || [];
    let expectedGrossVerifiedPaise = 0;
    let expectedRefundedPaise = 0;

    for (const p of agPayments) {
      const pAmt = p.amountPaise || toPaise(p.amount);
      if (p.status === 'VERIFIED' || p.status === 'PARTIALLY_REFUNDED') {
        expectedGrossVerifiedPaise += pAmt;
        expectedRefundedPaise += Math.min(pAmt, p.refundedAmountPaise || toPaise(p.refundedAmount || 0));
      } else if (p.status === 'REFUNDED' || p.status === 'REVERSED') {
        expectedGrossVerifiedPaise += pAmt;
        expectedRefundedPaise += pAmt;
      }
    }

    const netReceivedPaise = Math.max(0, expectedGrossVerifiedPaise - expectedRefundedPaise);
    const expectedCommissionPaise = ag.expectedCommissionPaise || toPaise(ag.expectedCommission || 0);
    const storedReceivedPaise = ag.receivedRevenuePaise || toPaise(ag.receivedRevenue || 0);
    const storedPendingPaise = ag.pendingCommissionPaise ?? toPaise(ag.pendingCommission || 0);
    const expectedPendingPaise = ['CANCELLED', 'TERMINATED'].includes(ag.status)
      ? 0
      : Math.max(0, expectedCommissionPaise - netReceivedPaise);

    if (
      Math.abs(storedReceivedPaise - netReceivedPaise) > 1 ||
      Math.abs(storedPendingPaise - expectedPendingPaise) > 1
    ) {
      findings.push({
        category: 'AGREEMENT_LEDGER_MISMATCH',
        severity: 'HIGH',
        entityType: 'CommissionAgreement',
        entityId: ag._id.toString(),
        details: {
          agreementNumber: ag.agreementNumber,
          storedReceivedINR: storedReceivedPaise / 100,
          computedNetVerifiedINR: netReceivedPaise / 100,
          storedPendingINR: storedPendingPaise / 100,
          computedPendingINR: expectedPendingPaise / 100,
        },
        recommendedAction: 'Run recalculateAgreementLedger(agreementId) in approved migration window.',
      });
    }

    if (typeof ag.expectedCommissionPaise !== 'number' || ag.expectedCommissionPaise === 0) {
      findings.push({
        category: 'CURRENCY_UNIT_MISMATCH',
        severity: 'LOW',
        entityType: 'CommissionAgreement',
        entityId: ag._id.toString(),
        details: {
          agreementNumber: ag.agreementNumber,
          expectedCommission: ag.expectedCommission,
          expectedCommissionPaise: ag.expectedCommissionPaise ?? null,
        },
        recommendedAction: 'Populate *Paise companion fields without mutating INR amounts.',
      });
    }
  }

  // 3. Validate BrokerageDeals for double counting, false paid status, rate unit mismatch, obsolete stages
  for (const d of deals) {
    const agList = activeAgreementsByDeal.get(d._id.toString()) || [];
    const primaryAg = agList[0];

    // Check double counting on actualCommissionEarned
    const dealEarnedPaise = toPaise(d.actualCommissionEarned || 0);
    const dealExpectedPaise = primaryAg
      ? primaryAg.expectedCommissionPaise || toPaise(primaryAg.expectedCommission || 0)
      : toPaise(d.expectedCommission || 0);

    if (dealEarnedPaise > dealExpectedPaise && dealExpectedPaise > 0) {
      findings.push({
        category: 'DOUBLE_COUNTED_COMMISSION',
        severity: 'HIGH',
        entityType: 'BrokerageDeal',
        entityId: d._id.toString(),
        details: {
          dealTitle: d.dealTitle,
          expectedCommission: dealExpectedPaise / 100,
          actualCommissionEarned: dealEarnedPaise / 100,
          excessINR: (dealEarnedPaise - dealExpectedPaise) / 100,
        },
        recommendedAction:
          'Reset BrokerageDeal.actualCommissionEarned to agreement.earnedCommission via recalculateAgreementLedger().',
      });
    }

    // Check false 'paid' / 'partially_paid' status without verified payments
    if (d.paymentStatus === 'paid' || d.paymentStatus === 'partially_paid') {
      const agPayments = primaryAg ? paymentsByAgreement.get(primaryAg._id.toString()) || [] : [];
      const hasVerifiedNet = agPayments.some(
        (p) =>
          (p.status === 'VERIFIED' || p.status === 'PARTIALLY_REFUNDED') &&
          (p.amountPaise || toPaise(p.amount)) > (p.refundedAmountPaise || toPaise(p.refundedAmount || 0))
      );
      if (!hasVerifiedNet) {
        findings.push({
          category: 'INCORRECT_PAID_STATUS',
          severity: 'HIGH',
          entityType: 'BrokerageDeal',
          entityId: d._id.toString(),
          details: {
            dealTitle: d.dealTitle,
            stage: d.stage,
            paymentStatus: d.paymentStatus,
            verifiedPaymentsCount: agPayments.length,
          },
          recommendedAction: "Revert BrokerageDeal.paymentStatus to 'pending' until verified receipt exists.",
        });
      }
    }

    // Check rate unit mismatch (BrokerageDeal stores decimal 0.05; >= 1 indicates legacy percent format)
    if (d.commissionType === 'percentage' && typeof d.commissionRate === 'number' && d.commissionRate >= 1) {
      findings.push({
        category: 'CURRENCY_UNIT_MISMATCH',
        severity: 'MEDIUM',
        entityType: 'BrokerageDeal',
        entityId: d._id.toString(),
        details: {
          dealTitle: d.dealTitle,
          commissionRate: d.commissionRate,
          note: 'BrokerageDeal.commissionRate is >= 1 (percentage instead of decimal fraction 0.05).',
        },
        recommendedAction: 'Normalize BrokerageDeal.commissionRate to decimal fraction only with explicit backup.',
      });
    }

    // Check obsolete stage aliases
    if (d.stage === 'deal_closed' || d.stage === 'lost_cancelled' || (!isClosedWonStage(d.stage) && primaryAg?.receivedRevenue > 0)) {
      if (d.stage === 'deal_closed' || d.stage === 'lost_cancelled') {
        findings.push({
          category: 'STAGE_INCONSISTENCY',
          severity: 'LOW',
          entityType: 'BrokerageDeal',
          entityId: d._id.toString(),
          details: {
            dealTitle: d.dealTitle,
            legacyStage: d.stage,
            canonicalStage: d.stage === 'deal_closed' ? CANONICAL_CLOSED_WON_STAGES[0] : 'CLOSED_LOST',
          },
          recommendedAction: 'Migrate legacy stage alias to canonical CLOSED_WON / CLOSED_LOST.',
        });
      }
    }
  }

  const byCategory: Record<string, number> = {};
  for (const f of findings) {
    byCategory[f.category] = (byCategory[f.category] || 0) + 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    dryRun: true,
    databaseName: mongoose.connection.name || 'unknown',
    counts: {
      dealsScanned: deals.length,
      agreementsScanned: agreements.length,
      paymentsScanned: payments.length,
      invoicesScanned: invoices.length,
      totalFindings: findings.length,
      byCategory,
    },
    findings,
    migrationPlan: [
      '1. Take a point-in-time mongodump snapshot of commissionagreements, commissionpayments, brokeragedeals, and invoices before executing writes.',
      '2. Inspect DUPLICATE_AGREEMENT findings manually and mark obsolete duplicate drafts/agreements as CANCELLED while preserving historical records.',
      '3. Build/verify partial unique index uniq_active_commission_per_deal on commissionagreements (status in DRAFT/PENDING_APPROVAL/APPROVED/ACTIVE/COMPLETED).',
      '4. Execute recalculateAgreementLedger() per surviving CommissionAgreement to eliminate double-counted actualCommissionEarned, synchronize net receivedRevenue, and revert false paid statuses.',
      '5. Backfill missing *Paise integer fields and normalize legacy deal_closed stages to CLOSED_WON.',
    ],
    rollbackPlan: [
      '1. Restore original collections from the pre-migration mongodump snapshot (`mongorestore --drop --nsInclude=...`).',
      '2. If partial unique index causes blocking during emergency rollback, drop `uniq_active_commission_per_deal` via `db.commissionagreements.dropIndex("uniq_active_commission_per_deal")`.',
      '3. Audit log entries created during migration remain append-only for forensic traceability.',
    ],
  };
}

async function cli() {
  const args = process.argv.slice(2);
  const uriArg = args.find((a) => a.startsWith('--uri='))?.split('=')[1] || process.env.MONGODB_URI;
  const outArg = args.find((a) => a.startsWith('--out='))?.split('=')[1];

  if (!uriArg) {
    console.error('Error: Provide --uri="<mongodb_uri>" or set MONGODB_URI.');
    process.exit(1);
  }

  await mongoose.connect(uriArg);
  try {
    const report = await runFinancialReconciliationReport();
    const json = JSON.stringify(report, null, 2);
    if (outArg) {
      const targetPath = path.resolve(outArg);
      fs.writeFileSync(targetPath, json, 'utf-8');
      console.log(`Dry-run reconciliation report written to ${targetPath}`);
    } else {
      console.log(json);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  cli().catch((err) => {
    console.error('Reconciliation failed:', err);
    process.exit(1);
  });
}
