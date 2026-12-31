/**
 * Idempotent, Non-Destructive Index Migration for `uniq_open_commission_invoice_slot`
 *
 * - Strictly additive: NEVER drops or modifies historical invoice records.
 * - Preflight checks for:
 *   1) Target database safety (blocks production unless explicitly non-prod staging/test).
 *   2) Pre-existing index definition compatibility on `invoices`.
 *   3) Conflicting duplicate `openCommissionSlot` string values.
 *   4) Historical multiple open `tax_invoice` documents per agreement (reported read-only; never auto-mutated).
 *
 * Usage (Staging):
 *   MONGODB_URI="mongodb+srv://.../franchisebridge_staging?..." npm run ensure-invoice-index:staging -- --confirm-staging
 */
import mongoose from 'mongoose';
import { Invoice } from '../models/Invoice';
import { assertSafeStagingDatabaseUri } from './ensureStagingIndexes';

export interface InvoiceSlotPreflightReport {
  dbName: string;
  indexAlreadyExists: boolean;
  indexCompatible: boolean;
  duplicateOpenSlotCount: number;
  historicalMultiOpenAgreementsCount: number;
  createdIndex: boolean;
}

export async function ensureInvoiceSlotIndex(options?: {
  mongoUri?: string;
  confirmStaging?: boolean;
  manageConnection?: boolean;
  dryRun?: boolean;
  allowIsolatedTestDb?: boolean;
}): Promise<InvoiceSlotPreflightReport> {
  const uri = options?.mongoUri || process.env.MONGODB_URI || '';
  const confirmFlag = Boolean(options?.confirmStaging);
  const dbName =
    options?.allowIsolatedTestDb &&
    options?.manageConnection === false &&
    process.env.NODE_ENV === 'test'
      ? mongoose.connection.name || 'isolated_test'
      : assertSafeStagingDatabaseUri(uri, confirmFlag);

  const manageConnection = options?.manageConnection ?? mongoose.connection.readyState === 0;
  if (manageConnection) {
    await mongoose.connect(uri, {
      autoIndex: false,
      serverSelectionTimeoutMS: 8000,
    });
  }

  try {
    const existingIndexes = await Invoice.collection.listIndexes().toArray().catch(() => []);
    const existing = existingIndexes.find((idx: any) => idx.name === 'uniq_open_commission_invoice_slot');

    let indexCompatible = true;
    if (existing) {
      const sameKey = JSON.stringify(existing.key) === JSON.stringify({ openCommissionSlot: 1 });
      const samePartial =
        JSON.stringify(existing.partialFilterExpression) ===
        JSON.stringify({ openCommissionSlot: { $type: 'string' } });
      indexCompatible = Boolean(existing.unique) && sameKey && samePartial;
      if (!indexCompatible) {
        throw new Error(
          `PREFLIGHT ABORT: Existing index 'uniq_open_commission_invoice_slot' has incompatible definition: ${JSON.stringify(existing)}`
        );
      }
    }

    // Preflight 1: Conflicting duplicate non-null openCommissionSlot values
    const dupSlots = await Invoice.aggregate([
      { $match: { openCommissionSlot: { $type: 'string' } } },
      { $group: { _id: '$openCommissionSlot', count: { $sum: 1 }, invoiceNumbers: { $push: '$invoiceNumber' } } },
      { $match: { count: { $gt: 1 } } },
    ]);

    if (dupSlots.length > 0) {
      throw new Error(
        `PREFLIGHT ABORT: Found ${dupSlots.length} duplicate openCommissionSlot group(s): ${JSON.stringify(dupSlots)}`
      );
    }

    // Preflight 2: Read-only audit of historical multi-open tax_invoice agreements (do NOT modify historical records)
    const historicalMultiOpen = await Invoice.aggregate([
      {
        $match: {
          invoiceType: 'tax_invoice',
          commissionAgreement: { $exists: true, $ne: null },
          status: { $in: ['draft', 'issued', 'partially_paid', 'overdue'] },
          outstandingBalancePaise: { $gt: 0 },
        },
      },
      { $group: { _id: '$commissionAgreement', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]);

    let createdIndex = false;
    if (!existing && !options?.dryRun) {
      await Invoice.collection.createIndex(
        { openCommissionSlot: 1 },
        {
          name: 'uniq_open_commission_invoice_slot',
          unique: true,
          partialFilterExpression: { openCommissionSlot: { $type: 'string' } },
        }
      );
      createdIndex = true;
    }

    return {
      dbName,
      indexAlreadyExists: Boolean(existing),
      indexCompatible,
      duplicateOpenSlotCount: dupSlots.length,
      historicalMultiOpenAgreementsCount: historicalMultiOpen.length,
      createdIndex,
    };
  } finally {
    if (manageConnection && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  const confirmStaging = process.argv.includes('--confirm-staging');
  const dryRun = process.argv.includes('--dry-run');
  const uriArg = process.argv.find((a) => a.startsWith('mongodb://') || a.startsWith('mongodb+srv://'));
  ensureInvoiceSlotIndex({
    mongoUri: uriArg || process.env.MONGODB_URI,
    confirmStaging,
    manageConnection: true,
    dryRun,
  })
    .then((report) => {
      console.log('[ensureInvoiceSlotIndex] Report:', JSON.stringify(report, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[ensureInvoiceSlotIndex] Error:', err.message);
      process.exit(1);
    });
}
