import { Types } from 'mongoose';
import { User } from '../models/User';
import { NotificationPreference } from '../models/NotificationPreference';
import { env } from '../config/env';
import { Logger } from '../utils/logger';

export interface ExpoPushMessage {
  to: string;
  sound?: 'default';
  title: string;
  body: string;
  data?: Record<string, any>;
}

export interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

export type ExpoPushTransport = (messages: ExpoPushMessage[]) => Promise<ExpoPushTicket[]>;

const EXPO_PUSH_TOKEN_REGEX = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9._-]+\]$/;
const dispatchedDedupCache = new Set<string>();

let customTransport: ExpoPushTransport | null = null;

export function setExpoPushTransportForTest(transport: ExpoPushTransport | null): void {
  customTransport = transport;
}

export function clearExpoPushDedupCacheForTest(): void {
  dispatchedDedupCache.clear();
}

export function isValidExpoPushToken(token: string): boolean {
  return typeof token === 'string' && EXPO_PUSH_TOKEN_REGEX.test(token.trim());
}

function sanitizePushBody(raw: string): string {
  // Never leak 6-digit OTPs, email addresses, or tokens in lock-screen push previews
  return String(raw || '')
    .replace(/\b\d{6}\b/g, '******')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted-email]')
    .slice(0, 160);
}

async function defaultExpoTransport(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]> {
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Accept-encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(messages),
  });
  if (!response.ok) {
    throw new Error(`Expo Push API returned HTTP ${response.status}`);
  }
  const json: any = await response.json();
  return Array.isArray(json?.data) ? json.data : [];
}

export class PushNotificationService {
  public static async registerToken(params: {
    userId: Types.ObjectId | string;
    token: string;
    platform?: string;
    deviceId?: string;
  }): Promise<{ registered: boolean }> {
    const cleanToken = String(params.token || '').trim();
    if (!isValidExpoPushToken(cleanToken)) {
      throw new Error('Invalid Expo push token format.');
    }

    // Account-switch safety: remove this device token from any other user first
    await User.updateMany(
      { _id: { $ne: params.userId }, 'expoPushTokens.token': cleanToken },
      { $pull: { expoPushTokens: { token: cleanToken } } }
    );

    await User.updateOne(
      { _id: params.userId },
      { $pull: { expoPushTokens: { token: cleanToken } } }
    );

    await User.updateOne(
      { _id: params.userId },
      {
        $push: {
          expoPushTokens: {
            $each: [
              {
                token: cleanToken,
                platform: params.platform ? String(params.platform).slice(0, 32) : undefined,
                deviceId: params.deviceId ? String(params.deviceId).slice(0, 128) : undefined,
                updatedAt: new Date(),
              },
            ],
            $slice: -10,
          },
        },
      }
    );

    return { registered: true };
  }

  public static async unregisterToken(params: {
    userId: Types.ObjectId | string;
    token?: string;
  }): Promise<void> {
    if (params.token) {
      await User.updateOne(
        { _id: params.userId },
        { $pull: { expoPushTokens: { token: String(params.token).trim() } } }
      );
    } else {
      await User.updateOne({ _id: params.userId }, { $set: { expoPushTokens: [] } });
    }
  }

  public static async dispatchForNotification(params: {
    recipientId: Types.ObjectId | string;
    title: string;
    message: string;
    type?: string;
    actionUrl?: string;
    dedupKey?: string;
  }): Promise<{ sentCount: number; skippedReason?: string }> {
    if (!env.EXPO_PUSH_ENABLED && !customTransport) {
      return { sentCount: 0, skippedReason: 'disabled' };
    }

    if (params.dedupKey) {
      const cacheKey = `${params.recipientId.toString()}:${params.dedupKey}`;
      if (dispatchedDedupCache.has(cacheKey)) {
        return { sentCount: 0, skippedReason: 'deduplicated' };
      }
      dispatchedDedupCache.add(cacheKey);
      if (dispatchedDedupCache.size > 2000) {
        dispatchedDedupCache.clear();
      }
    }

    const pref = await NotificationPreference.findOne({ user: params.recipientId }).lean();
    if (pref && pref.inAppNotifications === false) {
      return { sentCount: 0, skippedReason: 'preferences_disabled' };
    }

    const user: any = await User.findById(params.recipientId).select('+expoPushTokens status').lean();
    if (!user || user.status === 'suspended' || !Array.isArray(user.expoPushTokens) || user.expoPushTokens.length === 0) {
      return { sentCount: 0, skippedReason: 'no_tokens' };
    }

    const tokens = user.expoPushTokens
      .map((entry: any) => String(entry?.token || '').trim())
      .filter((t: string) => isValidExpoPushToken(t));

    if (tokens.length === 0) {
      return { sentCount: 0, skippedReason: 'no_valid_tokens' };
    }

    const messages: ExpoPushMessage[] = tokens.map((to: string) => ({
      to,
      sound: 'default',
      title: sanitizePushBody(params.title).slice(0, 80),
      body: sanitizePushBody(params.message),
      data: {
        type: params.type || 'system',
        actionUrl: params.actionUrl || '/notifications',
      },
    }));

    try {
      const transport = customTransport || defaultExpoTransport;
      const tickets = await transport(messages);
      const invalidTokens: string[] = [];
      let sentCount = 0;

      tickets.forEach((ticket, idx) => {
        if (ticket?.status === 'ok') {
          sentCount += 1;
        } else if (ticket?.details?.error === 'DeviceNotRegistered' && tokens[idx]) {
          invalidTokens.push(tokens[idx]);
        }
      });

      if (invalidTokens.length > 0) {
        await User.updateOne(
          { _id: params.recipientId },
          { $pull: { expoPushTokens: { token: { $in: invalidTokens } } } }
        );
      }

      return { sentCount };
    } catch (err: any) {
      Logger.warn('[PushNotificationService] Expo push dispatch failed (non-fatal)', {
        error: err?.message,
        recipientId: params.recipientId.toString(),
      });
      return { sentCount: 0, skippedReason: 'provider_error' };
    }
  }
}
