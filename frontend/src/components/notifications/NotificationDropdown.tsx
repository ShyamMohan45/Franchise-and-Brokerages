'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck, RefreshCw, AlertCircle, ArrowRight } from 'lucide-react';
import {
  AppNotification,
  NotificationFilter,
  filterNotificationsList,
} from '@/lib/notifications';
import { NotificationItem } from './NotificationItem';

interface NotificationDropdownProps {
  notifications: AppNotification[];
  unreadCount: number;
  isLoading: boolean;
  isError: boolean;
  isMarkingAll: boolean;
  markingId: string | null;
  onRetry: () => void;
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onSelectNotification: (notification: AppNotification) => void;
  onClose: () => void;
}

export function NotificationDropdown({
  notifications,
  unreadCount,
  isLoading,
  isError,
  isMarkingAll,
  markingId,
  onRetry,
  onMarkAsRead,
  onMarkAllAsRead,
  onSelectNotification,
  onClose,
}: NotificationDropdownProps) {
  const [filter, setFilter] = useState<NotificationFilter>('all');

  const filtered = useMemo(
    () => filterNotificationsList(notifications, filter).slice(0, 12),
    [notifications, filter]
  );

  return (
    <div
      role="dialog"
      aria-label="Notifications"
      className="absolute right-0 top-full mt-2 w-[calc(100vw-2rem)] sm:w-96 max-w-md bg-white dark:bg-[#101010] border border-[#E7ECF2] dark:border-[#262626] rounded-2xl shadow-xl dark:shadow-[0_16px_40px_-8px_rgba(0,0,0,0.9)] overflow-hidden z-50"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#E7ECF2] dark:border-[#262626] flex items-center justify-between gap-2 bg-[#F8FAFC] dark:bg-[#0B0B0B]">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-[#14243A] dark:text-white">
            Notifications
          </span>
          {unreadCount > 0 && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
              {unreadCount > 99 ? '99+' : unreadCount} unread
            </span>
          )}
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            disabled={isMarkingAll}
            onClick={onMarkAllAsRead}
            className="text-[11px] font-semibold text-[#3563FF] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            {isMarkingAll ? 'Updating...' : 'Mark all read'}
          </button>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="px-4 py-2 border-b border-[#E7ECF2] dark:border-[#262626] flex items-center gap-2 bg-white dark:bg-[#101010]">
        {(['all', 'unread'] as NotificationFilter[]).map((tab) => {
          const active = filter === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-[#14243A] text-white dark:bg-[#3563FF]'
                  : 'text-[#64748B] dark:text-[#A3A3A3] hover:bg-[#F8FAFC] dark:hover:bg-[#171717]'
              }`}
            >
              {tab === 'all' ? 'All' : 'Unread'}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="max-h-96 overflow-y-auto divide-y divide-[#E7ECF2] dark:divide-[#262626]">
        {isLoading ? (
          <div className="p-4 space-y-3" aria-label="Loading notifications">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex items-start gap-3 animate-pulse">
                <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 bg-slate-200 dark:bg-slate-800 rounded w-3/4" />
                  <div className="h-2.5 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <div className="p-6 text-center space-y-2.5">
            <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
            <p className="text-xs font-semibold text-[#14243A] dark:text-white">
              Unable to load notifications
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3563FF] hover:underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <Bell className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-xs font-semibold text-[#14243A] dark:text-white">
              {filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
            </p>
            <p className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
              {filter === 'unread'
                ? 'You are all caught up.'
                : 'Meeting invites, reminders, and deal updates will appear here.'}
            </p>
          </div>
        ) : (
          filtered.map((n) => (
            <NotificationItem
              key={n._id}
              notification={n}
              compact
              isMarking={markingId === n._id}
              onMarkAsRead={onMarkAsRead}
              onSelect={onSelectNotification}
            />
          ))
        )}
      </div>

      {/* Footer */}
      <div className="px-4 py-2.5 border-t border-[#E7ECF2] dark:border-[#262626] bg-[#F8FAFC] dark:bg-[#0B0B0B] text-center">
        <Link
          href="/notifications"
          onClick={onClose}
          className="text-xs font-semibold text-[#3563FF] hover:underline inline-flex items-center gap-1"
        >
          View all notifications
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}
