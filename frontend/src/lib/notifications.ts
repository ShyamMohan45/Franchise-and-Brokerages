export interface AppNotification {
  _id: string;
  recipient?: string;
  type: string;
  title: string;
  message: string;
  actionUrl?: string;
  isRead: boolean;
  priority?: 'low' | 'normal' | 'high';
  metadata?: {
    meetingId?: string;
    dealRoomId?: string;
    entityType?: string;
    entityId?: string;
    eventType?: string;
    reminderType?: string;
    [key: string]: unknown;
  };
  createdAt: string;
}

export interface NotificationPreference {
  _id?: string;
  user?: string;
  emailNotifications: boolean;
  inAppNotifications: boolean;
  leadAlerts: boolean;
  dealAlerts: boolean;
  commissionAlerts: boolean;
  meetingReminders: boolean;
  documentAlerts: boolean;
  diligenceAlerts: boolean;
}

export type NotificationFilter = 'all' | 'unread';

const SAFE_INTERNAL_PREFIXES = [
  '/deal-room/',
  '/dashboard/',
  '/notifications',
  '/franchises',
  '/payments',
];

export function getRoleDashboardPath(role?: string | null): string {
  switch ((role || '').toLowerCase()) {
    case 'business_owner':
    case 'brand_owner':
      return '/dashboard/business';
    case 'broker':
      return '/dashboard/brokerage';
    case 'admin':
    case 'super_admin':
      return '/dashboard/admin';
    case 'investor':
    default:
      return '/dashboard/investor';
  }
}

export function isMeetingNotification(notification: AppNotification): boolean {
  const type = (notification.type || '').toLowerCase();
  if (type.includes('meeting')) return true;
  if (notification.metadata?.meetingId) return true;
  if (notification.metadata?.reminderType) return true;
  const ev = String(notification.metadata?.eventType || '').toLowerCase();
  return ev === 'invite' || ev === 'updated' || ev === 'rescheduled' || ev === 'cancelled';
}

export function sanitizeInternalRoute(rawPath?: string | null): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  if (trimmed.includes('://') || trimmed.toLowerCase().includes('javascript:')) return null;
  if (!SAFE_INTERNAL_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return null;
  }
  return trimmed;
}

export function resolveNotificationTargetUrl(
  notification: AppNotification,
  userRole?: string | null
): string {
  const isMeeting = isMeetingNotification(notification);
  const dealRoomId =
    typeof notification.metadata?.dealRoomId === 'string'
      ? notification.metadata.dealRoomId.trim()
      : '';

  if (dealRoomId && /^[a-zA-Z0-9_-]{6,64}$/.test(dealRoomId)) {
    return isMeeting ? `/deal-room/${dealRoomId}?tab=meetings` : `/deal-room/${dealRoomId}`;
  }

  const safeAction = sanitizeInternalRoute(notification.actionUrl);
  if (safeAction) {
    if (safeAction === '/dashboard/meetings' || safeAction === '/dashboard') {
      return getRoleDashboardPath(userRole);
    }
    const dealRoomMatch = /^\/deal-room\/([a-zA-Z0-9_-]+)(?:\?.*)?$/.exec(safeAction);
    if (dealRoomMatch && isMeeting && !safeAction.includes('tab=')) {
      return `/deal-room/${dealRoomMatch[1]}?tab=meetings`;
    }
    return safeAction;
  }

  return getRoleDashboardPath(userRole);
}

export function formatUnreadBadgeCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}

export function formatNotificationIstTimestamp(iso?: string | null): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Just now';
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return `${formatted} IST`;
}

export function filterNotificationsList(
  notifications: AppNotification[],
  filter: NotificationFilter
): AppNotification[] {
  const sorted = [...notifications].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  if (filter === 'unread') {
    return sorted.filter((n) => !n.isRead);
  }
  return sorted;
}
