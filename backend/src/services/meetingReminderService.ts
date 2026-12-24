import { randomUUID } from 'crypto';
import { Meeting, ReminderChannel, ReminderFailureClass, ReminderType } from '../models/Meeting';
import { DealRoom } from '../models/DealRoom';
import { User } from '../models/User';
import { EmailService } from './emailService';
import { NotificationService } from './notificationService';
import { resolveAuthorizedMeetingRecipients } from './meetingNotificationService';
import { env } from '../config/env';
import { Logger } from '../utils/logger';

export const ONE_HOUR_MS = 60 * 60 * 1000;
export const FORTY_MINUTES_MS = 40 * 60 * 1000;
export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
export const TWENTY_THREE_HALF_HOURS_MS = (23 * 60 + 30) * 60 * 1000;
export const IMMEDIATE_SUPPRESSION_MS = 15 * 60 * 1000;
export const LEASE_DURATION_MS = 5 * 60 * 1000;
export const MAX_REMINDER_ATTEMPTS = 3;

export interface ReminderSweepOptions {
  now?: Date;
  dryRun?: boolean;
  batchSize?: number;
  concurrency?: number;
  ignoreFeatureFlag?: boolean;
  sendReminderEmailFn?: typeof EmailService.sendMeetingReminderEmailDetailed;
}

export interface ReminderSweepSummary {
  featureEnabled: boolean;
  dryRun: boolean;
  executedAt: string;
  scannedMeetings: number;
  eligible24hMeetings: number;
  eligible1hMeetings: number;
  emailSent: number;
  emailWouldSend: number;
  emailFailed: number;
  emailExhausted: number;
  emailSkipped: number;
  inAppSent: number;
  inAppWouldSend: number;
  inAppFailed: number;
  inAppSkipped: number;
  skippedReason?: string;
}

export function getScheduleRevision(meeting: any): number {
  if (typeof meeting?.scheduleRevision === 'number' && meeting.scheduleRevision >= 1) {
    return meeting.scheduleRevision;
  }
  const histLen = Array.isArray(meeting?.rescheduleHistory) ? meeting.rescheduleHistory.length : 0;
  return histLen + 1;
}

