import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Types } from 'mongoose';
import { PDFDocument, EncryptedPDFError } from 'pdf-lib';
import { DealDocument, IDealDocument } from '../models/DealDocument';
import { DealRoom, IDealRoom } from '../models/DealRoom';
import { AuditLog } from '../models/AuditLog';
import { NotificationService } from './notificationService';
import { getStorageService } from './storageService';
import { env } from '../config/env';
import { hasVerifiedNdaAcceptance } from '../utils/privacyAndAuth';
import { getActiveOtpMetadataForViewer } from './agreementOtpService';

export const MAX_AGREEMENT_PDF_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_AGREEMENT_PDF_PAGES = 500;

export class AgreementValidationError extends Error {
  statusCode: number;
  code: string;
  data?: Record<string, any>;

  constructor(message: string, statusCode = 400, code = 'AGREEMENT_VALIDATION_ERROR', data?: Record<string, any>) {
    super(message);
    this.name = 'AgreementValidationError';
    this.statusCode = statusCode;
    this.code = code;
    this.data = data;
  }
}

export function computeBufferSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function computeFileSha256(filePath: string): Promise<string> {
  const buffer = await fs.promises.readFile(filePath);
  return computeBufferSha256(buffer);
}

export async function validateAgreementPdfBuffer(
  buffer: Buffer,
  _mimeType?: string,
  _fileName?: string
): Promise<{ pageCount: number }> {
  if (!buffer || buffer.length < 32) {
    throw new AgreementValidationError(
      'Agreement draft must be a valid non-empty PDF file.',
      400,
      'INVALID_AGREEMENT_PDF'
    );
  }
  if (buffer.length > MAX_AGREEMENT_PDF_BYTES) {
    throw new AgreementValidationError(
      `Agreement PDF exceeds the ${Math.round(MAX_AGREEMENT_PDF_BYTES / (1024 * 1024))} MB size limit.`,
      400,
      'AGREEMENT_PDF_TOO_LARGE'
    );
  }

  // Validate actual binary PDF header regardless of client-supplied MIME or extension
  const headerSlice = buffer.subarray(0, Math.min(1024, buffer.length)).toString('ascii');
  if (!headerSlice.startsWith('%PDF-')) {
    throw new AgreementValidationError(
      'Agreement drafts must be valid PDF documents (%PDF- binary header required).',
      400,
      'INVALID_AGREEMENT_PDF'
    );
  }

  let pdfDoc: PDFDocument;
  let pageCount = 0;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    pageCount = pdfDoc.getPageCount();
  } catch (err: any) {
    if (err instanceof EncryptedPDFError || /encrypted/i.test(err?.message || '')) {
      throw new AgreementValidationError(
        'Encrypted or password-protected PDFs are not supported for agreement drafts.',
        400,
        'ENCRYPTED_AGREEMENT_PDF'
      );
    }
    throw new AgreementValidationError(
      'Uploaded agreement file is malformed or truncated and could not be parsed as a valid PDF.',
      400,
      'MALFORMED_AGREEMENT_PDF'
    );
  }
  if (pageCount < 1) {
    throw new AgreementValidationError(
      'Agreement PDF must contain at least one readable page.',
      400,
      'EMPTY_AGREEMENT_PDF'
    );
  }
  if (pageCount > MAX_AGREEMENT_PDF_PAGES) {
    throw new AgreementValidationError(
      `Agreement PDF page count (${pageCount}) exceeds the ${MAX_AGREEMENT_PDF_PAGES}-page limit.`,
      400,
      'AGREEMENT_PDF_PAGE_LIMIT'
    );
  }

  return { pageCount };
}

