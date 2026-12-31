import { Router } from 'express';
import {
  getCommissionConfig,
  getCommissionAgreements,
  getCommissionAgreementById,
  createCommissionAgreement,
  updateCommissionAgreementStatus,
  recordCommissionPayment,
  verifyCommissionPayment,
  refundCommissionPayment,
  getCommissionStatement,
} from '../controllers/commissionController';
import {
  getCompensationPolicies,
  upsertCompensationPolicy,
  toggleCompensationPolicy,
  getBrokerEarningsSummary,
  getBrokerEarningsLedger,
  exportBrokerEarningsCsv,
  listPayoutRequests,
  requestBrokerPayout,
  cancelBrokerPayout,
  approveBrokerPayout,
  rejectBrokerPayout,
  settleBrokerPayout,
  downloadPayoutReceiptPdf,
  exportPayoutsCsv,
} from '../controllers/brokerCompensationController';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import {
  createCommissionAgreementSchema,
  updateCommissionAgreementStatusSchema,
  recordCommissionPaymentSchema,
  verifyCommissionPaymentSchema,
  refundCommissionPaymentSchema,
} from '../validators/commissionValidators';

const router = Router();

router.use(requireAuth);

router.get('/config', getCommissionConfig);
router.get('/agreements', getCommissionAgreements);
router.get('/agreements/:id', getCommissionAgreementById);
router.post('/agreements', validate(createCommissionAgreementSchema), createCommissionAgreement);
router.patch(
  '/agreements/:id/status',
  validate(updateCommissionAgreementStatusSchema),
  updateCommissionAgreementStatus
);

router.post('/payments', validate(recordCommissionPaymentSchema), recordCommissionPayment);
router.patch(
  '/payments/:paymentId/verify',
  validate(verifyCommissionPaymentSchema),
  verifyCommissionPayment
);
router.post(
  '/payments/:paymentId/refund',
  validate(refundCommissionPaymentSchema),
  refundCommissionPayment
);
router.get('/agreements/:id/statement', getCommissionStatement);

// Phase D.7.7 — Broker Compensation Policy, Earnings Ledger & Payout Workflow
router.get('/compensation/policies', getCompensationPolicies);
router.post('/compensation/policies', upsertCompensationPolicy);
router.patch('/compensation/policies/:policyId/toggle', toggleCompensationPolicy);

router.get('/broker/earnings/summary', getBrokerEarningsSummary);
router.get('/broker/earnings/ledger', getBrokerEarningsLedger);
router.get('/broker/earnings/statement/csv', exportBrokerEarningsCsv);

router.get('/payouts', listPayoutRequests);
router.get('/payouts/export/csv', exportPayoutsCsv);
router.post('/payouts/request', requestBrokerPayout);
router.post('/payouts/:id/cancel', cancelBrokerPayout);
router.post('/payouts/:id/approve', approveBrokerPayout);
router.post('/payouts/:id/reject', rejectBrokerPayout);
router.post('/payouts/:id/settle', settleBrokerPayout);
router.get('/payouts/:id/receipt/pdf', downloadPayoutReceiptPdf);

export default router;
