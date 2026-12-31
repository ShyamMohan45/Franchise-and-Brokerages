import { Schema, model, Document, Types } from 'mongoose';

export type UserRole =
  | 'guest'
  | 'business_owner'
  | 'brand_owner'
  | 'investor'
  | 'broker'
  | 'admin'
  | 'super_admin';

export type UserStatus = 'active' | 'pending_verification' | 'suspended';

export interface IUser extends Document {
  readonly id?: string; // Mongoose virtual derived from _id
  email: string;
  passwordHash: string;
  fullName: string;
  phone?: string;
  normalizedPhone?: string;
  role: UserRole;
  status: UserStatus;
  tokenVersion: number;
  avatarUrl?: string;
  emailVerified: boolean;
  businessProfile?: Types.ObjectId;
  investorProfile?: Types.ObjectId;
  lastLoginAt?: Date;
  expoPushTokens?: Array<{
    token: string;
    platform?: string;
    deviceId?: string;
    updatedAt: Date;
  }>;
  refreshTokenHash?: string;
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  emailVerificationToken?: string;
  verificationTokenExpires?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    normalizedPhone: {
      type: String,
      select: false,
    },
    role: {
      type: String,
      enum: [
        'guest',
        'business_owner',
        'brand_owner',
        'investor',
        'broker',
        'admin',
        'super_admin',
      ],
      default: 'business_owner',
      index: true,
    },
    status: {
      type: String,
      enum: ['active', 'pending_verification', 'suspended'],
      default: 'active',
      index: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    avatarUrl: {
      type: String,
    },
    emailVerified: {
      type: Boolean,
      default: true,
    },
    businessProfile: {
      type: Schema.Types.ObjectId,
      ref: 'BusinessProfile',
    },
    investorProfile: {
      type: Schema.Types.ObjectId,
      ref: 'InvestorProfile',
    },
    lastLoginAt: {
      type: Date,
    },
    expoPushTokens: {
      type: [
        {
          token: { type: String, required: true },
          platform: { type: String },
          deviceId: { type: String },
          updatedAt: { type: Date, default: Date.now },
        },
      ],
      select: false,
      default: [],
    },
    refreshTokenHash: {
      type: String,
      select: false,
    },
    passwordResetToken: {
      type: String,
      select: false,
      index: true,
    },
    passwordResetExpires: {
      type: Date,
      select: false,
    },
    emailVerificationToken: {
      type: String,
      select: false,
      index: true,
    },
    verificationTokenExpires: {
      type: Date,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

userSchema.pre('validate', function () {
  if (typeof this.phone === 'string' && this.phone.trim().length > 0) {
    const digits = this.phone.replace(/\D/g, '');
    this.normalizedPhone = digits.length >= 7 ? digits : undefined;
  } else {
    this.normalizedPhone = undefined;
  }
});

// Database-level uniqueness safeguard: at most one super_admin can exist
userSchema.index(
  { role: 1 },
  {
    unique: true,
    partialFilterExpression: { role: 'super_admin' },
    name: 'unique_super_admin_role',
  }
);

// Database-level uniqueness safeguard: prevent concurrent duplicate phone registrations
userSchema.index(
  { normalizedPhone: 1 },
  {
    unique: true,
    partialFilterExpression: { normalizedPhone: { $type: 'string' } },
    name: 'uniq_user_normalized_phone',
  }
);

export const User = model<IUser>('User', userSchema);
