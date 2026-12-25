import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AGREEMENT_MAX_PDF_MB,
  AGREEMENT_MISSING_DOCUMENT_COPY,
  canAdminReviewAgreement,
  canConfirmAgreement,
  canUploadAgreementDraftCategory,
  formatAgreementRoleLabel,
  formatIstTimestamp,
  getAgreementStatusPresentation,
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

console.log(`All ${passed} agreement workflow tests passed.`);
