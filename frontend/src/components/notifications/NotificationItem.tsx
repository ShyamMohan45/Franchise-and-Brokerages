'use client';

import React from 'react';
import {
  Calendar,
  Clock,
  FileText,
  Briefcase,
  CheckCircle2,
  UserCheck,
  CreditCard,
  Bell,
  Check,
} from 'lucide-react';
import {
  AppNotification,
  formatNotificationIstTimestamp,
} from '@/lib/notifications';

interface NotificationItemProps {
  notification: AppNotification;
  onSelect: (notification: AppNotification) => void;
  onMarkAsRead?: (id: string) => void;
  isMarking?: boolean;
  compact?: boolean;
}

function getNotificationIcon(type: string) {
  const t = (type || '').toLowerCase();
  if (t.includes('upcoming_meeting')) {
    return {
      icon: Clock,
      bg: 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400',
    };
  }
  if (t.includes('meeting')) {
    return {
      icon: Calendar,
      bg: 'bg-blue-50 dark:bg-blue-950/50 text-[#3563FF] dark:text-blue-400',
    };
  }
  if (t.includes('document') || t.includes('diligence')) {
    return {
      icon: FileText,
      bg: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400',
    };
  }
  if (t.includes('commission') || t.includes('payment') || t.includes('invoice')) {
    return {
      icon: CreditCard,
      bg: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400',
    };
  }
  if (t.includes('introduction') || t.includes('broker')) {
    return {
      icon: UserCheck,
      bg: 'bg-teal-50 dark:bg-teal-950/50 text-[#159D8B] dark:text-teal-400',
    };
  }
  if (t.includes('deal') || t.includes('lead')) {
    return {
      icon: Briefcase,
      bg: 'bg-slate-100 dark:bg-slate-800 text-[#14243A] dark:text-slate-300',
    };
  }
  if (t.includes('approved') || t.includes('application')) {
    return {
      icon: CheckCircle2,
      bg: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400',
    };
  }
  return {
    icon: Bell,
    bg: 'bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400',
  };
}

export function NotificationItem({
  notification,
  onSelect,
  onMarkAsRead,
  isMarking = false,
  compact = false,
}: NotificationItemProps) {
  const { icon: Icon, bg } = getNotificationIcon(notification.type);
  const isUnread = !notification.isRead;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(notification)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(notification);
        }
      }}
      className={`w-full text-left transition-colors cursor-pointer border-b last:border-b-0 border-[#E7ECF2] dark:border-[#262626] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#3563FF] ${
        compact ? 'px-3.5 py-3' : 'px-4 py-3.5'
      } ${
        isUnread
          ? 'bg-[#EFF4FF]/60 hover:bg-[#EFF4FF] dark:bg-[#141F38]/70 dark:hover:bg-[#182644]'
          : 'bg-white hover:bg-[#F8FAFC] dark:bg-[#101010] dark:hover:bg-[#171717]'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${bg}`}>
          <Icon className="w-4 h-4" />
        </div>

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <p
              className={`text-xs leading-snug line-clamp-2 ${
                isUnread
                  ? 'font-bold text-[#14243A] dark:text-white'
                  : 'font-semibold text-[#334155] dark:text-slate-200'
              }`}
            >
              {notification.title}
            </p>
            {isUnread && (
              <span
                className="w-2 h-2 rounded-full bg-[#3563FF] shrink-0 mt-1.5"
                aria-label="Unread"
              />
            )}
          </div>

          <p className="text-[11px] text-[#64748B] dark:text-[#A3A3A3] line-clamp-2 leading-relaxed">
            {notification.message}
          </p>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[10px] font-medium text-[#64748B] dark:text-slate-400">
              {formatNotificationIstTimestamp(notification.createdAt)}
            </span>

            {isUnread && onMarkAsRead && (
              <button
                type="button"
                disabled={isMarking}
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkAsRead(notification._id);
                }}
                className="text-[10px] font-semibold text-[#3563FF] hover:underline inline-flex items-center gap-0.5 disabled:opacity-50"
              >
                <Check className="w-3 h-3" />
                {isMarking ? 'Marking...' : 'Mark read'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
