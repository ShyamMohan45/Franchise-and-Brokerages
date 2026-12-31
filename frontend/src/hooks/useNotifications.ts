'use client';

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/providers/AuthProvider';
import {
  AppNotification,
  NotificationPreference,
} from '@/lib/notifications';

export interface NotificationsPayload {
  notifications: AppNotification[];
  unreadCount: number;
}

export function getNotificationsQueryKey(userId?: string | null, limit = 30) {
  return ['notifications', userId || 'anonymous', limit] as const;
}

export function getNotificationPrefsQueryKey(userId?: string | null) {
  return ['notification-preferences', userId || 'anonymous'] as const;
}

export function useNotifications(options?: { limit?: number; includePreferences?: boolean }) {
  const limit = options?.limit ?? 30;
  const includePreferences = Boolean(options?.includePreferences);
  const { user } = useAuth();
  const userId = user?.id || user?._id || null;
  const queryClient = useQueryClient();

  const [isVisible, setIsVisible] = useState<boolean>(true);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setIsVisible(document.visibilityState === 'visible');
    };
    handleVisibility();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const notificationsQuery = useQuery<NotificationsPayload>({
    queryKey: getNotificationsQueryKey(userId, limit),
    enabled: Boolean(userId),
    queryFn: async () => {
      const res = await api.get<NotificationsPayload>(`/notifications?limit=${limit}`);
      return {
        notifications: res.data?.notifications || [],
        unreadCount: typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : 0,
      };
    },
    refetchOnWindowFocus: Boolean(userId),
    refetchInterval: userId && isVisible ? 45000 : false,
    staleTime: 15000,
  });

  const preferencesQuery = useQuery<NotificationPreference | null>({
    queryKey: getNotificationPrefsQueryKey(userId),
    enabled: Boolean(userId) && includePreferences,
    queryFn: async () => {
      const res = await api.get<NotificationPreference>('/notifications/preferences');
      return res.data || null;
    },
    staleTime: 60000,
  });

  const markAsReadMutation = useMutation({
    mutationFn: async (notificationId: string) => {
      await api.patch(`/notifications/${notificationId}/read`, {});
      return notificationId;
    },
    onSuccess: (notificationId) => {
      queryClient.setQueriesData<NotificationsPayload>(
        { queryKey: ['notifications', userId || 'anonymous'] },
        (old) => {
          if (!old) return old;
          const target = old.notifications.find((n) => n._id === notificationId);
          const wasUnread = target && !target.isRead;
          return {
            notifications: old.notifications.map((n) =>
              n._id === notificationId ? { ...n, isRead: true } : n
            ),
            unreadCount: wasUnread ? Math.max(0, old.unreadCount - 1) : old.unreadCount,
          };
        }
      );
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: async () => {
      await api.post('/notifications/read-all', {});
    },
    onSuccess: () => {
      queryClient.setQueriesData<NotificationsPayload>(
        { queryKey: ['notifications', userId || 'anonymous'] },
        (old) => {
          if (!old) return old;
          return {
            notifications: old.notifications.map((n) => ({ ...n, isRead: true })),
            unreadCount: 0,
          };
        }
      );
    },
  });

  const updatePreferencesMutation = useMutation({
    mutationFn: async (patch: Partial<NotificationPreference>) => {
      const res = await api.put<NotificationPreference>('/notifications/preferences', patch);
      return res.data;
    },
    onSuccess: (updated) => {
      if (updated) {
        queryClient.setQueryData(getNotificationPrefsQueryKey(userId), updated);
      }
    },
  });

  return {
    notifications: notificationsQuery.data?.notifications || [],
    unreadCount: notificationsQuery.data?.unreadCount ?? 0,
    isLoading: notificationsQuery.isLoading,
    isFetching: notificationsQuery.isFetching,
    isError: notificationsQuery.isError,
    error: notificationsQuery.error,
    refetch: notificationsQuery.refetch,
    markAsRead: markAsReadMutation.mutateAsync,
    markingId: markAsReadMutation.isPending ? markAsReadMutation.variables : null,
    markAllAsRead: markAllAsReadMutation.mutateAsync,
    isMarkingAll: markAllAsReadMutation.isPending,
    preferences: preferencesQuery.data || null,
    isLoadingPreferences: preferencesQuery.isLoading,
    updatePreferences: updatePreferencesMutation.mutateAsync,
    isUpdatingPreferences: updatePreferencesMutation.isPending,
  };
}
