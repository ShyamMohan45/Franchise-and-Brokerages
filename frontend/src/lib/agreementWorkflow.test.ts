import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AGREEMENT_MAX_PDF_MB,
  AGREEMENT_MISSING_DOCUMENT_COPY,
  canAdminReviewAgreement,
  canConfirmAgreement,
  canUploadAgreementDraftCategory,
  evaluateDocumentEligibilityForPillar,
  formatAgreementRoleLabel,
  formatIstTimestamp,
  getAgreementConfirmationHelperText,
  getAgreementStatusPresentation,
  isCategoryAllowedForPillar,
  shouldShowSignatoryControls,
  AgreementSignatureSummary,
} from './agreementWorkflow';

let passed = 0;
function runTest(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    throw err;
  }
}

console.log('Running Phase C.4B.6B / C.4B.6B.3 Web & Mobile Agreement Workflow Tests...');

runTest('1. Role permissions enforce Admin/SuperAdmin review, Investor upload restriction, and Broker signatory policy', () => {
  assert.equal(canAdminReviewAgreement('admin'), true);
  assert.equal(canAdminReviewAgreement('super_admin'), true);
  assert.equal(canAdminReviewAgreement('investor'), false);
  assert.equal(canAdminReviewAgreement('business_owner'), false);
  assert.equal(canAdminReviewAgreement('brand_owner'), false);
  assert.equal(canAdminReviewAgreement('broker'), false);

  assert.equal(canUploadAgreementDraftCategory('investor'), false, 'Investor must not see AGREEMENT_DRAFT');
  assert.equal(canUploadAgreementDraftCategory('business_owner'), true);
  assert.equal(canUploadAgreementDraftCategory('brand_owner'), true);
  assert.equal(canUploadAgreementDraftCategory('broker'), true);
  assert.equal(canUploadAgreementDraftCategory('admin'), true);
  assert.equal(canUploadAgreementDraftCategory('super_admin'), true);

  const sigBase: AgreementSignatureSummary = {
    status: 'out_for_signature',
    documentStatus: 'APPROVED',
    agreementDocumentId: 'doc-1',
    requireBrokerApproval: false,
  };
  assert.equal(shouldShowSignatoryControls(sigBase, 'admin'), false, 'Admin must never see signatory controls');
  assert.equal(shouldShowSignatoryControls(sigBase, 'super_admin'), false, 'Super Admin must never see signatory controls');
  assert.equal(shouldShowSignatoryControls(sigBase, 'broker'), false, 'Broker hidden when requireBrokerApproval=false');
  assert.equal(
    shouldShowSignatoryControls({ ...sigBase, requireBrokerApproval: true }, 'broker'),
    true,
    'Broker shown when requireBrokerApproval=true'
  );
  assert.equal(shouldShowSignatoryControls(sigBase, 'investor'), true);
  assert.equal(shouldShowSignatoryControls(sigBase, 'business_owner'), true);
});

runTest('2. Agreement status mapping never shows Out For Signature for SUBMITTED/unapproved drafts', () => {
  assert.equal(getAgreementStatusPresentation(null).label, 'Awaiting Agreement Upload');
  assert.equal(
    getAgreementStatusPresentation({ status: 'out_for_signature', agreementDocumentId: null, documentStatus: 'MISSING' }).label,
    'Awaiting Agreement Upload'
  );
  assert.equal(
    getAgreementStatusPresentation({ status: 'out_for_signature', agreementDocumentId: 'd1', documentStatus: 'SUBMITTED' }).label,
    'Awaiting Admin Review'
  );
  assert.equal(
    getAgreementStatusPresentation({ status: 'out_for_signature', agreementDocumentId: 'd1', documentStatus: 'REJECTED' }).label,
    'Revision Required'
  );
  assert.equal(
    getAgreementStatusPresentation({
      status: 'out_for_signature',
      agreementDocumentId: 'd1',
      documentStatus: 'APPROVED',
      missingPrerequisites: ['NDA acceptance required'],
      participants: [],
    }).label,
    'Approved — Prerequisites Pending'
  );
  assert.equal(
    getAgreementStatusPresentation({
      status: 'out_for_signature',
      agreementDocumentId: 'd1',
      documentStatus: 'APPROVED',
      missingPrerequisites: [],
      participants: [{ role: 'investor', userId: '1', name: 'Inv', status: 'pending' }],
    }).label,
    'Awaiting Participant Confirmation'
  );
  assert.equal(
    getAgreementStatusPresentation({
      status: 'out_for_signature',
      agreementDocumentId: 'd1',
      documentStatus: 'APPROVED',
      participants: [{ role: 'investor', userId: '1', name: 'Inv', status: 'signed' }],
    }).label,
    'Partially Confirmed'
  );
  assert.equal(
    getAgreementStatusPresentation({ status: 'commercially_confirmed', agreementDocumentId: 'd1', documentStatus: 'APPROVED' }).label,
    'Commercially Confirmed — Awaiting Final Execution'
  );
  assert.equal(getAgreementStatusPresentation({ status: 'completed' }).label, 'Finalized');
  assert.equal(getAgreementStatusPresentation({ status: 'cancelled' }).label, 'Cancelled');
});

