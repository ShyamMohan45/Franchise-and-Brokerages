// Staging only. Default mode performs no database writes, including collection creation.
import mongoose from 'mongoose';
import { CommissionPayment } from '../models/CommissionPayment';
import { BrokerCompensationPolicy } from '../models/BrokerCompensationPolicy';
import { BrokerEarningLedger } from '../models/BrokerEarningLedger';
import { BrokerPayoutRequest } from '../models/BrokerPayoutRequest';
import { BrokerWallet } from '../models/BrokerWallet';
import { Invoice } from '../models/Invoice';

async function check() {
  const uri = process.env.MONGODB_URI || '';
  const target = uri.split('?')[0].split('/').pop();
  const isolated = /^mongodb:\/\/127\.0\.0\.1:\d+\/franchisebridge_test(\?|$)/.test(uri);
  if (!isolated && (target !== 'franchisebridge_staging' || !uri.startsWith('mongodb+srv://')))
    throw new Error('Invalid database');
  const apply = process.argv.includes('--apply');
  if (apply && !process.argv.includes('--confirm-staging')) throw new Error('Confirmation required');
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db!;
  if (db.databaseName !== target) throw new Error('Unexpected database');
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Transactions required');
  const models: mongoose.Model<any>[] = [
    BrokerWallet,
    BrokerPayoutRequest,
    BrokerEarningLedger,
    BrokerCompensationPolicy,
    CommissionPayment,
    Invoice,
  ];
  for (const model of models) {
    for (const [key, opts] of model.schema.indexes()) {
      if (!opts.unique) continue;
      const group = Object.fromEntries(Object.keys(key).map((k) => [k, '$' + k]));
      const duplicate = await model.aggregate([
        { $match: opts.partialFilterExpression || {} },
        { $group: { _id: group, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $limit: 1 },
        { $project: { _id: 0, n: 1 } },
      ]);
      if (duplicate.length) {
        console.error(model.modelName, 'duplicate keys require review');
        throw new Error('Duplicates');
      }
    }
  }
  let missing = 0;
  for (const model of models) {
    if (apply) await model.createIndexes();
    const diff = await model.diffIndexes();
    console.log(model.modelName, 'missing or incompatible indexes', diff.toCreate.length);
    missing += diff.toCreate.length;
  }
  const pending = await CommissionPayment.countDocuments({ postingDue: { $exists: true } });
  console.log('Pending broker postings', pending);
  if (missing || pending) process.exitCode = 2;
}
check()
  .catch(() => {
    console.error('Preflight failed. Check staging target, permissions, topology and index conflicts.');
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
