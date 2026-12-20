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

export default router;
