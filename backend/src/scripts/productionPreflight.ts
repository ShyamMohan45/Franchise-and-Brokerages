import mongoose from 'mongoose';
import '../models/index';
import '../models/IntroductionRequest';
import '../models/WebhookEvent';
import '../models/AgreementOtpChallenge';
import '../models/RateLimitBucket';
import '../models/Counter';
import { CommissionPayment } from '../models/CommissionPayment';
import { isDeepStrictEqual as equal } from 'node:util';

type Options = { mongoUri?: string; apply?: boolean; confirmProduction?: boolean };
type Plan = { model: string; indexName: string; key: any; opts: any };

export function validateTarget(uri: string, expected: string, options: Options) {
  const match = /^mongodb(?:\+srv)?:\/\/[^/?#]+\/([a-zA-Z0-9_-]+)(?:\?[^#]*)?$/.exec(uri);
  if (!match || !expected || match[1] !== expected ||
      /staging|sandbox|test|dev|preview|local|^(admin|config)$/i.test(expected))
    throw Error('Unsafe target');
  if (!!options.apply !== !!options.confirmProduction) throw Error('Both flags required');
}

export function duplicateMatch(key: object, opts: any) {
  if (opts.partialFilterExpression) return opts.partialFilterExpression;
  if (opts.sparse) return { $or: Object.keys(key).map(k => ({ [k]: { $exists: true } })) };
  return {};
}

export async function scan(models: mongoose.Model<any>[], pending: () => Promise<number>) {
  const plan: Plan[] = [];
  const duplicateErrors: string[] = [];
  const conflicts: string[] = [];
  for (const model of models) {
    const existing = await model.listIndexes().catch(error => {
      if (error.codeName === "NamespaceNotFound") return [];
      throw error;
    });
    // Two declarations can share keys but differ in uniqueness and partial filters.
    const diff = await (model as any).diffIndexes({indexOptionsToCreate:true});
    if (diff.toCreate.some((row:any) => !Array.isArray(row))) throw Error('Unsupported index diff');
    let matched = 0;
    for (const [key, opts] of model.schema.indexes()) {
      const name = opts.name || Object.entries(key).map(([k,v]) => k+'_'+v).join('_');
      const label = model.modelName + '.' + name;
      const named = existing.find(i => i.name === name);
      const missing = diff.toCreate.some(([k,o]:any) =>
        equal(Object.entries(k),Object.entries(key)) && equal(o,opts));
      if (missing) matched++;
      if ((named && (missing || diff.toDrop.includes(name))) ||
          (opts.name && !named && !missing) ||
          (missing && existing.some(i => diff.toDrop.includes(i.name) && equal(Object.entries(i.key),Object.entries(key))))) {
        conflicts.push(label);
      } else if (missing) {
        plan.push({model:model.modelName,indexName:name,key,opts});
      }
      if (!opts.unique) continue;
      const group = Object.keys(key).map(k => ({ $ifNull: ['$'+k,null] }));
      const duplicates = await model.collection.aggregate([
        { $match: duplicateMatch(key,opts) },
        { $group:{ _id:group, count:{ $sum:1 } } },
        { $match:{ count:{ $gt:1 } } },{ $limit:1 },{ $project:{ _id:0,count:1 } }
      ], { maxTimeMS:60000, ...(opts.collation ? {collation:opts.collation} : {}) }).toArray();
      if (duplicates.length) duplicateErrors.push(label);
    }
    if (matched !== diff.toCreate.length) throw Error("Incomplete index comparison");
  }
  return { plan, duplicateErrors, conflicts, pendingPostings: await pending() };
}

export async function inspect(models: mongoose.Model<any>[], apply: boolean) {
  const check = () => scan(models,async () =>
    CommissionPayment.countDocuments({ postingDue: { $exists:true } }));
  let report = await check();
  let appliedIndexes = 0;
  if (apply && !report.conflicts.length && !report.duplicateErrors.length && !report.pendingPostings) {
    for (const item of report.plan) {
      const model = models.find(m => m.modelName === item.model)!;
      const { background, ...options } = item.opts;
      await model.collection.createIndex(item.key,{ ...options, name:item.indexName });
      appliedIndexes++;
    }
    report = await check();
  }
  const { plan,...summary } = report;
  return { ...summary, appliedIndexes, modelsChecked:models.length,
    missingIndexes:plan.map(({model,indexName})=>({model,indexName})) };
}

export async function runProductionPreflight(options: Options = {}) {
  const uri = options.mongoUri || process.env.MONGODB_URI || '';
  const expected = process.env.EXPECTED_PRODUCTION_DB || '';
  validateTarget(uri,expected,options);
  if (mongoose.connection.readyState !== 0) throw Error('Fresh connection required');
  try {
    await mongoose.connect(uri,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:10000});
    const db = mongoose.connection.db;
    if (!db || db.databaseName !== expected) throw Error('Target mismatch');
    const hello = await db.admin().command({hello:1});
    if (!hello.setName || !hello.isWritablePrimary) throw Error('Replica set primary required');
    const models = Object.keys(mongoose.models).sort().map(k => mongoose.models[k]);
    if (!models.length) throw Error('No models');
    return {dbName:expected,replicaSet:String(hello.setName),...await inspect(models,!!options.apply)};
  } finally { await mongoose.disconnect(); }
}

if (require.main === module) {
  const flags = process.argv.slice(2);
  if (flags.some(f=>!['--apply','--confirm-production'].includes(f))) throw Error('Unknown flag');
  runProductionPreflight({apply:flags.includes('--apply'),confirmProduction:flags.includes('--confirm-production')})
    .then(report=>{
      console.log(JSON.stringify(report,null,2));
      if(report.duplicateErrors.length || report.conflicts.length) process.exitCode=1;
      else if(report.missingIndexes.length || report.pendingPostings) process.exitCode=2;
    }).catch(()=>{console.error('Preflight failed. Check target, flags, primary, permissions and index state. Recheck before retrying.');process.exitCode=1});
}
