export type MeetingStatus =
  | 'requested'
  | 'scheduled'
  | 'rescheduled'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export interface MeetingActorRef {
  _id?: string;
  id?: string;
  fullName?: string;
  role?: string;
  email?: string;
}

export interface RescheduleHistoryEntry {
  version: number;
  previousStartTime?: string;
  previousEndTime?: string;
  newStartTime: string;
  newEndTime: string;
  previousMeetingUrl?: string;
  newMeetingUrl?: string;
  reason: string;
  changedBy?: MeetingActorRef | string;
  changedByRole?: string;
  changedAt: string;
}

export interface DealMeeting {
  _id: string;
  title: string;
  meetingType: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  meetingUrl?: string;
  locationDetails?: string;
  agenda: string;
  status: MeetingStatus | string;
  meetingVersion?: number;
  rescheduleHistory?: RescheduleHistoryEntry[];
  cancellationReason?: string;
  cancelledBy?: MeetingActorRef | string;
  cancelledAt?: string;
  completedAt?: string;
  completedBy?: MeetingActorRef | string;
  noShowAt?: string;
  noShowBy?: MeetingActorRef | string;
  notes?: string;
  actionItems?: string[];
  organizer?: MeetingActorRef | string;
  participants?: Array<MeetingActorRef | string>;
  dealRoom?: string | { _id?: string };
  createdAt?: string;
  updatedAt?: string;
}

export type MeetingFilterTab = 'all' | 'upcoming' | 'past' | 'cancelled';

export interface ViewerContext {
  userId?: string | null;
  userRole?: string | null;
  isAssignedBroker?: boolean;
}

export interface MeetingActionPermissions {
  isTerminal: boolean;
  isStaff: boolean;
  isOrganizer: boolean;
  canEditDetails: boolean;
  canReschedule: boolean;
  canCancel: boolean;
  canCompleteOrNoShowRole: boolean;
  canMarkCompleted: boolean;
  canMarkNoShow: boolean;
  canViewInternalNotes: boolean;
  hasHistory: boolean;
  completeBlockedReason?: string;
  noShowBlockedReason?: string;
}

export interface MeetingHistoryEvent {
  id: string;
  kind: 'created' | 'rescheduled' | 'completed' | 'cancelled' | 'no_show';
  timestamp: string;
  title: string;
  description: string;
  actorName?: string;
  actorRole?: string;
  version?: number;
  previousTimeRange?: string;
  newTimeRange?: string;
  previousMeetingUrl?: string | null;
  newMeetingUrl?: string | null;
  reason?: string;
}

export const IST_TIMEZONE = 'Asia/Kolkata';

export const MEETING_TYPE_LABELS: Record<string, string> = {
  fdd_review: 'FDD & Audit Review',
  negotiation: 'Commercial Negotiation',
  sop_consultation: 'SOP & Operations Review',
  deal_closing: 'Agreement Final Execution',
  franchise_intro: 'Franchise Discovery Intro',
  readiness_audit: 'Readiness Audit',
  video_call: 'Video Consultation',
  phone_call: 'Phone Consultation',
  in_person: 'In-Person Meeting',
};