runTest('3. Role labels map raw enum values to readable labels and IST formatter appends IST', () => {
  assert.equal(formatAgreementRoleLabel('brand_owner'), 'Franchisor');
  assert.equal(formatAgreementRoleLabel('business_owner'), 'Franchisor');
  assert.equal(formatAgreementRoleLabel('investor'), 'Investor');
  assert.equal(formatAgreementRoleLabel('broker'), 'Assigned Broker');
  assert.equal(formatAgreementRoleLabel('admin'), 'Administrator');
  assert.equal(formatAgreementRoleLabel('super_admin'), 'Super Administrator');
  assert.ok(formatIstTimestamp('2026-12-25T10:00:00.000Z').includes('IST'));
  assert.equal(AGREEMENT_MAX_PDF_MB, 20);
  assert.ok(AGREEMENT_MISSING_DOCUMENT_COPY.includes('Administrator must review and approve'));
});

runTest('4. Confirmation button eligibility enforces role, APPROVED doc, review, prereqs, and explicit consent', () => {
  const base: AgreementSignatureSummary = {
    status: 'out_for_signature',
    documentStatus: 'APPROVED',
    documentAvailable: true,
    agreementDocumentId: 'doc-1',
    currentUserHasReviewed: true,
    currentUserHasConfirmed: false,
    currentUserIsRequiredSignatory: true,
    missingPrerequisites: [],
  };

  assert.equal(canConfirmAgreement(base, 'investor', true, false), true);
  assert.equal(canConfirmAgreement(base, 'admin', true, false), false, 'Admin cannot confirm');
  assert.equal(canConfirmAgreement(base, 'super_admin', true, false), false, 'Super Admin cannot confirm');
  assert.equal(canConfirmAgreement(base, 'investor', false, false), false, 'Consent required');
  assert.equal(canConfirmAgreement({ ...base, currentUserHasReviewed: false }, 'investor', true, false), false);
  assert.equal(canConfirmAgreement({ ...base, documentStatus: 'SUBMITTED' }, 'investor', true, false), false);
  assert.equal(canConfirmAgreement({ ...base, documentStatus: 'REJECTED' }, 'investor', true, false), false);
  assert.equal(canConfirmAgreement({ ...base, currentUserHasConfirmed: true }, 'investor', true, false), false);
  assert.equal(canConfirmAgreement({ ...base, status: 'commercially_confirmed' }, 'investor', true, false), false);
});

runTest('5. Source-Contract: Web Deal Room & AgreementReviewPanel wire approval, rejection, 20MB PDF-only upload, and Mobile parity', () => {
  const webPage = fs.readFileSync(path.resolve(__dirname, '../app/deal-room/[id]/page.tsx'), 'utf8');
  const reviewPanel = fs.readFileSync(path.resolve(__dirname, '../components/deal-room/AgreementReviewPanel.tsx'), 'utf8');
  const mobileCard = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/components/deal-room/AgreementSignCard.tsx'), 'utf8');
  const mobileUpload = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/components/deal-room/UploadDocumentModal.tsx'), 'utf8');

  assert.ok(webPage.includes('AgreementReviewPanel'), 'Web Deal Room missing AgreementReviewPanel integration');
  assert.ok(webPage.includes("docCategory !== 'AGREEMENT_DRAFT'"), 'Web Upload modal must hide Internal Broker toggle for AGREEMENT_DRAFT');
  assert.ok(reviewPanel.includes('expectedDocumentVersion'), 'AgreementReviewPanel must send expectedDocumentVersion');
  assert.ok(reviewPanel.includes('expectedDocumentHash'), 'AgreementReviewPanel must send expectedDocumentHash');
  assert.ok(reviewPanel.includes('Approve Agreement') && reviewPanel.includes('Reject Agreement'));

  assert.ok(mobileCard.includes('AWAITING ADMIN REVIEW'), 'Mobile card missing AWAITING ADMIN REVIEW label');
  assert.ok(mobileCard.includes('Approve Agreement') && mobileCard.includes('Reject Agreement'), 'Mobile missing Admin approval controls');
  assert.ok(mobileUpload.includes("cat.value !== 'AGREEMENT_DRAFT' || userRole !== 'investor'"), 'Mobile upload must hide AGREEMENT_DRAFT for investor');
});

