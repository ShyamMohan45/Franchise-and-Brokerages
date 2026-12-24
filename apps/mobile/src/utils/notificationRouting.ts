import { AppNotification } from '../types/notification';

export interface MobileRouteTarget {
  pathname: string;
  params?: Record<string, string>;
}

export function isMobileMeetingNotification(notification: AppNotification): boolean {
  const type = String(notification.type || '').toLowerCase();
  if (type.includes('meeting')) return true;
  if (notification.metadata?.meetingId) return true;
  if (notification.metadata?.reminderType) return true;
  const ev = String(notification.metadata?.eventType || '').toLowerCase();
  return ev === 'invite' || ev === 'updated' || ev === 'rescheduled' || ev === 'cancelled';
}

export function resolveMobileNotificationTarget(
  notification: AppNotification,
  userRole?: string | null
): MobileRouteTarget | null {
  const role = String(userRole || '').toLowerCase();
  const isStaff = role === 'broker' || role === 'admin' || role === 'super_admin';
  const isMeeting = isMobileMeetingNotification(notification);

  const dealRoomId =
    typeof notification.metadata?.dealRoomId === 'string'
      ? notification.metadata.dealRoomId.trim()
      : '';

  if (dealRoomId && /^[a-zA-Z0-9_-]{6,64}$/.test(dealRoomId)) {
    return {
      pathname: isMeeting ? '/(deal-room)/[id]/meetings' : '/(deal-room)/[id]',
      params: { id: dealRoomId },
    };
  }

  const actionUrl = typeof notification.actionUrl === 'string' ? notification.actionUrl.trim() : '';
  const dealRoomMatch = /^\/deal-room\/([a-zA-Z0-9_-]+)(?:\?.*)?$/.exec(actionUrl);
  if (dealRoomMatch) {
    return {
      pathname: isMeeting ? '/(deal-room)/[id]/meetings' : '/(deal-room)/[id]',
      params: { id: dealRoomMatch[1] },
    };
  }

  const entityType = String(notification.metadata?.entityType || notification.type || '').toLowerCase();
  const entityId =
    typeof notification.metadata?.entityId === 'string'
      ? notification.metadata.entityId.trim()
      : '';

  if (entityId && /^[a-zA-Z0-9_-]{6,64}$/.test(entityId)) {
    if (entityType.includes('deal_room') || entityType.includes('deal')) {
      return {
        pathname: isMeeting ? '/(deal-room)/[id]/meetings' : '/(deal-room)/[id]',
        params: { id: entityId },
      };
    }
    if (isStaff && entityType.includes('commission')) {
      return {
        pathname: '/(broker)/commission-details/[id]',
        params: { id: entityId },
      };
    }
    if (isStaff && entityType.includes('lead')) {
      return {
        pathname: '/(broker)/lead/[id]',
        params: { id: entityId },
      };
    }
  }

  return null;
}
