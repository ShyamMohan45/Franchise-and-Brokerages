export interface AgreementSignatorySummary {
  role: string;
  userId: string;
  name: string;
  email?: string;
  status: 'pending' | 'signed' | 'declined';
  signedAt?: string;
  signedVersion?: number;
  confirmationMethod?: string;
  otpVerifiedAt?: string;
  declinedAt?: string;
  declinedReason?: string;
}

export interface AgreementOtpChallengeSummary {
  challengeId: string;
  maskedEmail: string;
  expiresAt: string;
  resendAvailableAt: string;
  attemptsRemaining: number;
  resendsRemaining: number;
}

export interface AgreementSignatureSummary {
  status?: 'draft' | 'out_for_signature' | 'commercially_confirmed' | 'completed' | 'cancelled' | string;
  documentTitle?: string;
  agreementVersion?: number;
  agreementDocumentId?: string | null;
  agreementDocumentVersion?: number;
  agreementDocumentHash?: string;
  documentStatus?: string;
  documentAvailable?: boolean;
  documentUpdatedAt?: string;
  documentUploadedAt?: string;
  documentUploadedByName?: string;
  documentUploadedByRole?: string;
  documentReviewedAt?: string;
  documentReviewedByName?: string;
  rejectionReason?: string;
  reviewerNotes?: string;
  requireBrokerApproval?: boolean;
  otpRequired?: boolean;
  activeOtpChallenge?: AgreementOtpChallengeSummary | null;
  cancelledAt?: string;
  cancellationReason?: string;
  participants?: AgreementSignatorySummary[];
  commerciallyConfirmedAt?: string;
  completedAt?: string;
  currentUserHasReviewed?: boolean;
  currentUserHasConfirmed?: boolean;
  currentUserIsRequiredSignatory?: boolean;
  adminHasReviewedCurrentVersion?: boolean;
  missingPrerequisites?: string[];
}

export const AGREEMENT_MAX_PDF_MB = 20;

export const AGREEMENT_MISSING_DOCUMENT_COPY =
  'The Franchisor, assigned Broker, or Administrator can upload an agreement draft. An Administrator must review and approve it before participant confirmation.';

export function formatAgreementRoleLabel(role?: string | null): string {
  switch (String(role || '').toLowerCase()) {
    case 'brand_owner':
    case 'business_owner':
      return 'Franchisor';
    case 'investor':
      return 'Investor';
    case 'broker':
      return 'Assigned Broker';
    case 'admin':
      return 'Administrator';
    case 'super_admin':
      return 'Super Administrator';
    default:
      return role ? String(role) : 'Participant';
  }
}

export function canAdminReviewAgreement(role?: string | null): boolean {
  const r = String(role || '').toLowerCase();
  return r === 'admin' || r === 'super_admin';
}

export function canUploadAgreementDraftCategory(role?: string | null): boolean {
  const r = String(role || '').toLowerCase();
  return (
    r === 'business_owner' ||
    r === 'brand_owner' ||
    r === 'broker' ||
    r === 'admin' ||
    r === 'super_admin'
  );
}

export function shouldShowSignatoryControls(
  sigReq: AgreementSignatureSummary | null | undefined,
  userRole?: string | null
): boolean {
  const r = String(userRole || '').toLowerCase();
  // Administrators review & approve drafts; they never act as commercial signatories
  if (r === 'admin' || r === 'super_admin') return false;
  if (!sigReq) return false;
  if (typeof sigReq.currentUserIsRequiredSignatory === 'boolean') {
    return sigReq.currentUserIsRequiredSignatory;
  }
  if (r === 'broker') {
    return Boolean(sigReq.requireBrokerApproval);
  }
  return r === 'investor' || r === 'business_owner' || r === 'brand_owner';
}

export function formatDealValueOrNotRecorded(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(Number(value))) {
    return 'Not Recorded';
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value));
}

