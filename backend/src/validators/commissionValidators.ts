import { z } from 'zod';

export const createCommissionAgreementSchema = z.object({
  dealId: z.string().min(1, 'dealId is required'),
  commissionType: z.enum(['percentage', 'fixed']),
  commissionRate: z.number().positive('Commission percentage must be greater than 0').max(100).optional(),
  fixedAmount: z.number().positive('Fixed commission fee must be greater than ₹0').optional(),
  payer: z.enum(['brand', 'investor', 'split']).optional().default('brand'),
  splitAllocation: z
    .object({
      brandPercent: z.number().min(0).max(100),
      investorPercent: z.number().min(0).max(100),
    })
    .optional(),
  calculationBasis: z.enum(['deal_value', 'franchise_fee', 'fixed']).optional().default('deal_value'),
  baseAmount: z.number().nonnegative('Base amount cannot be negative').optional(),
  dueDate: z.string().optional(),
  submitForApproval: z.boolean().optional().default(false),
  milestones: z
    .array(
      z.object({
        title: z.string().min(1, 'Milestone title is required'),
        percentage: z.number().min(0).max(100),
        amount: z.number().nonnegative('Milestone amount cannot be negative'),
        triggerStage: z.string().default('CLOSED_WON'),
        dueDate: z.string().optional(),
      })
    )
    .optional(),
  termsAndConditions: z.string().optional(),
  notes: z.string().optional(),
});

export const updateCommissionAgreementStatusSchema = z.object({
  status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'TERMINATED']),
  notes: z.string().optional(),
});

export const recordCommissionPaymentSchema = z.object({
  agreementId: z.string().min(1, 'agreementId is required'),
  paymentReference: z.string().min(3, 'Unique payment reference or UTR is required'),
  amount: z.number().positive('Payment amount must be greater than ₹0'),
  paymentMethod: z.enum(['NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'BANK_TRANSFER', 'RAZORPAY']),
  paymentDate: z.string().optional(),
  payerName: z.string().min(2, 'Payer name is required'),
  payerRole: z.enum(['brand', 'investor']).optional().default('brand'),
  milestoneTitle: z.string().optional(),
  invoiceNumber: z.string().optional(),
  notes: z.string().optional(),
});

export const verifyCommissionPaymentSchema = z.object({
  action: z.enum(['VERIFY', 'REJECT', 'FAIL']),
  notes: z.string().optional(),
  rejectionReason: z.string().optional(),
});

export const refundCommissionPaymentSchema = z.object({
  amount: z.number().positive('Refund amount must be greater than ₹0').optional(),
  type: z.enum(['refund', 'reversal']).default('refund'),
  reason: z.string().min(3, 'Refund or reversal reason is required'),
});
