/**
 * Safe, Additive Staging-Only Database Index Creation Script
 *
 * Guarantees:
 * - Uses Mongoose Model.createIndexes() which strictly creates missing schema indexes
 *   and NEVER calls dropIndex / syncIndexes. Existing database indexes are 100% preserved.
 * - Inspects target database name safely without printing credentials.
 * - Refuses to run against production database names (e.g. 'franchisebridge', 'prod', 'production').
 *
 * Usage (Staging Only):
 *   MONGODB_URI="mongodb+srv://.../franchisebridge_staging?..." npx tsx src/scripts/ensureStagingIndexes.ts --confirm-staging
 */
import mongoose from 'mongoose';
import '../models/index';
import '../models/IntroductionRequest';
import '../models/WebhookEvent';
import '../models/AgreementOtpChallenge';
import '../models/RateLimitBucket';
import '../models/Counter';

export interface CollectionIndexReport {
  modelName: string;
  collectionName: string;
  beforeCount: number;
  afterCount: number;
  createdCount: number;
  preservedIndexes: string[];
  allIndexes: string[];
}

export function extractSafeDbName(uri: string): string {
  const withoutQuery = uri.split('?')[0];
  const lastSlash = withoutQuery.lastIndexOf('/');
  if (lastSlash === -1) return '(default)';
  const db = withoutQuery.slice(lastSlash + 1).trim();
  return db || '(default)';
}

export function assertSafeStagingDatabaseUri(uri: string, confirmStagingFlag: boolean): string {
  if (!uri || !uri.trim()) {
    throw new Error('MONGODB_URI is required to run ensureStagingIndexes.');
  }

  const dbName = extractSafeDbName(uri).toLowerCase();
  const forbiddenProdNames = new Set(['franchisebridge', 'production', 'prod', '(default)']);
  if (forbiddenProdNames.has(dbName)) {
    throw new Error(
      `SAFETY ABORT: Target database '${dbName}' appears to be a production or default database. Point MONGODB_URI to an isolated staging/test database (e.g. 'franchisebridge_staging').`
    );
  }

  const looksLikeStagingOrTest =
    dbName.includes('staging') ||
    dbName.includes('test') ||
    dbName.includes('dev') ||
    dbName.includes('sandbox');

  if (!looksLikeStagingOrTest) {
    throw new Error(
      `SAFETY ABORT: Target database '${dbName}' must include 'staging', 'test', 'dev', or 'sandbox' in its name.`
    );
  }

  if (uri.startsWith('mongodb+srv://') && !confirmStagingFlag) {
    throw new Error(
      `SAFETY ABORT: Running against cloud Atlas cluster requires explicit '--confirm-staging' flag for staging DB '${dbName}'.`
    );
  }

  return dbName;
}

export async function ensureStagingIndexes(options?: {
  mongoUri?: string;
  confirmStaging?: boolean;
  manageConnection?: boolean;
}): Promise<{
  dbName: string;
  totalCollections: number;
  totalCreated: number;
  reports: CollectionIndexReport[];
}> {
  const uri = options?.mongoUri || process.env.MONGODB_URI || '';
  const confirmFlag = Boolean(options?.confirmStaging);
  const dbName = assertSafeStagingDatabaseUri(uri, confirmFlag);

  const manageConnection = options?.manageConnection ?? mongoose.connection.readyState === 0;
  if (manageConnection) {
    await mongoose.connect(uri, {
      autoIndex: false,
      serverSelectionTimeoutMS: 8000,
    });
  }

  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('Database handle unavailable after connecting.');
    }

    const reports: CollectionIndexReport[] = [];
    let totalCreated = 0;

    for (const modelName of Object.keys(mongoose.models).sort()) {
      const model = mongoose.models[modelName];
      const collectionName = model.collection.name;

      let beforeNames: string[] = [];
      try {
        const existing = await model.collection.listIndexes().toArray();
        beforeNames = existing.map((idx: any) => String(idx.name));
      } catch {
        // Collection does not exist yet — createIndexes will create collection + indexes
        beforeNames = [];
      }

      // Additive only: createIndexes NEVER drops pre-existing custom or legacy indexes
      await model.createIndexes();

      const after = await model.collection.listIndexes().toArray();
      const afterNames = after.map((idx: any) => String(idx.name));
      const newOnes = afterNames.filter((n) => !beforeNames.includes(n));
      totalCreated += newOnes.length;

      reports.push({
        modelName,
        collectionName,
        beforeCount: beforeNames.length,
        afterCount: afterNames.length,
        createdCount: newOnes.length,
        preservedIndexes: beforeNames,
        allIndexes: afterNames,
      });
    }

    return {
      dbName,
      totalCollections: reports.length,
      totalCreated,
      reports,
    };
  } finally {
    if (manageConnection && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  const confirmStaging = process.argv.includes('--confirm-staging');
  const uriArg = process.argv.find((a) => a.startsWith('mongodb://') || a.startsWith('mongodb+srv://'));
  ensureStagingIndexes({
    mongoUri: uriArg || process.env.MONGODB_URI,
    confirmStaging,
    manageConnection: true,
  })
    .then((summary) => {
      console.log(`\n[ensureStagingIndexes] Completed safely on DB '${summary.dbName}'.`);
      console.log(
        `Collections verified: ${summary.totalCollections} | New indexes created: ${summary.totalCreated} | Dropped: 0 (additive-only)`
      );
      for (const r of summary.reports) {
        if (
          r.createdCount > 0 ||
          [
            'FranchiseApplication',
            'Lead',
            'IntroductionRequest',
            'Notification',
            'CommissionAgreement',
            'CommissionPayment',
            'PaymentTransaction',
            'Invoice',
            'WebhookEvent',
            'BrokerageDeal',
            'DealRoom',
          ].includes(r.modelName)
        ) {
          console.log(
            `  - ${r.modelName} (${r.collectionName}): before=${r.beforeCount}, after=${r.afterCount}, created=${r.createdCount} [${r.allIndexes.join(', ')}]`
          );
        }
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[ensureStagingIndexes] Error:', err.message);
      process.exit(1);
    });
}
