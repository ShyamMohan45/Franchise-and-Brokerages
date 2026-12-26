import path from 'path';
import fs from 'fs';
import mongoose from 'mongoose';
import { Request, Response } from 'express';
import { SOPDocument } from '../models/SOPDocument';
import { LegalDocument } from '../models/LegalDocument';
import { DocumentVersion } from '../models/DocumentVersion';
import { BusinessProfile } from '../models/BusinessProfile';
import { DealRoom } from '../models/DealRoom';
import { AuditLog } from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/response';
import { getStorageService } from '../services/storageService';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { env } from '../config/env';
import { validateUploadedFileContent } from '../utils/fileContentValidator';
import {
  authorizeBusinessDocumentAccess,
  getAssignedBrokerBusinessIds,
  getAuthorizedInvestorBusinessIds,
} from '../utils/privacyAndAuth';

async function resolveScopedDocumentBusinessIds(
  req: Request,
  requestedBusinessId?: string
): Promise<{ filterBusinessIds?: string[]; deniedReason?: string }> {
  const user = req.user!;
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';

  if (requestedBusinessId) {
    if (!mongoose.Types.ObjectId.isValid(requestedBusinessId)) {
      return { deniedReason: 'Invalid business ID.' };
    }
    const biz = await BusinessProfile.findById(requestedBusinessId).select('user').lean();
    if (!biz) {
      return { deniedReason: 'Business profile not found.' };
    }
    const auth = await authorizeBusinessDocumentAccess({
      user,
      businessId: requestedBusinessId,
      businessOwnerUserId: biz.user,
    });
    if (!auth.allowed) {
      return { deniedReason: auth.reason || 'Access denied to this brand document repository.' };
    }
    return { filterBusinessIds: [requestedBusinessId] };
  }

  if (isAdmin) {
    return {};
  }

  if (user.role === 'business_owner' || user.role === 'brand_owner') {
    const business = await BusinessProfile.findOne({ user: user._id }).select('_id').lean();
    if (!business) {
      return { deniedReason: 'Business profile not found' };
    }
    return { filterBusinessIds: [business._id.toString()] };
  }

  if (user.role === 'broker') {
    const bizIds = await getAssignedBrokerBusinessIds(user._id.toString());
    return { filterBusinessIds: bizIds };
  }

  if (user.role === 'investor') {
    const bizIds = await getAuthorizedInvestorBusinessIds(user._id.toString());
    return { filterBusinessIds: bizIds };
  }

  return { deniedReason: 'Access denied.' };
}

// SOP Operations
export async function getSopDocuments(req: Request, res: Response): Promise<any> {
  const scope = await resolveScopedDocumentBusinessIds(req, req.query.businessId as string | undefined);
  if (scope.deniedReason) {
    const status = scope.deniedReason.includes('not found') ? 404 : 403;
    return sendError(res, scope.deniedReason, status);
  }

  const filter: any = {};
  if (scope.filterBusinessIds) {
    if (scope.filterBusinessIds.length === 0) {
      return sendSuccess(res, []);
    }
    filter.business = { $in: scope.filterBusinessIds };
  }

  const sops = await SOPDocument.find(filter)
    .populate('author', 'fullName email')
    .populate('reviewedBy', 'fullName email')
    .sort({ createdAt: -1 });

  return sendSuccess(res, sops);
}

export async function createSopDocument(req: Request, res: Response): Promise<any> {
  const { businessId, ...data } = req.body;
  const business = await BusinessProfile.findById(businessId);

  if (!business) {
    return sendError(res, 'Business not found', 404);
  }

  const isOwner = business.user.toString() === req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';

  if (!isOwner && !isAdmin) {
    return sendError(res, 'Unauthorized to add SOP for this business', 403);
  }

  const sop = await SOPDocument.create({
    ...data,
    business: business._id,
    author: req.user!._id,
    version: 1,
    status: isAdmin ? 'approved' : 'under_review',
  });

  await DocumentVersion.create({
    documentRef: sop._id,
    documentType: 'SOP',
    versionNumber: 1,
    changeSummary: 'Initial document draft created',
    storageKey: data.storageKey || sop.storageKey,
    changedBy: req.user!._id,
  });

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'SOP_CREATED',
    entityType: 'SOPDocument',
    entityId: sop._id.toString(),
  });

  return sendSuccess(res, sop, 'SOP document created successfully', 201);
}

export async function updateSopStatus(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { status, reviewNotes } = req.body;

  const sop = await SOPDocument.findById(id);
  if (!sop) {
    return sendError(res, 'SOP document not found', 404);
  }

  sop.status = status;
  if (reviewNotes) sop.reviewNotes = reviewNotes;
  sop.reviewedBy = req.user!._id;
  await sop.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'SOP_STATUS_UPDATED',
    entityType: 'SOPDocument',
    entityId: sop._id.toString(),
    details: { status, reviewNotes },
  });

  return sendSuccess(res, sop, 'SOP review status updated');
}

