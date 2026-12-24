import mongoose from 'mongoose';
import { Meeting, MeetingStatus } from '../models/Meeting';
import { DealRoom } from '../models/DealRoom';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { sanitizeHttpsUrl } from './emailService';

export const TERMINAL_MEETING_STATUSES: MeetingStatus[] = ['completed', 'cancelled', 'no_show'];

const ALLOWED_TRANSITIONS: Record<MeetingStatus, MeetingStatus[]> = {
  requested: ['scheduled', 'cancelled'],
  scheduled: ['rescheduled', 'completed', 'cancelled', 'no_show'],
  rescheduled: ['rescheduled', 'completed', 'cancelled', 'no_show'],
  completed: [],
  cancelled: [],
  no_show: [],
};

export type MeetingAction = 'view' | 'edit' | 'reschedule' | 'cancel' | 'complete' | 'no_show';

export class MeetingLifecycleError extends Error {
  statusCode: number;
  code?: string;

  constructor(message: string, statusCode = 400, code?: string) {
    super(message);
    this.name = 'MeetingLifecycleError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sanitizeMeetingForViewer(rawMeeting: any, viewerRole: string): any {
  if (!rawMeeting) return rawMeeting;
  const obj =
    typeof rawMeeting.toObject === 'function' ? rawMeeting.toObject() : { ...rawMeeting };

  delete obj.emailDispatchedRecipients;
  delete obj.reminderDeliveries;

  const isStaff =
    viewerRole === 'broker' || viewerRole === 'admin' || viewerRole === 'super_admin';
  if (!isStaff) {
    delete obj.notes;
    delete obj.actionItems;
    if (obj.status === 'cancelled') {
      delete obj.meetingUrl;
    }
    if (Array.isArray(obj.rescheduleHistory)) {
      obj.rescheduleHistory = obj.rescheduleHistory.map((h: any) => {
        const { previousMeetingUrl: _p, newMeetingUrl: _n, ...safeEntry } = h;
        return safeEntry;
      });
    }
  }

  obj.meetingVersion = obj.meetingVersion || 1;
  return obj;
}

export function checkDealRoomMembership(user: any, room: any): boolean {
  if (!user || !room) return false;
  const userId = user._id?.toString();
  if (user.role === 'admin' || user.role === 'super_admin') return true;
  if (user.role === 'broker') {
    const activeBrokerId = (
      room.assignedBroker?._id ||
      room.assignedBroker ||
      room.broker?._id ||
      room.broker
    )?.toString();
    return Boolean(activeBrokerId && activeBrokerId === userId);
  }
  const investorId = (room.investor?._id || room.investor)?.toString();
  const ownerId = (
    room.franchisor?._id ||
    room.franchisor ||
    room.businessOwner?._id ||
    room.businessOwner
  )?.toString();
  return userId === investorId || userId === ownerId;
}

export async function authorizeMeetingAction(params: {
  user: any;
  meeting: any;
  room?: any;
  action: MeetingAction;
}): Promise<void> {
  const { user, meeting, room, action } = params;
  const userId = user._id?.toString();
  const role = user.role;

  // Verify Deal Room relationship & membership if room is supplied or meeting is bound to a dealRoom
  let resolvedRoom = room;
  if (!resolvedRoom && meeting.dealRoom) {
    resolvedRoom = await DealRoom.findById(meeting.dealRoom);
  }

  if (room && meeting.dealRoom && meeting.dealRoom.toString() !== room._id.toString()) {
    throw new MeetingLifecycleError('Meeting does not belong to this Deal Room.', 404);
  }

  let isAuthorizedMember = false;
  let isAssignedBroker = false;

  if (role === 'admin' || role === 'super_admin') {
    isAuthorizedMember = true;
  } else if (resolvedRoom) {
    isAuthorizedMember = checkDealRoomMembership(user, resolvedRoom);
    if (role === 'broker') {
      isAssignedBroker = isAuthorizedMember;
    }
  } else {
    // Non-DealRoom (CRM / Application / Standalone) authorization
    const organizerId = (meeting.organizer?._id || meeting.organizer)?.toString();
    const participantIds = (Array.isArray(meeting.participants) ? meeting.participants : []).map(
      (p: any) => (p?._id || p)?.toString()
    );
    const isParticipant = organizerId === userId || participantIds.includes(userId);

    if (role === 'broker') {
      if (meeting.relatedDeal) {
        const deal = await BrokerageDeal.findById(meeting.relatedDeal).select('assignedBroker').lean();
        const dealBrokerId = deal?.assignedBroker?.toString();
        isAssignedBroker = Boolean(
          (dealBrokerId && dealBrokerId === userId) || (!dealBrokerId && isParticipant)
        );
        isAuthorizedMember = isAssignedBroker;
      } else {
        isAssignedBroker = isParticipant;
        isAuthorizedMember = isParticipant;
      }
    } else {
      isAuthorizedMember = isParticipant;
    }
  }

  if (!isAuthorizedMember) {
    throw new MeetingLifecycleError(
      'Forbidden. You are not authorized to access or modify this meeting.',
      403
    );
  }

  if (action === 'view') return;

  if (action === 'complete' || (action as string) === 'completed' || action === 'no_show') {
    if (role !== 'broker' && role !== 'admin' && role !== 'super_admin') {
      throw new MeetingLifecycleError(
        'Only the assigned broker or administrator can mark a meeting completed or no-show.',
        403
      );
    }
    return;
  }

  // edit / reschedule / cancel: admin, super_admin, assigned broker, or organizer
  if (role === 'admin' || role === 'super_admin' || isAssignedBroker) {
    return;
  }

  const organizerId = (meeting.organizer?._id || meeting.organizer)?.toString();
  if (organizerId === userId) {
    return;
  }

  throw new MeetingLifecycleError(
    'Forbidden. Only the meeting organizer, assigned broker, or administrator can perform this action.',
    403
  );
}

export function validateMeetingScheduleInputs(params: {
  title?: string;
  agenda?: string;
  scheduledStartTime?: any;
  scheduledEndTime?: any;
  meetingUrl?: string;
  reason?: string;
  requireFutureStart?: boolean;
  requireTitleAndAgenda?: boolean;
  requireReason?: boolean;
}): {
  start?: Date;
  end?: Date;
  sanitizedUrl?: string;
} {
  const {
    title,
    agenda,
    scheduledStartTime,
    scheduledEndTime,
    meetingUrl,
    reason,
    requireFutureStart = false,
    requireTitleAndAgenda = false,
    requireReason = false,
  } = params;

  if (requireTitleAndAgenda) {
    if (typeof title !== 'string' || title.trim().length < 2 || title.trim().length > 200) {
      throw new MeetingLifecycleError('Meeting title must be between 2 and 200 characters.', 400);
    }
    if (typeof agenda !== 'string' || agenda.trim().length < 3 || agenda.trim().length > 2000) {
      throw new MeetingLifecycleError('Meeting agenda must be between 3 and 2000 characters.', 400);
    }
  } else {
    if (title !== undefined && (typeof title !== 'string' || title.trim().length < 2 || title.trim().length > 200)) {
      throw new MeetingLifecycleError('Meeting title must be between 2 and 200 characters.', 400);
    }
    if (agenda !== undefined && (typeof agenda !== 'string' || agenda.trim().length < 3 || agenda.trim().length > 2000)) {
      throw new MeetingLifecycleError('Meeting agenda must be between 3 and 2000 characters.', 400);
    }
  }

  if (requireReason) {
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 1000) {
      throw new MeetingLifecycleError('A reason (3 to 1000 characters) is required.', 400);
    }
  }

