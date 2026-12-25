import { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealDocument } from '../models/DealDocument';
import { DealRoom, IDealRoom, ISignatureParticipant } from '../models/DealRoom';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { recalculateAgreementLedger } from '../services/commissionService';
import { validateSupportingEvidenceForItem } from '../services/diligenceEvidenceService';
import { isVerifiedAgreementConfirmation } from './privacyAndAuth';

export interface DiligenceOutstandingItem {
  itemId: string;
  title: string;
  status: string;
  reason: string;
}

export interface MandatoryDiligenceValidationResult {
  passed: boolean;
  completionPercentage: number;
  overallStatus: string;
  message: string;
  outstanding: {
    missingChecklist: boolean;
    rejectedItems: DiligenceOutstandingItem[];
    clarificationItems: DiligenceOutstandingItem[];
    pendingItems: DiligenceOutstandingItem[];
    missingEvidenceItems: DiligenceOutstandingItem[];
  };
}

const APPROVED_ITEM_STATUSES = new Set(['APPROVED', 'verified']);
const REJECTED_ITEM_STATUSES = new Set(['REJECTED', 'flagged']);
const CLARIFICATION_ITEM_STATUSES = new Set(['NEEDS_CLARIFICATION']);

/**
 * Validates that every mandatory due diligence item is approved and backed by
 * verifiable supporting evidence before agreement signing or deal closure.
 */
export async function validateMandatoryDueDiligence(params: {
  dealRoomId?: Types.ObjectId | string | null;
  dealId?: Types.ObjectId | string | null;
}): Promise<MandatoryDiligenceValidationResult> {
  const queries: any[] = [];
  if (params.dealRoomId) queries.push({ dealRoom: params.dealRoomId });
  if (params.dealId) {
    queries.push({ deal: params.dealId }, { brokerageDeal: params.dealId });
  }

  const checklist = queries.length > 0 ? await DueDiligenceChecklist.findOne({ $or: queries }) : null;

  if (!checklist || !Array.isArray(checklist.items) || checklist.items.length === 0) {
    return {
      passed: false,
      completionPercentage: 0,
      overallStatus: 'PENDING',
      message:
        'Mandatory due diligence checklist has not been initialized and verified. All mandatory checks must be approved with supporting evidence before proceeding.',
      outstanding: {
        missingChecklist: true,
        rejectedItems: [],
        clarificationItems: [],
        pendingItems: [],
        missingEvidenceItems: [],
      },
    };
  }

  const rejectedItems: DiligenceOutstandingItem[] = [];
  const clarificationItems: DiligenceOutstandingItem[] = [];
  const pendingItems: DiligenceOutstandingItem[] = [];
  const missingEvidenceItems: DiligenceOutstandingItem[] = [];
  const storageCache = new Map<string, any>();

  for (const item of checklist.items) {
    const isMandatory = (item as any).isMandatory !== false;
    if (!isMandatory || item.status === 'not_applicable') {
      continue;
    }

    if (REJECTED_ITEM_STATUSES.has(item.status)) {
      rejectedItems.push({
        itemId: item.itemId,
        title: item.title,
        status: item.status,
        reason: item.reviewerNotes || 'Mandatory item rejected during review',
      });
      continue;
    }

    if (CLARIFICATION_ITEM_STATUSES.has(item.status)) {
      clarificationItems.push({
        itemId: item.itemId,
        title: item.title,
        status: item.status,
        reason: item.clarificationRequest || 'Clarification required prior to approval',
      });
      continue;
    }

    if (!APPROVED_ITEM_STATUSES.has(item.status)) {
      pendingItems.push({
        itemId: item.itemId,
        title: item.title,
        status: item.status,
        reason: `Item status is ${item.status}; reviewer approval is required`,
      });
      continue;
    }

    if (params.dealRoomId) {
      const evCheck = await validateSupportingEvidenceForItem({
        roomId: params.dealRoomId,
        item,
        evidenceDocumentIds: item.evidenceDocuments,
        requireApproved: true,
        requireChecklistApprovalMetadata: true,
        verifyStorage: true,
        storageCache,
      });
      if (!evCheck.valid) {
        missingEvidenceItems.push({
          itemId: item.itemId,
          title: item.title,
          status: item.status,
          reason: evCheck.message,
        });
      }
    } else {
      const hasLinkedDoc = Array.isArray(item.evidenceDocuments) && item.evidenceDocuments.length > 0;
      const hasDocRef = typeof item.documentRef === 'string' && item.documentRef.trim().length > 0;
      if (!hasLinkedDoc && !hasDocRef) {
        missingEvidenceItems.push({
          itemId: item.itemId,
          title: item.title,
          status: item.status,
          reason: 'Approved mandatory item is missing supporting evidence document',
        });
      }
    }
  }

  const totalMandatory = checklist.items.filter(
    (i) => (i as any).isMandatory !== false && i.status !== 'not_applicable'
  ).length;
  const completedCount = checklist.items.filter(
    (i) => (i as any).isMandatory !== false && i.status !== 'not_applicable' && APPROVED_ITEM_STATUSES.has(i.status)
  ).length;
  const completionPercentage =
    totalMandatory > 0 ? Math.round((completedCount / totalMandatory) * 100) : checklist.completionPercentage || 0;

  const passed =
    rejectedItems.length === 0 &&
    clarificationItems.length === 0 &&
    pendingItems.length === 0 &&
    missingEvidenceItems.length === 0;

  const reasons: string[] = [];
  if (rejectedItems.length > 0) {
    reasons.push(
      `Rejected (${rejectedItems.length}): ${rejectedItems.slice(0, 3).map((i) => i.title).join(', ')}`
    );
  }
  if (clarificationItems.length > 0) {
    reasons.push(
      `Needs Clarification (${clarificationItems.length}): ${clarificationItems
        .slice(0, 3)
        .map((i) => i.title)
        .join(', ')}`
    );
  }
  if (pendingItems.length > 0) {
    reasons.push(
      `Incomplete/Pending (${pendingItems.length}): ${pendingItems.slice(0, 3).map((i) => i.title).join(', ')}`
    );
  }
  if (missingEvidenceItems.length > 0) {
    reasons.push(
      `Missing Supporting Evidence (${missingEvidenceItems.length}): ${missingEvidenceItems
        .slice(0, 3)
        .map((i) => i.title)
        .join(', ')}`
    );
  }

  return {
    passed,
    completionPercentage,
    overallStatus: checklist.overallStatus,
    message: passed
      ? 'All mandatory due diligence items are approved with supporting evidence.'
      : `Due diligence requirements incomplete (${completionPercentage}%): ${reasons.join(' | ')}`,
    outstanding: {
      missingChecklist: false,
      rejectedItems,
      clarificationItems,
      pendingItems,
      missingEvidenceItems,
    },
  };
}