// Legal FDD Operations
export async function getLegalDocuments(req: Request, res: Response): Promise<any> {
  const scope = await resolveScopedDocumentBusinessIds(req, req.query.businessId as string | undefined);
  if (scope.deniedReason) {
    const status = scope.deniedReason.includes('not found') ? 404 : 403;
    return sendError(res, scope.deniedReason, status);
  }

  const filter: any = {};
  if (scope.filterBusinessIds) {
    if (scope.filterBusinessIds.length === 0) {
      return sendSuccess(res, []);
    }
    filter.business = { $in: scope.filterBusinessIds };
  }

  const docs = await LegalDocument.find(filter)
    .populate('uploadedBy', 'fullName email')
    .populate('legalReviewer', 'fullName email')
    .sort({ fddItemNumber: 1, createdAt: -1 });

  return sendSuccess(res, docs);
}

export async function createLegalDocument(req: Request, res: Response): Promise<any> {
  const { businessId, ...data } = req.body;
  const business = await BusinessProfile.findById(businessId);

  if (!business) {
    return sendError(res, 'Business not found', 404);
  }

  const isOwner = business.user.toString() === req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';

  if (!isOwner && !isAdmin) {
    return sendError(res, 'Unauthorized to add legal document for this business', 403);
  }

  const doc = await LegalDocument.create({
    ...data,
    business: business._id,
    uploadedBy: req.user!._id,
    version: 1,
    status: 'legal_review',
  });

  await DocumentVersion.create({
    documentRef: doc._id,
    documentType: 'Legal',
    versionNumber: 1,
    changeSummary: 'Document uploaded for legal review',
    storageKey: data.storageKey,
    changedBy: req.user!._id,
  });

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'LEGAL_DOC_UPLOADED',
    entityType: 'LegalDocument',
    entityId: doc._id.toString(),
  });

  return sendSuccess(res, doc, 'Legal document uploaded and queued for legal counsel review', 201);
}

export async function updateLegalDocStatus(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { status, legalReviewNotes } = req.body;

  const doc = await LegalDocument.findById(id);
  if (!doc) {
    return sendError(res, 'Legal document not found', 404);
  }

  doc.status = status;
  if (legalReviewNotes) doc.legalReviewNotes = legalReviewNotes;
  doc.legalReviewer = req.user!._id;
  await doc.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'LEGAL_DOC_STATUS_UPDATED',
    entityType: 'LegalDocument',
    entityId: doc._id.toString(),
    details: { status, legalReviewNotes },
  });

  return sendSuccess(res, doc, 'Legal document review status updated');
}

// Upload endpoint for confidential SOP, Legal, and FDD Documents (including PNG/JPG/JPEG/WEBP)
export async function uploadDocumentFile(req: Request, res: Response): Promise<any> {
  if (!req.file) {
    return sendError(res, 'No file was uploaded or file type is not supported.', 400);
  }

  const storage = getStorageService();
  let uploadSuccess = false;
  let storageKey = path.basename(req.file.filename);

  try {
    const fileBuffer = await fs.promises.readFile(req.file.path);
    const contentCheck = validateUploadedFileContent(
      fileBuffer,
      req.file.mimetype,
      req.file.originalname
    );
    if (!contentCheck.valid) {
      return sendError(res, contentCheck.reason || 'Invalid or mismatched file content.', 400);
    }

    if (storage.name === 's3') {
      const saved = await storage.saveFile(req.file.filename, fileBuffer, req.file.mimetype);
      storageKey = saved.key;
    } else {
      fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
      const privateDest = path.join(PRIVATE_STORAGE_DIR, storageKey);
      await fs.promises.copyFile(req.file.path, privateDest);
    }

    // Determine visibility by endpoint purpose (/documents/upload = confidential), never MIME type
    const fileUrl = `/api/v1/documents/${storageKey}/download`;

    const responseData = {
      fileUrl,
      fileName: req.file.originalname,
      fileSizeBytes: req.file.size,
      mimeType: req.file.mimetype,
      storageKey,
    };

    uploadSuccess = true;
    return sendSuccess(res, responseData, 'File uploaded successfully', 201);
  } catch (error: any) {
    return sendError(res, `Failed to upload document: ${error.message}`, 500);
  } finally {
    if (req.file?.path) {
      try {
        if (fs.existsSync(req.file.path)) {
          await fs.promises.unlink(req.file.path);
        }
      } catch {
        // Safe to ignore filesystem cleanup error
      }
    }
    void uploadSuccess;
  }
}

