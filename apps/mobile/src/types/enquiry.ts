export type ApplicationStatus =
  | 'NEW'
  | 'ASSIGNED'
  | 'CONTACTED'
  | 'QUALIFIED'
  | 'IN_PROGRESS'
  | 'CONVERTED'
  | 'CLOSED'
  | 'submitted'
  | 'shortlisted'
  | 'under_review'
  | 'vetted_by_broker'
  | 'introduced_to_owner'
  | 'in_discussion'
  | 'documentation_review'
  | 'negotiation'
  | 'approved_for_deal'
  | 'deal_closed'
  | 'rejected'
  | 'withdrawn';

export interface ActiveBrokerOption {
  _id: string;
  fullName: string;
  email: string;
  phone?: string;
}

export interface FranchiseApplication {
  _id: string;
  referenceNumber: string;
  franchise: {
    _id: string;
    brandName: string;
    logoUrl?: string;
    industry?: string;
    totalInvestmentMin?: number;
    totalInvestmentMax?: number;
    expansionLocations?: string[];
    slug?: string;
  };
  brandName: string;
  opportunityTitle?: string;
  investorUser: {
    _id: string;
    fullName?: string;
    email?: string;
    phone?: string;
    anonymizedId?: string;
    isMasked?: boolean;
  } | string;
  investorProfile?: any;
  businessOwnerUser: string;
  assignedBroker?: {
    _id: string;
    fullName: string;
    email: string;
    phone?: string;
  };
  proposedLocationCity: string;
  proposedLocationState?: string;
  unitsInterested: number;
  investmentBudget: number;
  investmentBudgetPaise?: number;
  availableLiquidCapital: number;
  availableLiquidCapitalPaise?: number;
  timeline: string;
  businessBackgroundSummary?: string;
  additionalMessage?: string;
  privacyConsentGiven: boolean;
  status: ApplicationStatus;
  unifiedStatus?: string;
  rejectionReason?: string;
  isMutuallyConsented?: boolean;
  dealRoomEligible?: boolean;
  introductionSummary?: {
    _id: string;
    referenceNumber: string;
    status: string;
    franchisorConsent?: { consented?: boolean; consentedAt?: string };
    investorConsent?: { consented?: boolean; consentedAt?: string };
    mutuallyAcceptedAt?: string;
    dealRoom?: string;
  } | null;
  dealRoomSummary?: {
    _id: string;
    roomName?: string;
    stage?: string;
    ndaStatus?: string;
    ndaSigned?: boolean;
    completionPercentage?: number;
  } | null;
  leadSummary?: {
    _id: string;
    status?: string;
    qualificationStatus?: string;
    source?: string;
  } | null;
  dealSummary?: {
    _id: string;
    dealTitle?: string;
    stage?: string;
    dealValue?: number;
  } | null;
  statusHistory?: Array<{
    status: string;
    changedBy?: string;
    note?: string;
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateEnquiryPayload {
  franchiseId: string;
  proposedLocationCity: string;
  proposedLocationState?: string;
  unitsInterested: number;
  investmentBudget: number;
  availableLiquidCapital: number;
  timeline: string;
  businessBackgroundSummary?: string;
  additionalMessage?: string;
  privacyConsentGiven: boolean;
}