export function getMeetingTypeLabel(type?: string | null): string {
  if (!type) return 'Negotiation Meeting';
  const normalized = type.trim().toLowerCase();
  if (MEETING_TYPE_LABELS[normalized]) {
    return MEETING_TYPE_LABELS[normalized];
  }
  return normalized
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getMeetingStatusMeta(status?: string | null): {
  label: string;
  badgeClass: string;
} {
  switch ((status || '').toLowerCase()) {
    case 'completed':
      return {
        label: 'Completed',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
      };
    case 'rescheduled':
      return {
        label: 'Rescheduled',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800',
      };
    case 'no_show':
      return {
        label: 'No-Show',
        badgeClass: 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
    case 'requested':
      return {
        label: 'Requested',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
      };
    case 'scheduled':
    default:
      return {
        label: 'Scheduled',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800',
      };
  }
}

export function sanitizeMeetingHttpsUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function getIstParts(date: Date): {
  year: string;
  month: string;
  day: string;
  hour24: string;
  minute: string;
  dateKey: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const year = map.year || '1970';
  const month = map.month || '01';
  const day = map.day || '01';
  const hour24 = map.hour === '24' ? '00' : map.hour || '00';
  const minute = map.minute || '00';
  return {
    year,
    month,
    day,
    hour24,
    minute,
    dateKey: `${year}-${month}-${day}`,
  };
}

export function formatMeetingIstDate(iso?: string | null): string {
  if (!iso) return 'Date unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatMeetingIstTime(iso?: string | null): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatMeetingIstTimeRange(
  startIso?: string | null,
  endIso?: string | null
): string {
  if (!startIso || !endIso) return 'Time unavailable (IST)';
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 'Time unavailable (IST)';
  }
  const startTime = formatMeetingIstTime(startIso);
  const endTime = formatMeetingIstTime(endIso);
  const startKey = getIstParts(start).dateKey;
  const endKey = getIstParts(end).dateKey;

  if (startKey !== endKey) {
    return `${startTime} – ${endTime} (${formatMeetingIstDate(endIso)}) IST`;
  }
  return `${startTime} – ${endTime} IST`;
}

export function formatMeetingIstDateTime(iso?: string | null): string {
  if (!iso) return 'Timestamp unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Timestamp unavailable';
  return `${formatMeetingIstDate(iso)}, ${formatMeetingIstTime(iso)} IST`;
}

export function formatMeetingDuration(
  startIso?: string | null,
  endIso?: string | null
): string {
  if (!startIso || !endIso) return 'Duration unavailable';
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 'Duration unavailable';
  }
  const diffMinutes = Math.round((end.getTime() - start.getTime()) / 60000);
  if (diffMinutes <= 0) return '0 minutes';
  if (diffMinutes < 60) {
    return `${diffMinutes} ${diffMinutes === 1 ? 'minute' : 'minutes'}`;
  }
  const hours = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  const hourText = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  if (mins === 0) return hourText;
  return `${hourText} ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
}

export function toIstDateTimeLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = getIstParts(d);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour24}:${parts.minute}`;
}

