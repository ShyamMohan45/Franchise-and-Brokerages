'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import { useNotifications } from '@/hooks/useNotifications';
import {
  AppNotification,
  formatUnreadBadgeCount,
  resolveNotificationTargetUrl,
} from '@/lib/notifications';
import { NotificationDropdown } from './NotificationDropdown';

export function NotificationBell() {
  const { user } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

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
  } = useNotifications({ limit: 30 });

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  if (!user) return null;

  const badgeText = formatUnreadBadgeCount(unreadCount);

  const handleSelectNotification = async (notification: AppNotification) => {
    if (!notification.isRead) {
      try {
        await markAsRead(notification._id);
      } catch {
        // Keep navigation functional even if read-marking fails transiently
      }
    }
    setOpen(false);
    const targetUrl = resolveNotificationTargetUrl(notification, user.role);
    router.push(targetUrl);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={
          unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative p-2 rounded-lg text-[#64748B] dark:text-[#A3A3A3] hover:text-[#14243A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-[#171717] transition-colors focus:outline-none focus:ring-2 focus:ring-[#3563FF]"
      >
        <Bell className="w-4 h-4" />
        {badgeText && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center leading-none shadow-sm"
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <NotificationDropdown
          notifications={notifications}
          unreadCount={unreadCount}
          isLoading={isLoading}
          isError={isError}
          isMarkingAll={isMarkingAll}
          markingId={markingId || null}
          onRetry={() => void refetch()}
          onMarkAsRead={(id) => void markAsRead(id)}
          onMarkAllAsRead={() => void markAllAsRead()}
          onSelectNotification={(n) => void handleSelectNotification(n)}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