async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function computeDocumentStorageSha256(
  doc: IDealDocument
): Promise<{ ok: true; hash: string } | { ok: false; code: string; statusCode: number; message: string }> {
  const storage = getStorageService();
  try {
    let actualBuffer: Buffer;
    if (storage.name === 's3') {
      const fileData = await storage.getFileStream(doc.storageKey || doc.fileName);
      actualBuffer = await readStreamToBuffer(fileData.stream);
    } else {
      const absolutePath = path.isAbsolute(doc.filePath)
        ? doc.filePath
        : path.join(process.cwd(), doc.filePath);
      if (!fs.existsSync(absolutePath)) {
        return {
          ok: false,
          code: 'MISSING_STORAGE_OBJECT',
          statusCode: 422,
          message: 'Document storage object is missing or unreadable.',
        };
      }
      actualBuffer = await fs.promises.readFile(absolutePath);
    }
    return { ok: true, hash: computeBufferSha256(actualBuffer) };
  } catch {
    return {
      ok: false,
      code: 'MISSING_STORAGE_OBJECT',
      statusCode: 422,
      message: 'Document storage object could not be read from private storage.',
    };
  }
}

export async function verifyDocumentStorageReadableAndHash(
  doc: IDealDocument
): Promise<{ ok: true; hash: string } | { ok: false; code: string; statusCode: number; message: string }> {
  const expectedHash = doc.contentHash;
  if (!expectedHash || !/^[a-f0-9]{64}$/i.test(expectedHash)) {
    return {
      ok: false,
      code: 'MISSING_DOCUMENT_HASH',
      statusCode: 422,
      message: 'Agreement document is missing a verified SHA-256 content hash. Please upload a fresh agreement PDF.',
    };
  }

  const versionRecord = Array.isArray(doc.versions)
    ? doc.versions.find((v) => v.versionNumber === doc.currentVersion)
    : undefined;
  if (versionRecord?.contentHash && versionRecord.contentHash !== expectedHash) {
    return {
      ok: false,
      code: 'DOCUMENT_HASH_MISMATCH',
      statusCode: 409,
      message: 'Agreement document version hash mismatch detected.',
    };
  }

  const computed = await computeDocumentStorageSha256(doc);
  if (!computed.ok) {
    return computed;
  }
  if (computed.hash !== expectedHash) {
    return {
      ok: false,
      code: 'DOCUMENT_HASH_MISMATCH',
      statusCode: 409,
      message: 'Agreement document content failed SHA-256 integrity verification.',
    };
  }

  return { ok: true, hash: computed.hash };
}

export function canUploadAgreementDraft(user: any, room: IDealRoom): boolean {
  if (!user || !room || (user.status && user.status !== 'active')) {
    return false;
  }
  const role = String(user.role || '').toLowerCase();
  const userId = user._id?.toString();
  if (!userId) return false;

  if (role === 'admin' || role === 'super_admin') return true;

  if (role === 'business_owner' || role === 'brand_owner') {
    const franchisorId = (
      (room.franchisor as any)?._id ||
      room.franchisor ||
      (room.businessOwner as any)?._id ||
      room.businessOwner
    )?.toString();
    return Boolean(franchisorId && franchisorId === userId);
  }

  if (role === 'broker') {
    const activeBrokerId = (
      (room.assignedBroker as any)?._id ||
      room.assignedBroker ||
      (room.broker as any)?._id ||
      room.broker
    )?.toString();
    return Boolean(activeBrokerId && activeBrokerId === userId);
  }

  // Investors cannot upload or replace AGREEMENT_DRAFT documents
  return false;
}

export function canApproveAgreementDocument(user: any): boolean {
  if (!user || (user.status && user.status !== 'active')) {
    return false;
  }
  const role = String(user.role || '').toLowerCase();
  return role === 'admin' || role === 'super_admin';
}

export function hasUserReviewedAgreementVersion(params: {
  room: IDealRoom;
  userId: string;
  documentId: string;
  documentVersion: number;
  documentHash: string;
  agreementVersion: number;
}): boolean {
  const logs = params.room.signatureRequest?.agreementAccessLogs || [];
  return logs.some(
    (entry: any) =>
      entry.userId?.toString() === params.userId &&
      entry.documentId?.toString() === params.documentId &&
      Number(entry.documentVersion) === Number(params.documentVersion) &&
      entry.documentHash === params.documentHash &&
      Number(entry.agreementVersion) === Number(params.agreementVersion)
  );
}

