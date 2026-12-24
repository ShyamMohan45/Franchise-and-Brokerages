import { Meeting } from '../models/Meeting';
import { User } from '../models/User';
import { EmailService } from './emailService';
import { NotificationService } from './notificationService';
import { NotificationType } from '../models/Notification';
import { env } from '../config/env';
import { Logger } from '../utils/logger';

export interface MeetingParticipantInfo {
  _id: any;
  email?: string;
  fullName?: string;
  role?: string;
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

  const rawParticipants: any[] = Array.isArray(meeting.participants) ? meeting.participants : [];
  const populatedList: MeetingParticipantInfo[] = [];
  const missingIds: string[] = [];

  for (const p of rawParticipants) {
    if (p && typeof p === 'object' && p._id && p.email) {
      populatedList.push(p);
    } else if (p) {
      missingIds.push((p._id || p).toString());
    }
  }

  if (missingIds.length > 0) {
    const fetched = await User.find({ _id: { $in: missingIds } })
      .select('_id email fullName role')
      .lean();
    for (const u of fetched) {
      populatedList.push(u as any);
    }
  }

  // Exclude acting user and deduplicate by userId and normalized email
  const seenUserIds = new Set<string>();
  const seenEmails = new Set<string>();
  const eligibleRecipients: MeetingParticipantInfo[] = [];
  let skippedCount = 0;

  for (const p of populatedList) {
    const pid = p._id?.toString();
    if (!pid || pid === actorId || seenUserIds.has(pid)) {
      continue;
    }
    seenUserIds.add(pid);

    const normalizedEmail = typeof p.email === 'string' ? p.email.trim().toLowerCase() : '';
    if (!normalizedEmail) {
      skippedCount++;
      continue;
    }
    if (seenEmails.has(normalizedEmail)) {
      skippedCount++;
      continue;
    }
    seenEmails.add(normalizedEmail);
    eligibleRecipients.push({
      _id: p._id,
      email: normalizedEmail,
      fullName: p.fullName,
      role: p.role,
    });
  }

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
