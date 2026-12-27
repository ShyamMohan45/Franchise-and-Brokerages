import { z } from 'zod';

export const createDealDocumentSchema = z.object({
  title: z.string().min(2, 'Document title is required'),
  category: z.enum([
    'BRAND_PROFILE',
    'FRANCHISE_DISCLOSURE',
    'FINANCIAL',
    'AGREEMENT_DRAFT',
    'EXECUTED_AGREEMENT',
    'IDENTITY_BUSINESS',
    'PROPERTY_LOCATION',
    'DUE_DILIGENCE_EVIDENCE',
    'OTHER_SUPPORTING',
  ]),
  isInternalOnly: z.union([z.boolean(), z.string().transform((val) => val === 'true')]).optional(),
  allowedRoles: z.union([z.array(z.string()), z.string().transform((val) => val.split(',').map((s) => s.trim()))]).optional(),
  relatedDiligenceItem: z.string().optional(),
  notes: z.string().optional(),
});

export const updateDealDocumentStatusSchema = z.object({
  status: z.enum(['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUPERSEDED']),
  reviewerNotes: z.string().optional(),
  rejectionReason: z.string().optional(),
  expectedDocumentVersion: z.number().int().positive().optional(),
  expectedDocumentHash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  adminReviewedConfirmed: z.boolean().optional(),
});

export const updateDocumentPillarAssignmentsSchema = z.object({
  primaryPillar: z.string().optional(),
  additionalPillars: z.array(z.string()).optional(),
  justification: z.string().optional(),
  expectedDocumentVersion: z.number().int().positive().optional(),
});

export const updateDiligenceItemSchema = z.object({
  status: z.enum([
    'PENDING',
    'IN_PROGRESS',
    'SUBMITTED',
    'UNDER_REVIEW',
    'APPROVED',
    'REJECTED',
    'NEEDS_CLARIFICATION',
    // Legacy support
    'pending',
    'in_review',
    'verified',
    'flagged',
    'not_applicable',
  ]).optional(),
  notes: z.string().optional(),
  reviewerNotes: z.string().optional(),
  documentRef: z.string().optional(),
  evidenceDocumentIds: z.array(z.string()).optional(),
  clarificationRequest: z.string().optional(),
  deadline: z.string().datetime().optional(),
});

export const createDealMessageSchema = z.object({
  text: z.string().min(1, 'Message text is required'),
  isInternal: z.boolean().optional(),
  relatedDocument: z.string().optional(),
  relatedDiligenceItem: z.string().optional(),
});

export const requestAgreementOtpSchema = z.object({
  agreementVersion: z.coerce.number().int().positive(),
  agreementDocumentId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  agreementDocumentVersion: z.coerce.number().int().positive(),
  agreementDocumentHash: z.string().regex(/^[a-f0-9]{64}$/i),
});

export const declineAgreementSchema = z.object({
  reason: z.string().trim().min(5, 'Decline reason must be at least 5 characters').max(1000),
});

export const cancelAgreementSchema = z.object({
  reason: z.string().trim().min(5, 'Cancellation reason must be at least 5 characters').max(1000),
});

export const reviewFinalExecutionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  expectedDocumentVersion: z.coerce.number().int().positive(),
  expectedDocumentHash: z.string().regex(/^[a-f0-9]{64}$/i),
  adminReviewedConfirmed: z.boolean().optional(),
  rejectionReason: z.string().optional(),
  reviewerNotes: z.string().optional(),
});

export const proposeFinancialTermsSchema = z.object({
  dealValue: z.coerce.number().min(0, 'Negotiated deal value cannot be negative'),
  franchiseFee: z.coerce.number().min(0, 'Franchise fee cannot be negative').default(0),
  calculationBasis: z.enum(['deal_value', 'franchise_fee', 'fixed']).default('deal_value'),
  proposalNotes: z.string().trim().max(1000).optional(),
});

export const reviewFinancialTermsSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  expectedVersion: z.coerce.number().int().positive().optional(),
  rejectionReason: z.string().trim().max(1000).optional(),
  reviewerNotes: z.string().trim().max(1000).optional(),
});

export const remediateFinancialTermsSchema = z.object({
  dealValue: z.coerce.number().min(0, 'Deal value cannot be negative'),
  franchiseFee: z.coerce.number().min(0, 'Franchise fee cannot be negative').default(0),
  calculationBasis: z.enum(['deal_value', 'franchise_fee', 'fixed']).default('deal_value'),
  expectedRoomVersion: z.coerce.number().int().nonnegative(),
  justification: z.string().trim().min(10, 'Remediation justification must be at least 10 characters').max(1500),
  confirmRemediation: z.literal(true, {
    errorMap: () => ({ message: 'Explicit confirmation is required for historical financial remediation.' }),
  }),
  acknowledgeExistingFinancialRecords: z.boolean().optional().default(false),
});