runTest('6. Agreement helper text precedence reflects document approval and diligence before consent', () => {
  assert.equal(
    getAgreementConfirmationHelperText({
      sigStatus: 'out_for_signature',
      documentStatus: 'SUBMITTED',
      missingPrerequisites: ['Complete due diligence'],
      hasReviewed: false,
      consentChecked: false,
    }),
    'Awaiting Admin approval of the bound agreement draft before confirmation'
  );
  assert.equal(
    getAgreementConfirmationHelperText({
      sigStatus: 'out_for_signature',
      documentStatus: 'APPROVED',
      missingPrerequisites: ['Complete 2 mandatory items'],
      hasReviewed: true,
      consentChecked: true,
    }),
    'Complete all pending due diligence and prerequisites above to enable confirmation'
  );
  assert.equal(
    getAgreementConfirmationHelperText({
      sigStatus: 'out_for_signature',
      documentStatus: 'APPROVED',
      missingPrerequisites: [],
      hasReviewed: false,
      consentChecked: false,
    }),
    'Preview or download the approved agreement PDF to enable confirmation'
  );
  assert.equal(
    getAgreementConfirmationHelperText({
      sigStatus: 'out_for_signature',
      documentStatus: 'APPROVED',
      missingPrerequisites: [],
      hasReviewed: true,
      consentChecked: false,
    }),
    'Check the acknowledgment box above to record your commercial confirmation'
  );
  assert.equal(
    getAgreementConfirmationHelperText({
      sigStatus: 'out_for_signature',
      documentStatus: 'APPROVED',
      missingPrerequisites: [],
      hasReviewed: true,
      consentChecked: true,
    }),
    'Ready to record your commercial confirmation'
  );
});

runTest('7. Source-Contract: Phase C.4B.6B.4 Web & Mobile non-agreement document review and diligence evidence UI parity', () => {
  const webPage = fs.readFileSync(path.resolve(__dirname, '../app/deal-room/[id]/page.tsx'), 'utf8');
  const docReviewControls = fs.readFileSync(path.resolve(__dirname, '../components/deal-room/DocumentReviewControls.tsx'), 'utf8');
  const mobileDocs = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/app/(deal-room)/[id]/documents.tsx'), 'utf8');
  const mobileReviewModal = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/components/deal-room/DocumentReviewModal.tsx'), 'utf8');

  assert.ok(webPage.includes('DocumentReviewControls'), 'Web Deal Room must render DocumentReviewControls');
  assert.ok(webPage.includes('evidenceInvalidationReason'), 'Web Deal Room must display evidenceInvalidationReason');
  assert.ok(webPage.includes('diligenceSaveError'), 'Web Deal Room must display inline diligenceSaveError');
  assert.ok(docReviewControls.includes('expectedDocumentVersion') && docReviewControls.includes('expectedDocumentHash'));
  assert.ok(docReviewControls.includes('adminReviewedConfirmed') && docReviewControls.includes('rejectionReason'));

  assert.ok(mobileDocs.includes('DocumentReviewModal'), 'Mobile documents screen must use DocumentReviewModal');
  assert.ok(mobileReviewModal.includes('expectedDocumentVersion') && mobileReviewModal.includes('rejectionReason'));
  assert.ok(mobileReviewModal.includes('Uploaded by you'), 'Mobile DocumentReviewModal must guard against broker self-approval');
  assert.ok(webPage.includes('EVIDENCE_REVIEW_REQUIRED') && webPage.includes('Checklist Guidance:'), 'Web Deal Room must distinguish effective review-required status and separate guidance from reviewerNotes');
});

