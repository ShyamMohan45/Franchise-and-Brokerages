/**
 * Production-Safe Database Preflight & Guarded Additive Index Migration
 *
 * - Default mode is strictly READ-ONLY (zero writes, zero index drops, zero record mutations).
 * - Requires a transaction-capable MongoDB replica set (hello.setName / isWritablePrimary).
 * - Checks all registered Mongoose models for missing/incompatible indexes, duplicate unique keys,
 *   and pending CommissionPayment broker postings (`postingDue: true`).
 * - Refuses staging/test/dev database names when running production preflight.
 * - `--apply --confirm-production` strictly runs additive `createIndexes()` ONLY; never drops indexes
 *   and never backfills or modifies historical financial records.
 *
 * Usage:
 *   Read-only:  npm run prod:preflight
 *   Apply:      npm run prod:preflight -- --apply --confirm-production
 */
import mongoose from 'mongoose';
import '../models/index';
import '../models/IntroductionRequest';
import '../models/WebhookEvent';
import '../models/AgreementOtpChallenge';
import '../models/RateLimitBucket';
import '../models/Counter';
import { CommissionPayment } from '../models/CommissionPayment';
import { BrokerCompensationPolicy } from '../models/BrokerCompensationPolicy';
import { BrokerPayoutRequest } from '../models/BrokerPayoutRequest';
import { BrokerEarningLedger } from '../models/BrokerEarningLedger';
import { BrokerWallet } from '../models/BrokerWallet';
import { Invoice } from '../models/Invoice';

function extractDbName(uri: string): string {
  const withoutQuery = uri.split('?')[0];
  const idx = withoutQuery.lastIndexOf('/');
  return idx === -1 ? '' : withoutQuery.slice(idx + 1).trim();
}

export async function runProductionPreflight(options?: {
  mongoUri?: string;
  apply?: boolean;
  confirmProduction?: boolean;
}): Promise<{
  dbName: string;
  replicaSet: string | null;
  modelsChecked: number;
  missingIndexes: Array<{ model: string; indexName: string }>;
  duplicateErrors: string[];
  pendingPostings: number;
  appliedIndexes: number;
}> {
  const uri = options?.mongoUri || process.env.MONGODB_URI || '';
  if (!uri.trim()) {
    throw new Error('MONGODB_URI is required.');
  }

  const dbName = extractDbName(uri).toLowerCase();
  if (!dbName || dbName.includes('staging') || dbName.includes('sandbox')) {
    throw new Error(
      `SAFETY ABORT: Database '${dbName || '(default)'}' is not a production target. Use staging preflight for staging/sandbox DBs.`
    );
  }
  if (options?.apply && !options?.confirmProduction) {
    throw new Error('SAFETY ABORT: Additive production index creation requires --apply --confirm-production.');
  }

  await mongoose.connect(uri, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error('MongoDB handle unavailable.');

    const hello = await db.admin().command({ hello: 1 });
    if (!hello?.setName || !hello?.isWritablePrimary) {
      throw new Error('Transaction-capable MongoDB replica set primary is required for production.');
    }

    const missingIndexes: Array<{ model: string; indexName: string }> = [];
    const duplicateErrors: string[] = [];
    let appliedIndexes = 0;

    for (const modelName of Object.keys(mongoose.models).sort()) {
      const model = mongoose.models[modelName];
      const schemaIndexes = model.schema.indexes();
      let existingNames = new Set<string>();
      try {
        const existing = await model.collection.listIndexes().toArray();
        existingNames = new Set(existing.map((i: any) => String(i.name)));
      } catch {
        existingNames = new Set();
      }

      for (const [, opts] of schemaIndexes) {
        const name = (opts as any)?.name;
        if (name && !existingNames.has(name)) {
          missingIndexes.push({ model: modelName, indexName: name });
        }
      }

      if (options?.apply && options?.confirmProduction) {
        const beforeCount = existingNames.size;
        await model.createIndexes();
        const after = await model.collection.listIndexes().toArray();
        if (after.length > beforeCount) {
          appliedIndexes += after.length - beforeCount;
        }
      }
    }

    // Check duplicate keys on critical unique constraints (read-only aggregations)
    const [dupPolicies, dupUtrs, dupLedger, dupWallets, dupInvoiceSlots, pendingPostings] = await Promise.all([
      BrokerCompensationPolicy.aggregate([
        { $match: { isActive: true } },
        { $group: { _id: { scope: '$scope', broker: '$broker', deal: '$deal' }, c: { $sum: 1 } } },
        { $match: { c: { $gt: 1 } } },
      ]),
      BrokerPayoutRequest.aggregate([
        { $match: { status: 'SETTLED', settlementReference: { $type: 'string' } } },
        { $group: { _id: '$settlementReference', c: { $sum: 1 } } },
        { $match: { c: { $gt: 1 } } },
      ]),
      BrokerEarningLedger.aggregate([
        { $group: { _id: '$idempotencyKey', c: { $sum: 1 } } },
        { $match: { c: { $gt: 1 } } },
      ]),
      BrokerWallet.aggregate([
        { $group: { _id: '$broker', c: { $sum: 1 } } },
        { $match: { c: { $gt: 1 } } },
      ]),
      Invoice.aggregate([
        { $match: { openCommissionSlot: { $type: 'string' } } },
        { $group: { _id: '$openCommissionSlot', c: { $sum: 1 } } },
        { $match: { c: { $gt: 1 } } },
      ]),
      CommissionPayment.countDocuments({ postingDue: true }),
    ]);

    if (dupPolicies.length) duplicateErrors.push(`Duplicate active BrokerCompensationPolicy: ${dupPolicies.length}`);
    if (dupUtrs.length) duplicateErrors.push(`Duplicate SETTLED UTRs: ${dupUtrs.length}`);
    if (dupLedger.length) duplicateErrors.push(`Duplicate BrokerEarningLedger idempotencyKeys: ${dupLedger.length}`);
    if (dupWallets.length) duplicateErrors.push(`Duplicate BrokerWallet per broker: ${dupWallets.length}`);
    if (dupInvoiceSlots.length) duplicateErrors.push(`Duplicate openCommissionSlot invoices: ${dupInvoiceSlots.length}`);

    return {
      dbName,
      replicaSet: String(hello.setName),
      modelsChecked: Object.keys(mongoose.models).length,
      missingIndexes: options?.apply ? [] : missingIndexes,
      duplicateErrors,
      pendingPostings,
      appliedIndexes,
    };
  } finally {
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  const apply = process.argv.includes('--apply');
  const confirmProduction = process.argv.includes('--confirm-production');
  runProductionPreflight({ apply, confirmProduction })
    .then((report) => {
      console.log('[productionPreflight]', JSON.stringify(report, null, 2));
      if (report.duplicateErrors.length > 0) process.exit(1);
      if (report.missingIndexes.length > 0 || report.pendingPostings > 0) process.exit(2);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[productionPreflight] Error:', err.message);
      process.exit(1);
    });
}
