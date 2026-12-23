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

export async function dispatchMeetingInvitations(
  params: DispatchMeetingInvitationsParams
): Promise<DispatchMeetingInvitationsResult> {
  const {
    meeting,
    organizerId,
    organizerName,
    brandOrRoomName,
    dedupPrefix,
    notificationType = 'meeting_invite',
    dealRoomId,
    actionUrlResolver,
  } = params;

  const clientBase = String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '');
  const dealRoomUrl = dealRoomId ? `${clientBase}/deal-room/${dealRoomId}` : `${clientBase}/dashboard`;

  // Resolve participant user documents if any entries are bare ObjectIds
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

  // Exclude organizer and deduplicate by userId and normalized email
  const seenUserIds = new Set<string>();
  const seenEmails = new Set<string>();
  const eligibleRecipients: MeetingParticipantInfo[] = [];
  let skippedCount = 0;

  for (const p of populatedList) {
    const pid = p._id?.toString();
    if (!pid || pid === organizerId || seenUserIds.has(pid)) {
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

  let notifiedCount = 0;
  for (const recipient of eligibleRecipients) {
    const pid = recipient._id.toString();
    const actionUrl = actionUrlResolver
      ? actionUrlResolver(recipient)
      : dealRoomId
      ? `/deal-room/${dealRoomId}`
      : '/dashboard/meetings';

    try {
      await NotificationService.createDeduplicatedNotification({
        dedupKey: `${dedupPrefix}_${meeting._id}_${pid}`,
        recipient: pid,
        type: notificationType,
        title: `Meeting Scheduled: ${meeting.title}`,
        message: `A meeting for ${brandOrRoomName} has been scheduled for ${new Date(meeting.scheduledStartTime).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`,
        actionUrl,
        metadata: {
          meetingId: meeting._id,
          ...(dealRoomId ? { dealRoomId } : {}),
        },
      });
      notifiedCount++;
    } catch (notifErr: any) {
      Logger.error('[MeetingInvite] In-app notification creation failed', {
        meetingId: meeting._id.toString(),
        message: notifErr?.message || 'Unknown error',
      });
    }
  }

  // Bounded concurrent email dispatch with atomic per-meeting recipient idempotency claim
  const dispatchResults = await Promise.allSettled(
    eligibleRecipients.map(async (recipient) => {
      const normalizedEmail = recipient.email!;
      const recipientPid = recipient._id.toString();
      const claimed = await Meeting.findOneAndUpdate(
        {
          _id: meeting._id,
          emailDispatchedRecipients: { $ne: normalizedEmail },
        },
        {
          $addToSet: { emailDispatchedRecipients: normalizedEmail },
        },
        { new: false }
      );

      if (!claimed) {
        return 'skipped' as const;
      }

      try {
        const accepted = await EmailService.sendMeetingInvitationEmail({
          to: normalizedEmail,
          recipientName: recipient.fullName || 'Partner',
          organizerName,
          brandOrRoomName,
          title: meeting.title,
          meetingType: meeting.meetingType,
          scheduledStartTime: meeting.scheduledStartTime,
          scheduledEndTime: meeting.scheduledEndTime,
          meetingUrl: meeting.meetingUrl,
          agenda: meeting.agenda,
          dealRoomUrl,
          idempotencyKey: `meeting-${meeting._id}-invite-${recipientPid}`,
        });

        if (!accepted) {
          // Explicit provider rejection -> allow future manual retry
          await Meeting.updateOne(
            { _id: meeting._id },
            { $pull: { emailDispatchedRecipients: normalizedEmail } }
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
    acceptedCount,
    failedCount,
    skippedCount,
  });

  return { notifiedCount, acceptedCount, failedCount, skippedCount };
}
