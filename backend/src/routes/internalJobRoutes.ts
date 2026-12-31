import { Router } from 'express';
import { triggerMeetingRemindersJob } from '../controllers/internalJobController';

const router = Router();

router.post('/jobs/meeting-reminders', triggerMeetingRemindersJob);

export default router;