export function fromIstDateTimeLocalInput(localStr?: string | null): string {
  if (!localStr || typeof localStr !== 'string') return '';
  const trimmed = localStr.trim();
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return '';
  const seconds = match[3] || '00';
  const parsed = new Date(`${match[1]}T${match[2]}:${seconds}+05:30`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString();
}

export function isTerminalMeetingStatus(status?: string | null): boolean {
  const s = (status || '').toLowerCase();
  return s === 'completed' || s === 'cancelled' || s === 'no_show';
}

export function isStaffViewer(viewer: ViewerContext): boolean {
  const role = (viewer.userRole || '').toLowerCase();
  return role === 'broker' || role === 'admin' || role === 'super_admin';
}

export function getActorId(actor?: MeetingActorRef | string | null): string | null {
  if (!actor) return null;
  if (typeof actor === 'string') return actor;
  return actor._id || actor.id || null;
}

export function getActorName(actor?: MeetingActorRef | string | null, fallback = 'Participant'): string {
  if (!actor) return fallback;
  if (typeof actor === 'string') return fallback;
  return actor.fullName || fallback;
}

export function getMeetingActionPermissions(
  meeting: DealMeeting,
  viewer: ViewerContext,
  now: Date = new Date()
): MeetingActionPermissions {
  const role = (viewer.userRole || '').toLowerCase();
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isAssignedBroker = role === 'broker' && viewer.isAssignedBroker !== false;
  const isStaff = isAdmin || isAssignedBroker;
  const organizerId = getActorId(meeting.organizer);
  const isOrganizer = Boolean(viewer.userId && organizerId && String(viewer.userId) === String(organizerId));
  const isTerminal = isTerminalMeetingStatus(meeting.status);

  const startMs = new Date(meeting.scheduledStartTime).getTime();
  const endMs = new Date(meeting.scheduledEndTime).getTime();
  const nowMs = now.getTime();

  const canCompleteOrNoShowRole = isAdmin || isAssignedBroker;
  const hasStarted = !Number.isNaN(startMs) && nowMs >= startMs;
  const hasEnded = !Number.isNaN(endMs) && nowMs >= endMs;

  const canManageDetails = !isTerminal && (isAdmin || isAssignedBroker || isOrganizer);
  const canMarkCompleted = !isTerminal && canCompleteOrNoShowRole && hasStarted;
  const canMarkNoShow = !isTerminal && canCompleteOrNoShowRole && hasEnded;

  const hasHistory =
    (Array.isArray(meeting.rescheduleHistory) && meeting.rescheduleHistory.length > 0) ||
    Boolean(meeting.cancelledAt || meeting.completedAt || meeting.noShowAt);

  return {
    isTerminal,
    isStaff,
    isOrganizer,
    canEditDetails: canManageDetails,
    canReschedule: canManageDetails,
    canCancel: canManageDetails,
    canCompleteOrNoShowRole,
    canMarkCompleted,
    canMarkNoShow,
    canViewInternalNotes: isStaff,
    hasHistory,
    completeBlockedReason:
      !isTerminal && canCompleteOrNoShowRole && !hasStarted
        ? 'Can only be marked completed after the scheduled start time.'
        : undefined,
    noShowBlockedReason:
      !isTerminal && canCompleteOrNoShowRole && !hasEnded
        ? 'Can only be marked no-show after the scheduled end time.'
        : undefined,
  };
}

export function filterMeetings(
  meetings: DealMeeting[],
  filter: MeetingFilterTab,
  now: Date = new Date()
): DealMeeting[] {
  const nowMs = now.getTime();
  const list = [...meetings];

  if (filter === 'cancelled') {
    return list
      .filter((m) => (m.status || '').toLowerCase() === 'cancelled')
      .sort(
        (a, b) =>
          new Date(b.scheduledStartTime).getTime() - new Date(a.scheduledStartTime).getTime()
      );
  }

  if (filter === 'upcoming') {
    return list
      .filter((m) => {
        const status = (m.status || '').toLowerCase();
        if (isTerminalMeetingStatus(status)) return false;
        const endMs = new Date(m.scheduledEndTime).getTime();
        return Number.isNaN(endMs) || endMs >= nowMs;
      })
      .sort(
        (a, b) =>
          new Date(a.scheduledStartTime).getTime() - new Date(b.scheduledStartTime).getTime()
      );
  }

  if (filter === 'past') {
    return list
      .filter((m) => {
        const status = (m.status || '').toLowerCase();
        if (status === 'cancelled') return false;
        if (status === 'completed' || status === 'no_show') return true;
        const endMs = new Date(m.scheduledEndTime).getTime();
        return !Number.isNaN(endMs) && endMs < nowMs;
      })
      .sort(
        (a, b) =>
          new Date(b.scheduledStartTime).getTime() - new Date(a.scheduledStartTime).getTime()
      );
  }

  // 'all' — upcoming active first, then past/terminal descending
  return list.sort((a, b) => {
    const aActive = !isTerminalMeetingStatus(a.status);
    const bActive = !isTerminalMeetingStatus(b.status);
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (aActive) {
      return new Date(a.scheduledStartTime).getTime() - new Date(b.scheduledStartTime).getTime();
    }
    return new Date(b.scheduledStartTime).getTime() - new Date(a.scheduledStartTime).getTime();
  });
}

export function getMeetingFilterCounts(
  meetings: DealMeeting[],
  now: Date = new Date()
): Record<MeetingFilterTab, number> {
  return {
    all: meetings.length,
    upcoming: filterMeetings(meetings, 'upcoming', now).length,
    past: filterMeetings(meetings, 'past', now).length,
    cancelled: filterMeetings(meetings, 'cancelled', now).length,
  };
}

export function buildMeetingHistoryTimeline(
  meeting: DealMeeting,
  isStaff: boolean
): MeetingHistoryEvent[] {
  const events: MeetingHistoryEvent[] = [];
  const isCancelled = (meeting.status || '').toLowerCase() === 'cancelled';

  if (meeting.createdAt) {
    events.push({
      id: `${meeting._id}-created`,
      kind: 'created',
      timestamp: meeting.createdAt,
      title: 'Meeting Scheduled',
      description: `${getActorName(meeting.organizer, 'Organizer')} scheduled "${meeting.title}".`,
      actorName: getActorName(meeting.organizer, 'Organizer'),
      actorRole: typeof meeting.organizer === 'object' ? meeting.organizer?.role : undefined,
      version: 1,
    });
  }

  if (Array.isArray(meeting.rescheduleHistory)) {
    meeting.rescheduleHistory.forEach((entry, idx) => {
      const prevRange =
        entry.previousStartTime && entry.previousEndTime
          ? `${formatMeetingIstDate(entry.previousStartTime)}, ${formatMeetingIstTimeRange(
              entry.previousStartTime,
              entry.previousEndTime
            )}`
          : undefined;
      const newRange = `${formatMeetingIstDate(entry.newStartTime)}, ${formatMeetingIstTimeRange(
        entry.newStartTime,
        entry.newEndTime
      )}`;

      events.push({
        id: `${meeting._id}-reschedule-${entry.version ?? idx}`,
        kind: 'rescheduled',
        timestamp: entry.changedAt,
        title: `Rescheduled (Version ${entry.version})`,
        description: entry.reason || 'Meeting timing updated.',
        actorName: getActorName(entry.changedBy, entry.changedByRole || 'Participant'),
        actorRole: entry.changedByRole,
        version: entry.version,
        previousTimeRange: prevRange,
        newTimeRange: newRange,
        // Never expose historical meeting URLs to non-staff or on cancelled meetings
        previousMeetingUrl:
          isStaff && !isCancelled ? sanitizeMeetingHttpsUrl(entry.previousMeetingUrl) : null,
        newMeetingUrl:
          isStaff && !isCancelled ? sanitizeMeetingHttpsUrl(entry.newMeetingUrl) : null,
        reason: entry.reason,
      });
    });
  }

  if (meeting.completedAt) {
    events.push({
      id: `${meeting._id}-completed`,
      kind: 'completed',
      timestamp: meeting.completedAt,
      title: 'Marked Completed',
      description: `Meeting marked completed by ${getActorName(meeting.completedBy, 'Broker / Admin')}.`,
      actorName: getActorName(meeting.completedBy, 'Broker / Admin'),
      version: meeting.meetingVersion,
    });
  }

  if (meeting.noShowAt) {
    events.push({
      id: `${meeting._id}-noshow`,
      kind: 'no_show',
      timestamp: meeting.noShowAt,
      title: 'Marked No-Show',
      description: `Meeting marked no-show by ${getActorName(meeting.noShowBy, 'Broker / Admin')}.`,
      actorName: getActorName(meeting.noShowBy, 'Broker / Admin'),
      version: meeting.meetingVersion,
    });
  }

  if (meeting.cancelledAt) {
    events.push({
      id: `${meeting._id}-cancelled`,
      kind: 'cancelled',
      timestamp: meeting.cancelledAt,
      title: 'Meeting Cancelled',
      description: meeting.cancellationReason || 'Meeting was cancelled.',
      actorName: getActorName(meeting.cancelledBy, 'Participant'),
      reason: meeting.cancellationReason,
      version: meeting.meetingVersion,
    });
  }

  return events.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
}