export function isDistinctValidSignatories(
  room: IDealRoom
): { valid: boolean; code?: string; message?: string } {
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

  if (!investorId || !franchisorId || investorId === franchisorId) {
    return {
      valid: false,
      code: 'INVALID_SIGNATORIES',
      message: 'Investor and Franchisor signatories must be distinct valid users.',
    };
  }

  if (room.signatureRequest?.requireBrokerApproval) {
    if (!brokerId || brokerId === investorId || brokerId === franchisorId) {
      return {
        valid: false,
        code: 'BROKER_REQUIRED_FOR_AGREEMENT',
        message: 'Policy requires assigned broker approval, but no distinct assigned broker is configured.',
      };
    }
  }

  return { valid: true };
}

export async function assertClosureEligibilityForDeal(params: {
  deal: any;
  room: IDealRoom | null;
}): Promise<{ allowed: true } | { allowed: false; statusCode: number; code: string; message: string }> {
  const { deal, room } = params;
  if (!room) {
    // Unrelated CRM deals without Deal Rooms keep existing behavior
    return { allowed: true };
  }

  // Already-closed historical deals remain compatible
  if (deal?.stage === 'CLOSED_WON' || deal?.stage === 'deal_closed') {
    return { allowed: true };
  }

  // Require deal_finalized on the DealRoom itself; legacy signatureRequest.status === 'completed' alone
  // cannot bypass final execution for a new commercial closure.
  if (room.stage === 'deal_finalized') {
    return { allowed: true };
  }

  if (room.signatureRequest?.status === 'commercially_confirmed') {
    return {
      allowed: false,
      statusCode: 422,
      code: 'FINAL_EXECUTION_REQUIRED',
      message:
        'Commercial confirmation is complete (Awaiting Final Execution). Certified final legal execution is required before closing the deal as CLOSED_WON.',
    };
  }

  return {
    allowed: false,
    statusCode: 422,
    code: 'FINAL_EXECUTION_REQUIRED',
    message:
      'Deal cannot be closed as CLOSED_WON until the agreement is approved, commercially confirmed, and finalized for execution.',
  };
}

