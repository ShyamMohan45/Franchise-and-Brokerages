'use client';

import WhatsAppAlerts from '@/components/WhatsAppAlerts';
import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  CheckCheck,
  RefreshCw,
  AlertCircle,
  SlidersHorizontal,
  ArrowLeft,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import { useNotifications } from '@/hooks/useNotifications';
import {
  AppNotification,
  NotificationFilter,
  NotificationPreference,
  filterNotificationsList,
  getRoleDashboardPath,
  resolveNotificationTargetUrl,
} from '@/lib/notifications';
import { NotificationItem } from '@/components/notifications/NotificationItem';

const PREFERENCE_TOGGLES: Array<{
  key: keyof Pick<
    NotificationPreference,
    | 'meetingReminders'
    | 'emailNotifications'
    | 'inAppNotifications'
    | 'dealAlerts'
    | 'documentAlerts'
    | 'diligenceAlerts'
    | 'leadAlerts'
    | 'commissionAlerts'
  >;
  label: string;
  description: string;
}> = [
  {
    key: 'meetingReminders',
    label: 'Meeting Reminders (24h & 1h)',
    description: 'Receive automated reminders before scheduled negotiation sessions.',
  },
  {
    key: 'emailNotifications',
    label: 'Email Notifications',
    description: 'Deliver eligible alerts and reminders to your registered email.',
  },
  {
    key: 'inAppNotifications',
    label: 'In-App Notifications',
    description: 'Show alerts inside the Dealbranzo Notification Center.',
  },
  {
    key: 'dealAlerts',
    label: 'Deal Room & Stage Updates',
    description: 'Alerts when deal stages, agreements, or rooms are updated.',
  },
  {
    key: 'documentAlerts',
    label: 'Document Vault Updates',
    description: 'Alerts for confidential document uploads and approvals.',
  },
  {
    key: 'diligenceAlerts',
    label: 'Due Diligence Updates',
    description: 'Checklist review and clarification notifications.',
  },
  {
    key: 'leadAlerts',
    label: 'Enquiry & Introduction Alerts',
    description: 'Notifications for new applications and mutual introductions.',
  },
  {
    key: 'commissionAlerts',
    label: 'Commission & Payment Alerts',
    description: 'Invoice, payment verification, and commission updates.',
  },
];

