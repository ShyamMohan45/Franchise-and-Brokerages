import { Schema, model, Document, Types } from 'mongoose';

export type WebhookProcessingStatus =
  | 'received'
  | 'processed'
  | 'ignored_duplicate'
  | 'ignored_out_of_order'
  | 'failed';

export interface IWebhookEvent extends Document {
  eventId: string;
  provider: 'razorpay';
  eventType: string;
  signatureVerified: boolean;
  processingStatus: WebhookProcessingStatus;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  gatewayRefundId?: string;
  transactionRef?: Types.ObjectId;
  attempts: number;
  lastError?: string;
  payloadSummary: Record<string, any>;
  processedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const webhookEventSchema = new Schema<IWebhookEvent>(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['razorpay'],
      default: 'razorpay',
    },
    eventType: {
      type: String,
      required: true,
      index: true,
    },
    signatureVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    processingStatus: {
      type: String,
      enum: ['received', 'processed', 'ignored_duplicate', 'ignored_out_of_order', 'failed'],
      default: 'received',
      index: true,
    },
    gatewayOrderId: {
      type: String,
      index: true,
    },
    gatewayPaymentId: {
      type: String,
      index: true,
    },
    gatewayRefundId: {
      type: String,
      index: true,
    },
    transactionRef: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentTransaction',
    },
    attempts: {
      type: Number,
      default: 1,
    },
    lastError: {
      type: String,
    },
    payloadSummary: {
      type: Schema.Types.Mixed,
      default: {},
    },
    processedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

webhookEventSchema.index({ createdAt: -1 });

export const WebhookEvent = model<IWebhookEvent>('WebhookEvent', webhookEventSchema);
