import { Types } from 'mongoose';
import { DealDocument, DealDocumentCategory, IDealDocument } from '../models/DealDocument';
import { DealRoom } from '../models/DealRoom';
import { DueDiligenceChecklist, IDueDiligenceCategoryItem } from '../models/DueDiligenceChecklist';
import { AuditLog } from '../models/AuditLog';
import { NotificationService } from './notificationService';
import { invalidateAgreementOtpsForRoom } from './agreementOtpService';
import { verifyDocumentStorageReadableAndHash } from './agreementService';

export const PILLAR_ALLOWED_CATEGORIES: Record<string, DealDocumentCategory[]> = {
  'dd-brand-legal': ['BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'IDENTITY_BUSINESS', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-trademark': ['IDENTITY_BUSINESS', 'BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-franchise-agreement': ['AGREEMENT_DRAFT', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-fees-royalties': ['FINANCIAL', 'FRANCHISE_DISCLOSURE', 'AGREEMENT_DRAFT', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-financials': ['FINANCIAL', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-outlet-performance': ['FINANCIAL', 'BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-location-feasibility': ['PROPERTY_LOCATION', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-property-lease': ['PROPERTY_LOCATION', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-licenses-approvals': ['IDENTITY_BUSINESS', 'PROPERTY_LOCATION', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-training-operations': ['BRAND_PROFILE', 'FRANCHISE_DISCLOSURE', 'DUE_DILIGENCE_EVIDENCE'],
  'dd-investor-readiness': ['FINANCIAL', 'IDENTITY_BUSINESS', 'DUE_DILIGENCE_EVIDENCE'],
};

const DEFAULT_CUSTOM_PILLAR_CATEGORIES: DealDocumentCategory[] = [
  'DUE_DILIGENCE_EVIDENCE',
  'FINANCIAL',
  'FRANCHISE_DISCLOSURE',
  'BRAND_PROFILE',
  'IDENTITY_BUSINESS',
  'PROPERTY_LOCATION',
];

export function isCategoryAllowedForPillar(itemId: string, category: string): boolean {
  const allowed = PILLAR_ALLOWED_CATEGORIES[itemId] || DEFAULT_CUSTOM_PILLAR_CATEGORIES;
  return allowed.includes(category as DealDocumentCategory);
}

export function getAuthorizedAdditionalPillarIds(doc: Pick<IDealDocument, 'additionalAuthorizedPillars' | 'currentVersion' | 'contentHash'>): string[] {
  if (!Array.isArray(doc.additionalAuthorizedPillars) || doc.additionalAuthorizedPillars.length === 0) {
    return [];
  }
  const currentVersion = Number(doc.currentVersion || 1);
  const currentHash = String(doc.contentHash || '').trim().toLowerCase();
  return Array.from(
    new Set(
      doc.additionalAuthorizedPillars
        .filter((entry) => {
          if (!entry?.itemId) return false;
          if (Number(entry.documentVersion) !== currentVersion) return false;
          if (currentHash && String(entry.contentHash || '').trim().toLowerCase() !== currentHash) {
            return false;
          }
          return true;
        })
        .map((entry) => String(entry.itemId).trim())
        .filter(Boolean)
    )
  );
}

export function evaluateDocumentEligibilityForPillar(params: {
  doc: Pick<IDealDocument, 'title' | 'category' | 'isInternalOnly' | 'relatedDiligenceItem' | 'additionalAuthorizedPillars' | 'currentVersion' | 'contentHash'>;
  itemId: string;
  itemTitle?: string;
}):
  | { eligible: true; primaryPillar: string; additionalPillars: string[] }
  | { eligible: false; code: string; reason: string } {
  const targetTitle = params.itemTitle || params.itemId;
  if (params.doc.isInternalOnly) {
    return {
      eligible: false,
      code: 'INTERNAL_EVIDENCE_FORBIDDEN',
      reason: 'Internal broker documents cannot be used as shared due diligence evidence.',
    };
  }

  if (!isCategoryAllowedForPillar(params.itemId, params.doc.category)) {
    return {
      eligible: false,
      code: 'UNRELATED_EVIDENCE_CATEGORY',
      reason: `Document category "${params.doc.category}" is not eligible evidence for "${targetTitle}".`,
    };
  }

  const primaryPillar = String(params.doc.relatedDiligenceItem || '').trim();
  const additionalPillars = getAuthorizedAdditionalPillarIds(params.doc);

  if (!primaryPillar && additionalPillars.length === 0) {
    return {
      eligible: false,
      code: 'EVIDENCE_PILLAR_ASSIGNMENT_REQUIRED',
      reason: `Evidence "${params.doc.title}" is not assigned to any diligence pillar. Assign it to "${targetTitle}" before using it as diligence evidence.`,
    };
  }

  if (primaryPillar !== params.itemId && !additionalPillars.includes(params.itemId)) {
    return {
      eligible: false,
      code: 'EVIDENCE_PILLAR_MISMATCH',
      reason: `Document "${params.doc.title}" is assigned to "${primaryPillar || 'another pillar'}" and is not authorized for "${targetTitle}".`,
    };
  }

  return { eligible: true, primaryPillar, additionalPillars };
}

export interface EvidenceValidationFailure {
  documentId: string;
  title?: string;
  code: string;
  reason: string;
}

export async function validateSupportingEvidenceForItem(params: {
  roomId: Types.ObjectId | string;
  item: Pick<
    IDueDiligenceCategoryItem,
    'itemId' | 'title' | 'approvedEvidenceSnapshot' | 'verifiedBy' | 'verifiedAt'
  >;
  evidenceDocumentIds: Array<Types.ObjectId | string | { _id?: Types.ObjectId | string }> | undefined;
  requireApproved: boolean;
  requireChecklistApprovalMetadata?: boolean;
  skipSnapshotCheck?: boolean;
  verifyStorage?: boolean;
  storageCache?: Map<string, Awaited<ReturnType<typeof verifyDocumentStorageReadableAndHash>>>;
  prefetchedDocMap?: Map<string, IDealDocument>;
}): Promise<
  | { valid: true; validatedDocs: IDealDocument[] }
  | { valid: false; code: string; message: string; failures: EvidenceValidationFailure[] }
> {
  const uniqueIds = Array.from(
    new Set(
      (params.evidenceDocumentIds || [])
        .map((id: any) => (id?._id ? id._id.toString() : id?.toString()))
        .filter(Boolean)
    )
  );

  if (uniqueIds.length === 0) {
    return {
      valid: false,
      code: 'MISSING_SUPPORTING_EVIDENCE',
      message: `At least one approved supporting Vault document is required for "${params.item.title}".`,
      failures: [
        {
          documentId: '',
          code: 'MISSING_SUPPORTING_EVIDENCE',
          reason: 'No supporting Vault document attached (legacy free-text references are insufficient).',
        },
      ],
    };
  }

  let docMap: Map<string, IDealDocument>;
  let docs: IDealDocument[];
  if (params.prefetchedDocMap) {
    docMap = params.prefetchedDocMap;
    docs = uniqueIds.map((id) => docMap.get(id)).filter((d): d is IDealDocument => Boolean(d));
  } else {
    docs = await DealDocument.find({ _id: { $in: uniqueIds } });
    docMap = new Map(docs.map((d) => [d._id.toString(), d]));
  }
  const failures: EvidenceValidationFailure[] = [];

  for (const id of uniqueIds) {
    const doc = docMap.get(id);
    if (!doc || doc.dealRoom?.toString() !== params.roomId.toString()) {
      failures.push({
        documentId: id,
        code: 'CROSS_ROOM_OR_MISSING_EVIDENCE',
        reason: 'Referenced document does not exist in this Deal Room vault.',
      });
      continue;
    }

    const eligibility = evaluateDocumentEligibilityForPillar({
      doc,
      itemId: params.item.itemId,
      itemTitle: params.item.title,
    });
    if (!eligibility.eligible) {
      failures.push({
        documentId: id,
        title: doc.title,
        code: eligibility.code,
        reason: eligibility.reason,
      });
      continue;
    }

    if (params.requireApproved) {
      if (doc.status !== 'APPROVED') {
        failures.push({
          documentId: id,
          title: doc.title,
          code: 'UNAPPROVED_EVIDENCE',
          reason: `Evidence "${doc.title}" is ${doc.status}; independent Vault document approval is required.`,
        });
        continue;
      }

      if (
        doc.approvedVersion === undefined ||
        Number(doc.approvedVersion) !== Number(doc.currentVersion)
      ) {
        failures.push({
          documentId: id,
          title: doc.title,
          code: 'STALE_EVIDENCE_APPROVAL',
          reason: `Evidence "${doc.title}" v${doc.currentVersion} requires fresh review (approvedVersion mismatch).`,
        });
        continue;
      }

      if (!doc.contentHash || !doc.approvedContentHash || doc.approvedContentHash !== doc.contentHash) {
        failures.push({
          documentId: id,
          title: doc.title,
          code: 'EVIDENCE_HASH_MISMATCH',
          reason: `Evidence "${doc.title}" is missing a verified approved content hash.`,
        });
        continue;
      }

      if (params.verifyStorage) {
        let storageCheck = params.storageCache?.get(id);
        if (!storageCheck) {
          storageCheck = await verifyDocumentStorageReadableAndHash(doc);
          params.storageCache?.set(id, storageCheck);
        }
        if (!storageCheck.ok) {
          failures.push({
            documentId: id,
            title: doc.title,
            code: storageCheck.code,
            reason: storageCheck.message,
          });
          continue;
        }
      }
    }
  }

  if (failures.length > 0) {
    return {
      valid: false,
      code: failures[0].code,
      message: failures[0].reason,
      failures,
    };
  }

  if (params.requireApproved && params.requireChecklistApprovalMetadata) {
    const hasExplicitMetadata =
      Boolean(params.item.verifiedBy) &&
      Boolean(params.item.verifiedAt) &&
      Array.isArray(params.item.approvedEvidenceSnapshot) &&
      params.item.approvedEvidenceSnapshot.length > 0;

    if (!hasExplicitMetadata) {
      return {
        valid: false,
        code: 'EXPLICIT_CHECKLIST_APPROVAL_REQUIRED',
        message: `Checklist item "${params.item.title}" requires explicit authorized reviewer approval with bound evidence snapshot.`,
        failures: [
          {
            documentId: uniqueIds[0] || '',
            code: 'EXPLICIT_CHECKLIST_APPROVAL_REQUIRED',
            reason: 'Missing explicit checklist approval reviewer metadata or evidence snapshot binding.',
          },
        ],
      };
    }
  }

  if (
    params.requireApproved &&
    !params.skipSnapshotCheck &&
    Array.isArray(params.item.approvedEvidenceSnapshot) &&
    params.item.approvedEvidenceSnapshot.length > 0
  ) {
    const snapshotMap = new Map(
      params.item.approvedEvidenceSnapshot.map((s) => [s.documentId.toString(), s])
    );
    const setChanged =
      snapshotMap.size !== uniqueIds.length ||
      uniqueIds.some((id) => {
        const snap = snapshotMap.get(id);
        const doc = docMap.get(id);
        if (
          !snap ||
          !doc ||
          Number(snap.documentVersion) !== Number(doc.currentVersion) ||
          String(snap.contentHash) !== String(doc.contentHash || '')
        ) {
          return true;
        }
        const curPrimary = String(doc.relatedDiligenceItem || '').trim();
        const curAddList = getAuthorizedAdditionalPillarIds(doc);
        if (
          snap.assignedPillar !== undefined &&
          String(snap.assignedPillar) !== curPrimary &&
          !curAddList.includes(params.item.itemId)
        ) {
          return true;
        }
        if (
          curPrimary !== params.item.itemId &&
          !curAddList.includes(params.item.itemId)
        ) {
          return true;
        }
        return false;
      });
    if (setChanged) {
      return {
        valid: false,
        code: 'EVIDENCE_SNAPSHOT_MISMATCH',
        message: `Attached evidence for "${params.item.title}" changed since last checklist approval; explicit checklist re-review is required.`,
        failures: [
          {
            documentId: uniqueIds[0] || '',
            code: 'EVIDENCE_SNAPSHOT_MISMATCH',
            reason: 'Attached evidence set changed since last checklist approval.',
          },
        ],
      };
    }
  }

  return { valid: true, validatedDocs: docs };
}

export interface EvaluatedChecklistItemSummary {
  itemId: string;
  rawStatus: string;
  effectiveStatus: string;
  isMandatory: boolean;
  isEffectivelyApproved: boolean;
  requiresReReview: boolean;
  reReviewReason?: string;
}

export interface EffectiveChecklistSummary {
  totalItems: number;
  mandatoryItems: number;
  effectiveApprovedCount: number;
  effectiveApprovedMandatoryCount: number;
  effectiveCompletionPercentage: number;
  mandatoryCompletionPercentage: number;
  reReviewItems: Array<{ itemId: string; title: string; reason: string }>;
  evaluatedItems: EvaluatedChecklistItemSummary[];
  evaluatedByItemId: Map<string, EvaluatedChecklistItemSummary>;
}

export async function computeEffectiveChecklistSummary(params: {
  roomId: Types.ObjectId | string;
  items: IDueDiligenceCategoryItem[];
  verifyStorage?: boolean;
}): Promise<EffectiveChecklistSummary> {
  const allIds = Array.from(
    new Set(
      (params.items || []).flatMap((item) =>
        (item.evidenceDocuments || [])
          .map((d: any) => (d?._id ? d._id.toString() : d?.toString()))
          .filter(Boolean)
      )
    )
  );

  const docs = allIds.length > 0 ? await DealDocument.find({ _id: { $in: allIds } }) : [];
  const prefetchedDocMap = new Map(docs.map((d) => [d._id.toString(), d]));
  const storageCache = params.verifyStorage ? new Map<string, any>() : undefined;

  const evaluatedItems: EvaluatedChecklistItemSummary[] = [];
  const reReviewItems: Array<{ itemId: string; title: string; reason: string }> = [];
  const evaluatedByItemId = new Map<string, EvaluatedChecklistItemSummary>();

  for (const item of params.items || []) {
    const isMandatory = (item as any).isMandatory !== false && item.status !== 'not_applicable';
    const isRawApproved = item.status === 'APPROVED' || item.status === 'verified';

    let summaryItem: EvaluatedChecklistItemSummary;
    if (isRawApproved) {
      const evCheck = await validateSupportingEvidenceForItem({
        roomId: params.roomId,
        item,
        evidenceDocumentIds: item.evidenceDocuments as any,
        requireApproved: true,
        requireChecklistApprovalMetadata: true,
        verifyStorage: Boolean(params.verifyStorage),
        storageCache,
        prefetchedDocMap,
      });

      if (evCheck.valid) {
        summaryItem = {
          itemId: item.itemId,
          rawStatus: item.status,
          effectiveStatus: 'APPROVED',
          isMandatory,
          isEffectivelyApproved: true,
          requiresReReview: false,
        };
      } else {
        const reason = item.evidenceInvalidationReason || evCheck.message;
        summaryItem = {
          itemId: item.itemId,
          rawStatus: item.status,
          effectiveStatus: 'EVIDENCE_REVIEW_REQUIRED',
          isMandatory,
          isEffectivelyApproved: false,
          requiresReReview: true,
          reReviewReason: reason,
        };
        reReviewItems.push({ itemId: item.itemId, title: item.title, reason });
      }
    } else {
      const needsClarification = item.status === 'NEEDS_CLARIFICATION';
      const reReviewReason = needsClarification ? item.evidenceInvalidationReason || item.clarificationRequest || 'Clarification or evidence re-review required.' : undefined;
      summaryItem = {
        itemId: item.itemId,
        rawStatus: item.status,
        effectiveStatus: item.status,
        isMandatory,
        isEffectivelyApproved: false,
        requiresReReview: needsClarification,
        ...(reReviewReason ? { reReviewReason } : {}),
      };
      if (needsClarification && reReviewReason) {
        reReviewItems.push({ itemId: item.itemId, title: item.title, reason: reReviewReason });
      }
    }

    evaluatedItems.push(summaryItem);
    evaluatedByItemId.set(item.itemId, summaryItem);
  }

  const totalItems = evaluatedItems.length;
  const mandatoryList = evaluatedItems.filter((i) => i.isMandatory);
  const mandatoryItems = mandatoryList.length;
  const effectiveApprovedCount = evaluatedItems.filter((i) => i.isEffectivelyApproved).length;
  const effectiveApprovedMandatoryCount = mandatoryList.filter((i) => i.isEffectivelyApproved).length;

  return {
    totalItems,
    mandatoryItems,
    effectiveApprovedCount,
    effectiveApprovedMandatoryCount,
    effectiveCompletionPercentage: totalItems > 0 ? Math.round((effectiveApprovedCount / totalItems) * 100) : 0,
    mandatoryCompletionPercentage:
      mandatoryItems > 0 ? Math.round((effectiveApprovedMandatoryCount / mandatoryItems) * 100) : 100,
    reReviewItems,
    evaluatedItems,
    evaluatedByItemId,
  };
}

export async function invalidateDiligenceForChangedDocument(params: {
  roomId: Types.ObjectId | string;
  documentId: Types.ObjectId | string;
  documentTitle: string;
  documentVersion: number;
  documentRevision?: number;
  documentHash?: string;
  actorId: Types.ObjectId | string;
  actorRole: string;
  actorEmail?: string;
  reason: string;
  detachDeletedDocument?: boolean;
  onlyItemIds?: string[];
}): Promise<{ reopenedItemIds: string[]; completionPercentage: number | null }> {
  const checklist = await DueDiligenceChecklist.findOne({ dealRoom: params.roomId });
  if (!checklist) {
    return { reopenedItemIds: [], completionPercentage: null };
  }

  const docIdStr = params.documentId.toString();
  const onlySet =
    Array.isArray(params.onlyItemIds) && params.onlyItemIds.length > 0
      ? new Set(params.onlyItemIds)
      : null;
  const reopenedItemIds: string[] = [];
  let modified = false;
  const now = new Date();

  for (const item of checklist.items) {
    if (onlySet && !onlySet.has(item.itemId)) continue;
    const refs = Array.isArray(item.evidenceDocuments)
      ? item.evidenceDocuments.map((id) => id.toString())
      : [];
    if (!refs.includes(docIdStr)) continue;

    if (params.detachDeletedDocument) {
      item.evidenceDocuments = (item.evidenceDocuments || []).filter(
        (id) => id.toString() !== docIdStr
      );
      modified = true;
    }

    if (item.status === 'APPROVED' || item.status === 'verified') {
      item.status = 'NEEDS_CLARIFICATION';
      item.verifiedAt = undefined;
      item.verifiedBy = undefined;
      item.approvedEvidenceSnapshot = undefined;
      item.evidenceInvalidationReason = params.reason;
      item.evidenceInvalidatedAt = now;
      reopenedItemIds.push(item.itemId);
      modified = true;
    }
  }

  if (!modified) {
    return { reopenedItemIds: [], completionPercentage: checklist.completionPercentage };
  }

  const effectiveSummary = await computeEffectiveChecklistSummary({
    roomId: params.roomId,
    items: checklist.items,
  });
  checklist.completionPercentage = effectiveSummary.effectiveCompletionPercentage;

  if (checklist.items.some((i) => i.status === 'REJECTED' || i.status === 'flagged')) {
    checklist.overallStatus = 'REJECTED';
  } else if (checklist.items.some((i) => i.status === 'NEEDS_CLARIFICATION')) {
    checklist.overallStatus = 'NEEDS_CLARIFICATION';
  } else if (checklist.items.some((i) => i.status === 'UNDER_REVIEW' || i.status === 'in_review')) {
    checklist.overallStatus = 'UNDER_REVIEW';
  } else {
    checklist.overallStatus = 'IN_PROGRESS';
  }

  await checklist.save();

  const outstandingCount = checklist.items.filter(
    (i) =>
      i.status === 'PENDING' ||
      i.status === 'IN_PROGRESS' ||
      i.status === 'SUBMITTED' ||
      i.status === 'UNDER_REVIEW' ||
      i.status === 'NEEDS_CLARIFICATION'
  ).length;
  const rejectedCount = checklist.items.filter(
    (i) => i.status === 'REJECTED' || i.status === 'NEEDS_CLARIFICATION'
  ).length;

  const updatedRoom = await DealRoom.findOneAndUpdate(
    { _id: params.roomId },
    {
      $set: {
        completionPercentage: checklist.completionPercentage,
        outstandingDocumentsCount: outstandingCount,
        rejectedOrClarificationCount: rejectedCount,
      },
      $inc: { __v: 1 },
    },
    { new: true }
  );

  if (reopenedItemIds.length > 0) {
    await invalidateAgreementOtpsForRoom(
      params.roomId,
      `Due diligence evidence or eligibility changed (${params.reason}).`
    );
    try {
      await AuditLog.create({
        actor: params.actorId,
        actorRole: params.actorRole,
        actorEmail: params.actorEmail || 'system@franchisebridge.local',
        action: 'DILIGENCE_REOPENED_ON_EVIDENCE_CHANGE',
        entityType: 'DueDiligenceChecklist',
        entityId: checklist._id.toString(),
        details: {
          dealRoomId: params.roomId.toString(),
          documentId: docIdStr,
          documentVersion: params.documentVersion,
          documentHash: params.documentHash,
          reopenedItemIds,
          reason: params.reason,
          newCompletionPercentage: checklist.completionPercentage,
        },
      });
    } catch {
      // Non-fatal if audit log fails
    }

    if (updatedRoom) {
      const recipients = Array.from(
        new Set(
          [
            updatedRoom.investor?.toString(),
            updatedRoom.franchisor?.toString() || updatedRoom.businessOwner?.toString(),
            updatedRoom.assignedBroker?.toString() || updatedRoom.broker?.toString(),
          ].filter((id) => id && id !== params.actorId.toString())
        )
      );

      await Promise.all(
        recipients.map((rid) =>
          NotificationService.createDeduplicatedNotification({
            dedupKey: `diligence_reopened_${params.roomId}_${docIdStr}_v${params.documentVersion}_r${params.documentRevision ?? 0}_${rid}`,
            recipient: rid!,
            type: 'deal',
            title: 'Due Diligence Re-Review Required',
            message: `Supporting evidence "${params.documentTitle}" was updated or removed. Affected due diligence items require re-review.`,
            actionUrl: `/deal-room/${params.roomId}`,
            metadata: {
              dealRoomId: params.roomId.toString(),
              documentId: docIdStr,
              reopenedCount: reopenedItemIds.length,
            },
          }).catch(() => undefined)
        )
      );
    }
  }

  return { reopenedItemIds, completionPercentage: checklist.completionPercentage };
}
