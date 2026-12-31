import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { PDFDocument } from 'pdf-lib';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { DealDocument } from '../models/DealDocument';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { AuditLog } from '../models/AuditLog';
import { Notification } from '../models/Notification';
import { NotificationService } from '../services/notificationService';
import { DEFAULT_11_DILIGENCE_ITEMS } from '../controllers/dealRoomController';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { hashPassword } from '../utils/password';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { requestAgreementOtpForTest } from './helpers/agreementOtpTestHelper';

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase C.4B.6B.4 — Vault Document Review, Evidence Integrity & Due Diligence Consistency', () => {
  let dbReady = false;
  let validPdf = Buffer.alloc(0);
  let validPdfV2 = Buffer.alloc(0);

  let adminId: mongoose.Types.ObjectId;
  let superAdminId: mongoose.Types.ObjectId;
  let brokerId: mongoose.Types.ObjectId;
  let otherBrokerId: mongoose.Types.ObjectId;
  let ownerId: mongoose.Types.ObjectId;
  let investorId: mongoose.Types.ObjectId;
  let listingId: mongoose.Types.ObjectId;
  let dealId: mongoose.Types.ObjectId;
  let roomId = '';
  let otherRoomId = '';

  let adminToken = '';
  let superAdminToken = '';
  let brokerToken = '';
  let otherBrokerToken = '';
  let ownerToken = '';
  let investorToken = '';

  beforeAll(async () => {
    vi.spyOn(NotificationService, 'createDeduplicatedNotification').mockResolvedValue({ created: true } as any);

    const pdfDoc1 = await PDFDocument.create();
    pdfDoc1.addPage([400, 400]);
    validPdf = Buffer.from(await pdfDoc1.save());

    const pdfDoc2 = await PDFDocument.create();
    pdfDoc2.addPage([420, 420]);
    pdfDoc2.addPage([420, 420]);
    validPdfV2 = Buffer.from(await pdfDoc2.save());

    const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_c4b6b4_test';
    try {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
      await mongoose.connection.dropDatabase();
      dbReady = true;
    } catch {
      dbReady = false;
      return;
    }

    const passwordHash = await hashPassword('TestPass@1234');
    const [admin, superAdmin, broker, otherBroker, owner, investor] = await User.create([
      { fullName: 'C4B6B4 Admin', email: 'c4b6b4.admin@test.local', phone: '9700000001', passwordHash, role: 'admin', status: 'active', emailVerified: true },
      { fullName: 'C4B6B4 SuperAdmin', email: 'c4b6b4.sa@test.local', phone: '9700000002', passwordHash, role: 'super_admin', status: 'active', emailVerified: true },
      { fullName: 'C4B6B4 Broker', email: 'c4b6b4.broker@test.local', phone: '9700000003', passwordHash, role: 'broker', status: 'active', emailVerified: true },
      { fullName: 'C4B6B4 OtherBroker', email: 'c4b6b4.obroker@test.local', phone: '9700000004', passwordHash, role: 'broker', status: 'active', emailVerified: true },
      { fullName: 'C4B6B4 Owner', email: 'c4b6b4.owner@test.local', phone: '9700000005', passwordHash, role: 'business_owner', status: 'active', emailVerified: true },
      { fullName: 'C4B6B4 Investor', email: 'c4b6b4.inv@test.local', phone: '9700000006', passwordHash, role: 'investor', status: 'active', emailVerified: true },
    ]);

    adminId = admin._id;
    superAdminId = superAdmin._id;
    brokerId = broker._id;
    otherBrokerId = otherBroker._id;
    ownerId = owner._id;
    investorId = investor._id;

    const login = async (email: string) => {
      const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'TestPass@1234' });
      expect(res.status).toBe(200);
      return res.body.data.token as string;
    };
    adminToken = await login('c4b6b4.admin@test.local');
    superAdminToken = await login('c4b6b4.sa@test.local');
    brokerToken = await login('c4b6b4.broker@test.local');
    otherBrokerToken = await login('c4b6b4.obroker@test.local');
    ownerToken = await login('c4b6b4.owner@test.local');
    investorToken = await login('c4b6b4.inv@test.local');

    const biz = await BusinessProfile.create({
      user: ownerId,
      businessName: 'VaultProof Coffee Holdings Pvt Ltd',
      brandName: 'VaultProof Brand',
      slug: `vaultproof-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: owner.phone,
      establishedYear: 2021,
      headquarters: { city: 'Bengaluru', state: 'Karnataka', country: 'India' },
      description: 'Vault proof test brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 2500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: biz._id,
      ownerUser: ownerId,
      brandName: 'VaultProof Brand',
      slug: `vaultproof-listing-${Date.now()}`,
      opportunityTitle: 'VaultProof Flagship',
      tagline: 'Specialty Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'Vault proof listing.',
      brandStory: 'Specialty coffee brand.',
      totalInvestmentMin: 1500000,
      totalInvestmentMax: 2500000,
      initialFranchiseFee: 500000,
      royaltyPercentage: 6,
      commercialSpaceMinSqFt: 350,
      commercialSpaceMaxSqFt: 900,
      idealFranchiseeProfile: 'Experienced operator',
      expansionLocations: ['Bengaluru'],
      targetLocations: ['Bengaluru'],
      status: 'PUBLISHED',
      isPublished: true,
      isVerified: true,
    });
    listingId = listing._id;

    const deal = await BrokerageDeal.create({
      dealCode: `FB-6B4-${Date.now()}`,
      dealTitle: 'VaultProof Bengaluru Flagship',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });
    dealId = deal._id;

    const room = await DealRoom.create({
      deal: deal._id,
      brokerageDeal: deal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'VaultProof Room',
      targetTerritory: 'Bengaluru',
      stage: 'due_diligence',
      ndaAccepted: true,
      ndaAcceptedAt: new Date(),
      ndaAcceptedBy: investorId,
      ndaAcceptedVersion: '1.0',
      ndaAcceptanceRecords: [
        { user: investorId, role: 'investor', ndaVersion: '1.0', acceptedAt: new Date() },
        { user: ownerId, role: 'business_owner', ndaVersion: '1.0', acceptedAt: new Date() },
      ],
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
        { user: brokerId, role: 'broker', joinedAt: new Date() },
      ],
      signatureRequest: {
        status: 'out_for_signature',
        agreementVersion: 1,
        participants: [
          { role: 'investor', userId: investorId, name: 'C4B6B4 Investor', email: 'c4b6b4.inv@test.local', status: 'pending' },
          { role: 'franchisor', userId: ownerId, name: 'C4B6B4 Owner', email: 'c4b6b4.owner@test.local', status: 'pending' },
        ],
      },
    });
    roomId = room._id.toString();

    const otherDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-OTHER-${Date.now()}`,
      dealTitle: 'Other Isolated Room Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });

    const otherRoom = await DealRoom.create({
      deal: otherDeal._id,
      brokerageDeal: otherDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Other Isolated Room',
      targetTerritory: 'Pune',
      stage: 'due_diligence',
      participants: [{ user: investorId, role: 'investor', joinedAt: new Date() }],
    });
    otherRoomId = otherRoom._id.toString();

    await DueDiligenceChecklist.create({
      deal: deal._id,
      dealRoom: room._id,
      brokerageDeal: deal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 0,
      items: [
        {
          itemId: 'dd-trademark',
          category: 'Legal',
          title: 'Trademark & IP Rights',
          description: 'Registered trademark certificate',
          status: 'PENDING',
          isMandatory: true,
        },
        {
          itemId: 'fdd_check',
          category: 'Legal',
          title: 'FDD Disclosure',
          description: 'Franchise disclosure document',
          status: 'PENDING',
          isMandatory: true,
        },
        {
          itemId: 'pnl_check',
          category: 'Financial',
          title: 'Unit Economics & P&L',
          description: 'Audited unit financials',
          status: 'PENDING',
          isMandatory: true,
        },
      ],
    });
  });

  afterAll(async () => {
    if (dbReady) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
    vi.restoreAllMocks();
  });

  async function uploadVaultDoc(
    token: string,
    title: string,
    category: string,
    isInternalOnly = false,
    targetRoomId = roomId,
    relatedDiligenceItem?: string
  ) {
    const req = request(app)
      .post(`/api/v1/deal-rooms/${targetRoomId}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .field('title', title)
      .field('category', category)
      .attach('file', validPdf, { filename: `${title.toLowerCase().replace(/\s+/g, '-')}.pdf`, contentType: 'application/pdf' });
    if (isInternalOnly) {
      req.field('isInternalOnly', 'true');
    }
    if (relatedDiligenceItem) {
      req.field('relatedDiligenceItem', relatedDiligenceItem);
    }
    return req;
  }

  async function previewDoc(token: string, docId: string, targetRoomId = roomId) {
    return request(app)
      .get(`/api/v1/deal-rooms/${targetRoomId}/documents/${docId}/download?mode=preview`)
      .set('Authorization', `Bearer ${token}`);
  }

  it('1. Enforces role authorization, broker self-approval block, and agreement admin-only isolation', async () => {
    if (!dbReady) return;

    // Owner uploads Trademark Evidence (ordinary doc)
    const upOwner = await uploadVaultDoc(ownerToken, 'Trademark Certificate', 'IDENTITY_BUSINESS', false, roomId, 'dd-trademark');
    expect(upOwner.status).toBe(201);
    const tmDoc = upOwner.body.data;

    // Broker uploads Financial P&L (to test broker self-approval block)
    const upBroker = await uploadVaultDoc(brokerToken, 'Broker P&L Sheet', 'FINANCIAL', false, roomId, 'pnl_check');
    expect(upBroker.status).toBe(201);
    const brokerDoc = upBroker.body.data;

    // Broker uploads Agreement Draft (AGREEMENT_DRAFT must remain admin/super_admin only)
    const upAgr = await uploadVaultDoc(brokerToken, 'Franchise Agreement Draft', 'AGREEMENT_DRAFT');
    expect(upAgr.status).toBe(201);
    const agrDoc = upAgr.body.data;

    // Investor, Franchisor, Unassigned Broker cannot review any document
    for (const [label, tok] of [
      ['investor', investorToken],
      ['owner', ownerToken],
      ['otherBroker', otherBrokerToken],
    ] as const) {
      const r = await request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/documents/${tmDoc._id}/status`)
        .set('Authorization', `Bearer ${tok}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: tmDoc.currentVersion,
          expectedDocumentHash: tmDoc.contentHash,
          adminReviewedConfirmed: true,
        });
      expect(r.status, `${label} must be 403`).toBe(403);
    }

    // Assigned broker cannot approve AGREEMENT_DRAFT
    await previewDoc(brokerToken, agrDoc._id);
    const brokerAgrAttempt = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${agrDoc._id}/status`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agrDoc.currentVersion,
        expectedDocumentHash: agrDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(brokerAgrAttempt.status).toBe(403);
    expect(brokerAgrAttempt.body.code).toBe('AGREEMENT_APPROVAL_RESTRICTED');

    // Assigned broker CANNOT self-approve document they uploaded
    await previewDoc(brokerToken, brokerDoc._id);
    const selfApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${brokerDoc._id}/status`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: brokerDoc.currentVersion,
        expectedDocumentHash: brokerDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.code).toBe('SELF_APPROVAL_FORBIDDEN');

    // Assigned broker CAN mark UNDER_REVIEW and approve non-self ordinary doc after preview
    const markUnderReview = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${tmDoc._id}/status`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({ status: 'UNDER_REVIEW' });
    expect(markUnderReview.status).toBe(200);
    expect(markUnderReview.body.data.status).toBe('UNDER_REVIEW');

    // Approving without previewing fails with 422 ADMIN_REVIEW_REQUIRED
    const noPreview = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${tmDoc._id}/status`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: tmDoc.currentVersion,
        expectedDocumentHash: tmDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(noPreview.status).toBe(422);
    expect(noPreview.body.code).toBe('ADMIN_REVIEW_REQUIRED');

    // Preview by broker -> approve succeeds
    await previewDoc(brokerToken, tmDoc._id);
    const brokerApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${tmDoc._id}/status`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: tmDoc.currentVersion,
        expectedDocumentHash: tmDoc.contentHash,
        adminReviewedConfirmed: true,
        reviewerNotes: 'Internal staff check: verified IP registry',
      });
    expect(brokerApprove.status).toBe(200);
    expect(brokerApprove.body.data.status).toBe('APPROVED');
    expect(brokerApprove.body.data.approvedVersion).toBe(1);
    expect(brokerApprove.body.data.approvedContentHash).toBe(tmDoc.contentHash);

    // Super Admin can approve broker's uploaded Financial P&L after preview
    await previewDoc(superAdminToken, brokerDoc._id);
    const saApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${brokerDoc._id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: brokerDoc.currentVersion,
        expectedDocumentHash: brokerDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(saApprove.status).toBe(200);
    expect(saApprove.body.data.status).toBe('APPROVED');

    // Admin can approve Agreement Draft after preview
    await previewDoc(adminToken, agrDoc._id);
    const adminAgrApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${agrDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agrDoc.currentVersion,
        expectedDocumentHash: agrDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(adminAgrApprove.status).toBe(200);

    // Privacy: reviewerNotes stripped for franchisor/investor even inside approvalHistory
    const listOwner = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listOwner.status).toBe(200);
    const ownerTm = listOwner.body.data.find((d: any) => d._id === tmDoc._id);
    expect(ownerTm.reviewerNotes).toBeUndefined();
    expect(ownerTm.approvalHistory?.[0]?.reviewerNotes).toBeUndefined();
  });

  it('2. Validates version/hash/rejection reason and keeps document vs diligence approval strictly independent', async () => {
    if (!dbReady) return;

    const up = await uploadVaultDoc(ownerToken, 'FDD Legal Packet', 'FRANCHISE_DISCLOSURE', false, roomId, 'fdd_check');
    expect(up.status).toBe(201);
    const fddDoc = up.body.data;

    // Stale version rejected (409)
    await previewDoc(adminToken, fddDoc._id);
    const stale = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 99,
        expectedDocumentHash: fddDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_DOCUMENT_VERSION');

    // Hash mismatch rejected (409)
    const hashMismatch = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: fddDoc.currentVersion,
        expectedDocumentHash: '0'.repeat(64),
        adminReviewedConfirmed: true,
      });
    expect(hashMismatch.status).toBe(409);
    expect(hashMismatch.body.code).toBe('DOCUMENT_HASH_MISMATCH');

    // Rejection requires >= 5 char reason
    const shortReject = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'REJECTED',
        expectedDocumentVersion: fddDoc.currentVersion,
        expectedDocumentHash: fddDoc.contentHash,
        rejectionReason: 'bad',
      });
    expect(shortReject.status).toBe(400);
    expect(shortReject.body.code).toBe('REJECTION_REASON_REQUIRED');

    // Valid rejection stores rejectionReason and exposes it to participant
    const validReject = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'REJECTED',
        expectedDocumentVersion: fddDoc.currentVersion,
        expectedDocumentHash: fddDoc.contentHash,
        rejectionReason: 'Missing signature page on FDD exhibit B.',
        reviewerNotes: 'Staff only note about exhibit B',
      });
    expect(validReject.status).toBe(200);
    expect(validReject.body.data.rejectionReason).toBe('Missing signature page on FDD exhibit B.');

    // Approving document later does NOT auto-approve linked checklist item
    const attachWhileRejected = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/fdd_check`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'UNDER_REVIEW', evidenceDocumentIds: [fddDoc._id] });
    expect(attachWhileRejected.status).toBe(200);

    // Approving fdd_check while fddDoc is REJECTED must fail (422)
    const approveWithRejectedDoc = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/fdd_check`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [fddDoc._id] });
    expect(approveWithRejectedDoc.status).toBe(422);

    // Now approve fddDoc -> checklist item fdd_check must STILL be UNDER_REVIEW (independence!)
    const approveFddDoc = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: fddDoc.currentVersion,
        expectedDocumentHash: fddDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(approveFddDoc.status).toBe(200);

    const ddAfterDocApprove = await DueDiligenceChecklist.findOne({ dealRoom: roomId }).lean();
    const fddItemAfterDocApprove = ddAfterDocApprove!.items.find((i) => i.itemId === 'fdd_check');
    expect(fddItemAfterDocApprove!.status).toBe('UNDER_REVIEW');

    // Also test reverse independence: approving checklist item does NOT auto-approve another SUBMITTED doc if attached? Wait: unapproved doc cannot be attached to APPROVED item!
    // Verify legacy documentRef-only bypass is rejected
    const docRefBypass = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/fdd_check`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', documentRef: 'manual-ref.pdf', evidenceDocumentIds: [] });
    expect(docRefBypass.status).toBe(422);
    expect(docRefBypass.body.code).toBe('MISSING_SUPPORTING_EVIDENCE');
  });

  it('3. Blocks internal, cross-room, category-mismatched, and mixed evidence, and enforces re-review on change/deletion', async () => {
    if (!dbReady) return;

    // Upload internal doc, cross-room doc, submitted doc
    const upInternal = await uploadVaultDoc(brokerToken, 'Internal Broker Note', 'DUE_DILIGENCE_EVIDENCE', true, roomId, 'dd-trademark');
    expect(upInternal.status).toBe(201);
    const internalDoc = upInternal.body.data;
    await previewDoc(adminToken, internalDoc._id);
    await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${internalDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: internalDoc.currentVersion,
        expectedDocumentHash: internalDoc.contentHash,
        adminReviewedConfirmed: true,
      });

    const upCrossRoom = await uploadVaultDoc(investorToken, 'Cross Room Doc', 'FRANCHISE_DISCLOSURE', false, otherRoomId);
    expect(upCrossRoom.status).toBe(201);
    const crossDoc = upCrossRoom.body.data;

    const upSubmitted = await uploadVaultDoc(ownerToken, 'Unapproved Evidence', 'FRANCHISE_DISCLOSURE', false, roomId, 'dd-trademark');
    expect(upSubmitted.status).toBe(201);
    const submittedDoc = upSubmitted.body.data;

    const docsRes = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${adminToken}`);
    const tmDoc = docsRes.body.data.find((d: any) => d.title === 'Trademark Certificate');
    const pnlDoc = docsRes.body.data.find((d: any) => d.title === 'Broker P&L Sheet');
    const fddDoc = docsRes.body.data.find((d: any) => d.title === 'FDD Legal Packet');

    // Internal doc rejected
    const internalAttempt = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [internalDoc._id] });
    expect(internalAttempt.status).toBe(422);

    // Cross-room doc rejected (400 by room membership pre-check or 422 by evidence validator)
    const crossAttempt = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [crossDoc._id] });
    expect([400, 422]).toContain(crossAttempt.status);

    // Unrelated category (FINANCIAL doc for Legal dd-trademark) rejected
    const catMismatch = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [pnlDoc._id] });
    expect(catMismatch.status).toBe(422);
    expect(catMismatch.body.code).toBe('UNRELATED_EVIDENCE_CATEGORY');

    // Mixed valid + unapproved evidence rejected
    const mixedAttempt = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [tmDoc._id, submittedDoc._id] });
    expect(mixedAttempt.status).toBe(422);

    // Explicitly authorize fddDoc for dd-trademark in addition to its primary pillar fdd_check
    const shareFddV1 = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        additionalPillars: ['dd-trademark'],
        justification: 'FDD disclosure exhibit also covers trademark ownership records',
      });
    expect(shareFddV1.status).toBe(200);

    // Approve all 3 mandatory pillars with valid APPROVED evidence (attach fddDoc to BOTH dd-trademark & fdd_check to test multi-item reopening!)
    for (const [itemId, evIds] of [
      ['dd-trademark', [tmDoc._id, fddDoc._id]],
      ['fdd_check', [fddDoc._id]],
      ['pnl_check', [pnlDoc._id]],
    ] as const) {
      const res = await request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/${itemId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'APPROVED', evidenceDocumentIds: evIds });
      expect(res.status).toBe(200);
    }

    // Upload new version of fddDoc -> resets fddDoc to UNDER_REVIEW AND reopens BOTH dd-trademark and fdd_check to NEEDS_CLARIFICATION!
    const v2Res = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('changeNote', 'Updated FDD exhibit')
      .attach('file', validPdfV2, { filename: 'fdd-v2.pdf', contentType: 'application/pdf' });
    expect(v2Res.status).toBe(200);
    expect(v2Res.body.data.status).toBe('UNDER_REVIEW');

    const ddAfterV2 = await DueDiligenceChecklist.findOne({ dealRoom: roomId }).lean();
    expect(ddAfterV2!.items.find((i) => i.itemId === 'dd-trademark')!.status).toBe('NEEDS_CLARIFICATION');
    expect(ddAfterV2!.items.find((i) => i.itemId === 'fdd_check')!.status).toBe('NEEDS_CLARIFICATION');
    expect(ddAfterV2!.items.find((i) => i.itemId === 'pnl_check')!.status).toBe('APPROVED');

    // Signing blocked while mandatory diligence is incomplete
    const agrDoc = docsRes.body.data.find((d: any) => d.category === 'AGREEMENT_DRAFT');
    const ndaRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    expect(ndaRes.status).toBe(200);
    await previewDoc(investorToken, agrDoc._id);
    const signBlocked = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agrDoc._id,
        agreementDocumentVersion: agrDoc.currentVersion,
        agreementDocumentHash: agrDoc.contentHash,
        otpCode: '123456',
      });
    expect(signBlocked.status).toBe(422);
    expect(String(signBlocked.body.message || '')).toMatch(/diligence|incomplete/i);

    // Re-approve fddDoc v2 and re-approve both reopened checklist items
    await previewDoc(adminToken, fddDoc._id);
    const fddV2Approve = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 2,
        expectedDocumentHash: sha256(validPdfV2),
        adminReviewedConfirmed: true,
      });
    expect(fddV2Approve.status).toBe(200);

    const shareFddV2 = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${fddDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        additionalPillars: ['dd-trademark'],
        justification: 'Re-authorize v2 FDD exhibit for trademark pillar after version update',
      });
    expect(shareFddV2.status).toBe(200);

    for (const itemId of ['dd-trademark', 'fdd_check']) {
      const r = await request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/${itemId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'APPROVED' });
      expect(r.status).toBe(200);
    }

    // Deleting pnlDoc detaches it and reopens pnl_check to NEEDS_CLARIFICATION
    const delPnl = await request(app)
      .delete(`/api/v1/deal-rooms/${roomId}/documents/${pnlDoc._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delPnl.status).toBe(200);

    const ddAfterDel = await DueDiligenceChecklist.findOne({ dealRoom: roomId }).lean();
    const pnlItem = ddAfterDel!.items.find((i) => i.itemId === 'pnl_check')!;
    expect(pnlItem.status).toBe('NEEDS_CLARIFICATION');
    expect(pnlItem.evidenceDocuments).toHaveLength(0);
    expect(pnlItem.evidenceInvalidationReason).toContain('deleted');
  });

  it('4. Handles concurrent document status updates cleanly and preserves historical completed rooms', async () => {
    if (!dbReady) return;

    const up = await uploadVaultDoc(ownerToken, 'Concurrent Test Doc', 'OTHER_SUPPORTING');
    expect(up.status).toBe(201);
    const concDoc = up.body.data;
    await previewDoc(adminToken, concDoc._id);
    await previewDoc(superAdminToken, concDoc._id);

    // Concurrent approvals by admin and super_admin for same doc version
    const [resA, resB] = await Promise.all([
      request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/documents/${concDoc._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: concDoc.currentVersion,
          expectedDocumentHash: concDoc.contentHash,
          adminReviewedConfirmed: true,
        }),
      request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/documents/${concDoc._id}/status`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: concDoc.currentVersion,
          expectedDocumentHash: concDoc.contentHash,
          adminReviewedConfirmed: true,
        }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Historical completed room remains intact
    const histDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-HIST-${Date.now()}`,
      dealTitle: 'Historical Completed Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'CLOSED_WON',
      dealValue: 2000000,
    });
    const histRoom = await DealRoom.create({
      deal: histDeal._id,
      brokerageDeal: histDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Historical Completed Room',
      targetTerritory: 'Delhi',
      stage: 'deal_finalized',
      signatureRequest: {
        status: 'completed',
        agreementVersion: 1,
        participants: [
          { role: 'investor', userId: investorId, name: 'C4B6B4 Investor', email: 'c4b6b4.inv@test.local', status: 'signed', signedAt: new Date() },
          { role: 'franchisor', userId: ownerId, name: 'C4B6B4 Owner', email: 'c4b6b4.owner@test.local', status: 'signed', signedAt: new Date() },
        ],
      },
    });
    const fetchHist = await request(app)
      .get(`/api/v1/deal-rooms/${histRoom._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(fetchHist.status).toBe(200);
    expect(fetchHist.body.data.stage).toBe('deal_finalized');
  });

  it('5. Enforces fail-closed concurrency (approve+reject, approve+replace, stale checklist after partial failure, storage corruption)', async () => {
    if (!dbReady) return;

    // 5a. Concurrent approval and rejection
    const up1 = await uploadVaultDoc(ownerToken, 'Race Approve Reject Doc', 'FRANCHISE_DISCLOSURE');
    expect(up1.status).toBe(201);
    const d1 = up1.body.data;
    await previewDoc(adminToken, d1._id);
    await previewDoc(superAdminToken, d1._id);

    const [appRes, rejRes] = await Promise.all([
      request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/documents/${d1._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: d1.currentVersion,
          expectedDocumentHash: d1.contentHash,
          adminReviewedConfirmed: true,
        }),
      request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/documents/${d1._id}/status`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          status: 'REJECTED',
          expectedDocumentVersion: d1.currentVersion,
          expectedDocumentHash: d1.contentHash,
          rejectionReason: 'Concurrent rejection test reason',
        }),
    ]);
    expect([appRes.status, rejRes.status].sort()).toEqual([200, 409]);

    // 5b. Concurrent approval and version replacement
    const up2 = await uploadVaultDoc(ownerToken, 'Race Approve Replace Doc', 'FRANCHISE_DISCLOSURE');
    expect(up2.status).toBe(201);
    const d2 = up2.body.data;
    await previewDoc(adminToken, d2._id);

    const [approveRace, replaceRace] = await Promise.all([
      request(app)
        .patch(`/api/v1/deal-rooms/${roomId}/documents/${d2._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: d2.currentVersion,
          expectedDocumentHash: d2.contentHash,
          adminReviewedConfirmed: true,
        }),
      request(app)
        .post(`/api/v1/deal-rooms/${roomId}/documents/${d2._id}/versions`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .field('changeNote', 'Concurrent v2 upload')
        .attach('file', validPdfV2, { filename: 'race-v2.pdf', contentType: 'application/pdf' }),
    ]);
    expect([200, 409]).toContain(approveRace.status);
    expect([200, 409]).toContain(replaceRace.status);
    expect([approveRace.status, replaceRace.status]).toContain(200);
    const d2Final = await DealDocument.findById(d2._id).lean();
    expect(d2Final?.currentVersion === 2 && d2Final?.status === 'APPROVED').toBe(false);

    // 5c. Stale APPROVED checklist item after evidence becomes unapproved (partial failure) still blocks POST /sign fail-closed
    const staleDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-STALE-${Date.now()}`,
      dealTitle: 'Stale Checklist Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });
    const staleRoom = await DealRoom.create({
      deal: staleDeal._id,
      brokerageDeal: staleDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Fail-Closed Stale Checklist Room',
      targetTerritory: 'Hyderabad',
      stage: 'out_for_signature',
      ndaAccepted: true,
      ndaAcceptedAt: new Date(),
      ndaAcceptedBy: investorId,
      ndaAcceptedVersion: '1.0',
      ndaAcceptanceRecords: [
        { user: investorId, role: 'investor', ndaVersion: '1.0', acceptedAt: new Date() },
      ],
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const staleRoomId = staleRoom._id.toString();

    const upEv = await uploadVaultDoc(ownerToken, 'Shared Evidence', 'FRANCHISE_DISCLOSURE', false, staleRoomId);
    expect(upEv.status).toBe(201);
    const evDoc = upEv.body.data;
    await previewDoc(adminToken, evDoc._id, staleRoomId);
    await request(app)
      .patch(`/api/v1/deal-rooms/${staleRoomId}/documents/${evDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: evDoc.currentVersion,
        expectedDocumentHash: evDoc.contentHash,
        adminReviewedConfirmed: true,
      });

    const upAgr = await uploadVaultDoc(brokerToken, 'Agreement v1', 'AGREEMENT_DRAFT', false, staleRoomId);
    expect(upAgr.status).toBe(201);
    const agr = upAgr.body.data;
    await previewDoc(adminToken, agr._id, staleRoomId);
    await request(app)
      .patch(`/api/v1/deal-rooms/${staleRoomId}/documents/${agr._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agr.currentVersion,
        expectedDocumentHash: agr.contentHash,
        adminReviewedConfirmed: true,
      });

    // Attach shared approved evidence to 2 mandatory items
    await DueDiligenceChecklist.create({
      dealRoom: staleRoom._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 100,
      overallStatus: 'APPROVED',
      items: [
        {
          itemId: 'dd-brand-legal',
          category: 'Legal',
          title: 'Brand Legal Documents',
          description: 'Legal check',
          status: 'APPROVED',
          evidenceDocuments: [evDoc._id],
          verifiedBy: adminId,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            { documentId: evDoc._id, documentVersion: 1, contentHash: evDoc.contentHash },
          ],
          isMandatory: true,
        },
        {
          itemId: 'dd-trademark',
          category: 'Legal',
          title: 'Trademark & IP Rights',
          description: 'Trademark check',
          status: 'APPROVED',
          evidenceDocuments: [evDoc._id],
          verifiedBy: adminId,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            { documentId: evDoc._id, documentVersion: 1, contentHash: evDoc.contentHash },
          ],
          isMandatory: true,
        },
      ],
    });

    // Simulate underlying evidence document becoming REJECTED while checklist still says APPROVED (e.g. partial failure)
    await DealDocument.updateOne({ _id: evDoc._id }, { $set: { status: 'REJECTED' } });

    await request(app)
      .post(`/api/v1/deal-rooms/${staleRoomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    await previewDoc(investorToken, agr._id, staleRoomId);

    const blockedSign = await request(app)
      .post(`/api/v1/deal-rooms/${staleRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agr._id,
        agreementDocumentVersion: agr.currentVersion,
        agreementDocumentHash: agr.contentHash,
        otpCode: '123456',
      });
    expect(blockedSign.status).toBe(422);
    expect(blockedSign.body.code).toBe('DILIGENCE_INCOMPLETE');
  });

  it('6. Covers SUPERSEDED/unlink/reassignment invalidation and existing staging compatibility simulation', async () => {
    if (!dbReady) return;

    // Simulate exact staging scenario: 2 APPROVED diligence items backed by SUBMITTED evidence + APPROVED Agreement Draft V1 with review logs
    const stagingDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-STAGING-${Date.now()}`,
      dealTitle: 'Staging Compatibility Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });
    const stagingRoom = await DealRoom.create({
      deal: stagingDeal._id,
      brokerageDeal: stagingDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Staging Compatibility Room',
      targetTerritory: 'Pune',
      stage: 'out_for_signature',
      ndaAccepted: true,
      ndaAcceptedAt: new Date(),
      ndaAcceptedBy: investorId,
      ndaAcceptedVersion: '1.0',
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const stRoomId = stagingRoom._id.toString();

    const subBrand = await uploadVaultDoc(ownerToken, 'Brand Legal Evidence', 'BRAND_PROFILE', false, stRoomId, 'dd-brand-legal');
    const subTm = await uploadVaultDoc(ownerToken, 'Trademark Evidence', 'IDENTITY_BUSINESS', false, stRoomId, 'dd-trademark');
    expect(subBrand.status).toBe(201);
    expect(subTm.status).toBe(201);

    const stAgr = await uploadVaultDoc(brokerToken, 'Staging Agreement Draft V1', 'AGREEMENT_DRAFT', false, stRoomId);
    expect(stAgr.status).toBe(201);
    const agrDoc = stAgr.body.data;
    await previewDoc(adminToken, agrDoc._id, stRoomId);
    const agrApp = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${agrDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agrDoc.currentVersion,
        expectedDocumentHash: agrDoc.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(agrApp.status).toBe(200);

    await DueDiligenceChecklist.create({
      dealRoom: stagingRoom._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 100,
      overallStatus: 'APPROVED',
      items: [
        {
          itemId: 'dd-brand-legal',
          category: 'Legal',
          title: 'Brand Legal Documents',
          description: 'Brand legal check',
          status: 'APPROVED',
          evidenceDocuments: [subBrand.body.data._id],
          isMandatory: true,
        },
        {
          itemId: 'dd-trademark',
          category: 'Legal',
          title: 'Trademark & IP Rights',
          description: 'Trademark check',
          status: 'APPROVED',
          evidenceDocuments: [subTm.body.data._id],
          isMandatory: true,
        },
      ],
    });

    await request(app)
      .post(`/api/v1/deal-rooms/${stRoomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    await previewDoc(investorToken, agrDoc._id, stRoomId);

    // Existing documents remain readable & Agreement Draft stays APPROVED, but POST /sign is blocked because evidence is SUBMITTED
    const listBefore = await request(app)
      .get(`/api/v1/deal-rooms/${stRoomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(listBefore.status).toBe(200);
    expect(listBefore.body.data.find((d: any) => d._id === agrDoc._id).status).toBe('APPROVED');

    const signBeforeRemediation = await request(app)
      .post(`/api/v1/deal-rooms/${stRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agrDoc._id,
        agreementDocumentVersion: agrDoc.currentVersion,
        agreementDocumentHash: agrDoc.contentHash,
        otpCode: '123456',
      });
    expect(signBeforeRemediation.status).toBe(422);
    expect(signBeforeRemediation.body.code).toBe('DILIGENCE_INCOMPLETE');

    // Remediate via normal Admin review + approval of both evidence documents AND explicit checklist re-approval
    for (const d of [subBrand.body.data, subTm.body.data]) {
      await previewDoc(adminToken, d._id, stRoomId);
      const r = await request(app)
        .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${d._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: d.currentVersion,
          expectedDocumentHash: d.contentHash,
          adminReviewedConfirmed: true,
        });
      expect(r.status).toBe(200);
    }
    for (const itemId of ['dd-brand-legal', 'dd-trademark']) {
      const ddApp = await request(app)
        .patch(`/api/v1/deal-rooms/${stRoomId}/due-diligence/${itemId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'APPROVED' });
      expect(ddApp.status).toBe(200);
    }

    // Unlinking evidence on an APPROVED item must fail
    const unlinkFail = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidenceDocumentIds: [] });
    expect(unlinkFail.status).toBe(422);
    expect(unlinkFail.body.code).toBe('MISSING_SUPPORTING_EVIDENCE');

    // Transitioning approved evidence to SUPERSEDED reopens dependent item and recomputes completionPercentage
    const supRes = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${subTm.body.data._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUPERSEDED' });
    expect(supRes.status).toBe(200);

    const ddAfterSup = await DueDiligenceChecklist.findOne({ dealRoom: stRoomId }).lean();
    expect(ddAfterSup!.items.find((i) => i.itemId === 'dd-trademark')!.status).toBe('NEEDS_CLARIFICATION');
    expect(ddAfterSup!.completionPercentage).toBe(50);

    // Re-approving document does NOT automatically restore checklist item to APPROVED
    await previewDoc(adminToken, subTm.body.data._id, stRoomId);
    const reApproveDoc = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${subTm.body.data._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: subTm.body.data.currentVersion,
        expectedDocumentHash: subTm.body.data.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(reApproveDoc.status).toBe(200);

    const ddAfterReApprove = await DueDiligenceChecklist.findOne({ dealRoom: stRoomId }).lean();
    expect(ddAfterReApprove!.items.find((i) => i.itemId === 'dd-trademark')!.status).toBe('NEEDS_CLARIFICATION');

    // Re-approve checklist item -> POST /sign now succeeds!
    const reApproveItem = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(reApproveItem.status).toBe(200);

    const remOtp = await requestAgreementOtpForTest(app, stRoomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: agrDoc._id,
      agreementDocumentVersion: agrDoc.currentVersion,
      agreementDocumentHash: agrDoc.contentHash,
    });
    expect(remOtp.status).toBe(200);

    const signAfterRemediation = await request(app)
      .post(`/api/v1/deal-rooms/${stRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agrDoc._id,
        agreementDocumentVersion: agrDoc.currentVersion,
        agreementDocumentHash: agrDoc.contentHash,
        otpCode: remOtp.otpCode,
      });
    expect(signAfterRemediation.status).toBe(200);
  });

  it('7. Deterministic race between POST /sign and evidence invalidation, audit/dedup/partial-notif recovery, and unhashed legacy doc remediation', async () => {
    if (!dbReady) return;

    // 7a. Historical ordinary document without contentHash can be approved/rejected via UI contract (no expectedDocumentHash)
    const legacyKey = `legacy-no-hash-${Date.now()}.pdf`;
    const legacyPath = path.join(PRIVATE_STORAGE_DIR, legacyKey);
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    fs.writeFileSync(legacyPath, validPdf);

    const legacyDoc = await DealDocument.create({
      dealRoom: roomId,
      deal: dealId,
      title: 'Legacy Unhashed Doc',
      fileName: 'legacy.pdf',
      storageKey: legacyKey,
      filePath: legacyPath,
      category: 'BRAND_PROFILE',
      uploadedBy: ownerId,
      fileSize: validPdf.length,
      mimeType: 'application/pdf',
      status: 'SUBMITTED',
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: 'legacy.pdf',
          storageKey: legacyKey,
          fileSize: validPdf.length,
          mimeType: 'application/pdf',
          uploadedBy: ownerId,
        },
      ],
    });
    await previewDoc(adminToken, legacyDoc._id.toString());

    // Tamper storage bytes without incrementing documentVersion -> must reject and require fresh review
    fs.writeFileSync(legacyPath, validPdfV2);
    const tamperedApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${legacyDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        adminReviewedConfirmed: true,
      });
    expect(tamperedApprove.status).toBe(409);
    expect(tamperedApprove.body.code).toBe('DOCUMENT_HASH_MISMATCH');

    // Fresh review of new bytes -> approval succeeds and binds the reviewed hash
    await previewDoc(adminToken, legacyDoc._id.toString());
    const legacyApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${legacyDoc._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        adminReviewedConfirmed: true,
      });
    expect(legacyApprove.status).toBe(200);
    expect(legacyApprove.body.data.contentHash).toBe(sha256(validPdfV2));
    expect(legacyApprove.body.data.approvedContentHash).toBe(sha256(validPdfV2));

    // 7b. Deterministic barrier: evidence invalidation occurs AFTER initial diligence pass in POST /sign, BEFORE DealRoom.findOneAndUpdate persists confirmation
    const raceDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-RACE-${Date.now()}`,
      dealTitle: 'Race Barrier Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });
    const raceRoom = await DealRoom.create({
      deal: raceDeal._id,
      brokerageDeal: raceDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Deterministic Race Room',
      targetTerritory: 'Chennai',
      stage: 'out_for_signature',
      ndaAccepted: true,
      ndaAcceptedAt: new Date(),
      ndaAcceptedBy: investorId,
      ndaAcceptedVersion: '1.0',
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const raceRoomId = raceRoom._id.toString();

    const upEv = await uploadVaultDoc(ownerToken, 'Race Barrier Evidence', 'FRANCHISE_DISCLOSURE', false, raceRoomId, 'dd-brand-legal');
    const ev = upEv.body.data;
    await previewDoc(adminToken, ev._id, raceRoomId);
    await request(app)
      .patch(`/api/v1/deal-rooms/${raceRoomId}/documents/${ev._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: ev.currentVersion,
        expectedDocumentHash: ev.contentHash,
        adminReviewedConfirmed: true,
      });

    const upAgr = await uploadVaultDoc(brokerToken, 'Race Barrier Agreement', 'AGREEMENT_DRAFT', false, raceRoomId);
    const agr = upAgr.body.data;
    await previewDoc(adminToken, agr._id, raceRoomId);
    await request(app)
      .patch(`/api/v1/deal-rooms/${raceRoomId}/documents/${agr._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agr.currentVersion,
        expectedDocumentHash: agr.contentHash,
        adminReviewedConfirmed: true,
      });

    await DueDiligenceChecklist.create({
      dealRoom: raceRoom._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 100,
      overallStatus: 'APPROVED',
      items: [
        {
          itemId: 'dd-brand-legal',
          category: 'Legal',
          title: 'Brand Legal',
          description: 'Legal check',
          status: 'APPROVED',
          evidenceDocuments: [ev._id],
          verifiedBy: adminId,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            {
              documentId: ev._id,
              documentVersion: 1,
              contentHash: ev.contentHash,
              assignedPillar: 'dd-brand-legal',
              authorizedAdditionalPillars: [],
            },
          ],
          isMandatory: true,
        },
      ],
    });

    await request(app)
      .post(`/api/v1/deal-rooms/${raceRoomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    await previewDoc(investorToken, agr._id, raceRoomId);

    // Spy on NotificationService to verify dedupKey & partial failure resilience
    const notifSpy = vi.spyOn(NotificationService, 'createDeduplicatedNotification');
    notifSpy.mockImplementationOnce(async () => {
      throw new Error('Simulated partial notification failure');
    });

    const raceOtp = await requestAgreementOtpForTest(app, raceRoomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: agr._id,
      agreementDocumentVersion: agr.currentVersion,
      agreementDocumentHash: agr.contentHash,
    });
    expect(raceOtp.status).toBe(200);

    // Deterministic barrier: intercept the FIRST DealRoom.findOneAndUpdate in POST /sign to invalidate evidence concurrently
    const origFindOneAndUpdate = DealRoom.findOneAndUpdate.bind(DealRoom);
    let barrierFired = false;
    const roomSpy = vi.spyOn(DealRoom, 'findOneAndUpdate').mockImplementation(((filter: any, update: any, options: any) => {
      const query = origFindOneAndUpdate(filter, update, options);
      if (!barrierFired && filter?._id?.toString() === raceRoomId && filter?.__v !== undefined) {
        barrierFired = true;
        roomSpy.mockRestore();
        const origExec = query.exec.bind(query);
        query.exec = async () => {
          const rejRes = await request(app)
            .patch(`/api/v1/deal-rooms/${raceRoomId}/documents/${ev._id}/status`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              status: 'REJECTED',
              expectedDocumentVersion: ev.currentVersion,
              expectedDocumentHash: ev.contentHash,
              rejectionReason: 'Barrier invalidated evidence mid-confirmation',
            });
          expect(rejRes.status).toBe(200);
          return origExec();
        };
      }
      return query;
    }) as any);

    const raceSignRes = await request(app)
      .post(`/api/v1/deal-rooms/${raceRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agr._id,
        agreementDocumentVersion: agr.currentVersion,
        agreementDocumentHash: agr.contentHash,
        otpCode: raceOtp.otpCode,
      });

    roomSpy.mockRestore();
    expect(barrierFired).toBe(true);
    expect(raceSignRes.status).toBe(422);
    expect(raceSignRes.body.code).toBe('DILIGENCE_INCOMPLETE');

    const auditRecord = await AuditLog.findOne({
      action: 'DILIGENCE_REOPENED_ON_EVIDENCE_CHANGE',
      'details.documentId': ev._id.toString(),
    }).lean();
    expect(auditRecord).toBeTruthy();
    expect(notifSpy).toHaveBeenCalled();

    const finalRaceRoom = await DealRoom.findById(raceRoomId).lean();
    const invSig = finalRaceRoom?.signatureRequest?.participants?.find((p) => p.role === 'investor');
    expect(invSig?.status).toBe('pending');

    // 7c. Re-approving v1 and invalidating v1 a second time generates a distinct dedupKey
    const firstDedupKeys = notifSpy.mock.calls.map((c) => c[0].dedupKey);
    expect(firstDedupKeys.length).toBeGreaterThan(0);

    await previewDoc(adminToken, ev._id, raceRoomId);
    const reAppEv = await request(app)
      .patch(`/api/v1/deal-rooms/${raceRoomId}/documents/${ev._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: ev.currentVersion,
        expectedDocumentHash: ev.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(reAppEv.status).toBe(200);

    const reAppChecklist = await request(app)
      .patch(`/api/v1/deal-rooms/${raceRoomId}/due-diligence/dd-brand-legal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(reAppChecklist.status).toBe(200);

    notifSpy.mockClear();
    const secondRej = await request(app)
      .patch(`/api/v1/deal-rooms/${raceRoomId}/documents/${ev._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'REJECTED',
        expectedDocumentVersion: ev.currentVersion,
        expectedDocumentHash: ev.contentHash,
        rejectionReason: 'Second invalidation on same v1',
      });
    expect(secondRej.status).toBe(200);
    const secondDedupKeys = notifSpy.mock.calls.map((c) => c[0].dedupKey);
    expect(secondDedupKeys.length).toBeGreaterThan(0);
    expect(secondDedupKeys[0]).not.toBe(firstDedupKeys[0]);
  });

  it('8. Complete 11-item mandatory diligence lifecycle + both confirmations without deal_finalized, CLOSED_WON, or automatic commissions', async () => {
    if (!dbReady) return;

    const fullDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-FULL11-${Date.now()}`,
      dealTitle: 'Full 11-Pillar Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 3000000,
    });
    const fullRoom = await DealRoom.create({
      deal: fullDeal._id,
      brokerageDeal: fullDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Full 11-Pillar Room',
      targetTerritory: 'Pune',
      stage: 'due_diligence',
      ndaAccepted: false,
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const fullRoomId = fullRoom._id.toString();

    await DueDiligenceChecklist.create({
      deal: fullDeal._id,
      dealRoom: fullRoom._id,
      brokerageDeal: fullDeal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 0,
      items: [
        ...DEFAULT_11_DILIGENCE_ITEMS.map((item) => ({ ...item, status: 'PENDING' })),
        {
          itemId: 'optional-site-photos',
          category: 'Property & Location',
          title: 'Optional Site Marketing Photos',
          description: 'Optional supplementary check',
          status: 'PENDING',
          isMandatory: false,
          notes: 'Optional item',
        },
      ],
    });

    // Upload & approve 11 separate pillar-assigned evidence documents (one per mandatory pillar)
    const pillarCategories: Record<string, string> = {
      'dd-brand-legal': 'BRAND_PROFILE',
      'dd-trademark': 'IDENTITY_BUSINESS',
      'dd-franchise-agreement': 'FRANCHISE_DISCLOSURE',
      'dd-fees-royalties': 'FINANCIAL',
      'dd-financials': 'FINANCIAL',
      'dd-outlet-performance': 'FINANCIAL',
      'dd-location-feasibility': 'PROPERTY_LOCATION',
      'dd-property-lease': 'PROPERTY_LOCATION',
      'dd-licenses-approvals': 'IDENTITY_BUSINESS',
      'dd-training-operations': 'BRAND_PROFILE',
      'dd-investor-readiness': 'IDENTITY_BUSINESS',
    };

    for (const pillar of DEFAULT_11_DILIGENCE_ITEMS) {
      const cat = pillarCategories[pillar.itemId] || 'DUE_DILIGENCE_EVIDENCE';
      const upEv = await uploadVaultDoc(ownerToken, `Evidence ${pillar.itemId}`, cat, false, fullRoomId, pillar.itemId);
      expect(upEv.status).toBe(201);
      const ev = upEv.body.data;
      await previewDoc(adminToken, ev._id, fullRoomId);
      const appEv = await request(app)
        .patch(`/api/v1/deal-rooms/${fullRoomId}/documents/${ev._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: ev.currentVersion,
          expectedDocumentHash: ev.contentHash,
          adminReviewedConfirmed: true,
        });
      expect(appEv.status).toBe(200);

      const res = await request(app)
        .patch(`/api/v1/deal-rooms/${fullRoomId}/due-diligence/${pillar.itemId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'APPROVED', evidenceDocumentIds: [ev._id] });
      expect(res.status).toBe(200);
    }

    const ddBeforeSign = await request(app)
      .get(`/api/v1/deal-rooms/${fullRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ddBeforeSign.body.data.mandatoryCompletionPercentage).toBe(100);
    expect(ddBeforeSign.body.data.effectiveCompletionPercentage).toBeLessThan(100);

    // Upload & approve AGREEMENT_DRAFT
    const upAgr = await uploadVaultDoc(brokerToken, 'Master Agreement V1', 'AGREEMENT_DRAFT', false, fullRoomId);
    expect(upAgr.status).toBe(201);
    const agr = upAgr.body.data;
    await previewDoc(adminToken, agr._id, fullRoomId);
    const appAgr = await request(app)
      .patch(`/api/v1/deal-rooms/${fullRoomId}/documents/${agr._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agr.currentVersion,
        expectedDocumentHash: agr.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(appAgr.status).toBe(200);

    // Both parties accept NDA & preview Agreement Draft
    for (const tok of [investorToken, ownerToken]) {
      const nda = await request(app)
        .post(`/api/v1/deal-rooms/${fullRoomId}/nda/accept`)
        .set('Authorization', `Bearer ${tok}`)
        .send({ accepted: true, ndaVersion: 1 });
      expect(nda.status).toBe(200);
      await previewDoc(tok, agr._id, fullRoomId);
    }

    // Both parties confirm agreement via email OTP
    const fullInvOtp = await requestAgreementOtpForTest(app, fullRoomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: agr._id,
      agreementDocumentVersion: agr.currentVersion,
      agreementDocumentHash: agr.contentHash,
    });
    expect(fullInvOtp.status).toBe(200);
    const invSign = await request(app)
      .post(`/api/v1/deal-rooms/${fullRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agr._id,
        agreementDocumentVersion: agr.currentVersion,
        agreementDocumentHash: agr.contentHash,
        otpCode: fullInvOtp.otpCode,
      });
    expect(invSign.status).toBe(200);

    const fullOwnOtp = await requestAgreementOtpForTest(app, fullRoomId, ownerToken, {
      agreementVersion: 1,
      agreementDocumentId: agr._id,
      agreementDocumentVersion: agr.currentVersion,
      agreementDocumentHash: agr.contentHash,
    });
    expect(fullOwnOtp.status).toBe(200);
    const ownSign = await request(app)
      .post(`/api/v1/deal-rooms/${fullRoomId}/sign`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agr._id,
        agreementDocumentVersion: agr.currentVersion,
        agreementDocumentHash: agr.contentHash,
        otpCode: fullOwnOtp.otpCode,
      });
    expect(ownSign.status).toBe(200);

    const finalRoom = await DealRoom.findById(fullRoomId).lean();
    const finalDeal = await BrokerageDeal.findById(fullDeal._id).lean();
    const commissionsCount = await CommissionAgreement.countDocuments({ deal: fullDeal._id });

    expect(finalRoom?.signatureRequest?.status).toBe('commercially_confirmed');
    expect(finalRoom?.stage).toBe('commercially_confirmed');
    expect(finalRoom?.stage).not.toBe('deal_finalized');
    expect(finalDeal?.stage).not.toBe('CLOSED_WON');
    expect(commissionsCount).toBe(0);
  });

  it('9. Exact staging scenario: 11-item checklist, 2 legacy APPROVED items on SUBMITTED docs, upload with relatedDiligenceItem, explicit approval, and snapshot binding', async () => {
    if (!dbReady) return;

    const stDeal = await BrokerageDeal.create({
      dealCode: `FB-6B4-EXACT-${Date.now()}`,
      dealTitle: 'Exact Staging Scenario Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2500000,
    });
    const stRoom = await DealRoom.create({
      deal: stDeal._id,
      brokerageDeal: stDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Exact Staging Scenario Room',
      targetTerritory: 'Mumbai',
      stage: 'due_diligence',
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const stRoomId = stRoom._id.toString();

    const leg1 = await uploadVaultDoc(ownerToken, 'Legacy Brand Doc', 'BRAND_PROFILE', false, stRoomId, 'dd-brand-legal');
    const leg2 = await uploadVaultDoc(ownerToken, 'Legacy Trademark Doc', 'IDENTITY_BUSINESS', false, stRoomId, 'dd-trademark');
    expect(leg1.status).toBe(201);
    expect(leg2.status).toBe(201);

    const items = DEFAULT_11_DILIGENCE_ITEMS.map((item) => {
      if (item.itemId === 'dd-brand-legal') {
        return { ...item, status: 'APPROVED' as const, evidenceDocuments: [leg1.body.data._id] };
      }
      if (item.itemId === 'dd-trademark') {
        return { ...item, status: 'APPROVED' as const, evidenceDocuments: [leg2.body.data._id] };
      }
      return { ...item };
    });

    const checklist = await DueDiligenceChecklist.create({
      deal: stDeal._id,
      dealRoom: stRoom._id,
      brokerageDeal: stDeal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 18,
      items,
    });
    stRoom.dueDiligenceChecklist = checklist._id as any;
    await stRoom.save();

    // Upload DUE_DILIGENCE_EVIDENCE linked to dd-franchise-agreement
    const up16f = await request(app)
      .post(`/api/v1/deal-rooms/${stRoomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'TEST 16F - Franchise Agreement Review Evidence')
      .field('category', 'DUE_DILIGENCE_EVIDENCE')
      .field('relatedDiligenceItem', 'dd-franchise-agreement')
      .attach('file', validPdf, { filename: 'test-16f.pdf', contentType: 'application/pdf' });
    expect(up16f.status).toBe(201);
    const doc16f = up16f.body.data;

    // Verify third item became SUBMITTED
    const ddAfterUp = await request(app)
      .get(`/api/v1/deal-rooms/${stRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ddAfterUp.status).toBe(200);
    expect(ddAfterUp.body.data.items.find((i: any) => i.itemId === 'dd-franchise-agreement').status).toBe('SUBMITTED');
    expect(ddAfterUp.body.data.effectiveApprovedCount).toBe(0);
    expect(ddAfterUp.body.data.effectiveCompletionPercentage).toBe(0);

    // Legacy APPROVED items must report EVIDENCE_REVIEW_REQUIRED
    const legBrand = ddAfterUp.body.data.items.find((i: any) => i.itemId === 'dd-brand-legal');
    expect(legBrand.effectiveStatus).toBe('EVIDENCE_REVIEW_REQUIRED');
    expect(legBrand.requiresReReview).toBe(true);

    // Independently approve leg1 in Document Vault -> historical dd-brand-legal (no snapshot/verifiedBy) MUST STAY EVIDENCE_REVIEW_REQUIRED!
    await previewDoc(superAdminToken, leg1.body.data._id, stRoomId);
    const appLeg1 = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${leg1.body.data._id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: leg1.body.data.currentVersion,
        expectedDocumentHash: leg1.body.data.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(appLeg1.status).toBe(200);

    const [roomAfterLeg1, ddAfterLeg1] = await Promise.all([
      request(app).get(`/api/v1/deal-rooms/${stRoomId}`).set('Authorization', `Bearer ${adminToken}`),
      request(app).get(`/api/v1/deal-rooms/${stRoomId}/due-diligence`).set('Authorization', `Bearer ${adminToken}`),
    ]);
    const legBrandAfterDocApp = ddAfterLeg1.body.data.items.find((i: any) => i.itemId === 'dd-brand-legal');
    expect(legBrandAfterDocApp.effectiveStatus).toBe('EVIDENCE_REVIEW_REQUIRED');
    expect(legBrandAfterDocApp.isEffectivelyApproved).toBe(false);
    expect(legBrandAfterDocApp.requiresReReview).toBe(true);
    expect(roomAfterLeg1.body.data.effectiveApprovedCount).toBe(0);
    expect(ddAfterLeg1.body.data.effectiveApprovedCount).toBe(0);

    // Approve doc16f in Document Vault
    await previewDoc(superAdminToken, doc16f._id, stRoomId);
    const app16f = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${doc16f._id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: doc16f.currentVersion,
        expectedDocumentHash: doc16f.contentHash,
        adminReviewedConfirmed: true,
      });
    expect(app16f.status).toBe(200);

    // Verify dd-franchise-agreement REMAINS SUBMITTED and NO DUE_DILIGENCE_ITEM_UPDATED audit log exists
    const ddAfterDocApp = await request(app)
      .get(`/api/v1/deal-rooms/${stRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ddAfterDocApp.body.data.items.find((i: any) => i.itemId === 'dd-franchise-agreement').status).toBe('SUBMITTED');
    expect(ddAfterDocApp.body.data.effectiveApprovedCount).toBe(0);
    expect(ddAfterDocApp.body.data.effectiveCompletionPercentage).toBe(0);

    const autoAudit = await AuditLog.findOne({
      action: 'DUE_DILIGENCE_ITEM_UPDATED',
      entityId: checklist._id.toString(),
    }).lean();
    expect(autoAudit).toBeNull();

    // Explicitly approve dd-franchise-agreement
    const expApp = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/due-diligence/dd-franchise-agreement`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'APPROVED', reviewerNotes: 'Explicitly verified franchise agreement terms.' });
    expect(expApp.status).toBe(200);

    // Reload both room and checklist independently -> consistent effective progress (1 of 11 = 9%)
    const [roomReload, ddReload] = await Promise.all([
      request(app).get(`/api/v1/deal-rooms/${stRoomId}`).set('Authorization', `Bearer ${adminToken}`),
      request(app).get(`/api/v1/deal-rooms/${stRoomId}/due-diligence`).set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(roomReload.status).toBe(200);
    expect(ddReload.status).toBe(200);
    expect(roomReload.body.data.effectiveApprovedCount).toBe(1);
    expect(ddReload.body.data.effectiveApprovedCount).toBe(1);
    expect(roomReload.body.data.effectiveCompletionPercentage).toBe(9);
    expect(ddReload.body.data.effectiveCompletionPercentage).toBe(9);

    // Replace evidence doc16f -> progress decreases back to 0
    const v2Up = await request(app)
      .post(`/api/v1/deal-rooms/${stRoomId}/documents/${doc16f._id}/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('changeNote', 'Updated 16F v2')
      .attach('file', validPdfV2, { filename: 'test-16f-v2.pdf', contentType: 'application/pdf' });
    expect(v2Up.status).toBe(200);

    const ddAfterReplace = await request(app)
      .get(`/api/v1/deal-rooms/${stRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ddAfterReplace.body.data.effectiveApprovedCount).toBe(0);
    expect(ddAfterReplace.body.data.effectiveCompletionPercentage).toBe(0);
    expect(ddAfterReplace.body.data.items.find((i: any) => i.itemId === 'dd-franchise-agreement').status).toBe('NEEDS_CLARIFICATION');

    // Re-approve document v2 -> checklist approval is NOT automatically restored
    await previewDoc(superAdminToken, doc16f._id, stRoomId);
    const reApp16f = await request(app)
      .patch(`/api/v1/deal-rooms/${stRoomId}/documents/${doc16f._id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 2,
        expectedDocumentHash: sha256(validPdfV2),
        adminReviewedConfirmed: true,
      });
    expect(reApp16f.status).toBe(200);

    const ddAfterReApp = await request(app)
      .get(`/api/v1/deal-rooms/${stRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ddAfterReApp.body.data.items.find((i: any) => i.itemId === 'dd-franchise-agreement').status).toBe('NEEDS_CLARIFICATION');
    expect(ddAfterReApp.body.data.effectiveApprovedCount).toBe(0);
  });

  it('10. Strict evidence-to-pillar binding & controlled multi-pillar sharing lifecycle', async () => {
    if (!dbReady) return;

    const pDeal = await BrokerageDeal.create({
      dealCode: `FB-6B46-PILLAR-${Date.now()}`,
      dealTitle: 'Pillar Binding Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });
    const pRoom = await DealRoom.create({
      deal: pDeal._id,
      brokerageDeal: pDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Pillar Binding Room',
      targetTerritory: 'Bengaluru',
      stage: 'due_diligence',
      ndaAccepted: true,
      ndaAcceptedAt: new Date(),
      ndaAcceptedBy: investorId,
      ndaAcceptedVersion: '1.0',
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const pRoomId = pRoom._id.toString();

    await DueDiligenceChecklist.create({
      deal: pDeal._id,
      dealRoom: pRoom._id,
      brokerageDeal: pDeal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 0,
      items: DEFAULT_11_DILIGENCE_ITEMS.map((item) => ({ ...item, status: 'PENDING' })),
    });

    // 10a. Upload with incompatible category+pillar or unknown pillarId rejected at upload
    const badCatUp = await uploadVaultDoc(ownerToken, 'Financial Doc on Trademark', 'FINANCIAL', false, pRoomId, 'dd-trademark');
    expect(badCatUp.status).toBe(422);
    expect(badCatUp.body.code).toBe('UNRELATED_EVIDENCE_CATEGORY');

    const badPillarUp = await uploadVaultDoc(ownerToken, 'Unknown Pillar', 'DUE_DILIGENCE_EVIDENCE', false, pRoomId, 'dd-nonexistent');
    expect(badPillarUp.status).toBe(400);
    expect(badPillarUp.body.code).toBe('INVALID_PILLAR_ID');

    // 10b. Upload Trademark evidence (dd-trademark) & unlinked generic DUE_DILIGENCE_EVIDENCE
    const upTm = await uploadVaultDoc(ownerToken, 'Trademark Evidence 16C', 'DUE_DILIGENCE_EVIDENCE', false, pRoomId, 'dd-trademark');
    expect(upTm.status).toBe(201);
    const tmDoc = upTm.body.data;

    const upUnlinked = await uploadVaultDoc(ownerToken, 'Unlinked Generic Evidence', 'DUE_DILIGENCE_EVIDENCE', false, pRoomId);
    expect(upUnlinked.status).toBe(201);
    const unlinkedDoc = upUnlinked.body.data;

    for (const d of [tmDoc, unlinkedDoc]) {
      await previewDoc(adminToken, d._id, pRoomId);
      const appRes = await request(app)
        .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${d._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: d.currentVersion,
          expectedDocumentHash: d.contentHash,
          adminReviewedConfirmed: true,
        });
      expect(appRes.status).toBe(200);
    }

    // 10c. Trademark doc accepted on dd-trademark, rejected on dd-brand-legal (EVIDENCE_PILLAR_MISMATCH)
    const tmOk = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [tmDoc._id] });
    expect(tmOk.status).toBe(200);

    const tmMismatch = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/due-diligence/dd-brand-legal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [tmDoc._id] });
    expect(tmMismatch.status).toBe(422);
    expect(tmMismatch.body.code).toBe('EVIDENCE_PILLAR_MISMATCH');

    // 10d. Unlinked generic DUE_DILIGENCE_EVIDENCE rejected on all pillars (EVIDENCE_PILLAR_ASSIGNMENT_REQUIRED)
    const unlinkedAttach = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/due-diligence/dd-brand-legal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'UNDER_REVIEW', evidenceDocumentIds: [unlinkedDoc._id] });
    expect(unlinkedAttach.status).toBe(422);
    expect(unlinkedAttach.body.code).toBe('EVIDENCE_PILLAR_ASSIGNMENT_REQUIRED');

    // Mixed eligible + ineligible rejected
    const mixedRes = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/due-diligence/dd-trademark`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [tmDoc._id, unlinkedDoc._id] });
    expect(mixedRes.status).toBe(422);

    // 10e. Pillar sharing RBAC & validation
    for (const [label, tok] of [
      ['investor', investorToken],
      ['owner', ownerToken],
      ['broker', brokerToken],
    ] as const) {
      const r = await request(app)
        .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
        .set('Authorization', `Bearer ${tok}`)
        .send({ additionalPillars: ['dd-brand-legal'], justification: 'Should fail for non-admin' });
      expect(r.status, `${label} must be 403`).toBe(403);
      expect(r.body.code).toBe('PILLAR_SHARING_FORBIDDEN');
    }

    const noJust = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ additionalPillars: ['dd-brand-legal'], justification: 'no' });
    expect(noJust.status).toBe(400);
    expect(noJust.body.code).toBe('SHARING_JUSTIFICATION_REQUIRED');

    const dupPillar = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ additionalPillars: ['dd-brand-legal', 'dd-brand-legal'], justification: 'Duplicate pillar test' });
    expect(dupPillar.status).toBe(400);
    expect(dupPillar.body.code).toBe('DUPLICATE_PILLAR_ID');

    const wildPillar = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ additionalPillars: ['*'], justification: 'Wildcard pillar test' });
    expect(wildPillar.status).toBe(400);
    expect(wildPillar.body.code).toBe('INVALID_PILLAR_ID');

    // Incompatible category for additional pillar rejected (BRAND_PROFILE doc cannot be shared to dd-financials)
    const upBrand = await uploadVaultDoc(ownerToken, 'Brand Profile Doc', 'BRAND_PROFILE', false, pRoomId, 'dd-brand-legal');
    expect(upBrand.status).toBe(201);
    const brandDoc = upBrand.body.data;
    const incompatShare = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${brandDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ additionalPillars: ['dd-financials'], justification: 'Brand profile does not satisfy financials' });
    expect(incompatShare.status).toBe(422);
    expect(incompatShare.body.code).toBe('UNRELATED_EVIDENCE_CATEGORY');

    // 10f. Valid Admin sharing succeeds, hides justification from non-staff, logs AuditLog, allows dd-brand-legal approval
    const shareOk = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        additionalPillars: ['dd-brand-legal'],
        justification: 'Combined corporate & trademark certificate issued by registry',
      });
    expect(shareOk.status).toBe(200);
    expect(shareOk.body.data.additionalAuthorizedPillars).toHaveLength(1);
    expect(shareOk.body.data.additionalAuthorizedPillars[0].itemId).toBe('dd-brand-legal');

    await request(app)
      .post(`/api/v1/deal-rooms/${pRoomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });

    const invDocs = await request(app)
      .get(`/api/v1/deal-rooms/${pRoomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invDocs.status).toBe(200);
    const invTm = invDocs.body.data.find((d: any) => d._id === tmDoc._id);
    expect(invTm.additionalAuthorizedPillars).toHaveLength(1);
    expect(invTm.additionalAuthorizedPillars[0].justification).toBeUndefined();
    expect(invTm.additionalAuthorizedPillars[0].authorizedBy).toBeUndefined();

    const shareAudit = await AuditLog.findOne({
      action: 'DEAL_DOCUMENT_PILLAR_ASSIGNMENTS_UPDATED',
      entityId: tmDoc._id,
    }).lean();
    expect(shareAudit).toBeTruthy();

    const brandOk = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/due-diligence/dd-brand-legal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [tmDoc._id] });
    expect(brandOk.status).toBe(200);

    // 10g. Removing dd-brand-legal authorization invalidates ONLY dd-brand-legal while preserving dd-trademark!
    const revokeShare = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ additionalPillars: [] });
    expect(revokeShare.status).toBe(200);

    const ddAfterRevoke = await request(app)
      .get(`/api/v1/deal-rooms/${pRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    const itemBrand = ddAfterRevoke.body.data.items.find((i: any) => i.itemId === 'dd-brand-legal');
    const itemTm = ddAfterRevoke.body.data.items.find((i: any) => i.itemId === 'dd-trademark');
    expect(itemBrand.status).toBe('NEEDS_CLARIFICATION');
    expect(itemBrand.isEffectivelyApproved).toBe(false);
    expect(itemTm.status).toBe('APPROVED');
    expect(itemTm.isEffectivelyApproved).toBe(true);

    // Re-share and verify version replacement clears additionalAuthorizedPillars
    const reshare = await request(app)
      .patch(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ additionalPillars: ['dd-brand-legal'], justification: 'Re-sharing v1 before replacement' });
    expect(reshare.status).toBe(200);

    const v2Tm = await request(app)
      .post(`/api/v1/deal-rooms/${pRoomId}/documents/${tmDoc._id}/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('changeNote', 'Upload v2')
      .attach('file', validPdfV2, { filename: 'tm-v2.pdf', contentType: 'application/pdf' });
    expect(v2Tm.status).toBe(200);
    expect(v2Tm.body.data.additionalAuthorizedPillars).toEqual([]);
  });

  it('11. Existing staging scenario (TEST 16C cross-pillar approval) & concurrent pillar revocation vs POST /sign', async () => {
    if (!dbReady) return;

    // 11a. Simulate existing staging record where TEST 16C (assigned to dd-trademark) was already attached/approved on dd-brand-legal
    const sDeal = await BrokerageDeal.create({
      dealCode: `FB-6B46-STAGE-${Date.now()}`,
      dealTitle: 'Staging Cross-Pillar Compat Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2500000,
    });
    const sRoom = await DealRoom.create({
      deal: sDeal._id,
      brokerageDeal: sDeal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: 'Staging Cross-Pillar Room',
      targetTerritory: 'Pune',
      stage: 'out_for_signature',
      ndaAccepted: true,
      ndaAcceptedAt: new Date(),
      ndaAcceptedBy: investorId,
      ndaAcceptedVersion: '1.0',
      participants: [
        { user: investorId, role: 'investor', joinedAt: new Date() },
        { user: ownerId, role: 'business_owner', joinedAt: new Date() },
      ],
    });
    const sRoomId = sRoom._id.toString();

    const up16c = await uploadVaultDoc(ownerToken, 'STAGING TEST 16C - BrewNest Trademark Evidence', 'DUE_DILIGENCE_EVIDENCE', false, sRoomId, 'dd-trademark');
    expect(up16c.status).toBe(201);
    const doc16c = up16c.body.data;
    await previewDoc(adminToken, doc16c._id, sRoomId);
    await request(app)
      .patch(`/api/v1/deal-rooms/${sRoomId}/documents/${doc16c._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: doc16c.currentVersion,
        expectedDocumentHash: doc16c.contentHash,
        adminReviewedConfirmed: true,
      });

    // Historical checklist where both dd-trademark and dd-brand-legal were marked APPROVED referencing doc16c
    await DueDiligenceChecklist.create({
      deal: sDeal._id,
      dealRoom: sRoom._id,
      brokerageDeal: sDeal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 100,
      items: [
        {
          itemId: 'dd-trademark',
          category: 'Legal & IP',
          title: 'Trademark Registration & Proprietary Rights',
          description: 'Trademark',
          status: 'APPROVED',
          evidenceDocuments: [doc16c._id],
          verifiedBy: adminId,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            {
              documentId: doc16c._id,
              documentVersion: 1,
              contentHash: doc16c.contentHash,
              assignedPillar: 'dd-trademark',
              authorizedAdditionalPillars: [],
            },
          ],
          isMandatory: true,
        },
        {
          itemId: 'dd-brand-legal',
          category: 'Legal & IP',
          title: 'Brand Legal Documents & Corporate Incorporation',
          description: 'Legal',
          status: 'APPROVED',
          evidenceDocuments: [doc16c._id],
          verifiedBy: adminId,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            {
              documentId: doc16c._id,
              documentVersion: 1,
              contentHash: doc16c.contentHash,
            },
          ],
          isMandatory: true,
        },
      ],
    });

    // dd-trademark remains APPROVED & effective, while dd-brand-legal requires EVIDENCE_REVIEW_REQUIRED
    const ddCompat = await request(app)
      .get(`/api/v1/deal-rooms/${sRoomId}/due-diligence`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ddCompat.status).toBe(200);
    const tmItem = ddCompat.body.data.items.find((i: any) => i.itemId === 'dd-trademark');
    const brandItem = ddCompat.body.data.items.find((i: any) => i.itemId === 'dd-brand-legal');
    expect(tmItem.effectiveStatus).toBe('APPROVED');
    expect(tmItem.isEffectivelyApproved).toBe(true);
    expect(brandItem.effectiveStatus).toBe('EVIDENCE_REVIEW_REQUIRED');
    expect(brandItem.isEffectivelyApproved).toBe(false);
    expect(ddCompat.body.data.effectiveApprovedCount).toBe(1);

    // 11b. Concurrent pillar revocation during POST /sign fails closed (422 DILIGENCE_INCOMPLETE)
    const upAgr = await uploadVaultDoc(brokerToken, 'Staging Agreement V1', 'AGREEMENT_DRAFT', false, sRoomId);
    const agr = upAgr.body.data;
    await previewDoc(adminToken, agr._id, sRoomId);
    await request(app)
      .patch(`/api/v1/deal-rooms/${sRoomId}/documents/${agr._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agr.currentVersion,
        expectedDocumentHash: agr.contentHash,
        adminReviewedConfirmed: true,
      });

    // Authorize dd-brand-legal on doc16c and explicitly approve dd-brand-legal so room is ready to sign
    const authBrand = await request(app)
      .patch(`/api/v1/deal-rooms/${sRoomId}/documents/${doc16c._id}/pillar-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ additionalPillars: ['dd-brand-legal'], justification: 'Temporarily authorized for concurrent race test' });
    expect(authBrand.status).toBe(200);
    const appBrand = await request(app)
      .patch(`/api/v1/deal-rooms/${sRoomId}/due-diligence/dd-brand-legal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [doc16c._id] });
    expect(appBrand.status, JSON.stringify(appBrand.body)).toBe(200);

    await request(app)
      .post(`/api/v1/deal-rooms/${sRoomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    await previewDoc(investorToken, agr._id, sRoomId);

    const signRaceOtp = await requestAgreementOtpForTest(app, sRoomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: agr._id,
      agreementDocumentVersion: agr.currentVersion,
      agreementDocumentHash: agr.contentHash,
    });
    expect(signRaceOtp.status).toBe(200);

    const origFindOneAndUpdate = DealRoom.findOneAndUpdate.bind(DealRoom);
    let raceBarrierFired = false;
    const roomSpy = vi.spyOn(DealRoom, 'findOneAndUpdate').mockImplementation(((filter: any, update: any, options: any) => {
      const query = origFindOneAndUpdate(filter, update, options);
      if (!raceBarrierFired && filter?._id?.toString() === sRoomId && filter?.__v !== undefined) {
        raceBarrierFired = true;
        roomSpy.mockRestore();
        const origExec = query.exec.bind(query);
        query.exec = async () => {
          const revRes = await request(app)
            .patch(`/api/v1/deal-rooms/${sRoomId}/documents/${doc16c._id}/pillar-assignments`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ additionalPillars: [] });
          expect(revRes.status).toBe(200);
          return origExec();
        };
      }
      return query;
    }) as any);

    const signRaceRes = await request(app)
      .post(`/api/v1/deal-rooms/${sRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        agreementVersion: 1,
        agreementDocumentId: agr._id,
        agreementDocumentVersion: agr.currentVersion,
        agreementDocumentHash: agr.contentHash,
        otpCode: signRaceOtp.otpCode,
      });

    roomSpy.mockRestore();
    expect(raceBarrierFired, JSON.stringify({ status: signRaceRes.status, body: signRaceRes.body })).toBe(true);
    expect(signRaceRes.status).toBe(422);
    expect(signRaceRes.body.code).toBe('DILIGENCE_INCOMPLETE');
  });
});