export function getScheduleAnchorDate(meeting: any): Date {
  if (meeting?.scheduleUpdatedAt) {
    const d = new Date(meeting.scheduleUpdatedAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (Array.isArray(meeting?.rescheduleHistory) && meeting.rescheduleHistory.length > 0) {
    const latest = meeting.rescheduleHistory[meeting.rescheduleHistory.length - 1];
    if (latest?.changedAt) {
      const d = new Date(latest.changedAt);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  if (meeting?.createdAt) {
    const d = new Date(meeting.createdAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(0);
}

export function determineEligibleReminderType(
  meeting: any,
  now: Date
): ReminderType | null {
  const status = String(meeting?.status || '');
  if (status !== 'scheduled' && status !== 'rescheduled') {
    return null;
  }

  const startMs = new Date(meeting.scheduledStartTime).getTime();
  const nowMs = now.getTime();
  if (Number.isNaN(startMs) || startMs <= nowMs) {
    return null;
  }

  const msUntilStart = startMs - nowMs;
  if (msUntilStart > TWENTY_FOUR_HOURS_MS) {
    return null;
  }

  const anchorMs = getScheduleAnchorDate(meeting).getTime();
  const leadTimeAtSchedule = startMs - anchorMs;
  const msSinceSchedule = nowMs - anchorMs;

  // Suppress immediate reminder right after invite/reschedule notification
  if (msSinceSchedule >= 0 && msSinceSchedule < IMMEDIATE_SUPPRESSION_MS) {
    return null;
  }

  // 1-hour window: [40m, 60m] before start — only if scheduled > 1h before start
  if (msUntilStart >= FORTY_MINUTES_MS && msUntilStart <= ONE_HOUR_MS) {
    return leadTimeAtSchedule > ONE_HOUR_MS ? '1h' : null;
  }

  // 24-hour window: [23h 30m, 24h] before start — only if scheduled > 24h before start
  if (msUntilStart >= TWENTY_THREE_HALF_HOURS_MS && msUntilStart <= TWENTY_FOUR_HOURS_MS) {
    return leadTimeAtSchedule > TWENTY_FOUR_HOURS_MS ? '24h' : null;
  }

  return null;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, concurrency);
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export async function claimReminderChannel(params: {
  meetingId: string;
  expectedStart: Date;
  scheduleRevision: number;
  reminderType: ReminderType;
  recipientId: string;
  channel: ReminderChannel;
  now: Date;
}): Promise<{ claimed: boolean; leaseToken?: string; attempts?: number }> {
  const {
    meetingId,
    expectedStart,
    scheduleRevision,
    reminderType,
    recipientId,
    channel,
    now,
  } = params;

  const claimKey = `${reminderType}_sr${scheduleRevision}_${expectedStart.getTime()}_${channel}_${recipientId}`;
  const leaseToken = randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + LEASE_DURATION_MS);

  // 1. Try reclaiming a retryable failed entry or an expired lease
  const reclaimed = await Meeting.findOneAndUpdate(
    {
      _id: meetingId,
      status: { $in: ['scheduled', 'rescheduled'] },
      scheduledStartTime: expectedStart,
      reminderDeliveries: {
        $elemMatch: {
          claimKey,
          $or: [
            {
              status: 'failed',
              attempts: { $lt: MAX_REMINDER_ATTEMPTS },
              $or: [{ nextRetryAt: { $exists: false } }, { nextRetryAt: { $lte: now } }],
            },
            {
              status: 'claimed',
              leaseExpiresAt: { $lte: now },
            },
          ],
        },
      },
    },
    {
      $set: {
        'reminderDeliveries.$.status': 'claimed',
        'reminderDeliveries.$.leaseToken': leaseToken,
        'reminderDeliveries.$.leaseExpiresAt': leaseExpiresAt,
        'reminderDeliveries.$.lastAttemptAt': now,
      },
      $inc: {
        'reminderDeliveries.$.attempts': 1,
      },
    },
    { new: true }
  )
    .select('+reminderDeliveries')
    .lean();

  if (reclaimed) {
    const entry = (reclaimed as any).reminderDeliveries?.find((d: any) => d.claimKey === claimKey);
    return { claimed: true, leaseToken, attempts: entry?.attempts || 1 };
  }

  // 2. Otherwise insert a fresh claim if no entry exists for this claimKey yet
  // Never use $slice on current-schedule records so >60 recipients/channels remain intact.
  const inserted = await Meeting.findOneAndUpdate(
    {
      _id: meetingId,
      status: { $in: ['scheduled', 'rescheduled'] },
      scheduledStartTime: expectedStart,
      reminderDeliveries: { $not: { $elemMatch: { claimKey } } },
    },
    {
      $push: {
        reminderDeliveries: {
          reminderType,
          scheduleRevision,
          scheduledStartTime: expectedStart,
          recipient: recipientId,
          channel,
          claimKey,
          status: 'claimed',
          leaseToken,
          leaseExpiresAt,
          attempts: 1,
          lastAttemptAt: now,
        },
      },
    },
    { new: true }
  )
    .select('+reminderDeliveries')
    .lean();

  if (inserted) {
    // Safely prune only obsolete schedule revisions (never current schedule records)
    if (scheduleRevision > 1) {
      await Meeting.updateOne(
        { _id: meetingId },
        {
          $pull: {
            reminderDeliveries: {
              scheduleRevision: { $lt: scheduleRevision },
            },
          },
        }
      );
    }
    return { claimed: true, leaseToken, attempts: 1 };
  }

  return { claimed: false };
}

export async function releaseUnstartedClaim(params: {
  meetingId: string;
  claimKey: string;
  leaseToken: string;
}): Promise<void> {
  await Meeting.updateOne(
    { _id: params.meetingId },
    {
      $pull: {
        reminderDeliveries: {
          claimKey: params.claimKey,
          leaseToken: params.leaseToken,
          status: 'claimed',
        },
      },
    }
  );
}

export async function finalizeReminderClaim(params: {
  meetingId: string;
  claimKey: string;
  leaseToken: string;
  success: boolean;
  attempts: number;
  now: Date;
  failureClass?: ReminderFailureClass;
  errorMessage?: string;
}): Promise<boolean> {
  const {
    meetingId,
    claimKey,
    leaseToken,
    success,
    attempts,
    now,
    failureClass,
    errorMessage,
  } = params;

  if (success) {
    const res = await Meeting.updateOne(
      {
        _id: meetingId,
        reminderDeliveries: { $elemMatch: { claimKey, leaseToken } },
      },
      {
        $set: {
          'reminderDeliveries.$.status': 'sent',
          'reminderDeliveries.$.sentAt': now,
          'reminderDeliveries.$.lastAttemptAt': now,
        },
        $unset: {
          'reminderDeliveries.$.lastError': '',
          'reminderDeliveries.$.failureClass': '',
          'reminderDeliveries.$.nextRetryAt': '',
        },
      }
    );
    return res.modifiedCount > 0;
  }

  const exhausted = failureClass === 'permanent' || attempts >= MAX_REMINDER_ATTEMPTS;
  const backoffMs = Math.pow(2, Math.max(0, attempts - 1)) * 5 * 60 * 1000;
  const nextRetryAt = exhausted ? undefined : new Date(now.getTime() + backoffMs);

  const $set: Record<string, any> = {
    'reminderDeliveries.$.status': exhausted ? 'exhausted' : 'failed',
    'reminderDeliveries.$.lastAttemptAt': now,
    'reminderDeliveries.$.failureClass': failureClass || 'transient',
    'reminderDeliveries.$.lastError': (errorMessage || 'Delivery failed').slice(0, 300),
  };
  if (nextRetryAt) {
    $set['reminderDeliveries.$.nextRetryAt'] = nextRetryAt;
  }

  const res = await Meeting.updateOne(
    {
      _id: meetingId,
      reminderDeliveries: { $elemMatch: { claimKey, leaseToken } },
    },
    { $set }
  );
  return res.modifiedCount > 0;
}

export async function revalidateDeliveryBeforeDispatch(params: {
  meetingId: string;
  expectedStartMs: number;
  scheduleRevision: number;
  reminderType: ReminderType;
  recipientId: string;
  channel: ReminderChannel;
  now: Date;
}): Promise<boolean> {
  const freshMeeting = await Meeting.findById(params.meetingId)
    .select(
      'status scheduledStartTime scheduleRevision scheduleUpdatedAt rescheduleHistory participants dealRoom relatedDeal createdAt'
    )
    .lean();

  if (!freshMeeting) return false;
  if (new Date(freshMeeting.scheduledStartTime).getTime() !== params.expectedStartMs) {
    return false;
  }
  if (getScheduleRevision(freshMeeting) !== params.scheduleRevision) {
    return false;
  }
  if (determineEligibleReminderType(freshMeeting, params.now) !== params.reminderType) {
    return false;
  }

  const { recipients } = await resolveAuthorizedMeetingRecipients({
    meeting: freshMeeting,
    respectReminderPreferences: true,
  });
  const target = recipients.find((r) => r._id.toString() === params.recipientId);
  if (!target) return false;
  return params.channel === 'email' ? Boolean(target.allowEmail && target.email) : Boolean(target.allowInApp);
}

export async function runMeetingReminderSweep(
  options: ReminderSweepOptions = {}
): Promise<ReminderSweepSummary> {
  const now = options.now ? new Date(options.now) : new Date();
  const dryRun = Boolean(options.dryRun);
  const batchSize = Math.min(Math.max(options.batchSize ?? 50, 1), 200);
  const concurrency = Math.min(Math.max(options.concurrency ?? 5, 1), 10);
  const sendReminderEmailFn =
    options.sendReminderEmailFn || EmailService.sendMeetingReminderEmailDetailed.bind(EmailService);

  const summary: ReminderSweepSummary = {
    featureEnabled: env.MEETING_REMINDERS_ENABLED,
    dryRun,
    executedAt: now.toISOString(),
    scannedMeetings: 0,
    eligible24hMeetings: 0,
    eligible1hMeetings: 0,
    emailSent: 0,
    emailWouldSend: 0,
    emailFailed: 0,
    emailExhausted: 0,
    emailSkipped: 0,
    inAppSent: 0,
    inAppWouldSend: 0,
    inAppFailed: 0,
    inAppSkipped: 0,
  };

  if (!env.MEETING_REMINDERS_ENABLED && !options.ignoreFeatureFlag) {
    summary.skippedReason = 'FEATURE_DISABLED';
    return summary;
  }

  const windowEnd = new Date(now.getTime() + TWENTY_FOUR_HOURS_MS);
  const candidateSelect = dryRun
    ? '_id title meetingType organizer participants dealRoom relatedDeal scheduledStartTime scheduledEndTime status meetingVersion scheduleRevision scheduleUpdatedAt rescheduleHistory meetingUrl agenda createdAt +reminderDeliveries'
    : '_id title meetingType organizer participants dealRoom relatedDeal scheduledStartTime scheduledEndTime status meetingVersion scheduleRevision scheduleUpdatedAt rescheduleHistory meetingUrl agenda createdAt';

  const candidates = await Meeting.find({
    status: { $in: ['scheduled', 'rescheduled'] },
    scheduledStartTime: { $gt: now, $lte: windowEnd },
  })
    .select(candidateSelect)
    .sort({ scheduledStartTime: 1 })
    .limit(batchSize)
    .lean();

  summary.scannedMeetings = candidates.length;
  const clientBase = String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '');

  await runWithConcurrency(candidates, concurrency, async (meeting: any) => {
    const reminderType = determineEligibleReminderType(meeting, now);
    if (!reminderType) return;

    if (reminderType === '24h') summary.eligible24hMeetings++;
    else summary.eligible1hMeetings++;

    const scheduleRevision = getScheduleRevision(meeting);
    const expectedStart = new Date(meeting.scheduledStartTime);
    const startMs = expectedStart.getTime();
    const meetingId = meeting._id.toString();

    const [organizerDoc, roomDoc, resolved] = await Promise.all([
      User.findById(meeting.organizer).select('fullName').lean(),
      meeting.dealRoom ? DealRoom.findById(meeting.dealRoom).select('roomName').lean() : Promise.resolve(null),
      resolveAuthorizedMeetingRecipients({
        meeting,
        respectReminderPreferences: true,
      }),
    ]);

    const organizerName = (organizerDoc as any)?.fullName || 'FranchiseBridge Advisory';
    const brandOrRoomName = (roomDoc as any)?.roomName || 'FranchiseBridge Deal Room';
    const dealRoomId = meeting.dealRoom ? meeting.dealRoom.toString() : undefined;
    const dealRoomUrl = dealRoomId ? `${clientBase}/deal-room/${dealRoomId}` : `${clientBase}/dashboard`;

    for (const recipient of resolved.recipients) {
      const recipientId = recipient._id.toString();

      if (dryRun) {
        const deliveries: any[] = Array.isArray(meeting.reminderDeliveries)
          ? meeting.reminderDeliveries
          : [];
        const isAlreadyHandled = (ch: ReminderChannel): boolean => {
          const ck = `${reminderType}_sr${scheduleRevision}_${startMs}_${ch}_${recipientId}`;
          const existing = deliveries.find((d) => d.claimKey === ck);
          if (!existing) return false;
          if (existing.status === 'sent' || existing.status === 'exhausted') return true;
          if (existing.status === 'claimed' && existing.leaseExpiresAt && new Date(existing.leaseExpiresAt) > now) {
            return true;
          }
          if (existing.status === 'failed' && existing.nextRetryAt && new Date(existing.nextRetryAt) > now) {
            return true;
          }
          return false;
        };

        if (recipient.allowEmail && recipient.email && !isAlreadyHandled('email')) {
          summary.emailWouldSend++;
        } else {
          summary.emailSkipped++;
        }
        if (recipient.allowInApp && !isAlreadyHandled('in_app')) {
          summary.inAppWouldSend++;
        } else {
          summary.inAppSkipped++;
        }
        continue;
      }

      // Revalidate meeting hasn't been cancelled/rescheduled mid-sweep
      const freshMeeting = await Meeting.findById(meetingId)
        .select('status scheduledStartTime scheduleRevision rescheduleHistory')
        .lean();
      if (
        !freshMeeting ||
        (freshMeeting.status !== 'scheduled' && freshMeeting.status !== 'rescheduled') ||
        new Date(freshMeeting.scheduledStartTime).getTime() !== startMs ||
        getScheduleRevision(freshMeeting) !== scheduleRevision
      ) {
        summary.emailSkipped++;
        summary.inAppSkipped++;
        continue;
      }

      // Channel 1: In-app Notification
      if (!recipient.allowInApp) {
        summary.inAppSkipped++;
      } else {
        const inAppClaimKey = `${reminderType}_sr${scheduleRevision}_${startMs}_in_app_${recipientId}`;
        const inAppClaim = await claimReminderChannel({
          meetingId,
          expectedStart,
          scheduleRevision,
          reminderType,
          recipientId,
          channel: 'in_app',
          now,
        });

        if (!inAppClaim.claimed || !inAppClaim.leaseToken) {
          summary.inAppSkipped++;
        } else {
          const stillValidInApp = await revalidateDeliveryBeforeDispatch({
            meetingId,
            expectedStartMs: startMs,
            scheduleRevision,
            reminderType,
            recipientId,
            channel: 'in_app',
            now,
          });
          if (!stillValidInApp) {
            await releaseUnstartedClaim({
              meetingId,
              claimKey: inAppClaimKey,
              leaseToken: inAppClaim.leaseToken,
            });
            summary.inAppSkipped++;
          } else {
            try {
              const startIst = new Date(meeting.scheduledStartTime).toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
              });
              await NotificationService.createDeduplicatedNotification({
                dedupKey: `reminder_${reminderType}_sr${scheduleRevision}_${startMs}_${meetingId}_${recipientId}`,
                recipient: recipientId,
                type: 'upcoming_meeting',
                title:
                  reminderType === '1h'
                    ? `Starting in 1 Hour: ${meeting.title}`
                    : `Meeting Tomorrow: ${meeting.title}`,
                message: `"${meeting.title}" (${brandOrRoomName}) is scheduled for ${startIst} IST.`,
                actionUrl: dealRoomId ? `/deal-room/${dealRoomId}` : '/dashboard/meetings',
                priority: reminderType === '1h' ? 'high' : 'normal',
                metadata: {
                  meetingId,
                  reminderType,
                  scheduleRevision,
                  ...(dealRoomId ? { dealRoomId } : {}),
                },
              });
              await finalizeReminderClaim({
                meetingId,
                claimKey: inAppClaimKey,
                leaseToken: inAppClaim.leaseToken,
                success: true,
                attempts: inAppClaim.attempts || 1,
                now,
              });
              summary.inAppSent++;
            } catch (err: any) {
              await finalizeReminderClaim({
                meetingId,
                claimKey: inAppClaimKey,
                leaseToken: inAppClaim.leaseToken,
                success: false,
                attempts: inAppClaim.attempts || 1,
                now,
                failureClass: 'transient',
                errorMessage: err?.message,
              });
              summary.inAppFailed++;
            }
          }
        }
      }

      // Channel 2: Email Reminder
      if (!recipient.allowEmail || !recipient.email) {
        summary.emailSkipped++;
      } else {
        const emailClaimKey = `${reminderType}_sr${scheduleRevision}_${startMs}_email_${recipientId}`;
        const emailClaim = await claimReminderChannel({
          meetingId,
          expectedStart,
          scheduleRevision,
          reminderType,
          recipientId,
          channel: 'email',
          now,
        });

        if (!emailClaim.claimed || !emailClaim.leaseToken) {
          summary.emailSkipped++;
        } else {
          const stillValidEmail = await revalidateDeliveryBeforeDispatch({
            meetingId,
            expectedStartMs: startMs,
            scheduleRevision,
            reminderType,
            recipientId,
            channel: 'email',
            now,
          });
          if (!stillValidEmail) {
            await releaseUnstartedClaim({
              meetingId,
              claimKey: emailClaimKey,
              leaseToken: emailClaim.leaseToken,
            });
            summary.emailSkipped++;
          } else {
            const idempotencyKey = `reminder-${meetingId}-${reminderType}-sr${scheduleRevision}-${startMs}-${recipientId}`;
            const emailRes = await sendReminderEmailFn({
              to: recipient.email,
              recipientName: recipient.fullName || 'Partner',
              organizerName,
              brandOrRoomName,
              title: meeting.title,
              meetingType: meeting.meetingType,
              scheduledStartTime: meeting.scheduledStartTime,
              scheduledEndTime: meeting.scheduledEndTime,
              reminderType,
              meetingUrl: meeting.meetingUrl,
              agenda: meeting.agenda,
              dealRoomUrl,
              idempotencyKey,
            });

            const attempts = emailClaim.attempts || 1;
            await finalizeReminderClaim({
              meetingId,
              claimKey: emailClaimKey,
              leaseToken: emailClaim.leaseToken,
              success: emailRes.accepted,
              attempts,
              now,
              failureClass: emailRes.failureClass,
              errorMessage: emailRes.errorMessage,
            });

            if (emailRes.accepted) {
              summary.emailSent++;
            } else if (emailRes.failureClass === 'permanent' || attempts >= MAX_REMINDER_ATTEMPTS) {
              summary.emailExhausted++;
            } else {
              summary.emailFailed++;
            }
          }
        }
      }
    }
  });

  Logger.info('[MeetingReminder] Sweep completed', {
    dryRun: summary.dryRun,
    scannedMeetings: summary.scannedMeetings,
    eligible24hMeetings: summary.eligible24hMeetings,
    eligible1hMeetings: summary.eligible1hMeetings,
    emailSent: summary.emailSent,
    emailWouldSend: summary.emailWouldSend,
    emailFailed: summary.emailFailed,
    emailExhausted: summary.emailExhausted,
    inAppSent: summary.inAppSent,
    inAppWouldSend: summary.inAppWouldSend,
  });

  return summary;
}
