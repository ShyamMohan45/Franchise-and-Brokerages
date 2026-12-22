import { Schema, model, Document, Types } from 'mongoose';

export type ApplicationStatus =
  | 'NEW'
  | 'ASSIGNED'
  | 'CONTACTED'
  | 'QUALIFIED'
  | 'IN_PROGRESS'
  | 'CONVERTED'
  | 'CLOSED'
  | 'submitted'
  | 'under_review'
  | 'shortlisted'
  | 'vetted_by_broker'
  | 'introduced_to_owner'
  | 'in_discussion'
  | 'documentation_review'
  | 'negotiation'
  | 'approved_for_deal'
  | 'deal_closed'
  | 'rejected'
  | 'withdrawn';

export interface IFranchiseApplication extends Document {
  referenceNumber: string;
  franchise: Types.ObjectId;
  brandName?: string;
  opportunityTitle?: string;
  investorUser: Types.ObjectId;
  investorProfile: Types.ObjectId;
  businessOwnerUser: Types.ObjectId;
  proposedLocationCity: string;
  proposedLocationState?: string;
  unitsInterested: number;
  investmentBudget: number;
  investmentBudgetPaise: number;
  availableLiquidCapital: number;
  availableLiquidCapitalPaise: number;
  timeline: string;
  businessBackgroundSummary: string;
  additionalMessage?: string;
  status: ApplicationStatus;
  statusHistory: Array<{
    status: ApplicationStatus;
    changedBy: Types.ObjectId;
    note?: string;
    timestamp: Date;
  }>;
  brokerNotes?: string;
  internalNotes?: string;
  assignedBroker?: Types.ObjectId;
  ownerFeedbackNotes?: string;
  relatedLead?: Types.ObjectId;
  introductionRequest?: Types.ObjectId;
  brokerageDeal?: Types.ObjectId;
  dealRoom?: Types.ObjectId;
  rejectionReason?: string;
  rejectedAt?: Date;
  rejectedBy?: Types.ObjectId;
  shortlistedAt?: Date;
  shortlistedBy?: Types.ObjectId;
  acceptedAt?: Date;
  acceptedBy?: Types.ObjectId;
  privacyConsentGiven: boolean;
  privacyConsentAt?: Date;
  privacyConsentActor?: Types.ObjectId;
  ndaSigned: boolean;
  activeApplicationKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const franchiseApplicationSchema = new Schema<IFranchiseApplication>(
  {
    referenceNumber: {
      type: String,
      unique: true,
      index: true,
    },
    franchise: {
      type: Schema.Types.ObjectId,
      ref: 'FranchiseListing',
      required: true,
      index: true,
    },
    brandName: {
      type: String,
      trim: true,
    },
    opportunityTitle: {
      type: String,
      trim: true,
    },
    investorUser: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    investorProfile: {
      type: Schema.Types.ObjectId,
      ref: 'InvestorProfile',
      required: true,
    },
    businessOwnerUser: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    proposedLocationCity: {
      type: String,
      required: true,
      trim: true,
    },
    proposedLocationState: {
      type: String,
      trim: true,
    },
    unitsInterested: {
      type: Number,
      required: true,
      default: 1,
    },
    investmentBudget: {
      type: Number,
      required: true,
    },
    investmentBudgetPaise: {
      type: Number,
      default: 0,
    },
    availableLiquidCapital: {
      type: Number,
      required: true,
    },
    availableLiquidCapitalPaise: {
      type: Number,
      default: 0,
    },
    timeline: {
      type: String,
      required: true,
    },
    businessBackgroundSummary: {
      type: String,
      required: true,
    },
    additionalMessage: {
      type: String,
    },
    status: {
      type: String,
      enum: [
        'NEW',
        'ASSIGNED',
        'CONTACTED',
        'QUALIFIED',
        'IN_PROGRESS',
        'CONVERTED',
        'CLOSED',
        'submitted',
        'under_review',
        'shortlisted',
        'vetted_by_broker',
        'introduced_to_owner',
        'in_discussion',
        'documentation_review',
        'negotiation',
        'approved_for_deal',
        'deal_closed',
        'rejected',
        'withdrawn',
      ],
      default: 'NEW',
      index: true,
    },
    statusHistory: [
      {
        status: { type: String, required: true },
        changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        note: { type: String },
        timestamp: { type: Date, default: Date.now },
      },
    ],
    brokerNotes: { type: String },
    internalNotes: { type: String },
    assignedBroker: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    ownerFeedbackNotes: { type: String },
    relatedLead: { type: Schema.Types.ObjectId, ref: 'Lead', index: true },
    introductionRequest: { type: Schema.Types.ObjectId, ref: 'IntroductionRequest', index: true },
    brokerageDeal: { type: Schema.Types.ObjectId, ref: 'BrokerageDeal', index: true },
    dealRoom: { type: Schema.Types.ObjectId, ref: 'DealRoom', index: true },
    rejectionReason: { type: String, trim: true },
    rejectedAt: { type: Date },
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    shortlistedAt: { type: Date },
    shortlistedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    acceptedAt: { type: Date },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    privacyConsentGiven: { type: Boolean, default: true },
    privacyConsentAt: { type: Date },
    privacyConsentActor: { type: Schema.Types.ObjectId, ref: 'User' },
    ndaSigned: { type: Boolean, default: false },
    activeApplicationKey: { type: String },
  },
  {
    timestamps: true,
  }
);

franchiseApplicationSchema.index({ franchise: 1, investorUser: 1 });
franchiseApplicationSchema.index(
  { activeApplicationKey: 1 },
  {
    name: 'uniq_active_application_pair',
    unique: true,
    partialFilterExpression: { activeApplicationKey: { $type: 'string' } },
  }
);

franchiseApplicationSchema.pre('save', function (next) {
  if (!this.referenceNumber) {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    this.referenceNumber = `ENQ-${today}-${rand}`;
  }
  if (this.investmentBudget !== undefined) {
    this.investmentBudgetPaise = Math.round(Number(this.investmentBudget) * 100);
  }
  if (this.availableLiquidCapital !== undefined) {
    this.availableLiquidCapitalPaise = Math.round(Number(this.availableLiquidCapital) * 100);
  }
  next();
});

export const FranchiseApplication = model<IFranchiseApplication>('FranchiseApplication', franchiseApplicationSchema);
export const Enquiry = FranchiseApplication;
export type IEnquiry = IFranchiseApplication;