  let start: Date | undefined;
  let end: Date | undefined;

  if (scheduledStartTime !== undefined || scheduledEndTime !== undefined) {
    start = new Date(scheduledStartTime);
    end = new Date(scheduledEndTime);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new MeetingLifecycleError('Valid scheduledStartTime and scheduledEndTime are required.', 400);
    }
    if (requireFutureStart && start.getTime() <= Date.now()) {
      throw new MeetingLifecycleError('Meeting start time must be in the future.', 400);
    }
    if (end.getTime() <= start.getTime()) {
      throw new MeetingLifecycleError('Meeting end time must be strictly after start time.', 400);
    }
  }

  let sanitizedUrl: string | undefined;
  if (meetingUrl !== undefined) {
    if (typeof meetingUrl !== 'string') {
      throw new MeetingLifecycleError('meetingUrl must be a valid HTTPS URL string.', 400);
    }
    const trimmed = meetingUrl.trim();
    if (trimmed === '') {
      sanitizedUrl = '';
    } else {
      const valid = sanitizeHttpsUrl(trimmed);
      if (!valid) {
        throw new MeetingLifecycleError(
          'Invalid meetingUrl. Only valid https:// meeting URLs are permitted.',
          400
        );
      }
      sanitizedUrl = valid;
    }
  }

  return { start, end, sanitizedUrl };
}

