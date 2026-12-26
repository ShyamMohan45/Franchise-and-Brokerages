import { Schema, model, Document, Types } from 'mongoose';

export type AgreementOtpChallengeStatus =
  | 'pending'
  | 'verifying'
  | 'consumed'
  | 'invalidated'
  | 'locked'
  | 'expired';

export interface IAgreementOtpChallenge extends Document {
  dealRoom: Types.ObjectId;
  userId: Types.ObjectId;
  role: string;
  email: string;
  maskedEmail: string;
  otpHash: string;
  agreementVersion: number;
  agreementDocumentId: Types.ObjectId;
  agreementDocumentVersion: number;
  agreementDocumentHash: string;
  prerequisiteRevision: string;
  status: AgreementOtpChallengeStatus;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  resendAvailableAt: Date;
  windowStartedAt: Date;
  resendsInWindow: number;
  consumedAt?: Date;
  invalidatedAt?: Date;
  invalidatedReason?: string;
  requestIp?: string;
  verifyIp?: string;
  createdAt: Date;
  updatedAt: Date;
}

const agreementOtpChallengeSchema = new Schema<IAgreementOtpChallenge>(
  {
    dealRoom: {
      type: Schema.Types.ObjectId,
      ref: 'DealRoom',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    role: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    maskedEmail: {
      type: String,
      required: true,
    },
    otpHash: {
      type: String,
      required: true,
      select: false,
    },
    agreementVersion: {
      type: Number,
      required: true,
    },
    agreementDocumentId: {
      type: Schema.Types.ObjectId,
      ref: 'DealDocument',
      required: true,
    },
    agreementDocumentVersion: {
      type: Number,
      required: true,
    },
    agreementDocumentHash: {
      type: String,
      required: true,
    },
    prerequisiteRevision: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'verifying', 'consumed', 'invalidated', 'locked', 'expired'],
      default: 'pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    resendAvailableAt: {
      type: Date,
      required: true,
    },
    windowStartedAt: {
      type: Date,
      required: true,
    },
    resendsInWindow: {
      type: Number,
      default: 0,
    },
    consumedAt: {
      type: Date,
    },
    invalidatedAt: {
      type: Date,
    },
    invalidatedReason: {
      type: String,
    },
    requestIp: {
      type: String,
    },
    verifyIp: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

agreementOtpChallengeSchema.index({ dealRoom: 1, userId: 1, status: 1, createdAt: -1 });
agreementOtpChallengeSchema.index({ dealRoom: 1, userId: 1, windowStartedAt: -1 });

export const AgreementOtpChallenge = model<IAgreementOtpChallenge>(
  'AgreementOtpChallenge',
  agreementOtpChallengeSchema
);
