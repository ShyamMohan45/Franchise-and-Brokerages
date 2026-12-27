import { Router } from 'express';
import {
  createPaymentOrder,
  verifyPayment,
  cancelPaymentTransaction,
  failPaymentTransaction,
  retryPaymentTransaction,
  handleWebhook,
  getSubscriptionPlans,
  getCommissionPayables,
  getCurrentSubscription,
  cancelSubscription,
  activateFreeSubscription,
  applyFeaturedSlot,
  getUserPaymentHistory,
  getUserInvoices,
  getInvoiceById,
  downloadInvoicePdf,
  downloadTransactionReceiptPdf,
  downloadCommissionPaymentReceiptPdf,
  issueAgreementInvoice,
  getAdminRevenueDashboard,
  adminUpdateInvoiceStatus,
  adminRunOverdueCheck,
  adminReconcileStaleOrders,
  getAdminWebhooks,
  processAdminRefund,
  updateRevenueSettings,
} from '../controllers/paymentController';
import { requireAuth } from '../middleware/auth';
import { requireAdmin, requireSuperAdmin } from '../middleware/rbac';

const router = Router();

// ----------------------------------------------------------------------------
// Public / Webhook Endpoints
// ----------------------------------------------------------------------------
router.post('/webhook', handleWebhook);
router.get('/plans', getSubscriptionPlans);

// ----------------------------------------------------------------------------
// Authenticated Member Endpoints
// ----------------------------------------------------------------------------
router.use(requireAuth);

router.post(['/order', '/orders'], createPaymentOrder);
router.post('/verify', verifyPayment);
router.post('/:transactionReference/cancel', cancelPaymentTransaction);
router.post('/:transactionReference/fail', failPaymentTransaction);
router.post('/:transactionReference/retry', retryPaymentTransaction);

router.get('/commission-payables', getCommissionPayables);
router.post('/commissions/agreements/:agreementId/invoices', issueAgreementInvoice);
router.get('/commissions/payments/:paymentId/receipt/pdf', downloadCommissionPaymentReceiptPdf);

router.get(['/subscription/current', '/current'], getCurrentSubscription);
router.post(['/subscription/cancel', '/cancel'], cancelSubscription);
router.post(['/subscription/activate-free', '/activate-free'], activateFreeSubscription);

router.post('/featured/:id/apply-slot', applyFeaturedSlot);

router.get('/history', getUserPaymentHistory);
router.get('/transactions/:txId/receipt/pdf', downloadTransactionReceiptPdf);
router.get('/invoices', getUserInvoices);
router.get('/invoices/:id', getInvoiceById);
router.get('/invoices/:id/pdf', downloadInvoicePdf);

// ----------------------------------------------------------------------------
// Administrative Revenue Desk
// ----------------------------------------------------------------------------
router.get('/admin/dashboard', requireAdmin, getAdminRevenueDashboard);
router.get('/admin/webhooks', requireAdmin, getAdminWebhooks);
router.post('/admin/invoices/check-overdue', requireAdmin, adminRunOverdueCheck);
router.post('/admin/invoices/send-reminders', requireAdmin, adminRunOverdueCheck);
router.post('/admin/reconcile-stale', requireAdmin, adminReconcileStaleOrders);
router.patch('/admin/invoices/:id/status', requireAdmin, adminUpdateInvoiceStatus);
router.post('/admin/refund', requireAdmin, processAdminRefund);
router.patch('/admin/settings', requireSuperAdmin, updateRevenueSettings);

export default router;
