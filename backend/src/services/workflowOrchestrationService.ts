import mongoose, { Types } from 'mongoose';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { Lead } from '../models/Lead';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { FranchiseListing } from '../models/FranchiseListing';
import { InvestorProfile } from '../models/InvestorProfile';
import { User } from '../models/User';
import { AuditLog } from '../models/AuditLog';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { NotificationService } from './notificationService';
import {
  isMutuallyConsentedIntroduction,
  hasVerifiedNdaAcceptance,
} from '../utils/privacyAndAuth';

export type UnifiedApplicationStageLabel =
  | 'Application Submitted'
  | 'Under Review'
  | 'Shortlisted'
  | 'Introduction Requested'
  | 'Awaiting Mutual Consent'
  | 'Introduction Accepted'
  | 'Broker Assigned'
  | 'Deal Room Available'
  | 'Rejected'
  | 'Withdrawn';

export function deriveUnifiedApplicationStage(params: {
  application: any;
  introduction?: any;
  deal?: any;
  dealRoom?: any;
}): UnifiedApplicationStageLabel {
  const { application, introduction, dealRoom } = params;
  const appStatus = String(application?.status || 'NEW').toLowerCase();

  if (appStatus === 'rejected' || appStatus === 'closed') {
    return 'Rejected';
  }
  if (appStatus === 'withdrawn') {
    return 'Withdrawn';
  }

  if (dealRoom?._id || introduction?.status === 'DEAL_ROOM_CREATED' || application?.dealRoom) {
    return 'Deal Room Available';
  }

  const assignedBrokerId =
    introduction?.assignedBroker?._id ||
    introduction?.assignedBroker ||
    application?.assignedBroker?._id ||
    application?.assignedBroker;

  if (introduction) {
    if (isMutuallyConsentedIntroduction(introduction)) {
      return assignedBrokerId ? 'Broker Assigned' : 'Introduction Accepted';
    }
    if (introduction.status === 'REJECTED') {
      return 'Rejected';
    }
    if (introduction.status === 'ACCEPTED_BY_FRANCHISOR' && !introduction.investorConsent?.consented) {
      return 'Introduction Requested';
    }
    if (
      ['PENDING', 'ADMIN_REVIEW', 'ACCEPTED_BY_INVESTOR', 'ACCEPTED_BY_FRANCHISOR'].includes(
        introduction.status
      )
    ) {
      return 'Awaiting Mutual Consent';
    }
  }

  if (appStatus === 'shortlisted') {
    return 'Shortlisted';
  }
  if (appStatus === 'introduced_to_owner') {
    return 'Introduction Requested';
  }
  if (assignedBrokerId && (appStatus === 'assigned' || appStatus === 'new' || appStatus === 'submitted')) {
    return 'Broker Assigned';
  }
  if (
    [
      'assigned',
      'contacted',
      'qualified',
      'in_progress',
      'converted',
      'under_review',
      'vetted_by_broker',
      'in_discussion',
      'documentation_review',
      'negotiation',
      'approved_for_deal',
    ].includes(appStatus)
  ) {
    return 'Under Review';
  }

  return 'Application Submitted';
}

/**
 * Ensures every valid FranchiseApplication (including legacy historical records)
 * creates or links exactly ONE corresponding CRM Lead without creating duplicates.
 */