export async function serializeDealRoomForViewer(
  rawRoom: any,
  viewer: { _id: Types.ObjectId | string; role: string }
): Promise<any> {
  if (!rawRoom) return rawRoom;
  const obj = typeof rawRoom.toObject === 'function' ? rawRoom.toObject() : { ...rawRoom };
  const viewerId = viewer._id.toString();
  const viewerRole = String(viewer.role || '').toLowerCase();
  const isStaff = viewerRole === 'broker' || viewerRole === 'admin' || viewerRole === 'super_admin';

  // Strip IP addresses and sensitive participant contact fields for non-staff
  if (!isStaff) {
    delete obj.ndaIpAddress;
    if (Array.isArray(obj.ndaParticipants)) {
      obj.ndaParticipants = obj.ndaParticipants.map((p: any) => {
        const { ipAddress: _ip, ...rest } = p;
        return rest;
      });
    }

    const redactParty = (party: any) => {
      if (!party || typeof party !== 'object') return party;
      const { email: _e, phone: _p, ...safe } = party;
      return safe;
    };
    obj.franchisor = redactParty(obj.franchisor);
    obj.businessOwner = redactParty(obj.businessOwner);
    obj.investor = redactParty(obj.investor);
    obj.broker = redactParty(obj.broker);
    obj.assignedBroker = redactParty(obj.assignedBroker);
  }

  const sig = obj.signatureRequest || {};
  const agreementVersion = sig.agreementVersion || 1;
  const docIdStr = sig.agreementDocumentId ? sig.agreementDocumentId.toString() : null;

  let boundDoc: any = null;
  if (docIdStr) {
    boundDoc = await DealDocument.findOne({ _id: docIdStr, dealRoom: obj._id })
      .select(
        '_id title fileName category status currentVersion contentHash updatedAt uploadedAt uploadedBy reviewedAt reviewedBy reviewerNotes accessHistory isInternalOnly'
      )
      .populate('uploadedBy', 'fullName role')
      .populate('reviewedBy', 'fullName role')
      .lean();
  }

  const isAdminViewer = viewerRole === 'admin' || viewerRole === 'super_admin';
  const adminHasReviewedCurrentVersion = Boolean(
    isAdminViewer &&
      boundDoc &&
      Array.isArray(boundDoc.accessHistory) &&
      boundDoc.accessHistory.some(
        (entry: any) =>
          entry.user?.toString() === viewerId &&
          Number(entry.documentVersion) === Number(boundDoc.currentVersion)
      )
  );

  const hasVerifiedNda = hasVerifiedNdaAcceptance(obj);
  const currentUserReviewed = Boolean(
    boundDoc &&
      sig.agreementDocumentHash &&
      hasUserReviewedAgreementVersion({
        room: obj,
        userId: viewerId,
        documentId: boundDoc._id.toString(),
        documentVersion: boundDoc.currentVersion,
        documentHash: boundDoc.contentHash || sig.agreementDocumentHash,
        agreementVersion,
      })
  );

  // Strip raw agreementAccessLogs & participant IPs/emails from API response
  const safeParticipants = Array.isArray(sig.participants)
    ? sig.participants.map((p: any) => ({
        role: p.role,
        userId: p.userId,
        name: p.name,
        ...(isStaff ? { email: p.email } : {}),
        status: p.status,
        signedAt: p.signedAt,
        signedVersion: p.signedVersion,
        confirmationMethod: p.confirmationMethod,
        otpVerifiedAt: p.otpVerifiedAt,
        declinedAt: p.declinedAt,
        declinedReason: p.declinedReason,
      }))
    : [];

  const currentUserParticipant = safeParticipants.find(
    (p: any) => p.userId?.toString() === viewerId
  );
  const currentUserHasConfirmed = Boolean(
    currentUserParticipant?.status === 'signed' &&
      (currentUserParticipant.signedVersion || 1) === agreementVersion
  );

  const missingPrerequisites: string[] = [];
  if (!hasVerifiedNda) missingPrerequisites.push('NDA acceptance required');
  if (typeof obj.completionPercentage === 'number' && obj.completionPercentage < 100) {
    missingPrerequisites.push('Mandatory due diligence checks must be 100% approved');
  }
  if (!boundDoc || boundDoc.category !== 'AGREEMENT_DRAFT') {
    missingPrerequisites.push('Approved Franchise Agreement PDF must be uploaded');
  } else if (boundDoc.status !== 'APPROVED') {
    missingPrerequisites.push(`Agreement document is currently ${boundDoc.status} (Admin approval required)`);
  }
  if (boundDoc && !currentUserReviewed) {
    missingPrerequisites.push('Preview or download the current agreement document before confirming');
  }

  const activeOtpChallenge =
    currentUserParticipant && !currentUserHasConfirmed
      ? await getActiveOtpMetadataForViewer(obj._id, viewerId)
      : null;

  obj.signatureRequest = {
    status: sig.status || 'draft',
    documentTitle: boundDoc?.title || sig.documentTitle || 'Franchise Master Development Agreement',
    documentUrl: '', // Never expose direct storage paths; clients use authenticated document download/preview endpoint
    agreementVersion,
    agreementDocumentId: docIdStr,
    agreementDocumentVersion: boundDoc?.currentVersion || sig.agreementDocumentVersion,
    agreementDocumentHash: boundDoc?.contentHash || sig.agreementDocumentHash,
    documentStatus: boundDoc?.status || 'MISSING',
    documentAvailable: Boolean(boundDoc && !boundDoc.isInternalOnly),
    documentUpdatedAt: boundDoc?.updatedAt || sig.commerciallyConfirmedAt || sig.completedAt || obj.updatedAt,
    documentUploadedAt: boundDoc?.uploadedAt,
    documentUploadedByName: (boundDoc?.uploadedBy as any)?.fullName,
    documentUploadedByRole: (boundDoc?.uploadedBy as any)?.role,
    documentReviewedAt: boundDoc?.reviewedAt,
    documentReviewedByName: (boundDoc?.reviewedBy as any)?.fullName,
    rejectionReason: boundDoc?.status === 'REJECTED' ? boundDoc?.reviewerNotes || '' : undefined,
    reviewerNotes: isStaff ? boundDoc?.reviewerNotes : undefined,
    requireBrokerApproval: Boolean(sig.requireBrokerApproval),
    acknowledgmentType: sig.acknowledgmentType || 'INTERNAL_PLATFORM_ACKNOWLEDGMENT',
    otpRequired: true,
    participants: safeParticipants,
    invalidationHistory: isStaff ? sig.invalidationHistory || [] : undefined,
    commerciallyConfirmedAt: sig.commerciallyConfirmedAt,
    completedAt: sig.completedAt,
    cancelledAt: sig.cancelledAt,
    cancellationReason: sig.cancellationReason,
    activeOtpChallenge,
    currentUserHasReviewed: currentUserReviewed,
    currentUserHasConfirmed,
    currentUserIsRequiredSignatory: Boolean(currentUserParticipant),
    adminHasReviewedCurrentVersion,
    missingPrerequisites,
  };

  const fe = obj.finalExecution;
  obj.finalExecution = {
    enabled: Boolean(env.FINAL_EXECUTION_ENABLED),
    status: fe?.status || 'not_submitted',
    documentId: fe?.documentId?.toString() || undefined,
    documentVersion: fe?.documentVersion,
    documentHash: fe?.documentHash,
    executionMethod: fe?.executionMethod,
    executionDate: fe?.executionDate,
    submittedBy: fe?.submittedBy?.toString() || undefined,
    submittedAt: fe?.submittedAt,
    submissionNotes: fe?.submissionNotes,
    reviewedBy: fe?.reviewedBy?.toString() || undefined,
    reviewedAt: fe?.reviewedAt,
    rejectionReason: fe?.rejectionReason,
    reviewerNotes: isStaff ? fe?.reviewerNotes : undefined,
    history: Array.isArray(fe?.history)
      ? fe.history.map((h: any) => ({
          action: h.action,
          actor: h.actor?.toString(),
          actorRole: h.actorRole,
          at: h.at,
          documentId: h.documentId?.toString(),
          documentVersion: h.documentVersion,
          documentHash: h.documentHash,
          executionMethod: h.executionMethod,
          notes: isStaff ? h.notes : undefined,
        }))
      : [],
  };

  return obj;
}

