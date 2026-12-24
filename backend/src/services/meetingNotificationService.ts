import { Meeting } from '../models/Meeting';
import { User } from '../models/User';
import { DealRoom } from '../models/DealRoom';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { NotificationPreference } from '../models/NotificationPreference';
import { EmailService } from './emailService';
import { NotificationService } from './notificationService';
import { NotificationType } from '../models/Notification';
import { checkDealRoomMembership } from './meetingLifecycleService';
import { env } from '../config/env';
import { Logger } from '../utils/logger';

export interface MeetingParticipantInfo {
  _id: any;
  email?: string;
  fullName?: string;
  role?: string;
  status?: string;
  allowEmail?: boolean;
  allowInApp?: boolean;
}

export async function resolveAuthorizedMeetingRecipients(params: {
  meeting: any;
  excludeActorId?: string;
  respectReminderPreferences?: boolean;
}): Promise<{ recipients: MeetingParticipantInfo[]; skippedCount: number }> {
  const { meeting, excludeActorId, respectReminderPreferences = false } = params;
  const rawParticipants: any[] = Array.isArray(meeting.participants) ? meeting.participants : [];
  const candidateIds = Array.from(
    new Set(
      rawParticipants
        .map((p) => (p && typeof p === 'object' ? p._id || p.id : p))
        .filter(Boolean)
        .map((id) => id.toString())
    )
  );

  if (candidateIds.length === 0) {
    return { recipients: [], skippedCount: 0 };
  }

  const users = await User.find({ _id: { $in: candidateIds } })
    .select('_id email fullName role status')
    .lean();

  const [room, deal] = await Promise.all([
    meeting.dealRoom ? DealRoom.findById(meeting.dealRoom).lean() : Promise.resolve(null),
    !meeting.dealRoom && meeting.relatedDeal
      ? BrokerageDeal.findById(meeting.relatedDeal).select('assignedBroker investor businessOwner').lean()
      : Promise.resolve(null),
  ]);

  const prefs = respectReminderPreferences
    ? await NotificationPreference.find({ user: { $in: candidateIds } }).lean()
    : [];
  const prefByUserId = new Map<string, any>();
  for (const pref of prefs) {
    prefByUserId.set(pref.user.toString(), pref);
  }

  const seenUserIds = new Set<string>();
  const seenEmails = new Set<string>();
  const recipients: MeetingParticipantInfo[] = [];
  let skippedCount = 0;

  for (const u of users as any[]) {
    const pid = u._id?.toString();
    if (!pid || (excludeActorId && pid === excludeActorId) || seenUserIds.has(pid)) {
      continue;
    }
    seenUserIds.add(pid);

    if (u.status && u.status !== 'active') {
      skippedCount++;
      continue;
    }

    // Re-validate live Deal Room membership / current assigned broker
    if (room) {
      if (!checkDealRoomMembership(u, room)) {
        skippedCount++;
        continue;
      }
    } else if (deal && u.role === 'broker') {
      const assignedBrokerId = (deal as any).assignedBroker?.toString();
      if (assignedBrokerId && assignedBrokerId !== pid) {
        skippedCount++;
        continue;
      }
    }

    const pref = prefByUserId.get(pid);
    if (respectReminderPreferences && pref && pref.meetingReminders === false) {
      skippedCount++;
      continue;
    }

    const normalizedEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
    if (!normalizedEmail || seenEmails.has(normalizedEmail)) {
      skippedCount++;
      continue;
    }
    seenEmails.add(normalizedEmail);

    recipients.push({
      _id: u._id,
      email: normalizedEmail,
      fullName: u.fullName,
      role: u.role,
      status: u.status,
      allowEmail: respectReminderPreferences ? (pref ? pref.emailNotifications !== false : true) : true,
      allowInApp: respectReminderPreferences ? (pref ? pref.inAppNotifications !== false : true) : true,
    });
  }

  return { recipients, skippedCount };
}

export type MeetingLifecycleEventType = 'invite' | 'updated' | 'rescheduled' | 'cancelled';

export interface DispatchMeetingLifecycleParams {
  meeting: any;
  eventType?: MeetingLifecycleEventType;
  actorId: string;
  actorName: string;
  brandOrRoomName: string;
  dedupPrefix: string;
  notificationType?: NotificationType;
  dealRoomId?: string;
  reason?: string;
  previousStartTime?: Date | string;
  previousEndTime?: Date | string;
  actionUrlResolver?: (participant: MeetingParticipantInfo) => string;
}

