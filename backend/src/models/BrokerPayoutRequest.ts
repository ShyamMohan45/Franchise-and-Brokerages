import { Schema, model, Document, Types } from 'mongoose';

export type PayoutRequestStatus =
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'SETTLED';

export type PayoutSettlementMethod = 'NEFT' | 'RTGS' | 'IMPS' | 'UPI' | 'BANK_TRANSFER';

export interface IBrokerPayoutRequest extends Document {
  payoutNumber: string;
  broker: Types.ObjectId;
  requestedAmountPaise: number;
  requestedAmountINR: number;
  currency: string;
  status: PayoutRequestStatus;
  bankDetailsSnapshot: {
    accountHolderName: string;
    bankName?: string;
    accountNumberMasked?: string;
    ifscCode?: string;
    upiIdMasked?: string;
  };
  notes?: string;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  approvalNotes?: string;
  rejectionReason?: string;
  settledBy?: Types.ObjectId;
  settledAt?: Date;
  settlementMethod?: PayoutSettlementMethod;
  settlementReference?: string; // Bank UTR / reference (unique among settled payouts)
  settlementNotes?: string;
  receiptNumber?: string;
  receiptStorageKey?: string;
  cancelledAt?: Date;
  cancelReason?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const brokerPayoutRequestSchema = new Schema<IBrokerPayoutRequest>(
  {
    payoutNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    broker: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    requestedAmountPaise: {
      type: Number,
      required: true,
      min: 1,
    },
    requestedAmountINR: {
      type: Number,
      required: true,
      min: 0.01,
    },
    currency: {
      type: String,
      default: 'INR',
    },
    status: {
      type: String,
      enum: ['REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'SETTLED'],
      default: 'REQUESTED',
      index: true,
    },
    bankDetailsSnapshot: {
      accountHolderName: { type: String, required: true, trim: true },
      bankName: { type: String, trim: true },
      accountNumberMasked: { type: String, trim: true },
      ifscCode: { type: String, trim: true },
      upiIdMasked: { type: String, trim: true },
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    reviewedAt: {
      type: Date,
    },
    approvalNotes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    settledBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    settledAt: {
      type: Date,
    },
    settlementMethod: {
      type: String,
      enum: ['NEFT', 'RTGS', 'IMPS', 'UPI', 'BANK_TRANSFER'],
    },
    settlementReference: {
      type: String,
      trim: true,
      uppercase: true,
    },
    settlementNotes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    receiptNumber: {
      type: String,
      trim: true,
    },
    receiptStorageKey: {
      type: String,
      trim: true,
    },
    cancelledAt: {
      type: Date,
    },
    cancelReason: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    idempotencyKey: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

brokerPayoutRequestSchema.index({ broker: 1, status: 1, createdAt: -1 });
brokerPayoutRequestSchema.index(
  { settlementReference: 1 },
  {
    name: 'uniq_payout_settlement_utr',
    unique: true,
    partialFilterExpression: {
      status: 'SETTLED',
      settlementReference: { $type: 'string' },
    },
  }
);
brokerPayoutRequestSchema.index(
  { broker: 1, idempotencyKey: 1 },
  {
    name: 'uniq_payout_request_idempotency',
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

export const BrokerPayoutRequest = model<IBrokerPayoutRequest>(
  'BrokerPayoutRequest',
  brokerPayoutRequestSchema
);
