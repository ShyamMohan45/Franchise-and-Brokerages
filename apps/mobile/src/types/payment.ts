export type PaymentPurpose =
  | 'subscription'
  | 'featured_listing'
  | 'commission'
  | 'investor_premium'
  | 'advisory_service';

export type PaymentStatus =
  | 'created'
  | 'pending'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'cancelled'
  | 'refunded'
  | 'partially_refunded';

export interface CreateOrderParams {
  purpose: PaymentPurpose;
  planId?: string;
  packageId?: string;
  entityId?: string;
  entityType?: 'Subscription' | 'FranchiseListing' | 'CommissionAgreement';
  invoiceId?: string;
  billingInterval?: 'monthly' | 'yearly';
  customAmountINR?: number;
  metadata?: Record<string, any>;
}

export interface RazorpayOrderResponse {
  transaction: {
    _id: string;
    transactionReference: string;
    amount: number;
    amountPaise: number;
    currency: string;
    status: PaymentStatus;
    purpose: PaymentPurpose;
    isSandbox: boolean;
  };
  orderId: string;
  keyId: string;
  amountINR: number;
  amountPaise: number;
  currency: string;
  isSandbox: boolean;
}

export interface VerifyPaymentParams {
  transactionReference: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  gatewaySignature: string;
  billingDetails?: {
    fullName: string;
    email: string;
    phone?: string;
    companyName?: string;
    billingAddress?: string;
    city?: string;
    state?: string;
    country?: string;
    gstin?: string;
  };
}


export interface PaymentTransactionItem {
  _id: string;
  transactionReference: string;
  purpose: PaymentPurpose;
  amount: number;
  amountPaise: number;
  currency: string;
  status: PaymentStatus;
  gateway: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  receiptNumber?: string;
  refundedAmount?: number;
  failureReason?: string;
  isSandbox: boolean;
  createdAt: string;
  metadata?: Record<string, any>;
  invoiceId?: string;
}

export interface InvoiceItem {
  _id: string;
  invoiceNumber: string;
  invoiceType?: 'tax_invoice' | 'receipt' | 'credit_note';
  billingMilestoneTitle?: string;
  commissionAgreement?: string | { _id: string; agreementNumber?: string };
  subtotal: number;
  gstRate: number;
  gstAmount: number;
  totalAmount: number;
  amountReceived?: number;
  outstandingBalance?: number;
  currency: string;
  status:
    | 'draft'
    | 'issued'
    | 'partially_paid'
    | 'paid'
    | 'overdue'
    | 'cancelled'
    | 'refunded'
    | 'credit_note'
    | 'void';
  issuedDate?: string;
  issuedAt?: string;
  dueDate?: string;
  paidDate?: string;
  items: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    amount: number;
  }>;
  billingDetails: {
    fullName: string;
    email: string;
    phone?: string;
    companyName?: string;
    billingAddress?: string;
    city?: string;
    state?: string;
    country?: string;
    gstin?: string;
  };
}

export interface RazorpayCheckoutOptions {
  description?: string;
  image?: string;
  currency: string;
  key: string;
  amount: number | string;
  name: string;
  order_id: string;
  prefill?: {
    email?: string;
    contact?: string;
    name?: string;
  };
  theme?: {
    color?: string;
    backdrop_color?: string;
  };
  notes?: Record<string, any>;
  modal?: {
    ondismiss?: () => void;
    confirm_close?: boolean;
  };
}

export interface RazorpaySuccessData {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayErrorData {
  code: number;
  description: string;
  source?: string;
  step?: string;
  reason?: string;
  metadata?: {
    order_id?: string;
    payment_id?: string;
  };
}

export type CheckoutMode = 'native' | 'webview';

export interface CheckoutResult {
  success: boolean;
  transaction?: PaymentTransactionItem;
  invoice?: InvoiceItem;
  error?: string;
  cancelled?: boolean;
  details?: RazorpaySuccessData;
}

export interface AdminRevenueMetrics {
  capturedRevenueINR: number; // Gross captured collections
  grossCapturedCollectionsINR?: number;
  totalRefundedINR?: number;
  netCollectedAmountINR?: number;
  netRevenueINR?: number;
  subscriptionRevenueINR: number;
  investorPremiumRevenueINR: number;
  franchisorSubscriptionRevenueINR: number;
  brokerageRevenueINR: number;
  featuredListingRevenueINR: number;
  pendingRevenueINR: number;
  failedRevenueINR: number;
  refundedRevenueINR: number;
  projectedCommissionsINR: number;
  activeSubscriptionsCount: number;
  activeFeaturedListingsCount: number;
  recentTransactions: PaymentTransactionItem[];
}