export async function reconcileAgreementSideEffects(
  roomId: string,
  options: { maxAttempts?: number } = {}
): Promise<{
  attempted: number;
  succeeded: number;
  failed: number;
}> {
  const maxAttempts = options.maxAttempts ?? 10;
  const room = await DealRoom.findById(roomId);
  if (!room || !Array.isArray(room.signatureRequest?.pendingSideEffects)) {
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (const effect of room.signatureRequest.pendingSideEffects) {
    if (effect.completedAt || (effect.attempts || 0) >= maxAttempts) continue;
    attempted++;

    try {
      if (effect.type === 'audit') {
        try {
          await AuditLog.create({
            actor: effect.actorId,
            actorRole: effect.actorRole,
            actorEmail: effect.actorEmail || 'system@franchisebridge.local',
            action: effect.action,
            entityType: 'DealRoom',
            entityId: roomId,
            details: {
              effectId: effect.effectId,
              allSigned: effect.allConfirmed,
              agreementVersion: effect.agreementVersion,
              agreementDocumentId: effect.documentId,
              agreementDocumentVersion: effect.documentVersion,
              agreementDocumentHash: effect.documentHash,
              confirmationMethod: 'internal_acknowledgment',
              legallyVerifiedEsign: false,
              confirmedAt: effect.confirmedAt,
            },
          });
        } catch (auditErr: any) {
          // Database-enforced unique index (uniq_audit_effect_id) guarantees concurrent idempotency
          if (auditErr?.code !== 11000) {
            throw auditErr;
          }
        }
      } else if (effect.type === 'notification' && effect.recipientId) {
        await NotificationService.createDeduplicatedNotification({
          dedupKey: effect.effectId,
          recipient: effect.recipientId,
          type: 'deal',
          title: effect.title || 'Agreement Confirmation Update',
          message: effect.message || `Agreement update for ${room.roomName}`,
          actionUrl: `/deal-room/${roomId}`,
          metadata: { dealRoomId: roomId, agreementVersion: effect.agreementVersion },
        });
      }

      await DealRoom.updateOne(
        { _id: roomId, 'signatureRequest.pendingSideEffects.effectId': effect.effectId },
        {
          $set: { 'signatureRequest.pendingSideEffects.$.completedAt': new Date() },
          $unset: { 'signatureRequest.pendingSideEffects.$.lastError': '' },
          $inc: { 'signatureRequest.pendingSideEffects.$.attempts': 1 },
        }
      );
      succeeded++;
    } catch (err: any) {
      failed++;
      await DealRoom.updateOne(
        { _id: roomId, 'signatureRequest.pendingSideEffects.effectId': effect.effectId },
        {
          $set: {
            'signatureRequest.pendingSideEffects.$.lastError': String(err?.message || 'Unknown error').slice(0, 300),
          },
          $inc: { 'signatureRequest.pendingSideEffects.$.attempts': 1 },
        }
      );
    }
  }

  return { attempted, succeeded, failed };
}

export async function reconcilePendingAgreementSideEffects(options: {
  maxRooms?: number;
  maxAttempts?: number;
} = {}): Promise<{
  scannedRooms: number;
  attempted: number;
  succeeded: number;
  failed: number;
}> {
  const maxRooms = Math.max(1, Math.min(options.maxRooms ?? 25, 100));
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 5, 20));

  const rooms = await DealRoom.find({
    'signatureRequest.pendingSideEffects': {
      $elemMatch: {
        completedAt: { $exists: false },
        attempts: { $lt: maxAttempts },
      },
    },
  })
    .select('_id')
    .limit(maxRooms)
    .lean();

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (const r of rooms) {
    const res = await reconcileAgreementSideEffects(r._id.toString(), { maxAttempts });
    attempted += res.attempted;
    succeeded += res.succeeded;
    failed += res.failed;
  }

  return { scannedRooms: rooms.length, attempted, succeeded, failed };
}