/**
 * Verifies that supplied evidence document IDs exist inside the target DealRoom vault.
 */
export async function validateEvidenceDocumentsForRoom(
  roomId: Types.ObjectId | string,
  documentIds: string[]
): Promise<{ valid: boolean; missingIds: string[] }> {
  const uniqueIds = Array.from(new Set(documentIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { valid: true, missingIds: [] };
  }

  const validDocs = await DealDocument.find({
    _id: { $in: uniqueIds },
    dealRoom: roomId,
  }).select('_id');

  const foundSet = new Set(validDocs.map((d) => d._id.toString()));
  const missingIds = uniqueIds.filter((id) => !foundSet.has(id.toString()));
  return { valid: missingIds.length === 0, missingIds };
}

/**
 * Initializes or reconciles required signature participants strictly from trusted
 * DealRoom party references (Investor + Authorized Franchisor, and optionally Broker
 * when configured by requireBrokerApproval policy).
 */
export async function initializeTrustedSignatureParticipants(
  room: IDealRoom,
  options?: { requireBrokerApproval?: boolean }
): Promise<boolean> {
  if (!room.signatureRequest) {
    room.signatureRequest = {
      status: 'draft',
      documentTitle: 'Franchise Master Development Agreement',
      documentUrl: '',
      agreementVersion: 1,
      requireBrokerApproval: Boolean(options?.requireBrokerApproval),
      acknowledgmentType: 'INTERNAL_PLATFORM_ACKNOWLEDGMENT',
      participants: [],
      invalidationHistory: [],
    };
  }

  if (!room.signatureRequest.agreementVersion || room.signatureRequest.agreementVersion < 1) {
    room.signatureRequest.agreementVersion = 1;
  }
  if (!room.signatureRequest.acknowledgmentType) {
    room.signatureRequest.acknowledgmentType = 'INTERNAL_PLATFORM_ACKNOWLEDGMENT';
  }
  if (options?.requireBrokerApproval !== undefined) {
    room.signatureRequest.requireBrokerApproval = options.requireBrokerApproval;
  }

  const investorId = (room.investor as any)?._id || room.investor;
  const franchisorId =
    (room.franchisor as any)?._id ||
    room.franchisor ||
    (room.businessOwner as any)?._id ||
    room.businessOwner;
  const brokerId =
    (room.assignedBroker as any)?._id ||
    room.assignedBroker ||
    (room.broker as any)?._id ||
    room.broker;

  const userIdsToLoad = [investorId, franchisorId, ...(room.signatureRequest.requireBrokerApproval && brokerId ? [brokerId] : [])]
    .filter(Boolean)
    .map((id) => id.toString());

  const users = await User.find({ _id: { $in: userIdsToLoad }, status: 'active' }).select('fullName email role status');
  const userMap = new Map(users.map((u) => [u._id.toString(), u]));

  const currentVersion = room.signatureRequest.agreementVersion || 1;
  const existingMap = new Map<string, ISignatureParticipant>();
  for (const p of room.signatureRequest.participants || []) {
    if (p.userId) {
      existingMap.set(p.userId.toString(), p);
    }
  }

  const requiredSpecs: Array<{ userId: any; role: string; fallbackName: string }> = [];
  if (investorId) {
    requiredSpecs.push({ userId: investorId, role: 'investor', fallbackName: 'Investor Signatory' });
  }
  if (franchisorId) {
    requiredSpecs.push({ userId: franchisorId, role: 'brand_owner', fallbackName: 'Authorized Franchisor' });
  }
  if (room.signatureRequest.requireBrokerApproval && brokerId) {
    requiredSpecs.push({ userId: brokerId, role: 'broker', fallbackName: 'Assigned Broker' });
  }

  const nextParticipants: ISignatureParticipant[] = [];
  for (const spec of requiredSpecs) {
    const uid = spec.userId.toString();
    const existing = existingMap.get(uid);
    const trustedUser = userMap.get(uid);

    const sameVersionSigned =
      existing?.status === 'signed' && (existing.signedVersion || 1) === currentVersion;

    nextParticipants.push({
      role: spec.role,
      userId: new Types.ObjectId(uid),
      name: trustedUser?.fullName || existing?.name || spec.fallbackName,
      email: trustedUser?.email || existing?.email || '',
      status: sameVersionSigned ? 'signed' : 'pending',
      signedAt: sameVersionSigned ? existing?.signedAt : undefined,
      signedVersion: sameVersionSigned ? currentVersion : undefined,
      confirmationMethod: sameVersionSigned
        ? existing?.confirmationMethod || 'internal_acknowledgment'
        : 'internal_acknowledgment',
      ipAddress: sameVersionSigned ? existing?.ipAddress : undefined,
    });
  }

  const prevSerialized = JSON.stringify(
    (room.signatureRequest.participants || []).map((p) => ({
      u: p.userId?.toString(),
      r: p.role,
      s: p.status,
      v: p.signedVersion,
    }))
  );
  const nextSerialized = JSON.stringify(
    nextParticipants.map((p) => ({
      u: p.userId?.toString(),
      r: p.role,
      s: p.status,
      v: p.signedVersion,
    }))
  );

  if (prevSerialized !== nextSerialized) {
    room.signatureRequest.participants = nextParticipants;
    return true;
  }
  return false;
}

/**
 * Checks whether ALL required business parties (Investor + Authorized Franchisor, plus Broker
 * if configured by requireBrokerApproval policy) have confirmed the current agreement version.
 */
export function hasAllRequiredConfirmations(room: IDealRoom): boolean {
  const sig = room.signatureRequest;
  if (!sig || !Array.isArray(sig.participants) || sig.participants.length === 0) {
    return false;
  }

  const currentVersion = sig.agreementVersion || 1;
  const investorId = ((room.investor as any)?._id || room.investor)?.toString();
  const franchisorId = (
    (room.franchisor as any)?._id ||
    room.franchisor ||
    (room.businessOwner as any)?._id ||
    room.businessOwner
  )?.toString();
  const brokerId = (
    (room.assignedBroker as any)?._id ||
    room.assignedBroker ||
    (room.broker as any)?._id ||
    room.broker
  )?.toString();

  if (!investorId || !franchisorId) return false;

  const isConfirmed = (uid?: string) => {
    if (!uid) return false;
    const match = sig.participants.find((p) => p.userId?.toString() === uid);
    return isVerifiedAgreementConfirmation(match, currentVersion);
  };

  if (!isConfirmed(investorId) || !isConfirmed(franchisorId)) {
    return false;
  }

  if (sig.requireBrokerApproval && brokerId && !isConfirmed(brokerId)) {
    return false;
  }

  return true;
}

/**
 * Invalidates prior confirmations when an agreement draft changes or a new version is uploaded.
 */
export function invalidateAgreementConfirmations(
  room: IDealRoom,
  actorId: Types.ObjectId,
  reason: string,
  newDocId?: Types.ObjectId,
  newDocVersion?: number,
  newDocTitle?: string,
  newDocHash?: string,
  newDocStatus: string = 'SUBMITTED'
): { hadPriorConfirmations: boolean; previousVersion: number; newVersion: number } {
  const sig = room.signatureRequest;
  const previousVersion = sig?.agreementVersion || 1;
  const hadPriorConfirmations = Boolean(
    sig?.participants?.some((p) => p.status === 'signed') ||
      sig?.status === 'completed' ||
      sig?.status === 'commercially_confirmed'
  );

  // Only increment agreementVersion if an agreement document was already tracked or someone had signed
  const shouldIncrementVersion = Boolean(sig?.agreementDocumentId || hadPriorConfirmations);
  const newVersion = shouldIncrementVersion ? previousVersion + 1 : previousVersion;

  if (!room.signatureRequest) {
    room.signatureRequest = {
      status: 'out_for_signature',
      documentTitle: newDocTitle || 'Franchise Master Development Agreement',
      documentUrl: '',
      agreementVersion: newVersion,
      acknowledgmentType: 'INTERNAL_PLATFORM_ACKNOWLEDGMENT',
      participants: [],
      agreementAccessLogs: [],
      invalidationHistory: [],
    };
  }

  room.signatureRequest.agreementVersion = newVersion;
  if (newDocId) room.signatureRequest.agreementDocumentId = newDocId;
  if (newDocVersion !== undefined) room.signatureRequest.agreementDocumentVersion = newDocVersion;
  if (newDocHash !== undefined) room.signatureRequest.agreementDocumentHash = newDocHash;
  if (newDocTitle) room.signatureRequest.documentTitle = newDocTitle;
  room.signatureRequest.agreementDocumentStatus = newDocStatus;

  // Clear review access logs & consent flags for the new agreement version
  room.signatureRequest.agreementAccessLogs = [];
  room.signatureRequest.commerciallyConfirmedAt = undefined;

  if (hadPriorConfirmations) {
    room.signatureRequest.participants = (room.signatureRequest.participants || []).map((p) => ({
      role: p.role,
      userId: p.userId,
      name: p.name,
      email: p.email,
      status: 'pending',
      signedAt: undefined,
      signedVersion: undefined,
      confirmationMethod: 'internal_acknowledgment',
      consentAccepted: false,
      agreementDocumentHash: undefined,
      ipAddress: undefined,
    }));
    room.signatureRequest.completedAt = undefined;
    room.signatureRequest.status = 'out_for_signature';

    if (!Array.isArray(room.signatureRequest.invalidationHistory)) {
      room.signatureRequest.invalidationHistory = [];
    }
    room.signatureRequest.invalidationHistory.push({
      invalidatedAt: new Date(),
      invalidatedBy: actorId,
      reason,
      previousVersion,
      newVersion,
    });

    if (
      room.stage === 'out_for_signature' ||
      room.stage === 'agreement_drafting' ||
      room.stage === 'commercially_confirmed'
    ) {
      room.stage = 'agreement_drafting';
    }
  } else if (newDocId) {
    room.signatureRequest.status = 'out_for_signature';
  }

  return { hadPriorConfirmations, previousVersion, newVersion };
}

/**
 * Synchronizes DealRoom and BrokerageDeal closure cleanly and idempotently without
 * prematurely marking commissions paid or booking unverified revenue.
 */
export async function syncDealRoomAndCrmClosure(params: {
  room?: IDealRoom | null;
  dealId?: Types.ObjectId | string | null;
  actorId: Types.ObjectId;
  actorRole: string;
  actorEmail: string;
  source: 'deal_room_sign' | 'crm_stage_update' | 'admin_deal_update';
  note?: string;
}): Promise<{ deal: any; room: IDealRoom | null; alreadyClosed: boolean }> {
  let deal: any = null;
  const resolvedDealId =
    params.dealId || (params.room ? (params.room.deal as any)?._id || params.room.deal || params.room.dealRef : null);

  if (resolvedDealId) {
    deal = await BrokerageDeal.findById(resolvedDealId);
  }

  let room = params.room || null;
  if (!room && deal) {
    room = await DealRoom.findOne({ $or: [{ deal: deal._id }, { dealRef: deal._id }] });
  }

  const dealAlreadyClosed = Boolean(
    deal && (deal.stage === 'CLOSED_WON' || deal.stage === 'deal_closed')
  );
  const roomAlreadyFinalized = Boolean(room && room.stage === 'deal_finalized');

  if (room && !roomAlreadyFinalized) {
    room.stage = 'deal_finalized';
    const sigMilestone = room.dealMilestones?.find(
      (m) => m.title.includes('Signature') || m.title.includes('Agreement') || m.title.includes('Signing')
    );
    if (sigMilestone && !sigMilestone.completed) {
      sigMilestone.completed = true;
      sigMilestone.completedAt = new Date();
    }
    await room.save();
  }

  if (deal && !dealAlreadyClosed) {
    const previousStage = deal.stage;
    deal.stage = 'CLOSED_WON';
    deal.closedAt = deal.closedAt || new Date();
    deal.stageHistory.push({
      stage: 'CLOSED_WON',
      previousStage,
      changedBy: params.actorId,
      note:
        params.note ||
        (params.source === 'deal_room_sign'
          ? 'All required Deal Room commercial confirmations & diligence checks completed'
          : 'Deal closed after mandatory diligence & agreement confirmation'),
      timestamp: new Date(),
    });
    deal.activities.push({
      type: 'stage_change',
      summary: `Deal closed (CLOSED_WON) from ${previousStage} via ${params.source}`,
      performedBy: params.actorId,
      timestamp: new Date(),
    });
    await deal.save();
  }

  // Trigger commission eligibility ledger sync if deal is now CLOSED_WON (never marks paid)
  if (deal && (deal.stage === 'CLOSED_WON' || deal.stage === 'deal_closed')) {
    const activeAgreement = await CommissionAgreement.findOne({
      deal: deal._id,
      status: { $nin: ['CANCELLED', 'TERMINATED'] },
    }).select('_id');
    if (activeAgreement) {
      await recalculateAgreementLedger(activeAgreement._id);
      deal = await BrokerageDeal.findById(deal._id);
    }
  }

  const newlyClosed = Boolean((deal && !dealAlreadyClosed) || (room && !roomAlreadyFinalized));

  if (newlyClosed) {
    const recipients = Array.from(
      new Set(
        [
          (room?.investor as any)?._id?.toString() || room?.investor?.toString() || deal?.investor?.toString(),
          (room?.franchisor as any)?._id?.toString() ||
            room?.franchisor?.toString() ||
            room?.businessOwner?.toString() ||
            deal?.businessOwner?.toString(),
          (room?.assignedBroker as any)?._id?.toString() ||
            room?.assignedBroker?.toString() ||
            room?.broker?.toString() ||
            deal?.assignedBroker?.toString(),
        ].filter(Boolean)
      )
    );

    const title = 'Agreement Confirmed & Deal Finalized';
    const message = `${room?.roomName || deal?.dealTitle || 'Franchise Deal'} has completed all required confirmations and transitioned to Deal Finalized / Closed Won. Commission settlement remains pending verified billing.`;

    await Promise.all(
      recipients.map((recipientId) =>
        Notification.create({
          recipient: recipientId,
          type: 'deal',
          title,
          message,
          actionUrl: room ? `/deal-room/${room._id}` : `/dashboard/brokerage`,
          metadata: {
            dealRoomId: room?._id,
            dealId: deal?._id,
            source: params.source,
          },
        })
      )
    );

    await AuditLog.create({
      actor: params.actorId,
      actorRole: params.actorRole,
      actorEmail: params.actorEmail,
      action: 'DEAL_CLOSURE_SYNCHRONIZED',
      entityType: deal ? 'BrokerageDeal' : 'DealRoom',
      entityId: (deal?._id || room?._id)?.toString() || 'unknown',
      details: {
        dealId: deal?._id?.toString(),
        dealRoomId: room?._id?.toString(),
        source: params.source,
        agreementVersion: room?.signatureRequest?.agreementVersion || 1,
      },
    });
  }

  return {
    deal,
    room,
    alreadyClosed: !newlyClosed,
  };
}