export interface DispatchMeetingInvitationsParams {
  meeting: any;
  organizerId: string;
  organizerName: string;
  brandOrRoomName: string;
  dedupPrefix: string;
  notificationType?: NotificationType;
  dealRoomId?: string;
  actionUrlResolver?: (participant: MeetingParticipantInfo) => string;
}

export interface DispatchMeetingInvitationsResult {
  notifiedCount: number;
  acceptedCount: number;
  failedCount: number;
  skippedCount: number;
}

export async function dispatchMeetingLifecycleNotifications(
  params: DispatchMeetingLifecycleParams
): Promise<DispatchMeetingInvitationsResult> {
  const {
    meeting,
    eventType = 'invite',
    actorId,
    actorName,
    brandOrRoomName,
    dedupPrefix,
    notificationType = 'meeting_invite',
    dealRoomId,
    reason,
    previousStartTime,
    previousEndTime,
    actionUrlResolver,
  } = params;

  const version = Number(meeting.meetingVersion || 1);
  const clientBase = String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '');
  const dealRoomUrl = dealRoomId ? `${clientBase}/deal-room/${dealRoomId}` : `${clientBase}/dashboard`;

  const { recipients: eligibleRecipients, skippedCount: initialSkipped } =
    await resolveAuthorizedMeetingRecipients({
      meeting,
      excludeActorId: actorId,
      respectReminderPreferences: false,
    });
  let skippedCount = initialSkipped;

  const startIstLabel = new Date(meeting.scheduledStartTime).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
  });

  let notifTitle = `Meeting Scheduled: ${meeting.title}`;
  let notifMessage = `A meeting for ${brandOrRoomName} has been scheduled for ${startIstLabel} IST.`;
  if (eventType === 'updated') {
    notifTitle = `Meeting Updated: ${meeting.title}`;
    notifMessage = `Details for "${meeting.title}" (${brandOrRoomName}) were updated.`;
  } else if (eventType === 'rescheduled') {
    notifTitle = `Meeting Rescheduled: ${meeting.title}`;
    notifMessage = `"${meeting.title}" (${brandOrRoomName}) has been rescheduled to ${startIstLabel} IST.`;
  } else if (eventType === 'cancelled') {
    notifTitle = `Meeting Cancelled: ${meeting.title}`;
    notifMessage = `"${meeting.title}" (${brandOrRoomName}) scheduled for ${startIstLabel} IST was cancelled.`;
  }

  let notifiedCount = 0;
  for (const recipient of eligibleRecipients) {
    const pid = recipient._id.toString();
    const actionUrl = actionUrlResolver
      ? actionUrlResolver(recipient)
      : dealRoomId
      ? `/deal-room/${dealRoomId}`
      : '/dashboard/meetings';

    // Preserve C.4B.4 key pattern for v1 invite while scoping lifecycle events to eventType + version
    const dedupKey =
      eventType === 'invite' && version === 1
        ? `${dedupPrefix}_${meeting._id}_${pid}`
        : `${dedupPrefix}_${eventType}_v${version}_${meeting._id}_${pid}`;

    try {
      await NotificationService.createDeduplicatedNotification({
        dedupKey,
        recipient: pid,
        type: notificationType,
        title: notifTitle,
        message: notifMessage,
        actionUrl,
        metadata: {
          meetingId: meeting._id,
          eventType,
          meetingVersion: version,
          ...(dealRoomId ? { dealRoomId } : {}),
        },
      });
      notifiedCount++;
    } catch (notifErr: any) {
      Logger.error('[MeetingInvite] In-app notification creation failed', {
        meetingId: meeting._id.toString(),
        eventType,
        message: notifErr?.message || 'Unknown error',
      });
    }
  }

  const dispatchResults = await Promise.allSettled(
    eligibleRecipients.map(async (recipient) => {
      const normalizedEmail = recipient.email!;
      const recipientPid = recipient._id.toString();
      const claimKey =
        eventType === 'invite' && version === 1
          ? normalizedEmail
          : `${eventType}_v${version}_${normalizedEmail}`;

      const claimFilter =
        eventType === 'invite' && version === 1
          ? {
              _id: meeting._id,
              emailDispatchedRecipients: { $nin: [normalizedEmail, claimKey] },
            }
          : {
              _id: meeting._id,
              emailDispatchedRecipients: { $ne: claimKey },
            };

      const claimed = await Meeting.findOneAndUpdate(
        claimFilter,
        { $addToSet: { emailDispatchedRecipients: claimKey } },
        { new: false }
      );

      if (!claimed) {
        return 'skipped' as const;
      }

      const idempotencyKey = `meeting-${meeting._id}-${eventType}-v${version}-${recipientPid}`;

      try {
        let accepted = false;
        if (eventType === 'rescheduled' && previousStartTime && previousEndTime) {
          accepted = await EmailService.sendMeetingRescheduledEmail({
            to: normalizedEmail,
            recipientName: recipient.fullName || 'Partner',
            organizerName: actorName,
            brandOrRoomName,
            title: meeting.title,
            meetingType: meeting.meetingType,
            scheduledStartTime: meeting.scheduledStartTime,
            scheduledEndTime: meeting.scheduledEndTime,
            previousStartTime,
            previousEndTime,
            reason: reason || 'Schedule updated by organizer',
            meetingUrl: meeting.meetingUrl,
            agenda: meeting.agenda,
            dealRoomUrl,
            idempotencyKey,
          });
        } else if (eventType === 'cancelled') {
          accepted = await EmailService.sendMeetingCancelledEmail({
            to: normalizedEmail,
            recipientName: recipient.fullName || 'Partner',
            organizerName: actorName,
            brandOrRoomName,
            title: meeting.title,
            meetingType: meeting.meetingType,
            scheduledStartTime: meeting.scheduledStartTime,
            scheduledEndTime: meeting.scheduledEndTime,
            reason: reason || 'Cancelled by organizer',
            agenda: meeting.agenda,
            dealRoomUrl,
            idempotencyKey,
          });
        } else if (eventType === 'updated') {
          accepted = await EmailService.sendMeetingUpdatedEmail({
            to: normalizedEmail,
            recipientName: recipient.fullName || 'Partner',
            organizerName: actorName,
            brandOrRoomName,
            title: meeting.title,
            meetingType: meeting.meetingType,
            scheduledStartTime: meeting.scheduledStartTime,
            scheduledEndTime: meeting.scheduledEndTime,
            meetingUrl: meeting.meetingUrl,
            agenda: meeting.agenda,
            dealRoomUrl,
            idempotencyKey,
          });
        } else {
          accepted = await EmailService.sendMeetingInvitationEmail({
            to: normalizedEmail,
            recipientName: recipient.fullName || 'Partner',
            organizerName: actorName,
            brandOrRoomName,
            title: meeting.title,
            meetingType: meeting.meetingType,
            scheduledStartTime: meeting.scheduledStartTime,
            scheduledEndTime: meeting.scheduledEndTime,
            meetingUrl: meeting.meetingUrl,
            agenda: meeting.agenda,
            dealRoomUrl,
            idempotencyKey,
          });
        }

        if (!accepted) {
          await Meeting.updateOne(
            { _id: meeting._id },
            { $pull: { emailDispatchedRecipients: claimKey } }
          );
          return 'failed' as const;
        }
        return 'accepted' as const;
      } catch {
        // Keep claim on timeout/network uncertainty; provider Idempotency-Key protects retries
        return 'failed' as const;
      }
    })
  );

  let acceptedCount = 0;
  let failedCount = 0;
  for (const res of dispatchResults) {
    if (res.status === 'fulfilled') {
      if (res.value === 'accepted') acceptedCount++;
      else if (res.value === 'skipped') skippedCount++;
      else failedCount++;
    } else {
      failedCount++;
    }
  }

  Logger.info('[MeetingInvite] Dispatch completed', {
    meetingId: meeting._id.toString(),
    eventType,
    meetingVersion: version,
    acceptedCount,
    failedCount,
    skippedCount,
  });

  return { notifiedCount, acceptedCount, failedCount, skippedCount };
}

export async function dispatchMeetingInvitations(
  params: DispatchMeetingInvitationsParams
): Promise<DispatchMeetingInvitationsResult> {
  return dispatchMeetingLifecycleNotifications({
    meeting: params.meeting,
    eventType: 'invite',
    actorId: params.organizerId,
    actorName: params.organizerName,
    brandOrRoomName: params.brandOrRoomName,
    dedupPrefix: params.dedupPrefix,
    notificationType: params.notificationType,
    dealRoomId: params.dealRoomId,
    actionUrlResolver: params.actionUrlResolver,
  });
}
