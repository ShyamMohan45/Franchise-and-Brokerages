import { Schema, model, Document, Types } from 'mongoose';

export type InvoiceStatus =
  | 'draft'
  | 'issued'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'cancelled'
  | 'void'
  | 'refunded'
  | 'partially_refunded'
  | 'credit_note';

export type InvoiceType = 'tax_invoice' | 'receipt' | 'credit_note';

export interface IInvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  unitPricePaise: number;
  amount: number;
  amountPaise: number;
}

export interface IBillingDetails {
  fullName: string;
  email: string;
  phone?: string;
  companyName?: string;
  billingAddress?: string;
  city?: string;
  state?: string;
  country: string;
  gstin?: string;
}

export interface ISellerDetails {
  legalName: string;
  billingAddress: string;
  state?: string;
  gstin?: string;
  taxLabel?: string;
  complianceNote?: string;
}

export interface IInvoice extends Document {
  invoiceNumber: string;
  invoiceType: InvoiceType;
  user: Types.ObjectId;
  transaction?: Types.ObjectId;
  subscription?: Types.ObjectId;
  commissionAgreement?: Types.ObjectId;
  deal?: Types.ObjectId;
  billingDetails: IBillingDetails;
  sellerDetails?: ISellerDetails;
  items: IInvoiceItem[];
  subtotal: number;
  subtotalPaise: number;
  gstRate: number;
  gstAmount: number;
  gstAmountPaise: number;
  totalAmount: number;
  totalAmountPaise: number;
  amountReceived: number;
  amountReceivedPaise: number;
  outstandingBalance: number;
  outstandingBalancePaise: number;
  paymentReference?: string;
  billingMilestoneTitle?: string;
  storageKey?: string;
  receiptNumber?: string;
  receiptStorageKey?: string;
  parentInvoiceId?: Types.ObjectId;
  currency: string;
  status: InvoiceStatus;
  issuedDate: Date;
  dueDate?: Date;
  paidDate?: Date;
  cancelledAt?: Date;
  cancelReason?: string;
  dueReminderSentAt?: Date;
  dueReminderClaimedAt?: Date;
  dueReminderInAppSentAt?: Date;
  dueReminderEmailSentAt?: Date;
  overdueReminderSentAt?: Date;
  overdueReminderClaimedAt?: Date;
  overdueReminderInAppSentAt?: Date;
  overdueReminderEmailSentAt?: Date;
  openCommissionSlot?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const invoiceItemSchema = new Schema<IInvoiceItem>(
  {
    description: { type: String, required: true },
    quantity: { type: Number, required: true, default: 1 },
    unitPrice: { type: Number, required: true },
    unitPricePaise: { type: Number, required: true },
    amount: { type: Number, required: true },
    amountPaise: { type: Number, required: true },
  },
  { _id: false }
);

const billingDetailsSchema = new Schema<IBillingDetails>(
  {
    fullName: { type: String, required: true },
    email: { type: String, required: true },
    phone: { type: String },
    companyName: { type: String },
    billingAddress: { type: String },
    city: { type: String },
    state: { type: String },
    country: { type: String, default: 'India' },
    gstin: { type: String },
  },
  { _id: false }
);

const sellerDetailsSchema = new Schema<ISellerDetails>(
  {
    legalName: { type: String, default: 'FranchiseBridge Advisory Desk' },
    billingAddress: { type: String, default: 'Mumbai, Maharashtra, India' },
    state: { type: String },
    gstin: { type: String },
    taxLabel: { type: String, default: 'GST' },
    complianceNote: { type: String },
  },
  { _id: false }
);

const invoiceSchema = new Schema<IInvoice>(
  {
    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    invoiceType: {
      type: String,
      enum: ['tax_invoice', 'receipt', 'credit_note'],
      default: 'tax_invoice',
      index: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    transaction: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentTransaction',
      required: false,
      index: true,
    },
    subscription: {
      type: Schema.Types.ObjectId,
      ref: 'Subscription',
    },
    commissionAgreement: {
      type: Schema.Types.ObjectId,
      ref: 'CommissionAgreement',
      index: true,
    },
    deal: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerageDeal',
      index: true,
    },
    billingDetails: {
      type: billingDetailsSchema,
      required: true,
    },
    sellerDetails: {
      type: sellerDetailsSchema,
    },
    items: {
      type: [invoiceItemSchema],
      required: true,
    },
    subtotal: {
      type: Number,
      required: true,
    },
    subtotalPaise: {
      type: Number,
      required: true,
    },
    gstRate: {
      type: Number,
      default: 0.18,
    },
    gstAmount: {
      type: Number,
      required: true,
    },
    gstAmountPaise: {
      type: Number,
      required: true,
    },
    totalAmount: {
      type: Number,
      required: true,
    },
    totalAmountPaise: {
      type: Number,
      required: true,
    },
    amountReceived: {
      type: Number,
      default: 0,
    },
    amountReceivedPaise: {
      type: Number,
      default: 0,
    },
    outstandingBalance: {
      type: Number,
      default: 0,
    },
    outstandingBalancePaise: {
      type: Number,
      default: 0,
    },
    paymentReference: {
      type: String,
      trim: true,
    },
    billingMilestoneTitle: {
      type: String,
      trim: true,
    },
    storageKey: {
      type: String,
      trim: true,
    },
    receiptNumber: {
      type: String,
      trim: true,
    },
    receiptStorageKey: {
      type: String,
      trim: true,
    },
    parentInvoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
    },
    currency: {
      type: String,
      default: 'INR',
    },
    status: {
      type: String,
      enum: [
        'draft',
        'issued',
        'partially_paid',
        'paid',
        'overdue',
        'cancelled',
        'void',
        'refunded',
        'partially_refunded',
        'credit_note',
      ],
      default: 'issued',
      index: true,
    },
    issuedDate: {
      type: Date,
      default: Date.now,
    },
    dueDate: {
      type: Date,
      index: true,
    },
    paidDate: {
      type: Date,
    },
    cancelledAt: {
      type: Date,
    },
    cancelReason: {
      type: String,
    },
    dueReminderSentAt: {
      type: Date,
    },
    dueReminderClaimedAt: {
      type: Date,
    },
    dueReminderInAppSentAt: {
      type: Date,
    },
    dueReminderEmailSentAt: {
      type: Date,
    },
    overdueReminderSentAt: {
      type: Date,
    },
    overdueReminderClaimedAt: {
      type: Date,
    },
    overdueReminderInAppSentAt: {
      type: Date,
    },
    overdueReminderEmailSentAt: {
      type: Date,
    },
    openCommissionSlot: {
      type: String,
    },
    notes: {
      type: String,
      default: 'System-generated commercial invoice. Subject to configured tax review before statutory filing.',
    },
  },
  {
    timestamps: true,
  }
);

invoiceSchema.index(
  { openCommissionSlot: 1 },
  {
    name: 'uniq_open_commission_invoice_slot',
    unique: true,
    partialFilterExpression: { openCommissionSlot: { $type: 'string' } },
  }
);

export const Invoice = model<IInvoice>('Invoice', invoiceSchema);
