/**
 * Safe, Additive Production Database Index Creation Script (with --dry-run)
 *
 * Guarantees:
 * - Uses Mongoose Model.createIndexes() which strictly creates missing schema indexes
 *   and NEVER calls dropIndex / syncIndexes. Existing database indexes are 100% preserved.
 * - Supports --dry-run to inspect pending indexes without modifying MongoDB.
 * - Requires --confirm-production for live execution.
 */
import mongoose from 'mongoose';
import '../models/index';
import '../models/IntroductionRequest';
import '../models/WebhookEvent';
import '../models/AgreementOtpChallenge';
import '../models/RateLimitBucket';
import '../models/Counter';

async function run() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const confirmProd = args.has('--confirm-production');
  const uri = process.env.MONGODB_URI || '';

  if (!uri.trim()) {
    throw new Error('MONGODB_URI is required.');
  }
  if (!dryRun && !confirmProd) {
    throw new Error('Pass either --dry-run or --confirm-production to execute.');
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const modelNames = mongoose.modelNames();
  console.log(`[ensureProductionIndexes] Connected. Models: ${modelNames.length} | dryRun=${dryRun}`);

  for (const name of modelNames) {
    const model = mongoose.model(name);
    const col = model.collection;
    const before = await col.indexes().catch(() => []);
    const declared = model.schema.indexes();
    if (dryRun) {
      console.log(`  [DRY-RUN] ${name} (${col.collectionName}): existing=${before.length}, schemaDeclared=${declared.length}`);
    } else {
      await model.createIndexes();
      const after = await col.indexes().catch(() => []);
      console.log(`  [APPLIED] ${name} (${col.collectionName}): before=${before.length}, after=${after.length}`);
    }
  }

  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error('[ensureProductionIndexes] Failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
