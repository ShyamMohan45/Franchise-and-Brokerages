import { Notification, INotification, NotificationType } from '../models/Notification';
import { PushNotificationService } from './pushNotificationService';
import { Types } from 'mongoose';

export class NotificationService {
  public static async createNotification(params: {
    recipient: Types.ObjectId | string;
    title: string;
    message: string;
    type?: NotificationType;
    actionUrl?: string;
    priority?: 'low' | 'normal' | 'high';
    metadata?: Record<string, any>;
    dedupKey?: string;
  }): Promise<INotification> {
    if (params.dedupKey) {
      return await this.createDeduplicatedNotification({
        ...params,
        dedupKey: params.dedupKey,
      });
    }
    const doc = await Notification.create({
      recipient: params.recipient,
      title: params.title,
      message: params.message,
      type: params.type || 'system',
      actionUrl: params.actionUrl,
      priority: params.priority || 'normal',
      metadata: params.metadata,
      isRead: false,
    });
    void PushNotificationService.dispatchForNotification({
      recipientId: params.recipient,
      title: params.title,
      message: params.message,
      type: params.type,
      actionUrl: params.actionUrl,
    });
    return doc;
  }

  public static async createDeduplicatedNotification(params: {
    dedupKey: string;
    recipient: Types.ObjectId | string;
    title: string;
    message: string;
    type?: NotificationType;
    actionUrl?: string;
    priority?: 'low' | 'normal' | 'high';
    metadata?: Record<string, any>;
  }): Promise<INotification> {
    try {
      const doc = await Notification.findOneAndUpdate(
        { dedupKey: params.dedupKey },
        {
          $setOnInsert: {
            recipient: params.recipient,
            title: params.title,
            message: params.message,
            type: params.type || 'system',
            actionUrl: params.actionUrl,
            priority: params.priority || 'normal',
            metadata: params.metadata,
            dedupKey: params.dedupKey,
            isRead: false,
          },
        },
        { upsert: true, new: true }
      );
      if (doc) {
        void PushNotificationService.dispatchForNotification({
          recipientId: params.recipient,
          title: params.title,
          message: params.message,
          type: params.type,
          actionUrl: params.actionUrl,
          dedupKey: params.dedupKey,
        });
      }
      return doc!;
    } catch (err: any) {
      if (err?.code === 11000) {
        const existing = await Notification.findOne({ dedupKey: params.dedupKey });
        if (existing) return existing;
      }
      throw err;
    }
  }

  public static async getUserNotifications(userId: Types.ObjectId | string, limit = 20) {
    return await Notification.find({ recipient: userId })
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  public static async markAsRead(notificationId: string, userId: Types.ObjectId | string) {
    return await Notification.findOneAndUpdate(
      { _id: notificationId, recipient: userId },
      { isRead: true },
      { new: true }
    );
  }

  public static async markAllAsRead(userId: Types.ObjectId | string) {
    return await Notification.updateMany({ recipient: userId, isRead: false }, { isRead: true });
  }
}
