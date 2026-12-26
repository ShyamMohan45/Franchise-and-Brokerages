import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { apiClient } from './apiClient';

export interface PushRegistrationResult {
  supported: boolean;
  granted: boolean;
  token?: string;
  reason?: string;
}

/**
 * Configures Android notification channel and foreground presentation behavior,
 * then registers the device's Expo push token with the authenticated backend.
 */
export async function registerDevicePushToken(): Promise<PushRegistrationResult> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'FranchiseBridge Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#14243A',
      });
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      finalStatus = req.status;
    }
    if (finalStatus !== 'granted') {
      return { supported: true, granted: false, reason: 'Permission not granted' };
    }

    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ||
      (Constants as any)?.easConfig?.projectId;
    const tokenRes = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = String(tokenRes?.data || '').trim();
    if (!token) {
      return { supported: true, granted: true, reason: 'Empty Expo push token' };
    }

    await apiClient.post('/notifications/push-token', {
      token,
      platform: Platform.OS,
    });

    return { supported: true, granted: true, token };
  } catch (err: any) {
    return {
      supported: false,
      granted: false,
      reason: err?.message || 'Push registration failed',
    };
  }
}

export async function unregisterDevicePushToken(token?: string): Promise<void> {
  try {
    await apiClient.delete('/notifications/push-token', {
      data: token ? { token } : undefined,
    });
  } catch {
    // Non-fatal on logout
  }
}
