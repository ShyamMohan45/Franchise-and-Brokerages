import { Schema, model, Document, Types } from 'mongoose';

export type DealRoomStage =
  | 'discovery_and_nda'
  | 'fdd_and_sop_disclosure'
  | 'territory_and_financials'
  | 'agreement_drafting'
  | 'out_for_signature'
  | 'commercially_confirmed'
  | 'deal_finalized'
  | 'cancelled'
  // CRM Deal stages compatibility
  | 'NEW_ENQUIRY'
  | 'INITIAL_CONTACT'
  | 'QUALIFICATION'
  | 'BRAND_MATCHING'
  | 'MEETING_SCHEDULED'
  | 'NEGOTIATION'
  | 'DUE_DILIGENCE'
  | 'AGREEMENT'
  | 'CLOSED_WON'
  | 'CLOSED_LOST';

export interface ISharedDocument {
  docId: string;
  title: string;
  docType: 'NDA' | 'FDD' | 'SOP' | 'Franchise_Agreement' | 'Financial_Model' | 'Site_Evaluation' | string;
  fileUrl: string;
  uploadedBy: Types.ObjectId;
  accessRoles: Array<string>;
  uploadedAt: Date;
}

export interface IDealRoomMessage {
  sender: Types.ObjectId;
  senderRole: string;
  text: string;
  isInternal?: boolean;
  attachmentUrl?: string;
  createdAt: Date;
}

export interface ISignatureParticipant {
  role: 'franchisor' | 'investor' | 'broker' | 'business_owner' | string;
  userId: Types.ObjectId;
  name: string;
  email: string;
  status: 'pending' | 'signed' | 'declined';
  signedAt?: Date;
  signedVersion?: number;
  confirmationMethod?: string;
  consentAccepted?: boolean;
  agreementDocumentHash?: string;
  otpChallengeId?: Types.ObjectId;
  otpVerifiedAt?: Date;
  declinedAt?: Date;
  declinedReason?: string;
  ipAddress?: string;
}

export interface IAgreementInvalidationEntry {
  invalidatedAt: Date;
  invalidatedBy: Types.ObjectId;
  reason: string;
  previousVersion: number;
  newVersion: number;
}

