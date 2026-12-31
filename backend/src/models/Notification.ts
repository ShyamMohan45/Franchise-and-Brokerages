import { Schema, model, Document, Types } from 'mongoose';

export type NotificationType =
  | 'application_received'
  | 'application_status'
  | 'document_approved'
  | 'document_review_requested'
  | 'meeting_invite'
  | 'deal_stage_changed'
  | 'system_announcement'
  | 'application'
  | 'meeting'
  | 'document'
  | 'system'
  | 'deal'
  | 'task'
  | 'TASK_ASSIGNED'
  // Introduction & Connection workflow
  | 'introduction_request'
  | 'introduction_accepted'
  | 'introduction_mutually_accepted'
  | 'introduction_rejected'
  | 'application_shortlisted'
  | 'application_rejected'
  | 'broker_assigned'
  | 'deal_room_created'
  // Milestone 7 notification types
  | 'new_enquiry'
  | 'lead_assigned'
  | 'broker_followup'
  | 'upcoming_meeting'
  | 'document_submission'
  | 'due_diligence_update'
  | 'commission_due'
  | 'commission_payment_received'
  | 'task_reminder'
  // Phase C payment & invoicing events
  | 'invoice_issued'
  | 'payment_successful'
  | 'payment_failed'
  | 'payment_pending'
  | 'payment_verified'
  | 'refund_processed'
  | 'payment_due_upcoming'
  | 'payment_overdue'
  // Phase D.7.7 broker compensation & payout notifications
  | 'broker_earning_credited'
  | 'payout_requested'
  | 'payout_approved'
  | 'payout_rejected'
  | 'payout_settled'
  | 'broker_refund_adjustment';

export interface INotification extends Document {
  recipient: Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl?: string;
  isRead: boolean;
  priority?: 'low' | 'normal' | 'high';
  metadata?: Record<string, any>;
  dedupKey?: string;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: [
        'application_received',
        'application_status',
        'document_approved',
        'document_review_requested',
        'meeting_invite',
        'deal_stage_changed',
        'system_announcement',
        'application',
        'meeting',
        'document',
        'system',
        'deal',
        'task',
        'TASK_ASSIGNED',
        // Introduction & Connection workflow
        'introduction_request',
        'introduction_accepted',
        'introduction_mutually_accepted',
        'introduction_rejected',
        'application_shortlisted',
        'application_rejected',
        'broker_assigned',
        'deal_room_created',
        // Milestone 7 types
        'new_enquiry',
        'lead_assigned',
        'broker_followup',
        'upcoming_meeting',
        'document_submission',
        'due_diligence_update',
        'commission_due',
        'commission_payment_received',
        'task_reminder',
        'invoice_issued',
        'payment_successful',
        'payment_failed',
        'payment_pending',
        'payment_verified',
        'refund_processed',
        'payment_due_upcoming',
        'payment_overdue',
        'broker_earning_credited',
        'payout_requested',
        'payout_approved',
        'payout_rejected',
        'payout_settled',
        'broker_refund_adjustment',
      ],
      default: 'system',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    actionUrl: {
      type: String,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high'],
      default: 'normal',
    },
    metadata: {
      type: Schema.Types.Mixed,
    },
    dedupKey: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
notificationSchema.index(
  { dedupKey: 1 },
  {
    name: 'uniq_notification_dedup',
    unique: true,
    partialFilterExpression: { dedupKey: { $type: 'string' } },
  }
);

export const Notification = model<INotification>('Notification', notificationSchema);