export function getAgreementStatusPresentation(
  sigReq?: AgreementSignatureSummary | null,
  extra?: { roomStage?: string | null; finalExecutionStatus?: string | null }
): {
  label: string;
  tone: 'neutral' | 'warning' | 'danger' | 'info' | 'success';
} {
  const roomStage = String(extra?.roomStage || '').toLowerCase();
  const finalExecStatus = String(extra?.finalExecutionStatus || '').toLowerCase();
  if (roomStage === 'deal_finalized' || finalExecStatus === 'approved') {
    return { label: 'Finalized', tone: 'success' };
  }

  if (!sigReq) {
    return { label: 'Awaiting Agreement Upload', tone: 'neutral' };
  }

  const sigStatus = String(sigReq.status || 'draft').toLowerCase();
  const docStatus = String(sigReq.documentStatus || 'MISSING').toUpperCase();

  if (sigStatus === 'completed') {
    return { label: 'Finalized', tone: 'success' };
  }
  if (sigStatus === 'cancelled') {
    return { label: 'Cancelled', tone: 'danger' };
  }
  if (sigStatus === 'commercially_confirmed') {
    return { label: 'Commercially Confirmed — Awaiting Final Execution', tone: 'success' };
  }

  if (!sigReq.agreementDocumentId || docStatus === 'MISSING') {
    return { label: 'Awaiting Agreement Upload', tone: 'neutral' };
  }
  if (docStatus === 'REJECTED') {
    return { label: 'Revision Required', tone: 'danger' };
  }
  if (docStatus === 'SUBMITTED' || docStatus === 'UNDER_REVIEW' || docStatus === 'PENDING') {
    return { label: 'Awaiting Admin Review', tone: 'warning' };
  }

  if (docStatus === 'APPROVED') {
    const anySigned = (sigReq.participants || []).some((p) => p.status === 'signed');
    if (anySigned) {
      return { label: 'Partially Confirmed', tone: 'info' };
    }
    const prereqs = sigReq.missingPrerequisites || [];
    const blockingNonReview = prereqs.filter(
      (msg) => !msg.toLowerCase().includes('preview or download')
    );
    if (blockingNonReview.length > 0) {
      return { label: 'Approved — Prerequisites Pending', tone: 'warning' };
    }
    return { label: 'Awaiting Participant Confirmation', tone: 'info' };
  }

  return { label: 'Awaiting Admin Review', tone: 'warning' };
}

export function canConfirmAgreement(
  sigReq: AgreementSignatureSummary | null | undefined,
  userRole: string | null | undefined,
  consentChecked: boolean,
  signing: boolean
): boolean {
  if (!sigReq || !shouldShowSignatoryControls(sigReq, userRole)) return false;
  const status = String(sigReq.status || 'out_for_signature').toLowerCase();
  const isFinalOrConfirmed =
    status === 'commercially_confirmed' || status === 'completed' || status === 'cancelled';
  return (
    !isFinalOrConfirmed &&
    !Boolean(sigReq.currentUserHasConfirmed) &&
    Boolean(sigReq.documentAvailable) &&
    String(sigReq.documentStatus || '').toUpperCase() === 'APPROVED' &&
    Boolean(sigReq.currentUserHasReviewed) &&
    (sigReq.missingPrerequisites?.length || 0) === 0 &&
    consentChecked &&
    !signing
  );
}

export function formatIstTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return (
      new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(iso)) + ' IST'
    );
  } catch {
    return String(iso);
  }
}

export function getAgreementConfirmationHelperText(params: {
  sigStatus?: string | null;
  documentStatus?: string | null;
  roomStage?: string | null;
  finalExecutionStatus?: string | null;
  hasConfirmed?: boolean;
  signSuccess?: boolean;
  missingPrerequisites?: string[];
  hasReviewed?: boolean;
  consentChecked?: boolean;
}): string {
  const sigStatus = String(params.sigStatus || '').toLowerCase();
  const docStatus = String(params.documentStatus || '').toUpperCase();
  const roomStage = String(params.roomStage || '').toLowerCase();
  const finalExecStatus = String(params.finalExecutionStatus || '').toLowerCase();
  if (sigStatus === 'completed' || roomStage === 'deal_finalized' || finalExecStatus === 'approved') {
    return 'Agreement finalized';
  }
  if (sigStatus === 'commercially_confirmed') {
    return 'Awaiting Final Execution — all business parties have confirmed';
  }
  if (params.hasConfirmed || params.signSuccess) {
    return 'Your commercial confirmation has been logged for this version';
  }
  if (docStatus !== 'APPROVED') {
    return 'Awaiting Admin approval of the bound agreement draft before confirmation';
  }
  if ((params.missingPrerequisites?.length || 0) > 0) {
    return 'Complete all pending due diligence and prerequisites above to enable confirmation';
  }
  if (!params.hasReviewed) {
    return 'Preview or download the approved agreement PDF to enable confirmation';
  }
  if (!params.consentChecked) {
    return 'Check the acknowledgment box above to record your commercial confirmation';
  }
  return 'Ready to record your commercial confirmation';
}

