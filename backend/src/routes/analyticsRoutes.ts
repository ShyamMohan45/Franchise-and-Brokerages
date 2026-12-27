import { Router } from 'express';
import {
  getBusinessAnalytics,
  exportDealsCsv,
  exportCommissionsCsv,
  exportRevenueCsv,
} from '../controllers/analyticsController';
import { requireAuth } from '../middleware/auth';

const router = Router();

router.use(requireAuth);

router.get('/dashboard', getBusinessAnalytics);
router.get('/reports/deals/csv', exportDealsCsv);
router.get('/reports/commissions/csv', exportCommissionsCsv);
router.get('/deals/csv', exportDealsCsv);
router.get('/commissions/csv', exportCommissionsCsv);
router.get('/reports/revenue/csv', exportRevenueCsv);
router.get('/revenue/csv', exportRevenueCsv);

export default router;