// Investor FDD Facility: Get confidential FDD disclosure packages strictly for authorized businesses only
export async function getInvestorFddPackages(req: Request, res: Response): Promise<any> {
  const { businessId, jurisdiction } = req.query;
  const scope = await resolveScopedDocumentBusinessIds(req, businessId as string | undefined);
  if (scope.deniedReason) {
    const status = scope.deniedReason.includes('not found') ? 404 : 403;
    return sendError(res, scope.deniedReason, status);
  }

  if (scope.filterBusinessIds && scope.filterBusinessIds.length === 0) {
    return sendSuccess(res, [], 'Investor FDD packages retrieved successfully');
  }

  const isPrivilegedOwnerOrAdmin =
    req.user!.role === 'admin' ||
    req.user!.role === 'super_admin' ||
    req.user!.role === 'business_owner' ||
    req.user!.role === 'brand_owner';

  const filter: any = {
    status: isPrivilegedOwnerOrAdmin ? { $in: ['approved', 'legal_review'] } : 'approved',
  };

  if (scope.filterBusinessIds) {
    filter.business = { $in: scope.filterBusinessIds };
  }
  if (jurisdiction) {
    filter.jurisdiction = jurisdiction;
  }

  const legalDocs = await LegalDocument.find(filter)
    .populate('business', 'businessName slug category headquarters logoUrl estimatedInvestmentMin estimatedInvestmentMax')
    .sort({ fddItemNumber: 1, createdAt: -1 });

  return sendSuccess(res, legalDocs, 'Investor FDD packages retrieved successfully');
}

// Secure Authorized Document Download
export async function downloadDocument(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;

  let doc: any = null;
  let docType = 'LegalDocument';

  if (mongoose.Types.ObjectId.isValid(id)) {
    doc = await LegalDocument.findById(id).populate('business');
    if (!doc) {
      doc = await SOPDocument.findById(id).populate('business');
      docType = 'SOPDocument';
    }
  }

  if (!doc) {
    doc = await LegalDocument.findOne({ storageKey: id }).populate('business');
    if (doc) {
      docType = 'LegalDocument';
    } else {
      doc = await SOPDocument.findOne({ storageKey: id }).populate('business');
      if (doc) {
        docType = 'SOPDocument';
      }
    }
  }

  if (!doc) {
    return sendError(res, 'Document not found', 404);
  }

  const auth = await authorizeBusinessDocumentAccess({
    user,
    businessId: doc.business?._id || doc.business,
    businessOwnerUserId: doc.business?.user,
    authorId: doc.author || doc.uploadedBy,
  });

  if (!auth.allowed) {
    return sendError(
      res,
      auth.reason || 'Access denied. You do not have permission to download this document.',
      403
    );
  }

  const fileName = doc.fileName || doc.title || `${docType}_${doc._id}.pdf`;
  const storageKey = doc.storageKey || (doc.fileUrl ? path.basename(doc.fileUrl) : null);

  if (!storageKey) {
    return sendError(res, 'Document file path is unavailable.', 404);
  }

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'DOCUMENT_DOWNLOADED',
    entityType: docType,
    entityId: doc._id.toString(),
  });

  const storage = getStorageService();
  if (req.query.format === 'presigned' || req.query.presigned === 'true') {
    if (!env.ALLOW_PRESIGNED_URLS) {
      return sendError(
        res,
        'Presigned download URLs are disabled by security policy. Use direct authenticated download streaming.',
        403
      );
    }
    const presignedUrl = await storage.getDownloadUrl(storageKey, 900);
    return res.json({
      success: true,
      data: {
        downloadUrl: presignedUrl,
        expiresInSeconds: 900,
        fileName,
      },
    });
  }

  if (storage.name === 's3') {
    try {
      const fileData = await storage.getFileStream(storageKey);
      res.setHeader('Content-Type', fileData.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);
      if (fileData.size > 0) {
        res.setHeader('Content-Length', fileData.size);
      }
      return fileData.stream.pipe(res);
    } catch {
      // Fall through to local storage check
    }
  }

  const safeBasename = path.basename(storageKey);
  const privatePath = path.resolve(PRIVATE_STORAGE_DIR, safeBasename);
  const legacyPublicPath = path.isAbsolute(storageKey)
    ? storageKey
    : path.resolve(process.cwd(), 'uploads', safeBasename);

  const filePath = fs.existsSync(privatePath) ? privatePath : legacyPublicPath;

  if (!fs.existsSync(filePath)) {
    return sendError(res, 'Requested file is not present on physical storage.', 404);
  }

  return res.download(filePath, fileName);
}