runTest('8. Phase C.4B.6B.4.6: evaluateDocumentEligibilityForPillar enforces category + explicit/shared pillar binding', () => {
  assert.equal(isCategoryAllowedForPillar('dd-trademark', 'IDENTITY_BUSINESS'), true);
  assert.equal(isCategoryAllowedForPillar('dd-trademark', 'FINANCIAL'), false);

  const tmDoc = {
    category: 'DUE_DILIGENCE_EVIDENCE',
    status: 'APPROVED',
    isInternalOnly: false,
    currentVersion: 1,
    relatedDiligenceItem: 'dd-trademark',
    additionalAuthorizedPillars: [],
  };
  assert.equal(evaluateDocumentEligibilityForPillar(tmDoc, 'dd-trademark').eligible, true);
  assert.equal(evaluateDocumentEligibilityForPillar(tmDoc, 'dd-brand-legal').eligible, false);
  assert.match(evaluateDocumentEligibilityForPillar(tmDoc, 'dd-brand-legal').reason || '', /Assigned to "dd-trademark"/);

  const unlinkedDoc = {
    category: 'DUE_DILIGENCE_EVIDENCE',
    status: 'APPROVED',
    isInternalOnly: false,
    currentVersion: 1,
  };
  assert.equal(evaluateDocumentEligibilityForPillar(unlinkedDoc, 'dd-brand-legal').eligible, false);
  assert.match(evaluateDocumentEligibilityForPillar(unlinkedDoc, 'dd-brand-legal').reason || '', /Unassigned generic document/);

  const sharedDoc = {
    ...tmDoc,
    additionalAuthorizedPillars: [{ itemId: 'dd-brand-legal', documentVersion: 1 }],
  };
  assert.equal(evaluateDocumentEligibilityForPillar(sharedDoc, 'dd-brand-legal').eligible, true);

  const staleSharedDoc = {
    ...tmDoc,
    currentVersion: 2,
    additionalAuthorizedPillars: [{ itemId: 'dd-brand-legal', documentVersion: 1 }],
  };
  assert.equal(evaluateDocumentEligibilityForPillar(staleSharedDoc, 'dd-brand-legal').eligible, false);
});

runTest('9. Source-Contract: Phase C.4B.6B.4.6 Web & Mobile pillar sharing, upload guidance, and evidence selection parity', () => {
  const webPage = fs.readFileSync(path.resolve(__dirname, '../app/deal-room/[id]/page.tsx'), 'utf8');
  const docReviewControls = fs.readFileSync(path.resolve(__dirname, '../components/deal-room/DocumentReviewControls.tsx'), 'utf8');
  const mobileModal = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/components/deal-room/UpdateDiligenceModal.tsx'), 'utf8');
  const mobileService = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/services/dealRoomService.ts'), 'utf8');

  assert.ok(docReviewControls.includes('Manage Pillar Sharing'), 'DocumentReviewControls must expose Manage Pillar Sharing');
  assert.ok(docReviewControls.includes('pillar-assignments'), 'DocumentReviewControls must call pillar-assignments API');
  assert.ok(webPage.includes('evaluateDocumentEligibilityForPillar'), 'Web Deal Room must use evaluateDocumentEligibilityForPillar');
  assert.ok(webPage.includes('relatedDiligenceItem'), 'Web upload modal must bind relatedDiligenceItem');
  assert.ok(mobileModal.includes('checkMobileDocEligibility') && mobileModal.includes('evidenceDocumentIds'), 'Mobile UpdateDiligenceModal must support evidence selection & eligibility');
  assert.ok(mobileService.includes('updateDocumentPillarAssignments'), 'Mobile dealRoomService must expose updateDocumentPillarAssignments');
});

runTest('10. Source-Contract: Phase C.4B.6C Web & Mobile OTP verification, decline, and cancel parity', () => {
  const webPage = fs.readFileSync(path.resolve(__dirname, '../app/deal-room/[id]/page.tsx'), 'utf8');
  const mobileCard = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/components/deal-room/AgreementSignCard.tsx'), 'utf8');
  const mobileScreen = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/app/(deal-room)/[id]/agreements.tsx'), 'utf8');
  const mobileService = fs.readFileSync(path.resolve(__dirname, '../../../apps/mobile/src/services/dealRoomService.ts'), 'utf8');

  assert.ok(webPage.includes('/agreement/otp/request') && webPage.includes('otpCode'), 'Web Deal Room must wire OTP request & submission');
  assert.ok(webPage.includes('/agreement/decline') && webPage.includes('/agreement/cancel'), 'Web Deal Room must wire decline & admin cancel');
  assert.ok(webPage.includes('not a certified statutory electronic signature'), 'Web Deal Room must state internal commercial acknowledgment notice');
  assert.ok(mobileCard.includes('Email OTP Verification') && mobileCard.includes('Verify OTP & Confirm Agreement'));
  assert.ok(mobileScreen.includes('handleRequestOtp') && mobileScreen.includes('handleDeclineAgreement') && mobileScreen.includes('handleAdminCancelAgreement'));
  assert.ok(mobileService.includes('requestAgreementOtp') && mobileService.includes('declineAgreement') && mobileService.includes('cancelAgreement'));
});

console.log(`All ${passed} agreement workflow tests passed.`);
