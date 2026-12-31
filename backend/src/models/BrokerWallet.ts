import { Schema, model, Document, Types } from 'mongoose';

export interface IBrokerWallet extends Document {
  broker: Types.ObjectId;
  totalEarnedPaise: number;
  refundAdjustmentPaise: number;
  pendingPayoutPaise: number;
  approvedPayoutPaise: number;
  settledPayoutPaise: number;
  availableBalancePaise: number; // Can be negative when post-settlement refund clawback occurs
  currency: string;
  lastLedgerEntryAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const brokerWalletSchema = new Schema<IBrokerWallet>(
  {
    broker: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    totalEarnedPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    refundAdjustmentPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    pendingPayoutPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    approvedPayoutPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    settledPayoutPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    availableBalancePaise: {
      type: Number,
      default: 0,
    },
    currency: {
      type: String,
      default: 'INR',
    },
    lastLedgerEntryAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

export const BrokerWallet = model<IBrokerWallet>('BrokerWallet', brokerWalletSchema);
