import { Types } from 'mongoose';
import { DealDocument, DealDocumentCategory, IDealDocument } from '../models/DealDocument';
import { DealRoom } from '../models/DealRoom';
import { DueDiligenceChecklist, IDueDiligenceCategoryItem } from '../models/DueDiligenceChecklist';
import { AuditLog } from '../models/AuditLog';
import { NotificationService } from './notificationService';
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

export interface EvidenceValidationFailure {
  documentId: string;
  title?: string;
  code: string;
  reason: string;
}

export async function validateSupportingEvidenceForItem(params: {
  roomId: Types.ObjectId | string;
  item: Pick<IDueDiligenceCategoryItem, 'itemId' | 'title'>;
  evidenceDocumentIds: Array<Types.ObjectId | string> | undefined;
  requireApproved: boolean;
  verifyStorage?: boolean;
  storageCache?: Map<string, Awaited<ReturnType<typeof verifyDocumentStorageReadableAndHash>>>;
}): Promise<
  | { valid: true; validatedDocs: IDealDocument[] }
  | { valid: false; code: string; message: string; failures: EvidenceValidationFailure[] }
> {
  const uniqueIds = Array.from(
    new Set((params.evidenceDocumentIds || []).map((id) => id?.toString()).filter(Boolean))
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

  const docs = await DealDocument.find({ _id: { $in: uniqueIds } });
  const docMap = new Map(docs.map((d) => [d._id.toString(), d]));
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

    if (doc.isInternalOnly) {
      failures.push({
        documentId: id,
        title: doc.title,
        code: 'INTERNAL_EVIDENCE_FORBIDDEN',
        reason: 'Internal broker documents cannot be used as shared due diligence evidence.',
      });
      continue;
    }

    if (!isCategoryAllowedForPillar(params.item.itemId, doc.category)) {
      failures.push({
        documentId: id,
        title: doc.title,
        code: 'UNRELATED_EVIDENCE_CATEGORY',
        reason: `Document category "${doc.category}" is not eligible evidence for "${params.item.title}".`,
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

  return { valid: true, validatedDocs: docs };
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
}): Promise<{ reopenedItemIds: string[]; completionPercentage: number | null }> {
  const checklist = await DueDiligenceChecklist.findOne({ dealRoom: params.roomId });
  if (!checklist) {
    return { reopenedItemIds: [], completionPercentage: null };
  }

  const docIdStr = params.documentId.toString();
  const reopenedItemIds: string[] = [];
  let modified = false;
  const now = new Date();

  for (const item of checklist.items) {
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
      item.evidenceInvalidationReason = params.reason;
      item.evidenceInvalidatedAt = now;
      reopenedItemIds.push(item.itemId);
      modified = true;
    }
  }

  if (!modified) {
    return { reopenedItemIds: [], completionPercentage: checklist.completionPercentage };
  }

  const totalCount = checklist.items.length || 1;
  const approvedCount = checklist.items.filter(
    (i) => i.status === 'APPROVED' || i.status === 'verified'
  ).length;
  checklist.completionPercentage = Math.round((approvedCount / totalCount) * 100);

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
