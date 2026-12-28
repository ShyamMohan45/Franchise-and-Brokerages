import { Schema, model, Document, Types } from 'mongoose';

export type PaymentMethod = 'NEFT' | 'RTGS' | 'IMPS' | 'UPI' | 'CHEQUE' | 'BANK_TRANSFER' | 'RAZORPAY';
export type PaymentVerificationStatus =
  | 'INITIATED'
  | 'PENDING'
  | 'SUBMITTED_FOR_VERIFICATION'
  | 'VERIFIED'
  | 'FAILED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED'
  | 'REVERSED'
  // Legacy compatibility
  | 'RECORDED'
  | 'REJECTED';

export interface ICommissionPaymentRefund {
  refundId: string;
  amount: number;
  amountPaise: number;
  type: 'refund' | 'reversal';
  reason: string;
  processedBy: Types.ObjectId;
  processedAt: Date;
}

export interface ICommissionPayment extends Document {
  paymentReference: string; // Unique Transaction UTR or Bank Reference to prevent duplicate payments
  agreement: Types.ObjectId;
  deal: Types.ObjectId;
  milestoneTitle?: string;
  amount: number; // in INR
  amountPaise: number; // integer paise
  currency: string; // default INR
  paymentMethod: PaymentMethod;
  paymentDate: Date;
  payerName: string;
  payerRole: 'brand' | 'investor';
  receivedBy: Types.ObjectId;
  status: PaymentVerificationStatus;
  notes?: string;
  invoiceNumber?: string;
  rejectionReason?: string;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  postingBroker?: Types.ObjectId;
  postingPolicy?: Types.ObjectId;
  creditPending?: boolean;
  postingDue?: Date;
  pendingRefunds?: string[];
  refundedAmount: number;
  refundedAmountPaise: number;
  refunds: ICommissionPaymentRefund[];
  paymentTransactionRef?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const commissionPaymentSchema = new Schema<ICommissionPayment>(
  {
    paymentReference: {
      type: String,
      required: true,
      unique: true, // Prevents duplicate payment entries
      trim: true,
      index: true,
    },
    agreement: {
      type: Schema.Types.ObjectId,
      ref: 'CommissionAgreement',
      required: true,
      index: true,
    },
    deal: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerageDeal',
      required: true,
      index: true,
    },
    milestoneTitle: {
      type: String,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 1,
    },
    amountPaise: {
      type: Number,
      default: 0,
    },
    currency: {
      type: String,
      default: 'INR',
    },
    paymentMethod: {
      type: String,
      enum: ['NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'BANK_TRANSFER', 'RAZORPAY'],
      default: 'BANK_TRANSFER',
      required: true,
    },
    paymentDate: {
      type: Date,
      default: Date.now,
      required: true,
    },
    payerName: {
      type: String,
      required: true,
      trim: true,
    },
    payerRole: {
      type: String,
      enum: ['brand', 'investor'],
      default: 'brand',
    },
    receivedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: [
        'INITIATED',
        'PENDING',
        'SUBMITTED_FOR_VERIFICATION',
        'VERIFIED',
        'FAILED',
        'REFUNDED',
        'PARTIALLY_REFUNDED',
        'REVERSED',
        'RECORDED',
        'REJECTED',
      ],
      default: 'SUBMITTED_FOR_VERIFICATION',
      index: true,
    },
    notes: {
      type: String,
      default: '',
    },
    invoiceNumber: {
      type: String,
      trim: true,
    },
    rejectionReason: {
      type: String,
      default: '',
    },
    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    postingBroker: { type: Schema.Types.ObjectId, ref: 'User' },
    postingPolicy: { type: Schema.Types.ObjectId, ref: 'BrokerCompensationPolicy' },
    creditPending: Boolean,
    postingDue: Date,
    pendingRefunds: { type: [String], default: undefined },
    verifiedAt: {
      type: Date,
    },
    refundedAmount: {
      type: Number,
      default: 0,
    },
    refundedAmountPaise: {
      type: Number,
      default: 0,
    },
    refunds: [
      {
        refundId: { type: String, required: true },
        amount: { type: Number, required: true },
        amountPaise: { type: Number, required: true },
        type: { type: String, enum: ['refund', 'reversal'], default: 'refund' },
        reason: { type: String, default: '' },
        processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        processedAt: { type: Date, default: Date.now },
      },
    ],
    paymentTransactionRef: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentTransaction',
    },
  },
  {
    timestamps: true,
  }
);

commissionPaymentSchema.pre('save', function (next) {
  if (this.amount !== undefined && this.amount !== null) {
    this.amountPaise = Math.round(this.amount * 100);
  }
  next();
});

commissionPaymentSchema.index({ postingDue: 1 }, { sparse: true, name: 'broker_posting_due' });
commissionPaymentSchema.index({ agreement: 1, paymentDate: -1 });

export const CommissionPayment = model<ICommissionPayment>(
  'CommissionPayment',
  commissionPaymentSchema
);