export async function ensureLeadForApplication(application: any): Promise<any> {
  if (!application?._id) return null;

  // 1. Check already linked reference
  if (application.relatedLead) {
    const existing = await Lead.findById(application.relatedLead);
    if (existing) return existing;
  }

  // 2. Check existing lead by relatedApplication
  let lead = await Lead.findOne({ relatedApplication: application._id });
  if (lead) {
    application.relatedLead = lead._id;
    await FranchiseApplication.updateOne(
      { _id: application._id, relatedLead: { $ne: lead._id } },
      { $set: { relatedLead: lead._id } }
    );
    return lead;
  }

  const investorUserId = application.investorUser?._id || application.investorUser;
  const franchiseId = application.franchise?._id || application.franchise;

  // Validate role to avoid creating leads for legacy non-investor staff applications
  const investorUser = await User.findById(investorUserId).select('fullName email phone role');
  if (!investorUser || investorUser.role !== 'investor') {
    return null;
  }

  const franchise = await FranchiseListing.findById(franchiseId).select('brandName industry');

  const budgetMin = Number(application.investmentBudget || 0);
  const budgetMax = Math.round(budgetMin * 1.25);
  const liquidCapital = Number(application.availableLiquidCapital || 0);

  const qualStatus =
    application.status === 'QUALIFIED'
      ? 'QUALIFIED'
      : application.status === 'CONTACTED'
      ? 'CONTACTED'
      : 'NEW';

  try {
    lead = await Lead.create({
      fullName: investorUser.fullName || 'Investor Candidate',
      email: investorUser.email,
      phone: investorUser.phone || '+91 98765 00000',
      leadType: 'franchise_investor',
      status: 'new',
      source: 'marketplace_application',
      targetIndustry: franchise?.industry || 'Franchising',
      preferredIndustry: franchise?.industry || 'Franchising',
      preferredCity: application.proposedLocationCity,
      preferredState: application.proposedLocationState || '',
      budgetMin,
      budgetMax,
      budgetMinPaise: Math.round(budgetMin * 100),
      budgetMaxPaise: Math.round(budgetMax * 100),
      liquidCapital,
      liquidCapitalPaise: Math.round(liquidCapital * 100),
      investmentTimeline: application.timeline || '1_to_3_months',
      businessExperience: application.businessBackgroundSummary || '',
      qualificationStatus: qualStatus,
      assignedBroker: application.assignedBroker || undefined,
      convertedToUser: investorUser._id,
      relatedApplication: application._id,
      franchiseListing: franchiseId,
      investorUser: investorUser._id,
      relatedIntroduction: application.introductionRequest || undefined,
      activities: [
        {
          type: 'note',
          summary: `Auto-linked from marketplace franchise application ${application.referenceNumber || application._id}`,
          performedBy: investorUser._id,
          timestamp: new Date(),
        },
      ],
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      lead = await Lead.findOne({ relatedApplication: application._id });
    } else {
      throw err;
    }
  }

  if (lead) {
    application.relatedLead = lead._id;
    await FranchiseApplication.updateOne(
      { _id: application._id },
      { $set: { relatedLead: lead._id } }
    );
  }

  return lead;
}

/**
 * Resolves and validates an active broker User (role === 'broker' && status === 'active').
 * Rejects investors, franchisors, suspended users, or admins.
 */
export async function validateActiveBroker(brokerId: string | Types.ObjectId | null | undefined) {
  if (!brokerId || !mongoose.Types.ObjectId.isValid(brokerId.toString())) {
    return null;
  }
  return User.findOne({
    _id: brokerId,
    role: 'broker',
    status: 'active',
  }).select('fullName email phone role status');
}

/**
 * Synchronizes broker assignment or reassignment across linked application, lead,
 * introduction, brokerage deal, deal room, and due diligence checklist with full audit history.
 */
export async function synchronizeBrokerAssignment(params: {
  brokerId: string | Types.ObjectId;
  actor: { _id: Types.ObjectId; role: string; email: string; fullName?: string };
  applicationId?: string | Types.ObjectId | null;
  introductionId?: string | Types.ObjectId | null;
  leadId?: string | Types.ObjectId | null;
  dealId?: string | Types.ObjectId | null;
  dealRoomId?: string | Types.ObjectId | null;
  note?: string;
}) {
  const broker = await validateActiveBroker(params.brokerId);
  if (!broker) {
    const err: any = new Error('Selected user must be an active licensed broker (role: broker, status: active).');
    err.statusCode = 400;
    throw err;
  }

  let appDoc: any = params.applicationId ? await FranchiseApplication.findById(params.applicationId) : null;
  let introDoc: any = params.introductionId ? await IntroductionRequest.findById(params.introductionId) : null;
  let leadDoc: any = params.leadId ? await Lead.findById(params.leadId) : null;
  let dealDoc: any = params.dealId ? await BrokerageDeal.findById(params.dealId) : null;
  let roomDoc: any = params.dealRoomId ? await DealRoom.findById(params.dealRoomId) : null;

  // Traverse links cleanly to capture the full linked graph
  if (appDoc) {
    if (!leadDoc && appDoc.relatedLead) leadDoc = await Lead.findById(appDoc.relatedLead);
    if (!introDoc && appDoc.introductionRequest) introDoc = await IntroductionRequest.findById(appDoc.introductionRequest);
    if (!dealDoc && appDoc.brokerageDeal) dealDoc = await BrokerageDeal.findById(appDoc.brokerageDeal);
    if (!roomDoc && appDoc.dealRoom) roomDoc = await DealRoom.findById(appDoc.dealRoom);
  }
  if (introDoc) {
    if (!appDoc && introDoc.relatedApplication) appDoc = await FranchiseApplication.findById(introDoc.relatedApplication);
    if (!leadDoc && introDoc.relatedLead) leadDoc = await Lead.findById(introDoc.relatedLead);
    if (!dealDoc && introDoc.brokerageDeal) dealDoc = await BrokerageDeal.findById(introDoc.brokerageDeal);
    if (!roomDoc && introDoc.dealRoom) roomDoc = await DealRoom.findById(introDoc.dealRoom);
  }
  if (roomDoc && !dealDoc && (roomDoc.deal || roomDoc.dealRef)) {
    dealDoc = await BrokerageDeal.findById(roomDoc.deal || roomDoc.dealRef);
  }
  if (dealDoc && !introDoc && dealDoc.introductionRef) {
    introDoc = await IntroductionRequest.findById(dealDoc.introductionRef);
  }
  if (dealDoc && !appDoc && dealDoc.applicationRef) {
    appDoc = await FranchiseApplication.findById(dealDoc.applicationRef);
  }
  if (dealDoc && !leadDoc && dealDoc.relatedLead) {
    leadDoc = await Lead.findById(dealDoc.relatedLead);
  }
  if (!introDoc && appDoc) {
    introDoc = await IntroductionRequest.findOne({
      $or: [
        { relatedApplication: appDoc._id },
        { franchise: appDoc.franchise, investorUser: appDoc.investorUser, status: { $nin: ['REJECTED', 'CANCELLED'] } },
      ],
    });
  }
  if (!dealDoc && (appDoc || introDoc || leadDoc)) {
    const dealLookupOr: any[] = [];
    if (appDoc) dealLookupOr.push({ applicationRef: appDoc._id }, { relatedApplication: appDoc._id });
    if (introDoc) dealLookupOr.push({ introductionRef: introDoc._id });
    if (leadDoc) dealLookupOr.push({ relatedLead: leadDoc._id });
    if (dealLookupOr.length > 0) {
      dealDoc = await BrokerageDeal.findOne({
        $or: dealLookupOr,
        stage: { $nin: ['CLOSED_LOST', 'lost_cancelled'] },
      });
    }
  }
  if (!roomDoc && (dealDoc || introDoc)) {
    const roomLookupOr: any[] = [];
    if (dealDoc) roomLookupOr.push({ deal: dealDoc._id }, { dealRef: dealDoc._id });
    if (introDoc) roomLookupOr.push({ introduction: introDoc._id });
    if (roomLookupOr.length > 0) {
      roomDoc = await DealRoom.findOne({ $or: roomLookupOr });
    }
  }
  if (!leadDoc && appDoc) {
    leadDoc = await ensureLeadForApplication(appDoc);
  }

  const previousBrokerId =
    appDoc?.assignedBroker?.toString() ||
    introDoc?.assignedBroker?.toString() ||
    leadDoc?.assignedBroker?.toString() ||
    dealDoc?.assignedBroker?.toString() ||
    roomDoc?.assignedBroker?.toString() ||
    null;

  const isReassignment = Boolean(previousBrokerId && previousBrokerId !== broker._id.toString());
  if (isReassignment) {
    const isDealClosed = dealDoc?.stage === 'CLOSED_WON' || dealDoc?.stage === 'deal_closed';
    const isRoomFinalized = roomDoc?.stage === 'deal_finalized';
    const hasLockedCommission = dealDoc?._id
      ? await CommissionAgreement.exists({
          deal: dealDoc._id,
          status: { $in: ['APPROVED', 'ACTIVE', 'COMPLETED'] },
        })
      : null;
    if (isDealClosed || isRoomFinalized || hasLockedCommission) {
      const err: any = new Error(
        'Broker reassignment is locked after deal finalization, CLOSED_WON closure, or approved commission agreements.'
      );
      err.code = 'BROKER_REASSIGNMENT_LOCKED';
      err.statusCode = 409;
      throw err;
    }
  }
  const reasonNote = params.note?.trim() || (isReassignment ? `Reassigned to ${broker.fullName}` : `Assigned to ${broker.fullName}`);

  if (appDoc) {
    appDoc.assignedBroker = broker._id;
    if (appDoc.status === 'NEW' || appDoc.status === 'submitted') {
      appDoc.status = 'ASSIGNED';
    }
    appDoc.statusHistory.push({
      status: appDoc.status,
      changedBy: params.actor._id,
      note: isReassignment ? `Broker reassigned to ${broker.fullName}. ${reasonNote}` : `Broker assigned: ${broker.fullName}. ${reasonNote}`,
      timestamp: new Date(),
    });
    if (leadDoc && !appDoc.relatedLead) appDoc.relatedLead = leadDoc._id;
    if (introDoc && !appDoc.introductionRequest) appDoc.introductionRequest = introDoc._id;
    if (dealDoc && !appDoc.brokerageDeal) appDoc.brokerageDeal = dealDoc._id;
    if (roomDoc && !appDoc.dealRoom) appDoc.dealRoom = roomDoc._id;
    await appDoc.save();
  }

  if (leadDoc) {
    leadDoc.assignedBroker = broker._id;
    leadDoc.assignedBy = params.actor._id;
    leadDoc.assignedAt = new Date();
    leadDoc.assignmentHistory.push({
      assignedTo: broker._id,
      assignedBy: params.actor._id,
      timestamp: new Date(),
      note: reasonNote,
    });
    leadDoc.activities.push({
      type: 'assignment',
      summary: `${isReassignment ? 'Reassigned' : 'Assigned'} to broker ${broker.fullName}. ${reasonNote}`,
      performedBy: params.actor._id,
      timestamp: new Date(),
    });
    if (appDoc && !leadDoc.relatedApplication) leadDoc.relatedApplication = appDoc._id;
    if (introDoc && !leadDoc.relatedIntroduction) leadDoc.relatedIntroduction = introDoc._id;
    await leadDoc.save();
  }

  if (introDoc) {
    introDoc.assignedBroker = broker._id;
    introDoc.history.push({
      status: introDoc.status,
      changedBy: params.actor._id,
      changedByRole: params.actor.role,
      note: `${isReassignment ? 'Broker reassigned' : 'Broker assigned'} to ${broker.fullName}. ${reasonNote}`,
      timestamp: new Date(),
    });
    if (appDoc && !introDoc.relatedApplication) introDoc.relatedApplication = appDoc._id;
    if (leadDoc && !introDoc.relatedLead) introDoc.relatedLead = leadDoc._id;
    if (dealDoc && !introDoc.brokerageDeal) introDoc.brokerageDeal = dealDoc._id;
    await introDoc.save();
  }

  if (dealDoc) {
    dealDoc.assignedBroker = broker._id;
    dealDoc.activities.push({
      type: 'note',
      summary: `${isReassignment ? 'Broker reassigned' : 'Broker assigned'} to ${broker.fullName}. ${reasonNote}`,
      performedBy: params.actor._id,
      timestamp: new Date(),
    });
    await dealDoc.save();
  }

  if (roomDoc) {
    roomDoc.assignedBroker = broker._id;
    roomDoc.broker = broker._id;
    await roomDoc.save();
    await DueDiligenceChecklist.updateMany(
      { $or: [{ dealRoom: roomDoc._id }, ...(dealDoc ? [{ deal: dealDoc._id }] : [])] },
      { $set: { assignedBroker: broker._id } }
    );
  }

  const contextRef = appDoc?.referenceNumber || introDoc?.referenceNumber || dealDoc?.dealTitle || 'Brokerage Record';
  const dedupBase = `${appDoc?._id || introDoc?._id || leadDoc?._id || dealDoc?._id}_${broker._id}`;

  await NotificationService.createDeduplicatedNotification({
    dedupKey: `broker_assigned_${dedupBase}_${Math.floor(Date.now() / 60000)}`,
    recipient: broker._id,
    type: 'broker_assigned',
    title: `${isReassignment ? 'Reassigned' : 'Assigned'}: ${contextRef}`,
    message: `You have been assigned to manage ${contextRef}. ${reasonNote}`,
    actionUrl: '/dashboard/brokerage',
    metadata: {
      applicationId: appDoc?._id?.toString(),
      introductionId: introDoc?._id?.toString(),
      leadId: leadDoc?._id?.toString(),
      dealId: dealDoc?._id?.toString(),
      dealRoomId: roomDoc?._id?.toString(),
    },
  });

  if (isReassignment && previousBrokerId) {
    await NotificationService.createNotification({
      recipient: previousBrokerId,
      type: 'broker_assigned',
      title: `Brokerage Transfer: ${contextRef}`,
      message: `${contextRef} has been reassigned to ${broker.fullName} by ${params.actor.fullName || 'Administration'}.`,
      actionUrl: '/dashboard/brokerage',
    });
  }

  // Notify parties only without leaking unconsented identities
  if (appDoc?.investorUser) {
    await NotificationService.createDeduplicatedNotification({
      dedupKey: `investor_broker_assigned_${appDoc._id}_${broker._id}`,
      recipient: appDoc.investorUser,
      type: 'broker_assigned',
      title: `Broker Assigned: ${appDoc.brandName || contextRef}`,
      message: `${broker.fullName} has been assigned as your brokerage advisor for ${appDoc.brandName || contextRef}.`,
      actionUrl: '/dashboard/investor',
    });
  }
  if (appDoc?.businessOwnerUser) {
    await NotificationService.createDeduplicatedNotification({
      dedupKey: `owner_broker_assigned_${appDoc._id}_${broker._id}`,
      recipient: appDoc.businessOwnerUser,
      type: 'broker_assigned',
      title: `Broker Assigned: ${appDoc.referenceNumber || contextRef}`,
      message: `${broker.fullName} has been assigned to coordinate enquiry ${appDoc.referenceNumber || contextRef}.`,
      actionUrl: '/dashboard/business',
    });
  }

  await AuditLog.create({
    actor: params.actor._id,
    actorRole: params.actor.role,
    actorEmail: params.actor.email,
    action: isReassignment ? 'BROKER_REASSIGNED' : 'BROKER_ASSIGNED',
    entityType: appDoc ? 'FranchiseApplication' : introDoc ? 'IntroductionRequest' : dealDoc ? 'BrokerageDeal' : 'Lead',
    entityId: (appDoc?._id || introDoc?._id || dealDoc?._id || leadDoc?._id)?.toString() || '',
    details: {
      previousBrokerId,
      newBrokerId: broker._id.toString(),
      newBrokerName: broker.fullName,
      note: reasonNote,
    },
  });

  return {
    broker,
    isReassignment,
    previousBrokerId,
    application: appDoc,
    lead: leadDoc,
    introduction: introDoc,
    deal: dealDoc,
    dealRoom: roomDoc,
  };
}

/**
 * Enriches an array of FranchiseApplications with linked Lead/Intro/Deal/DealRoom
 * summaries + computed unifiedStatus while preserving PII masking rules.
 */
export async function enrichApplicationsWithWorkflow(
  applications: any[],
  viewerRole: string
): Promise<any[]> {
  if (!applications || applications.length === 0) return [];

  const appIds = applications.map((a) => a._id);
  const relatedLeadIds = applications
    .map((a) => a.relatedLead?._id || a.relatedLead)
    .filter(Boolean);
  const pairs = applications.map((a) => ({
    franchise: a.franchise?._id || a.franchise,
    investorUser: a.investorUser?._id || a.investorUser,
  }));

  const [leads, intros, deals, rooms] = await Promise.all([
    Lead.find({
      $or: [
        ...(relatedLeadIds.length > 0 ? [{ _id: { $in: relatedLeadIds } }] : []),
        { relatedApplication: { $in: appIds } },
        ...pairs.map((p) => ({ investorUser: p.investorUser, franchiseListing: p.franchise })),
      ],
    })
      .select(
        '_id relatedApplication investorUser franchiseListing qualificationStatus status assignedBroker convertedToDeal'
      )
      .lean(),
    IntroductionRequest.find({
      $or: [
        { relatedApplication: { $in: appIds } },
        ...pairs.map((p) => ({ franchise: p.franchise, investorUser: p.investorUser })),
      ],
    })
      .populate('assignedBroker', 'fullName email phone role')
      .sort({ updatedAt: -1 })
      .lean(),
    BrokerageDeal.find({
      $or: [
        { applicationRef: { $in: appIds } },
        ...pairs.map((p) => ({ franchiseListing: p.franchise, investor: p.investorUser })),
      ],
    })
      .select('_id dealTitle stage dealValue dealValuePaise franchiseFee franchiseFeePaise financialTermsStatus financialTermsVersion assignedBroker introductionRef applicationRef franchiseListing investor')
      .lean(),
    DealRoom.find({
      $or: pairs.map((p) => ({ franchiseListing: p.franchise, investor: p.investorUser })),
    })
      .select('_id stage finalExecution.status ndaSigned ndaStatus ndaVersion ndaAcceptedBy ndaAcceptedAt ndaParticipants introduction deal franchiseListing investor assignedBroker broker')
      .lean(),
  ]);

  const leadById = new Map<string, any>();
  const leadByAppId = new Map<string, any>();
  const leadByPair = new Map<string, any>();
  for (const l of leads as any[]) {
    leadById.set(l._id.toString(), l);
    if (l.relatedApplication) {
      leadByAppId.set(l.relatedApplication.toString(), l);
    } else if (l.investorUser && l.franchiseListing) {
      leadByPair.set(`${l.franchiseListing}_${l.investorUser}`, l);
    }
  }

  const introByAppId = new Map<string, any>();
  const introByPair = new Map<string, any>();
  for (const i of intros as any[]) {
    if (i.relatedApplication) {
      introByAppId.set(i.relatedApplication.toString(), i);
    } else {
      const key = `${i.franchise}_${i.investorUser}`;
      if (!introByPair.has(key)) introByPair.set(key, i);
    }
  }

  const dealByAppId = new Map<string, any>();
  const dealByPair = new Map<string, any>();
  for (const d of deals as any[]) {
    if (d.applicationRef) {
      dealByAppId.set(d.applicationRef.toString(), d);
    } else {
      const key = `${d.franchiseListing}_${d.investor}`;
      if (!dealByPair.has(key)) dealByPair.set(key, d);
    }
  }

  const roomByPair = new Map<string, any>();
  const roomByIntroId = new Map<string, any>();
  for (const r of rooms as any[]) {
    if (r.introduction) roomByIntroId.set(r.introduction.toString(), r);
    const key = `${r.franchiseListing}_${r.investor}`;
    if (!roomByPair.has(key)) roomByPair.set(key, r);
  }

  return applications.map((rawApp) => {
    const obj = typeof rawApp.toObject === 'function' ? rawApp.toObject() : { ...rawApp };
    const appId = obj._id?.toString();
    const franId = (obj.franchise?._id || obj.franchise)?.toString();
    const invId = (obj.investorUser?._id || obj.investorUser)?.toString();
    const pairKey = `${franId}_${invId}`;
    const explicitLeadId = (obj.relatedLead?._id || obj.relatedLead)?.toString();
    const explicitLeadCandidate = explicitLeadId ? leadById.get(explicitLeadId) : null;
    const isExplicitLeadBoundToOtherApp = Boolean(
      explicitLeadCandidate?.relatedApplication &&
        explicitLeadCandidate.relatedApplication.toString() !== appId
    );

    const linkedLead =
      (!isExplicitLeadBoundToOtherApp ? explicitLeadCandidate : null) ||
      leadByAppId.get(appId) ||
      (obj.status !== 'rejected' && obj.status !== 'withdrawn' ? leadByPair.get(pairKey) : null) ||
      null;
    const linkedIntro =
      introByAppId.get(appId) ||
      (obj.status !== 'rejected' && obj.status !== 'withdrawn' ? introByPair.get(pairKey) : null) ||
      null;
    const linkedDeal =
      dealByAppId.get(appId) ||
      (obj.status !== 'rejected' && obj.status !== 'withdrawn' ? dealByPair.get(pairKey) : null) ||
      null;
    const linkedRoom =
      (linkedIntro?._id && roomByIntroId.get(linkedIntro._id.toString())) ||
      (obj.status !== 'rejected' && obj.status !== 'withdrawn' ? roomByPair.get(pairKey) : null) ||
      null;

    const assignedBrokerObj =
      obj.assignedBroker ||
      linkedIntro?.assignedBroker ||
      linkedDeal?.assignedBroker ||
      null;

    const isMutual = linkedIntro ? isMutuallyConsentedIntroduction(linkedIntro) : false;
    const dealRoomEligible = Boolean(isMutual && assignedBrokerObj);

    const unifiedStatus = deriveUnifiedApplicationStage({
      application: obj,
      introduction: linkedIntro,
      deal: linkedDeal,
      dealRoom: linkedRoom,
    });

    const enriched: any = {
      ...obj,
      unifiedStatus,
      isMutuallyConsented: isMutual,
      dealRoomEligible,
      introductionSummary: linkedIntro
        ? {
            _id: linkedIntro._id,
            referenceNumber: linkedIntro.referenceNumber,
            status: linkedIntro.status,
            franchisorConsent: linkedIntro.franchisorConsent,
            investorConsent: linkedIntro.investorConsent,
            mutuallyAcceptedAt: linkedIntro.mutuallyAcceptedAt,
            assignedBroker: linkedIntro.assignedBroker || null,
            dealRoom: linkedIntro.dealRoom || linkedRoom?._id || null,
          }
        : null,
      dealRoomSummary: linkedRoom
        ? {
            _id: linkedRoom._id,
            stage: linkedRoom.stage,
            finalExecutionStatus: linkedRoom.finalExecution?.status || 'not_submitted',
            hasVerifiedNda: hasVerifiedNdaAcceptance(linkedRoom),
            ndaStatus: hasVerifiedNdaAcceptance(linkedRoom) ? 'accepted' : 'pending',
          }
        : null,
      assignedBroker: assignedBrokerObj || obj.assignedBroker || null,
    };

    if (viewerRole === 'admin' || viewerRole === 'super_admin' || viewerRole === 'broker') {
      enriched.leadSummary = linkedLead
        ? {
            _id: linkedLead._id,
            status: linkedLead.status,
            qualificationStatus: linkedLead.qualificationStatus,
            assignedBroker: linkedLead.assignedBroker,
          }
        : null;
      enriched.dealSummary = linkedDeal
        ? {
            _id: linkedDeal._id,
            dealTitle: linkedDeal.dealTitle,
            stage: linkedDeal.stage,
            dealValue: linkedDeal.dealValue ?? null,
            dealValuePaise: linkedDeal.dealValuePaise ?? null,
            franchiseFee: linkedDeal.franchiseFee ?? null,
            franchiseFeePaise: linkedDeal.franchiseFeePaise ?? null,
            financialTermsStatus: linkedDeal.financialTermsStatus || 'not_set',
            financialTermsVersion: linkedDeal.financialTermsVersion || 0,
          }
        : null;
    }

    return enriched;
  });
}
