import { Router } from 'express';
import {
  getMyNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  getNotificationPreferences,
  updateNotificationPreferences,
  getReminders,
  createInAppNotification,
  registerPushToken,
  unregisterPushToken,
} from '../controllers/notificationController';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';

const router = Router();

router.use(requireAuth);

router.get('/preferences', getNotificationPreferences);
router.put('/preferences', updateNotificationPreferences);
router.post('/push-token', registerPushToken);
router.delete('/push-token', unregisterPushToken);
router.get('/reminders', getReminders);
router.get('/', getMyNotifications);
router.post('/', requireRole('admin', 'super_admin'), createInAppNotification);
router.patch('/:id/read', markNotificationAsRead);
router.post('/read-all', markAllNotificationsAsRead);

export default router;
