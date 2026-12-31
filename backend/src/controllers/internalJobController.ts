import { Request, Response } from 'express';
import { createHash, timingSafeEqual } from 'crypto';
import { env } from '../config/env';
import { runMeetingReminderSweep } from '../services/meetingReminderService';

function isValidCronSecret(providedRaw: string, configuredRaw: string): boolean {
  const providedDigest = createHash('sha256').update(providedRaw).digest();
  const configuredDigest = createHash('sha256').update(configuredRaw).digest();
  return timingSafeEqual(providedDigest, configuredDigest);
}

export async function triggerMeetingRemindersJob(req: Request, res: Response): Promise<void> {
  const configuredSecret = env.INTERNAL_CRON_SECRET?.trim() || '';
  if (!configuredSecret || configuredSecret.length < 16) {
    res.status(503).json({
      success: false,
      message: 'Internal reminder job is not configured.',
    });
    return;
  }

  // Strictly header-based authorization (never accept secrets in query parameters)
  const headerSecret =
    (typeof req.headers['x-cron-secret'] === 'string' && req.headers['x-cron-secret'].trim()) ||
    (typeof req.headers.authorization === 'string' &&
    req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '');

  if (!headerSecret || !isValidCronSecret(headerSecret, configuredSecret)) {
    res.status(401).json({
      success: false,
      message: 'Unauthorized internal job request.',
    });
    return;
  }

  if (!env.MEETING_REMINDERS_ENABLED) {
    res.status(200).json({
      success: true,
      data: {
        featureEnabled: false,
        skippedReason: 'FEATURE_DISABLED',
      },
    });
    return;
  }

  const dryRun = req.body?.dryRun === true;
  // Never honor externally supplied arbitrary execution clocks
  const summary = await runMeetingReminderSweep({
    now: new Date(),
    dryRun,
  });

  res.status(200).json({
    success: true,
    data: summary,
  });
}