export const PILLAR_ALLOWED_CATEGORIES: Record<string, string[]> = {
  'dd-brand-legal': ['BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'IDENTITY_BUSINESS', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-trademark': ['IDENTITY_BUSINESS', 'BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-franchise-agreement': ['AGREEMENT_DRAFT', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-fees-royalties': ['FINANCIAL', 'FRANCHISE_DISCLOSURE', 'AGREEMENT_DRAFT', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-financials': ['FINANCIAL', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-outlet-performance': ['FINANCIAL', 'BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-location-feasibility': ['PROPERTY_LOCATION', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-property-lease': ['PROPERTY_LOCATION', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-licenses-approvals': ['IDENTITY_BUSINESS', 'PROPERTY_LOCATION', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-training-operations': ['BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-investor-readiness': ['FINANCIAL', 'IDENTITY_BUSINESS', 'DUE_DILIGENCE_EVIDENCE'],
};

const DEFAULT_CUSTOM_PILLAR_CATEGORIES = [
  'DUE_DILIGENCE_EVIDENCE',
  'FINANCIAL',
  'FRANCHISE_DISCLOSURE',
  'BRAND_PROFILE',
  'IDENTITY_BUSINESS',
  'PROPERTY_LOCATION',
];

export function isCategoryAllowedForPillar(itemId: string, category: string): boolean {
  const allowed = PILLAR_ALLOWED_CATEGORIES[itemId] || DEFAULT_CUSTOM_PILLAR_CATEGORIES;
  return allowed.includes(category);
}

export function getActiveAdditionalPillarIds(doc: {
  currentVersion?: number;
  additionalAuthorizedPillars?: Array<{ itemId: string; documentVersion?: number }>;
}): string[] {
  if (!Array.isArray(doc.additionalAuthorizedPillars)) return [];
  const ver = Number(doc.currentVersion || 1);
  return Array.from(
    new Set(
      doc.additionalAuthorizedPillars
        .filter((ap) => ap?.itemId && (ap.documentVersion === undefined || Number(ap.documentVersion) === ver))
        .map((ap) => String(ap.itemId).trim())
        .filter(Boolean)
    )
  );
}

export function evaluateDocumentEligibilityForPillar(
  doc: {
    title?: string;
    category: string;
    isInternalOnly?: boolean;
    currentVersion?: number;
    relatedDiligenceItem?: string;
    additionalAuthorizedPillars?: Array<{ itemId: string; documentVersion?: number }>;
  },
  itemId: string,
  itemTitle?: string
): { eligible: boolean; reason?: string } {
  const targetTitle = itemTitle || itemId;
  if (doc.isInternalOnly) {
    return { eligible: false, reason: 'Internal broker documents cannot be used as shared diligence evidence.' };
  }
  if (!isCategoryAllowedForPillar(itemId, doc.category)) {
    return {
      eligible: false,
      reason: `Category "${doc.category}" is not compatible with "${targetTitle}".`,
    };
  }
  const primary = String(doc.relatedDiligenceItem || '').trim();
  const additional = getActiveAdditionalPillarIds(doc);
  if (!primary && additional.length === 0) {
    return {
      eligible: false,
      reason: 'Unassigned generic document — assign it to this pillar before using it as evidence.',
    };
  }
  if (primary !== itemId && !additional.includes(itemId)) {
    return {
      eligible: false,
      reason: `Assigned to "${primary || 'another pillar'}" — not authorized for "${targetTitle}".`,
    };
  }
  return { eligible: true };
}