export function validateMeetingStatusTransition(
  currentStatus: MeetingStatus,
  nextStatus: MeetingStatus,
  meeting: any
): void {
  if (TERMINAL_MEETING_STATUSES.includes(currentStatus)) {
    throw new MeetingLifecycleError(
      `Meeting is already in terminal status "${currentStatus}" and cannot be modified.`,
      409
    );
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw new MeetingLifecycleError(
      `Invalid meeting status transition from "${currentStatus}" to "${nextStatus}".`,
      400
    );
  }

  const now = Date.now();
  if (nextStatus === 'completed') {
    const startMs = new Date(meeting.scheduledStartTime).getTime();
    if (!isNaN(startMs) && now < startMs) {
      throw new MeetingLifecycleError(
        'Cannot mark meeting as completed before its scheduled start time.',
        400
      );
    }
  }

  if (nextStatus === 'no_show') {
    const endMs = new Date(meeting.scheduledEndTime).getTime();
    if (!isNaN(endMs) && now < endMs) {
      throw new MeetingLifecycleError(
        'Cannot mark meeting as no_show before its scheduled end time.',
        400
      );
    }
  }
}

export function parseExpectedVersion(raw: any): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) {
    throw new MeetingLifecycleError('expectedVersion must be a positive integer.', 400);
  }
  return num;
}

export async function atomicMeetingVersionUpdate(params: {
  meetingId: string;
  expectedVersion: number;
  allowedCurrentStatuses?: MeetingStatus[];
  update: Record<string, any>;
}): Promise<any> {
  const { meetingId, expectedVersion, allowedCurrentStatuses, update } = params;

  const versionFilter =
    expectedVersion === 1
      ? { $or: [{ meetingVersion: 1 }, { meetingVersion: { $exists: false } }, { meetingVersion: null }] }
      : { meetingVersion: expectedVersion };

  const filter: Record<string, any> = {
    _id: new mongoose.Types.ObjectId(meetingId),
    status: allowedCurrentStatuses
      ? { $in: allowedCurrentStatuses }
      : { $nin: TERMINAL_MEETING_STATUSES },
    ...versionFilter,
  };

  // Preserve historical records missing meetingVersion by incrementing from expectedVersion cleanly
  const setUpdate = {
    ...(update.$set || {}),
    meetingVersion: expectedVersion + 1,
  };
  const finalUpdate: Record<string, any> = {
    ...update,
    $set: setUpdate,
  };
  delete finalUpdate.$inc;

  const updated = await Meeting.findOneAndUpdate(filter, finalUpdate, { new: true })
    .populate('organizer', 'fullName email role')
    .populate('participants', 'fullName email role');

  if (!updated) {
    throw new MeetingLifecycleError(
      'Meeting state or version changed concurrently. Refresh and retry.',
      409
    );
  }
  return updated;
}
