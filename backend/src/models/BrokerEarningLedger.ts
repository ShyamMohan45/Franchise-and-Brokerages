import { Schema, model, Document, Types } from 'mongoose';

export type BrokerLedgerEntryType =
  | 'EARNING_CREDIT'
  | 'REFUND_REVERSAL'
  | 'PAYOUT_RESERVE'
  | 'PAYOUT_RELEASE'
  | 'PAYOUT_SETTLED'
  | 'MANUAL_ADJUSTMENT';

export interface IBrokerEarningLedger extends Document {
  broker: Types.ObjectId;
  entryType: BrokerLedgerEntryType;
  deal?: Types.ObjectId;
  commissionAgreement?: Types.ObjectId;
  commissionPayment?: Types.ObjectId;
  payoutRequest?: Types.ObjectId;
  amountPaise: number; // Signed integer paise (+ credit/release, - reversal/reserve)
  amountINR: number;
  collectedPrincipalPaise?: number;
  gstExcludedPaise?: number;
  platformRetainedPaise?: number;
  policySnapshot?: {
    policyId?: string;
    scope?: string;
    version?: number;
    compensationType?: string;
    percentageRate?: number;
    fixedAmountPaise?: number;
    effectiveFrom?: Date;
  };
  description: string;
  idempotencyKey: string;
  createdBy?: Types.ObjectId;
  metadata?: Record<string, any>;
  createdAt: Date;
}

const brokerEarningLedgerSchema = new Schema<IBrokerEarningLedger>(
  {
    broker: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    entryType: {
      type: String,
      enum: [
        'EARNING_CREDIT',
        'REFUND_REVERSAL',
        'PAYOUT_RESERVE',
        'PAYOUT_RELEASE',
        'PAYOUT_SETTLED',
        'MANUAL_ADJUSTMENT',
      ],
      required: true,
      index: true,
    },
    deal: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerageDeal',
      index: true,
    },
    commissionAgreement: {
      type: Schema.Types.ObjectId,
      ref: 'CommissionAgreement',
      index: true,
    },
    commissionPayment: {
      type: Schema.Types.ObjectId,
      ref: 'CommissionPayment',
      index: true,
    },
    payoutRequest: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerPayoutRequest',
      index: true,
    },
    amountPaise: {
      type: Number,
      required: true,
    },
    amountINR: {
      type: Number,
      required: true,
    },
    collectedPrincipalPaise: {
      type: Number,
    },
    gstExcludedPaise: {
      type: Number,
    },
    platformRetainedPaise: {
      type: Number,
    },
    policySnapshot: {
      policyId: String,
      scope: String,
      version: Number,
      compensationType: String,
      percentageRate: Number,
      fixedAmountPaise: Number,
      effectiveFrom: Date,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

// Corrections are compensating entries. Never rewrite financial history.
brokerEarningLedgerSchema.pre('save', function () {
  if (!this.isNew) throw new Error('Broker ledger is append-only');
});
brokerEarningLedgerSchema.pre(
  [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndReplace',
    'findOneAndUpdate',
    'findOneAndDelete',
    'deleteOne',
    'deleteMany',
  ],
  function () {
    throw new Error('Broker ledger is append-only');
  },
);
brokerEarningLedgerSchema.pre('deleteOne', { document: true, query: false }, function () {
  throw new Error('Broker ledger is append-only');
});
brokerEarningLedgerSchema.pre('bulkWrite', function () {
  throw new Error('Broker ledger is append-only');
});

brokerEarningLedgerSchema.index({ broker: 1, createdAt: -1 });
brokerEarningLedgerSchema.index({ commissionPayment: 1, entryType: 1 });

export const BrokerEarningLedger = model<IBrokerEarningLedger>(
  'BrokerEarningLedger',
  brokerEarningLedgerSchema,
);