export interface IDealRoom extends Document {
  deal?: Types.ObjectId;
  dealRef?: Types.ObjectId;
  introduction?: Types.ObjectId;
  franchiseListing: Types.ObjectId;
  franchisor: Types.ObjectId;
  businessOwner?: Types.ObjectId;
  investor: Types.ObjectId;
  broker: Types.ObjectId;
  assignedBroker?: Types.ObjectId;
  roomName: string;
  targetTerritory: string;
  stage: DealRoomStage;
  ndaSigned: boolean;
  ndaSignedAt?: Date;
  ndaStatus?: 'pending' | 'accepted';
  ndaAcceptedBy?: Types.ObjectId;
  ndaAcceptedRole?: string;
  ndaAcceptedAt?: Date;
  ndaAcceptanceMethod?: string;
  ndaVersion?: number;
  ndaIpAddress?: string;
  ndaParticipants?: Array<{
    userId: Types.ObjectId;
    role: string;
    acceptedAt: Date;
    ndaVersion: number;
    method: string;
    ipAddress?: string;
  }>;
  dueDiligenceChecklist?: Types.ObjectId;
  completionPercentage: number;
  outstandingDocumentsCount: number;
  rejectedOrClarificationCount: number;
  legalDisclaimer: string;
  sharedDocuments: ISharedDocument[];
  messages: IDealRoomMessage[];
  signatureRequest: {
    status: 'draft' | 'out_for_signature' | 'commercially_confirmed' | 'completed' | 'cancelled';
    documentTitle: string;
    documentUrl: string;
    agreementVersion?: number;
    agreementDocumentId?: Types.ObjectId;
    agreementDocumentVersion?: number;
    agreementDocumentHash?: string;
    agreementDocumentStatus?: string;
    requireBrokerApproval?: boolean;
    acknowledgmentType?: string;
    participants: ISignatureParticipant[];
    agreementAccessLogs?: Array<{
      userId: Types.ObjectId;
      documentId: Types.ObjectId;
      documentVersion: number;
      documentHash: string;
      agreementVersion: number;
      accessedAt: Date;
    }>;
    invalidationHistory?: IAgreementInvalidationEntry[];
    pendingSideEffects?: Array<{
      effectId: string;
      type: 'audit' | 'notification';
      action: string;
      actorId: string;
      actorRole: string;
      actorEmail?: string;
      recipientId?: string;
      title?: string;
      message?: string;
      agreementVersion: number;
      documentId: string;
      documentVersion: number;
      documentHash: string;
      allConfirmed: boolean;
      confirmedAt: Date;
      attempts: number;
      lastError?: string;
      completedAt?: Date;
    }>;
    commerciallyConfirmedAt?: Date;
    completedAt?: Date;
    cancelledAt?: Date;
    cancelledBy?: Types.ObjectId;
    cancellationReason?: string;
  };
  finalExecution?: {
    status: 'not_submitted' | 'pending_review' | 'approved' | 'rejected';
    documentId?: Types.ObjectId;
    documentVersion?: number;
    documentHash?: string;
    executionMethod?:
      | 'wet_ink_scanned'
      | 'aadhaar_esign'
      | 'docusign'
      | 'notarized_counterpart'
      | 'other_certified';
    executionDate?: Date;
    submittedBy?: Types.ObjectId;
    submittedAt?: Date;
    submissionNotes?: string;
    reviewedBy?: Types.ObjectId;
    reviewedAt?: Date;
    rejectionReason?: string;
    reviewerNotes?: string;
    history?: Array<{
      action: string;
      actor: Types.ObjectId;
      actorRole: string;
      at: Date;
      documentId?: Types.ObjectId;
      documentVersion?: number;
      documentHash?: string;
      executionMethod?: string;
      notes?: string;
    }>;
  };
  financialTerms?: {
    status: 'not_set' | 'proposed' | 'approved' | 'rejected';
    version: number;
    dealValue?: number;
    dealValuePaise?: number;
    franchiseFee?: number;
    franchiseFeePaise?: number;
    calculationBasis: 'deal_value' | 'franchise_fee' | 'fixed';
    currency: string;
    proposalNotes?: string;
    proposedBy?: Types.ObjectId;
    proposedAt?: Date;
    reviewedBy?: Types.ObjectId;
    reviewedAt?: Date;
    reviewNotes?: string;
    rejectionReason?: string;
    boundAgreementVersion?: number;
    history?: Array<{
      action: 'PROPOSED' | 'APPROVED' | 'REJECTED' | 'REMEDIATED';
      version: number;
      dealValue?: number;
      dealValuePaise?: number;
      franchiseFee?: number;
      franchiseFeePaise?: number;
      calculationBasis?: string;
      actor: Types.ObjectId;
      actorRole: string;
      at: Date;
      notes?: string;
    }>;
  };
  dealMilestones: Array<{
    title: string;
    completed: boolean;
    completedAt?: Date;
    deadline?: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const sharedDocSchema = new Schema<ISharedDocument>(
  {
    docId: { type: String, required: true },
    title: { type: String, required: true },
    docType: {
      type: String,
      required: true,
    },
    fileUrl: { type: String, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    accessRoles: [{ type: String }],
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const messageSchema = new Schema<IDealRoomMessage>(
  {
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: {
      type: String,
      required: true,
    },
    text: { type: String, required: true },
    isInternal: { type: Boolean, default: false },
    attachmentUrl: { type: String },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const participantSchema = new Schema<ISignatureParticipant>(
  {
    role: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    status: { type: String, enum: ['pending', 'signed', 'declined'], default: 'pending' },
    signedAt: { type: Date },
    signedVersion: { type: Number },
    confirmationMethod: { type: String, default: 'internal_acknowledgment' },
    consentAccepted: { type: Boolean, default: false },
    agreementDocumentHash: { type: String },
    otpChallengeId: { type: Schema.Types.ObjectId, ref: 'AgreementOtpChallenge' },
    otpVerifiedAt: { type: Date },
    declinedAt: { type: Date },
    declinedReason: { type: String },
    ipAddress: { type: String },
  },
  { _id: false }
);

const invalidationEntrySchema = new Schema<IAgreementInvalidationEntry>(
  {
    invalidatedAt: { type: Date, default: Date.now },
    invalidatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true },
    previousVersion: { type: Number, required: true },
    newVersion: { type: Number, required: true },
  },
  { _id: false }
);

const dealRoomSchema = new Schema<IDealRoom>(
  {
    deal: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerageDeal',
    },
    dealRef: {
      type: Schema.Types.ObjectId,
      ref: 'BrokerageDeal',
      index: true,
    },
    introduction: {
      type: Schema.Types.ObjectId,
      ref: 'IntroductionRequest',
    },
    franchiseListing: {
      type: Schema.Types.ObjectId,
      ref: 'FranchiseListing',
      required: true,
      index: true,
    },
    franchisor: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    businessOwner: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    investor: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    broker: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    assignedBroker: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    roomName: {
      type: String,
      required: true,
      trim: true,
    },
    targetTerritory: {
      type: String,
      required: true,
      trim: true,
    },
    stage: {
      type: String,
      default: 'discovery_and_nda',
      index: true,
    },
    ndaSigned: {
      type: Boolean,
      default: false,
    },
    ndaSignedAt: {
      type: Date,
    },
    ndaStatus: {
      type: String,
      enum: ['pending', 'accepted'],
      default: 'pending',
    },
    ndaAcceptedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    ndaAcceptedRole: {
      type: String,
    },
    ndaAcceptedAt: {
      type: Date,
    },
    ndaAcceptanceMethod: {
      type: String,
    },
    ndaVersion: {
      type: Number,
      default: 1,
    },
    ndaIpAddress: {
      type: String,
    },
    ndaParticipants: [
      {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        role: { type: String, required: true },
        acceptedAt: { type: Date, required: true },
        ndaVersion: { type: Number, default: 1 },
        method: { type: String, default: 'explicit_platform_nda' },
        ipAddress: { type: String },
      },
    ],
    dueDiligenceChecklist: {
      type: Schema.Types.ObjectId,
      ref: 'DueDiligenceChecklist',
    },
    completionPercentage: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    outstandingDocumentsCount: {
      type: Number,
      default: 0,
    },
    rejectedOrClarificationCount: {
      type: Number,
      default: 0,
    },
    legalDisclaimer: {
      type: String,
      default:
        'All deal room files, checklist statuses, and communication items are provided solely for brokerage due diligence facilitation. Nothing within this deal room constitutes legally certified approval, regulatory compliance warranty, or binding statutory execution until executed in writing by legal counsel.',
    },
    sharedDocuments: [sharedDocSchema],
    messages: [messageSchema],
    signatureRequest: {
      status: {
        type: String,
        enum: ['draft', 'out_for_signature', 'commercially_confirmed', 'completed', 'cancelled'],
        default: 'draft',
      },
      documentTitle: { type: String, default: 'Franchise Master Development Agreement' },
      documentUrl: { type: String, default: '' },
      agreementVersion: { type: Number, default: 1 },
      agreementDocumentId: { type: Schema.Types.ObjectId, ref: 'DealDocument' },
      agreementDocumentVersion: { type: Number },
      agreementDocumentHash: { type: String },
      agreementDocumentStatus: { type: String },
      requireBrokerApproval: { type: Boolean, default: false },
      acknowledgmentType: { type: String, default: 'INTERNAL_PLATFORM_ACKNOWLEDGMENT' },
      participants: [participantSchema],
      agreementAccessLogs: [
        {
          userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          documentId: { type: Schema.Types.ObjectId, ref: 'DealDocument', required: true },
          documentVersion: { type: Number, required: true },
          documentHash: { type: String, required: true },
          agreementVersion: { type: Number, required: true },
          accessedAt: { type: Date, default: Date.now },
        },
      ],
      invalidationHistory: [invalidationEntrySchema],
      pendingSideEffects: [
        {
          effectId: { type: String, required: true },
          type: { type: String, enum: ['audit', 'notification'], required: true },
          action: { type: String, required: true },
          actorId: { type: String, required: true },
          actorRole: { type: String, required: true },
          actorEmail: { type: String },
          recipientId: { type: String },
          title: { type: String },
          message: { type: String },
          agreementVersion: { type: Number, required: true },
          documentId: { type: String, required: true },
          documentVersion: { type: Number, required: true },
          documentHash: { type: String, required: true },
          allConfirmed: { type: Boolean, default: false },
          confirmedAt: { type: Date, required: true },
          attempts: { type: Number, default: 0 },
          lastError: { type: String },
          completedAt: { type: Date },
        },
      ],
      commerciallyConfirmedAt: { type: Date },
      completedAt: { type: Date },
      cancelledAt: { type: Date },
      cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
      cancellationReason: { type: String },
    },
    finalExecution: {
      status: {
        type: String,
        enum: ['not_submitted', 'pending_review', 'approved', 'rejected'],
        default: 'not_submitted',
      },
      documentId: { type: Schema.Types.ObjectId, ref: 'DealDocument' },
      documentVersion: { type: Number },
      documentHash: { type: String },
      executionMethod: {
        type: String,
        enum: [
          'wet_ink_scanned',
          'aadhaar_esign',
          'docusign',
          'notarized_counterpart',
          'other_certified',
        ],
      },
      executionDate: { type: Date },
      submittedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      submittedAt: { type: Date },
      submissionNotes: { type: String },
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reviewedAt: { type: Date },
      rejectionReason: { type: String },
      reviewerNotes: { type: String },
      history: [
        {
          action: { type: String, required: true },
          actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          actorRole: { type: String, required: true },
          at: { type: Date, default: Date.now },
          documentId: { type: Schema.Types.ObjectId, ref: 'DealDocument' },
          documentVersion: { type: Number },
          documentHash: { type: String },
          executionMethod: { type: String },
          notes: { type: String },
        },
      ],
    },
    financialTerms: {
      status: {
        type: String,
        enum: ['not_set', 'proposed', 'approved', 'rejected'],
        default: 'not_set',
      },
      version: { type: Number, default: 0 },
      dealValue: { type: Number, min: 0 },
      dealValuePaise: { type: Number, min: 0 },
      franchiseFee: { type: Number, min: 0 },
      franchiseFeePaise: { type: Number, min: 0 },
      calculationBasis: {
        type: String,
        enum: ['deal_value', 'franchise_fee', 'fixed'],
        default: 'deal_value',
      },
      currency: { type: String, default: 'INR' },
      proposalNotes: { type: String },
      proposedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      proposedAt: { type: Date },
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reviewedAt: { type: Date },
      reviewNotes: { type: String },
      rejectionReason: { type: String },
      boundAgreementVersion: { type: Number },
      history: [
        {
          action: {
            type: String,
            enum: ['PROPOSED', 'APPROVED', 'REJECTED', 'REMEDIATED'],
            required: true,
          },
          version: { type: Number, required: true },
          dealValue: { type: Number },
          dealValuePaise: { type: Number },
          franchiseFee: { type: Number },
          franchiseFeePaise: { type: Number },
          calculationBasis: { type: String },
          actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          actorRole: { type: String, required: true },
          at: { type: Date, default: Date.now },
          notes: { type: String },
        },
      ],
    },
    dealMilestones: [
      {
        title: { type: String, required: true },
        completed: { type: Boolean, default: false },
        completedAt: { type: Date },
        deadline: { type: Date },
      },
    ],
  },
  {
    timestamps: true,
  }
);

dealRoomSchema.index({ investor: 1, franchisor: 1 });
dealRoomSchema.index({ broker: 1, stage: 1 });
dealRoomSchema.index(
  { introduction: 1 },
  {
    name: 'uniq_deal_room_introduction',
    unique: true,
    partialFilterExpression: { introduction: { $type: 'objectId' } },
  }
);
dealRoomSchema.index(
  { deal: 1 },
  {
    name: 'uniq_deal_room_deal',
    unique: true,
    partialFilterExpression: { deal: { $type: 'objectId' } },
  }
);

export const DealRoom = model<IDealRoom>('DealRoom', dealRoomSchema);
