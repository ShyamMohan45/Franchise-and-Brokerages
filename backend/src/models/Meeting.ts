import { Schema, model, Document, Types } from 'mongoose';

export type MeetingStatus =
  | 'requested'
  | 'scheduled'
  | 'rescheduled'
  | 'completed'
  | 'cancelled'
  | 'no_show';
export type MeetingType =
  | 'franchise_intro'
  | 'fdd_review'
  | 'sop_consultation'
  | 'negotiation'
  | 'deal_closing'
  | 'readiness_audit';

export interface IRescheduleHistoryEntry {
  version: number;
  previousStartTime: Date;
  previousEndTime: Date;
  newStartTime: Date;
  newEndTime: Date;
  previousMeetingUrl?: string;
  newMeetingUrl?: string;
  reason: string;
  changedBy: Types.ObjectId;
  changedByRole: string;
  changedAt: Date;
}

export type ReminderType = '24h' | '1h';
export type ReminderChannel = 'email' | 'in_app';
export type ReminderDeliveryStatus = 'claimed' | 'sent' | 'failed' | 'exhausted';
export type ReminderFailureClass = 'transient' | 'permanent' | 'timeout';

export interface IMeetingReminderDelivery {
  reminderType: ReminderType;
  scheduleRevision: number;
  scheduledStartTime: Date;
  recipient: Types.ObjectId;
  channel: ReminderChannel;
  claimKey: string;
  status: ReminderDeliveryStatus;
  leaseToken: string;
  leaseExpiresAt: Date;
  attempts: number;
  nextRetryAt?: Date;
  sentAt?: Date;
  lastAttemptAt?: Date;
  failureClass?: ReminderFailureClass;
  lastError?: string;
}

export interface IMeeting extends Document {
  title: string;
  meetingType: MeetingType;
  organizer: Types.ObjectId;
  participants: Types.ObjectId[];
  relatedFranchise?: Types.ObjectId;
  relatedApplication?: Types.ObjectId;
  relatedDeal?: Types.ObjectId;
  dealRoom?: Types.ObjectId;
  relatedLead?: Types.ObjectId;
  scheduledStartTime: Date;
  scheduledEndTime: Date;
  status: MeetingStatus;
  meetingVersion: number;
  scheduleRevision: number;
  scheduleUpdatedAt?: Date;
  rescheduleHistory: IRescheduleHistoryEntry[];
  cancellationReason?: string;
  cancelledBy?: Types.ObjectId;
  cancelledAt?: Date;
  completedAt?: Date;
  completedBy?: Types.ObjectId;
  noShowAt?: Date;
  noShowBy?: Types.ObjectId;
  meetingUrl?: string;
  locationDetails?: string;
  agenda: string;
  notes?: string;
  actionItems?: string[];
  emailDispatchedRecipients?: string[];
  reminderDeliveries?: IMeetingReminderDelivery[];
  createdAt: Date;
  updatedAt: Date;
}

const meetingSchema = new Schema<IMeeting>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    meetingType: {
      type: String,
      enum: [
        'franchise_intro',
        'fdd_review',
        'sop_consultation',
        'negotiation',
        'deal_closing',
        'readiness_audit',
      ],
      required: true,
    },
    organizer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    participants: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true,
      },
    ],
    relatedFranchise: {
      type: Schema.Types.ObjectId,
      ref: 'FranchiseListing',
    },
    relatedApplication: {
      type: Schema.Types.ObjectId,
      ref: 'FranchiseApplication',
    },
    relatedDeal: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerageDeal',
    },
    dealRoom: {
      type: Schema.Types.ObjectId,
      ref: 'DealRoom',
      index: true,
    },
    relatedLead: {
      type: Schema.Types.ObjectId,
      ref: 'Lead',
    },
    scheduledStartTime: {
      type: Date,
      required: true,
      index: true,
    },
    scheduledEndTime: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: ['requested', 'scheduled', 'rescheduled', 'completed', 'cancelled', 'no_show'],
      default: 'requested',
      index: true,
    },
    meetingVersion: {
      type: Number,
      default: 1,
    },
    scheduleRevision: {
      type: Number,
      default: 1,
    },
    scheduleUpdatedAt: {
      type: Date,
    },
    rescheduleHistory: [
      {
        version: { type: Number, required: true },
        previousStartTime: { type: Date, required: true },
        previousEndTime: { type: Date, required: true },
        newStartTime: { type: Date, required: true },
        newEndTime: { type: Date, required: true },
        previousMeetingUrl: { type: String },
        newMeetingUrl: { type: String },
        reason: { type: String, required: true },
        changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        changedByRole: { type: String, required: true },
        changedAt: { type: Date, default: Date.now },
      },
    ],
    cancellationReason: { type: String },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: { type: Date },
    completedAt: { type: Date },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    noShowAt: { type: Date },
    noShowBy: { type: Schema.Types.ObjectId, ref: 'User' },
    meetingUrl: {
      type: String,
    },
    locationDetails: {
      type: String,
    },
    agenda: {
      type: String,
      required: true,
    },
    notes: {
      type: String,
    },
    actionItems: [{ type: String }],
    emailDispatchedRecipients: {
      type: [String],
      default: [],
      select: false,
    },
    reminderDeliveries: {
      type: [
        {
          reminderType: { type: String, enum: ['24h', '1h'], required: true },
          scheduleRevision: { type: Number, required: true },
          scheduledStartTime: { type: Date, required: true },
          recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          channel: { type: String, enum: ['email', 'in_app'], required: true },
          claimKey: { type: String, required: true },
          status: {
            type: String,
            enum: ['claimed', 'sent', 'failed', 'exhausted'],
            required: true,
          },
          leaseToken: { type: String, required: true },
          leaseExpiresAt: { type: Date, required: true },
          attempts: { type: Number, default: 1 },
          nextRetryAt: { type: Date },
          sentAt: { type: Date },
          lastAttemptAt: { type: Date },
          failureClass: { type: String, enum: ['transient', 'permanent', 'timeout'] },
          lastError: { type: String },
        },
      ],
      default: [],
      select: false,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: any) {
        delete ret.emailDispatchedRecipients;
        delete ret.reminderDeliveries;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: any) {
        delete ret.emailDispatchedRecipients;
        delete ret.reminderDeliveries;
        return ret;
      },
    },
  }
);

meetingSchema.index({ status: 1, scheduledStartTime: 1 });

export const Meeting = model<IMeeting>('Meeting', meetingSchema);