export default function NotificationsPage() {
  const router = useRouter();
  const { user, isLoading: authLoading } = useAuth();
  const [limit, setLimit] = useState(30);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [prefError, setPrefError] = useState('');

  const {
    notifications,
    unreadCount,
    isLoading,
    isError,
    isMarkingAll,
    markingId,
    refetch,
    markAsRead,
    markAllAsRead,
    preferences,
    isLoadingPreferences,
    updatePreferences,
    isUpdatingPreferences,
  } = useNotifications({ limit, includePreferences: true });

  const filtered = useMemo(
    () => filterNotificationsList(notifications, filter),
    [notifications, filter]
  );

  const handleSelect = async (notification: AppNotification) => {
    if (!notification.isRead) {
      try {
        await markAsRead(notification._id);
      } catch {
        // Proceed with navigation
      }
    }
    router.push(resolveNotificationTargetUrl(notification, user?.role));
  };

  const handleTogglePreference = async (
    key: (typeof PREFERENCE_TOGGLES)[number]['key']
  ) => {
    if (!preferences || isUpdatingPreferences) return;
    setPrefError('');
    try {
      await updatePreferences({ [key]: !preferences[key] });
    } catch (err: any) {
      setPrefError(err?.message || 'Unable to update notification preference.');
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 text-center text-sm text-[#64748B]">
        Loading notifications...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <Bell className="w-10 h-10 text-[#3563FF] mx-auto" />
        <h1 className="text-xl font-bold text-[#14243A] dark:text-white">
          Sign in to view notifications
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#A3A3A3]">
          Your meeting invitations, reminders, and deal room alerts are private to your account.
        </p>
        <Link href="/login" className="btn-primary inline-flex py-2.5 px-5 text-sm font-semibold">
          Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href={getRoleDashboardPath(user.role)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3563FF] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Dashboard
          </Link>
          <h1 className="text-2xl font-bold text-[#14243A] dark:text-white flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-[#3563FF]" />
            Notification Center
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
            All timestamps displayed in India Standard Time (IST).
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            disabled={isMarkingAll}
            onClick={() => void markAllAsRead()}
            className="btn-primary py-2 px-4 text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
          >
            <CheckCheck className="w-4 h-4" />
            {isMarkingAll ? 'Marking all...' : `Mark All Read (${unreadCount})`}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Notifications Feed */}
        <div className="lg:col-span-2 surface-card overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E7ECF2] dark:border-[#262626] flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] dark:bg-[#0B0B0B]">
            <div className="flex items-center gap-2">
              {(['all', 'unread'] as NotificationFilter[]).map((tab) => {
                const active = filter === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#14243A] text-white dark:bg-[#3563FF]'
                        : 'text-[#64748B] dark:text-[#A3A3A3] hover:bg-white dark:hover:bg-[#171717]'
                    }`}
                  >
                    {tab === 'all' ? `All (${notifications.length})` : `Unread (${unreadCount})`}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void refetch()}
              className="text-xs font-semibold text-[#64748B] hover:text-[#14243A] dark:text-[#A3A3A3] dark:hover:text-white inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>

          {isLoading ? (
            <div className="p-6 space-y-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-start gap-3 animate-pulse">
                  <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 bg-slate-200 dark:bg-slate-800 rounded w-2/3" />
                    <div className="h-3 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : isError ? (
            <div className="p-10 text-center space-y-3">
              <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
              <p className="text-sm font-semibold text-[#14243A] dark:text-white">
                Failed to load notifications
              </p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="btn-secondary py-2 px-4 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Bell className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-[#14243A] dark:text-white">
                {filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
              </p>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                {filter === 'unread'
                  ? 'All caught up!'
                  : 'Notifications from your Deal Rooms, meetings, and enquiries will appear here.'}
              </p>
            </div>
          ) : (
            <div>
              {filtered.map((n) => (
                <NotificationItem
                  key={n._id}
                  notification={n}
                  isMarking={markingId === n._id}
                  onMarkAsRead={(id) => void markAsRead(id)}
                  onSelect={(item) => void handleSelect(item)}
                />
              ))}

              {notifications.length >= limit && limit < 100 && (
                <div className="p-4 text-center border-t border-[#E7ECF2] dark:border-[#262626]">
                  <button
                    type="button"
                    onClick={() => setLimit((prev) => prev + 30)}
                    className="btn-secondary py-2 px-4 text-xs font-semibold"
                  >
                    Load Older Notifications
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Notification Preferences */}
        <div className="surface-card p-5 space-y-4 self-start">
          <div className="flex items-center gap-2 pb-3 border-b border-[#E7ECF2] dark:border-[#262626]">
            <SlidersHorizontal className="w-4 h-4 text-[#3563FF]" />
            <h2 className="text-sm font-bold text-[#14243A] dark:text-white">
              Notification Preferences
            </h2>
          </div>

          <WhatsAppAlerts key={user.id || user._id} admin={user.role === "admin" || user.role === "super_admin"} />
          {prefError && (
            <div className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2.5 rounded-lg">
              {prefError}
            </div>
          )}

          {isLoadingPreferences || !preferences ? (
            <div className="space-y-3 animate-pulse">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 bg-slate-100 dark:bg-slate-800 rounded-lg" />
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {PREFERENCE_TOGGLES.map((item) => {
                const enabled = Boolean(preferences[item.key]);
                return (
                  <label
                    key={item.key}
                    className="flex items-start justify-between gap-3 p-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-[#F8FAFC] dark:bg-[#0E0E0E] cursor-pointer"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-[#14243A] dark:text-white">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
                        {item.description}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={isUpdatingPreferences}
                      onChange={() => void handleTogglePreference(item.key)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-[#3563FF] focus:ring-[#3563FF]"
                    />
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
