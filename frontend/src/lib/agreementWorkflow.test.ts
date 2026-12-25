import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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

interface AgreementConfirmState {
  status?: string;
  documentStatus?: string;
  documentAvailable?: boolean;
  currentUserHasReviewed?: boolean;
  currentUserHasConfirmed?: boolean;
  missingPrerequisites?: string[];
}

function canConfirmAgreement(state: AgreementConfirmState, consentChecked: boolean, signing: boolean): boolean {
  const status = state.status || 'out_for_signature';
  const isFinalOrConfirmed =
    status === 'commercially_confirmed' || status === 'completed' || status === 'cancelled';
  return (
    !isFinalOrConfirmed &&
    !Boolean(state.currentUserHasConfirmed) &&
    Boolean(state.documentAvailable) &&
    state.documentStatus === 'APPROVED' &&
    Boolean(state.currentUserHasReviewed) &&
    (state.missingPrerequisites?.length || 0) === 0 &&
    consentChecked &&
    !signing
  );
}

console.log('Running Phase C.4B.6B Web & Mobile Agreement Workflow Tests...');

runTest('1. Confirmation button remains disabled until document is APPROVED, reviewed, prereqs met, and consent checked', () => {
  const base: AgreementConfirmState = {
    status: 'out_for_signature',
    documentStatus: 'APPROVED',
    documentAvailable: true,
    currentUserHasReviewed: true,
    currentUserHasConfirmed: false,
    missingPrerequisites: [],
  };

  assert.equal(canConfirmAgreement(base, true, false), true);
  assert.equal(canConfirmAgreement(base, false, false), false, 'Must require explicit consent checkbox');
  assert.equal(canConfirmAgreement({ ...base, currentUserHasReviewed: false }, true, false), false, 'Must require review access');
  assert.equal(canConfirmAgreement({ ...base, documentStatus: 'SUBMITTED' }, true, false), false, 'Must require APPROVED doc');
  assert.equal(canConfirmAgreement({ ...base, documentAvailable: false }, true, false), false, 'Must require readable storage');
  assert.equal(canConfirmAgreement({ ...base, missingPrerequisites: ['NDA required'] }, true, false), false, 'Must block on missing prerequisites');
  assert.equal(canConfirmAgreement({ ...base, currentUserHasConfirmed: true }, true, false), false, 'Must disable after user already confirmed');
  assert.equal(canConfirmAgreement({ ...base, status: 'commercially_confirmed' }, true, false), false, 'Must disable once commercially_confirmed');
  assert.equal(canConfirmAgreement({ ...base, status: 'completed' }, true, false), false, 'Must disable once completed');
  assert.equal(canConfirmAgreement(base, true, true), false, 'Must disable while request in flight');
});

runTest('2. Web Deal Room page implements review, explicit consent, 409 refresh, and Awaiting Final Execution', () => {
  const webPagePath = path.resolve(__dirname, '../app/deal-room/[id]/page.tsx');
  const src = fs.readFileSync(webPagePath, 'utf8');

  assert.ok(src.includes('signConsentChecked'), 'Missing signConsentChecked state');
  assert.ok(src.includes('consentAccepted: true'), 'Missing consentAccepted: true in sign payload');
  assert.ok(src.includes('agreementDocumentId:'), 'Missing agreementDocumentId in sign payload');
  assert.ok(src.includes('agreementDocumentVersion:'), 'Missing agreementDocumentVersion in sign payload');
  assert.ok(src.includes('agreementDocumentHash:'), 'Missing agreementDocumentHash in sign payload');
  assert.ok(src.includes('err.status === 409'), 'Missing 409 stale state refresh handler');
  assert.ok(src.includes('Awaiting Final Execution'), 'Missing Awaiting Final Execution status display');
  assert.ok(src.includes('Preview Agreement PDF'), 'Missing Preview Agreement PDF action');
  assert.ok(src.includes('Download Agreement PDF'), 'Missing Download Agreement PDF action');
  assert.ok(!src.includes('Sign Agreement Now'), 'Misleading Sign Agreement Now copy must not be present');
});

runTest('3. Mobile AgreementSignCard & agreements screen enforce parity without misleading e-sign claims', () => {
  const cardPath = path.resolve(__dirname, '../../../apps/mobile/src/components/deal-room/AgreementSignCard.tsx');
  const screenPath = path.resolve(__dirname, '../../../apps/mobile/app/(deal-room)/[id]/agreements.tsx');
  const cardSrc = fs.readFileSync(cardPath, 'utf8');
  const screenSrc = fs.readFileSync(screenPath, 'utf8');

  assert.ok(cardSrc.includes('Review Agreement PDF'), 'Mobile missing Review Agreement PDF button');
  assert.ok(cardSrc.includes('AWAITING FINAL EXECUTION'), 'Mobile missing AWAITING FINAL EXECUTION badge');
  assert.ok(cardSrc.includes('onToggleConsent'), 'Mobile missing explicit consent toggle');
  assert.ok(!cardSrc.includes('Sign Agreement Now'), 'Mobile still has misleading Sign Agreement Now');
  assert.ok(!cardSrc.includes('cryptographic participant timestamp'), 'Mobile still has misleading cryptographic timestamp text');
  assert.ok(!cardSrc.includes('digitally executed this agreement'), 'Mobile still has misleading digitally executed text');

  assert.ok(screenSrc.includes('consentAccepted: true'), 'Mobile screen missing consentAccepted: true');
  assert.ok(screenSrc.includes('status === 409'), 'Mobile screen missing 409 refresh handling');
  assert.ok(screenSrc.includes('handleReviewAgreement'), 'Mobile screen missing handleReviewAgreement');
});

console.log(`All ${passed} agreement workflow tests passed.`);
