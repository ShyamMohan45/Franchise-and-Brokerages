import { Schema, model, Document } from 'mongoose';

export interface IRateLimitBucket extends Document {
  key: string;
  count: number;
  windowStart: Date;
  expiresAt: Date;
}

const rateLimitBucketSchema = new Schema<IRateLimitBucket>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
    },
    count: {
      type: Number,
      required: true,
      default: 1,
    },
    windowStart: {
      type: Date,
      required: true,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 },
    },
  },
  {
    timestamps: false,
  }
);

export const RateLimitBucket = model<IRateLimitBucket>('RateLimitBucket', rateLimitBucketSchema);
