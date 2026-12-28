import { Schema, model, Document, Types } from 'mongoose';

export type CompensationScope = 'global' | 'broker' | 'deal';
export type CompensationType = 'percentage' | 'fixed';

export interface IBrokerCompensationPolicy extends Document {
  scope: CompensationScope;
  broker?: Types.ObjectId;
  deal?: Types.ObjectId;
  commissionAgreement?: Types.ObjectId;
  compensationType: CompensationType;
  percentageRate?: number; // e.g. 30 for 30%
  fixedAmountPaise?: number;
  fixedAmountINR?: number;
  minWithdrawalPaise: number;
  minWithdrawalINR: number;
  isEnabled: boolean;
  isActive: boolean;
  version: number;
  effectiveFrom: Date;
  effectiveTo?: Date;
  notes?: string;
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const brokerCompensationPolicySchema = new Schema<IBrokerCompensationPolicy>(
  {
    scope: {
      type: String,
      enum: ['global', 'broker', 'deal'],
      required: true,
      index: true,
    },
    broker: {
      type: Schema.Types.ObjectId,
      ref: 'User',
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
    },
    compensationType: {
      type: String,
      enum: ['percentage', 'fixed'],
      required: true,
    },
    percentageRate: {
      type: Number,
      min: 0,
      max: 100,
    },
    fixedAmountPaise: {
      type: Number,
      min: 0,
    },
    fixedAmountINR: {
      type: Number,
      min: 0,
    },
    minWithdrawalPaise: {
      type: Number,
      default: 50000, // INR 500 default minimum withdrawal once policy is explicitly configured
      min: 0,
    },
    minWithdrawalINR: {
      type: Number,
      default: 500,
      min: 0,
    },
    isEnabled: {
      type: Boolean,
      default: true,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    effectiveFrom: {
      type: Date,
      required: true,
      default: Date.now,
    },
    effectiveTo: {
      type: Date,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true,
  }
);

brokerCompensationPolicySchema.index({ scope: 1, broker: 1, deal: 1, isActive: 1, effectiveFrom: -1 });
brokerCompensationPolicySchema.index(
  { scope: 1, broker: 1, deal: 1 },
  {
    name: 'uniq_active_broker_comp_policy',
    unique: true,
    partialFilterExpression: { isActive: true },
  }
);

export const BrokerCompensationPolicy = model<IBrokerCompensationPolicy>(
  'BrokerCompensationPolicy',
  brokerCompensationPolicySchema
);
