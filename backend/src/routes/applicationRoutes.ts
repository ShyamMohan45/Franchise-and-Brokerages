import { Router } from 'express';
import {
  submitApplication,
  getMyApplications,
  getBusinessApplications,
  getBrokerApplications,
  getApplicationById,
  updateApplicationStatus,
  assignEnquiryBroker,
  shortlistApplication,
  rejectApplication,
  acceptApplicationAndRequestIntro,
  scheduleApplicationMeeting,
} from '../controllers/applicationController';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { validate } from '../middleware/validate';
import {
  createApplicationSchema,
  updateApplicationStatusSchema,
  shortlistApplicationSchema,
  rejectApplicationSchema,
  acceptAndIntroduceSchema,
  assignApplicationBrokerSchema,
  scheduleApplicationMeetingSchema,
} from '../validators/applicationValidators';

const router = Router();

router.post('/', requireAuth, requireRole('investor'), validate(createApplicationSchema), submitApplication);
router.get('/my', requireAuth, requireRole('investor'), getMyApplications);
router.get('/business', requireAuth, requireRole('business_owner', 'brand_owner'), getBusinessApplications);
router.get('/broker', requireAuth, requireRole('broker', 'admin', 'super_admin'), getBrokerApplications);
router.get('/admin/all', requireAuth, requireRole('admin', 'super_admin', 'broker'), getBrokerApplications);
router.get('/:id', requireAuth, getApplicationById);
router.patch('/:id/status', requireAuth, validate(updateApplicationStatusSchema), updateApplicationStatus);
router.post('/:id/assign', requireAuth, requireRole('admin', 'super_admin'), validate(assignApplicationBrokerSchema), assignEnquiryBroker);
router.post('/:id/shortlist', requireAuth, validate(shortlistApplicationSchema), shortlistApplication);
router.post('/:id/reject', requireAuth, validate(rejectApplicationSchema), rejectApplication);
router.post('/:id/accept-and-introduce', requireAuth, requireRole('business_owner', 'brand_owner'), validate(acceptAndIntroduceSchema), acceptApplicationAndRequestIntro);
router.post('/:id/schedule-meeting', requireAuth, validate(scheduleApplicationMeetingSchema), scheduleApplicationMeeting);

export default router;
