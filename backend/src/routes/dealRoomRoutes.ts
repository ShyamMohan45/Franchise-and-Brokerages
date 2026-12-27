import { Router } from 'express';
import {
  getDealRooms,
  getDealRoomById,
  getDealRoomDocuments,
  uploadDealRoomDocument,
  uploadDealDocumentVersion,
  downloadDealDocument,
  updateDealDocumentStatus,
  updateDocumentPillarAssignments,
  deleteDealDocument,
  getDealRoomDueDiligence,
  updateDealRoomDueDiligenceItem,
  getDealRoomMessages,
  postDealRoomMessage,
  signDealRoomDocument,
  getDealRoomMeetings,
  scheduleDealRoomMeeting,
  updateDealRoomMeeting,
  rescheduleDealRoomMeeting,
  cancelDealRoomMeeting,
  updateDealRoomMeetingStatus,
  acceptDealRoomNda,
  getDealRoomNdaTermsHandler,
  requestAgreementConfirmationOtp,
  declineDealRoomAgreement,
  cancelDealRoomAgreement,
  submitFinalExecutedAgreement,
  reviewFinalExecutedAgreement,
  proposeDealRoomFinancialTerms,
  reviewDealRoomFinancialTerms,
  remediateHistoricalFinancialTerms,
} from '../controllers/dealRoomController';
import { requireAuth } from '../middleware/auth';
import { privateDocumentUpload } from '../middleware/privateUpload';
import { validate } from '../middleware/validate';
import {
  createDealDocumentSchema,
  updateDealDocumentStatusSchema,
  updateDocumentPillarAssignmentsSchema,
  updateDiligenceItemSchema,
  createDealMessageSchema,
  requestAgreementOtpSchema,
  declineAgreementSchema,
  cancelAgreementSchema,
  reviewFinalExecutionSchema,
  proposeFinancialTermsSchema,
  reviewFinancialTermsSchema,
  remediateFinancialTermsSchema,
} from '../validators/dealRoomValidators';

const router = Router();

// Deal Room Workspaces
router.get('/', requireAuth, getDealRooms);
router.get('/:id', requireAuth, getDealRoomById);
router.get('/:id/nda/terms', requireAuth, getDealRoomNdaTermsHandler);
router.post('/:id/nda/accept', requireAuth, acceptDealRoomNda);

// Documents & Private Storage
router.get('/:id/documents', requireAuth, getDealRoomDocuments);
router.post(
  '/:id/documents',
  requireAuth,
  privateDocumentUpload.single('file'),
  validate(createDealDocumentSchema),
  uploadDealRoomDocument
);
router.post(
  '/:id/documents/:docId/versions',
  requireAuth,
  privateDocumentUpload.single('file'),
  uploadDealDocumentVersion
);
router.get('/:id/documents/:docId/download', requireAuth, downloadDealDocument);
router.patch(
  '/:id/documents/:docId/status',
  requireAuth,
  validate(updateDealDocumentStatusSchema),
  updateDealDocumentStatus
);
router.patch(
  '/:id/documents/:docId/pillar-assignments',
  requireAuth,
  validate(updateDocumentPillarAssignmentsSchema),
  updateDocumentPillarAssignments
);
router.delete('/:id/documents/:docId', requireAuth, deleteDealDocument);

// Due Diligence Checklist
router.get('/:id/due-diligence', requireAuth, getDealRoomDueDiligence);
router.patch(
  '/:id/due-diligence/:itemId',
  requireAuth,
  validate(updateDiligenceItemSchema),
  updateDealRoomDueDiligenceItem
);

// Deal Room Communications (Public & Internal Broker Notes)
router.get('/:id/messages', requireAuth, getDealRoomMessages);
router.post(
  '/:id/messages',
  requireAuth,
  validate(createDealMessageSchema),
  postDealRoomMessage
);

// Deal Room Negotiations & Meetings
router.get('/:id/meetings', requireAuth, getDealRoomMeetings);
router.post('/:id/meetings', requireAuth, scheduleDealRoomMeeting);
router.patch('/:id/meetings/:meetingId', requireAuth, updateDealRoomMeeting);
router.post('/:id/meetings/:meetingId/reschedule', requireAuth, rescheduleDealRoomMeeting);
router.post('/:id/meetings/:meetingId/cancel', requireAuth, cancelDealRoomMeeting);
router.patch('/:id/meetings/:meetingId/status', requireAuth, updateDealRoomMeetingStatus);

// E-Sign Agreement Execution & OTP Verification
router.post(
  '/:id/agreement/otp/request',
  requireAuth,
  validate(requestAgreementOtpSchema),
  requestAgreementConfirmationOtp
);
router.post(
  '/:id/agreement/decline',
  requireAuth,
  validate(declineAgreementSchema),
  declineDealRoomAgreement
);
router.post(
  '/:id/agreement/cancel',
  requireAuth,
  validate(cancelAgreementSchema),
  cancelDealRoomAgreement
);
router.post('/:id/sign', requireAuth, signDealRoomDocument);

// Final Legal Execution (disabled by default via FINAL_EXECUTION_ENABLED)
router.post(
  '/:id/final-execution/submit',
  requireAuth,
  privateDocumentUpload.single('file'),
  submitFinalExecutedAgreement
);
router.patch(
  '/:id/final-execution/review',
  requireAuth,
  validate(reviewFinalExecutionSchema),
  reviewFinalExecutedAgreement
);

// Negotiated Financial Terms & Historical Remediation
router.post(
  '/:id/financial-terms/propose',
  requireAuth,
  validate(proposeFinancialTermsSchema),
  proposeDealRoomFinancialTerms
);
router.patch(
  '/:id/financial-terms/review',
  requireAuth,
  validate(reviewFinancialTermsSchema),
  reviewDealRoomFinancialTerms
);
router.post(
  '/:id/financial-terms/remediate',
  requireAuth,
  validate(remediateFinancialTermsSchema),
  remediateHistoricalFinancialTerms
);

export default router;
