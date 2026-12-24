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
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: any) {
        delete ret.emailDispatchedRecipients;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: any) {
        delete ret.emailDispatchedRecipients;
        return ret;
      },
    },
  }
);

meetingSchema.index({ status: 1, scheduledStartTime: 1 });

export const Meeting = model<IMeeting>('Meeting', meetingSchema);