export function serializeDealDocumentForViewer(
  rawDoc: any,
  viewer: { _id: Types.ObjectId | string; role: string }
): any {
  if (!rawDoc) return rawDoc;
  const obj = typeof rawDoc.toObject === 'function' ? rawDoc.toObject() : { ...rawDoc };
  const role = String(viewer?.role || '').toLowerCase();
  const isStaff = role === 'broker' || role === 'admin' || role === 'super_admin';

  // Never expose internal storage paths or keys in API responses
  delete obj.storageKey;
  delete obj.filePath;

  if (Array.isArray(obj.versions)) {
    obj.versions = obj.versions.map((v: any) => {
      const { storageKey: _sk, ...rest } = v;
      return rest;
    });
  }

  if (!isStaff) {
    delete obj.accessHistory;
    delete obj.reviewerNotes;
    if (obj.status !== 'REJECTED') {
      delete obj.rejectionReason;
    }
    if (Array.isArray(obj.approvalHistory)) {
      obj.approvalHistory = obj.approvalHistory.map((h: any) => {
        const { reviewerNotes: _rn, ...safeHist } = h;
        return safeHist;
      });
    }
    if (Array.isArray(obj.additionalAuthorizedPillars)) {
      obj.additionalAuthorizedPillars = obj.additionalAuthorizedPillars.map((ap: any) => ({
        itemId: ap.itemId,
        documentVersion: ap.documentVersion,
        authorizedAt: ap.authorizedAt,
      }));
    }
    if (obj.uploadedBy && typeof obj.uploadedBy === 'object') {
      const { email: _e, phone: _p, ...safeUploader } = obj.uploadedBy;
      obj.uploadedBy = safeUploader;
    }
    if (obj.reviewedBy && typeof obj.reviewedBy === 'object') {
      const { email: _e, phone: _p, ...safeReviewer } = obj.reviewedBy;
      obj.reviewedBy = safeReviewer;
    }
  } else if (Array.isArray(obj.accessHistory)) {
    obj.accessHistory = obj.accessHistory.map((entry: any) => {
      const { ipAddress: _ip, ...rest } = entry;
      return rest;
    });
  }

  return obj;
}
