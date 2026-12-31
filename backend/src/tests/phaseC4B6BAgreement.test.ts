import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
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
import * as commissionService from '../services/commissionService';
import {
  validateAgreementPdfBuffer,
  reconcileAgreementSideEffects,
  assertClosureEligibilityForDeal,
} from '../services/agreementService';
import { hashPassword } from '../utils/password';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { requestAgreementOtpForTest } from './helpers/agreementOtpTestHelper';
import { PDFDocument } from 'pdf-lib';

let SAMPLE_PDF = Buffer.alloc(0);
let SAMPLE_PDF_V2 = Buffer.alloc(0);
const ZERO_PAGE_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
    '2 0 obj << /Type /Pages /Count 0 /Kids [] >> endobj\n' +
    'xref\n0 3\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n' +
    'trailer << /Size 3 /Root 1 0 R >>\nstartxref\n110\n%%EOF\n'
);
const NOT_A_PDF = Buffer.from('MZ-FAKE-EXECUTABLE-OR-HTML-NOT-PDF-0123456789');
const TRUNCATED_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\n');

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase C.4B.6B — Agreement Integrity, Auth, Concurrency & Privacy Suite', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let reassignedBrokerToken = '';
  let outsiderToken = '';
  let adminToken = '';

  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let listingId = '';
  let dealId = '';
  let roomId = '';
  let draftDocId = '';
  let nonAgreementDocId = '';
  let draftStorageRelPath = '';

  const pw = 'C4B6B!Test#2026';

  beforeAll(async () => {
    const doc1 = await PDFDocument.create();
    doc1.addPage();
    SAMPLE_PDF = Buffer.from(await doc1.save());

    const doc2 = await PDFDocument.create();
    doc2.addPage();
    doc2.addPage();
    SAMPLE_PDF_V2 = Buffer.from(await doc2.save());

    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [investor, owner, broker, broker2, outsider, admin] = await User.create([
      {
        email: 'c4b6b.investor@test.local',
        passwordHash,
        fullName: 'Aarav C4B6B Investor',
        phone: '+91 90600 00001',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b.owner@test.local',
        passwordHash,
        fullName: 'Rohan C4B6B Franchisor',
        phone: '+91 90600 00002',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b.broker@test.local',
        passwordHash,
        fullName: 'Kabir C4B6B Broker',
        phone: '+91 90600 00003',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b.broker2@test.local',
        passwordHash,
        fullName: 'Neha C4B6B Outsider Broker',
        phone: '+91 90600 00004',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b.outsider@test.local',
        passwordHash,
        fullName: 'Vikram C4B6B Outsider',
        phone: '+91 90600 00005',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b.admin@test.local',
        passwordHash,
        fullName: 'Meera C4B6B Admin',
        phone: '+91 90600 00006',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    investorId = investor._id.toString();
    ownerId = owner._id.toString();
    brokerId = broker._id.toString();

    const login = async (email: string) => {
      const res = await request(app).post('/api/v1/auth/login').send({ email, password: pw });
      return res.body?.data?.token as string;
    };

    investorToken = await login('c4b6b.investor@test.local');
    ownerToken = await login('c4b6b.owner@test.local');
    brokerToken = await login('c4b6b.broker@test.local');
    reassignedBrokerToken = await login('c4b6b.broker2@test.local');
    outsiderToken = await login('c4b6b.outsider@test.local');
    adminToken = await login('c4b6b.admin@test.local');

    const bp = await BusinessProfile.create({
      user: owner._id,
      businessName: 'C4B6B Coffee Holdings Pvt Ltd',
      brandName: 'BrewTest C4B6B',
      slug: `brewtest-c4b6b-bp-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: owner.fullName,
      contactEmail: owner.email,
      contactPhone: '9060000002',
      establishedYear: 2021,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'C4B6B test brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1500000,
      estimatedInvestmentMax: 3000000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      ownerUser: owner._id,
      brandName: 'BrewTest C4B6B',
      slug: `brewtest-c4b6b-${Date.now()}`,
      opportunityTitle: 'BrewTest C4B6B Flagship Outlet',
      tagline: 'Specialty Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'C4B6B listing.',
      brandStory: 'Specialty coffee brand.',
      totalInvestmentMin: 1500000,
      totalInvestmentMax: 3000000,
      initialFranchiseFee: 500000,
      royaltyPercentage: 6,
      commercialSpaceMinSqFt: 350,
      commercialSpaceMaxSqFt: 900,
      idealFranchiseeProfile: 'Experienced operator',
      expansionLocations: ['Mumbai'],
      targetLocations: ['Mumbai'],
      status: 'PUBLISHED',
      isPublished: true,
      isVerified: true,
    });
    listingId = listing._id.toString();

    const deal = await BrokerageDeal.create({
      dealCode: `DEAL-C4B6B-${Date.now()}`,
      dealTitle: 'BrewTest C4B6B Mumbai Flagship',
      franchiseListing: listing._id,
      investor: investor._id,
      investorUser: investor._id,
      businessOwner: owner._id,
      assignedBroker: broker._id,
      stage: 'DUE_DILIGENCE',
      dealValue: 2500000,
      commissionRate: 5,
    });
    dealId = deal._id.toString();

    const room = await DealRoom.create({
      deal: deal._id,
      dealRef: deal.dealCode,
      franchiseListing: listing._id,
      investor: investor._id,
      franchisor: owner._id,
      businessOwner: owner._id,
      assignedBroker: broker._id,
      broker: broker._id,
      roomName: 'BrewTest C4B6B Mumbai Deal Room',
      targetTerritory: 'Mumbai Metro',
      stage: 'due_diligence',
      ndaSigned: false,
      ndaStatus: 'pending',
      signatureRequest: {
        status: 'out_for_signature',
        documentTitle: 'BrewTest C4B6B Franchise Agreement',
        documentUrl: 'internal://deal-room/pending',
        agreementVersion: 1,
        requireBrokerApproval: false,
        participants: [
          {
            role: 'investor',
            userId: investor._id,
            name: investor.fullName,
            email: investor.email,
            status: 'pending',
          },
          {
            role: 'franchisor',
            userId: owner._id,
            name: owner.fullName,
            email: owner.email,
            status: 'pending',
          },
        ],
      },
    });
    roomId = room._id.toString();

    const fddStorageKey = `evidence-fdd-${Date.now()}.pdf`;
    const fddFilePath = path.join(PRIVATE_STORAGE_DIR, fddStorageKey);
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    fs.writeFileSync(fddFilePath, SAMPLE_PDF);
    const fddHash = crypto.createHash('sha256').update(SAMPLE_PDF).digest('hex');

    const fddDoc = await DealDocument.create({
      dealRoom: room._id,
      deal: deal._id,
      title: 'FDD Disclosure Evidence',
      fileName: 'evidence-fdd.pdf',
      storageKey: fddStorageKey,
      filePath: fddFilePath,
      category: 'FRANCHISE_DISCLOSURE',
      relatedDiligenceItem: 'fdd_disclosure',
      uploadedBy: owner._id,
      fileSize: SAMPLE_PDF.length,
      mimeType: 'application/pdf',
      contentHash: fddHash,
      status: 'APPROVED',
      approvedVersion: 1,
      approvedContentHash: fddHash,
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: 'evidence-fdd.pdf',
          storageKey: fddStorageKey,
          fileSize: SAMPLE_PDF.length,
          mimeType: 'application/pdf',
          contentHash: fddHash,
          uploadedBy: owner._id,
        },
      ],
    });

    const pnlStorageKey = `evidence-pnl-${Date.now()}.pdf`;
    const pnlFilePath = path.join(PRIVATE_STORAGE_DIR, pnlStorageKey);
    fs.writeFileSync(pnlFilePath, SAMPLE_PDF);
    const pnlDoc = await DealDocument.create({
      dealRoom: room._id,
      deal: deal._id,
      title: 'Unit Economics Evidence',
      fileName: 'evidence-pnl.pdf',
      storageKey: pnlStorageKey,
      filePath: pnlFilePath,
      category: 'FINANCIAL',
      relatedDiligenceItem: 'unit_economics',
      uploadedBy: owner._id,
      fileSize: SAMPLE_PDF.length,
      mimeType: 'application/pdf',
      contentHash: fddHash,
      status: 'APPROVED',
      approvedVersion: 1,
      approvedContentHash: fddHash,
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: 'evidence-pnl.pdf',
          storageKey: pnlStorageKey,
          fileSize: SAMPLE_PDF.length,
          mimeType: 'application/pdf',
          contentHash: fddHash,
          uploadedBy: owner._id,
        },
      ],
    });

    await DueDiligenceChecklist.create({
      dealRoom: room._id,
      investor: investor._id,
      franchiseListing: listing._id,
      completionPercentage: 50,
      items: [
        {
          itemId: 'fdd_disclosure',
          category: 'Legal',
          title: 'FDD Disclosure',
          description: 'Review FDD',
          status: 'APPROVED',
          documentRef: 'evidence-fdd.pdf',
          evidenceDocuments: [fddDoc._id],
          verifiedBy: admin._id,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            {
              documentId: fddDoc._id,
              documentVersion: 1,
              contentHash: fddHash,
              assignedPillar: 'fdd_disclosure',
              authorizedAdditionalPillars: [],
            },
          ],
          isMandatory: true,
        },
        {
          itemId: 'unit_economics',
          category: 'Financial',
          title: 'Unit Economics',
          description: 'Review P&L',
          status: 'PENDING',
          documentRef: 'evidence-pnl.pdf',
          evidenceDocuments: [pnlDoc._id],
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
  });

  it('1. Rejects non-PDF upload for AGREEMENT_DRAFT and blocks Investor from uploading AGREEMENT_DRAFT', async () => {
    if (!dbReady) return;

    // Investor tries to upload AGREEMENT_DRAFT -> 403
    const invRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`)
      .field('title', 'Investor Tampered Agreement')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', SAMPLE_PDF, { filename: 'agreement.pdf', contentType: 'application/pdf' });
    expect(invRes.status).toBe(403);

    // Franchisor uploads invalid non-PDF bytes as AGREEMENT_DRAFT -> 400
    const badPdfRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Corrupted Agreement')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', NOT_A_PDF, { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(badPdfRes.status).toBe(400);

    // Upload a valid non-agreement document for category-switch testing later
    const brandDocRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Brand Profile Deck')
      .field('category', 'BRAND_PROFILE')
      .attach('file', SAMPLE_PDF, { filename: 'brand.pdf', contentType: 'application/pdf' });
    expect(brandDocRes.status).toBe(201);
    nonAgreementDocId = brandDocRes.body?.data?._id;
  });

  it('2. Allows Franchisor to upload valid PDF AGREEMENT_DRAFT, computes SHA-256 hash, and restricts approval to Admin/Super Admin', async () => {
    if (!dbReady) return;

    const uploadRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Master Franchise Agreement v1')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', SAMPLE_PDF, { filename: 'master-agreement-v1.pdf', contentType: 'application/pdf' });

    expect(uploadRes.status).toBe(201);
    draftDocId = uploadRes.body?.data?._id;
    expect(draftDocId).toBeTruthy();

    const docInDb = await DealDocument.findById(draftDocId).lean();
    expect(docInDb?.contentHash).toBe(sha256(SAMPLE_PDF));
    draftStorageRelPath = docInDb?.storageKey || '';

    // Category switching on existing doc is ignored/blocked (category remains immutable)
    const catSwitch = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${nonAgreementDocId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', category: 'AGREEMENT_DRAFT' });
    const nonAgDocAfter = await DealDocument.findById(nonAgreementDocId).lean();
    expect(nonAgDocAfter?.category).toBe('BRAND_PROFILE');
    expect([200, 400]).toContain(catSwitch.status);

    // Broker & Franchisor cannot approve AGREEMENT_DRAFT -> 403
    const brokerApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/status`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({ status: 'APPROVED' });
    expect(brokerApprove.status).toBe(403);

    const ownerApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'APPROVED' });
    expect(ownerApprove.status).toBe(403);
  });

  it('3. Blocks confirmation before NDA, diligence, document approval, explicit consent, and review access', async () => {
    if (!dbReady) return;

    // 3a. NDA not accepted yet -> 422 NDA_REQUIRED
    const noNdaRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(noNdaRes.status).toBe(422);
    expect(noNdaRes.body?.code).toBe('NDA_REQUIRED');

    // Accept NDA for Investor
    const ndaRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    expect(ndaRes.status).toBe(200);

    // 3b. Diligence incomplete (< 100%) -> 422 DILIGENCE_INCOMPLETE
    const incompleteDiligence = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(incompleteDiligence.status).toBe(422);
    expect(incompleteDiligence.body?.code).toBe('DILIGENCE_INCOMPLETE');

    // Complete remaining diligence item as Admin via real endpoint
    const completeDdRes = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/due-diligence/unit_economics`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(completeDdRes.status).toBe(200);

    // 3c. Agreement document not APPROVED yet -> 422 AGREEMENT_NOT_APPROVED
    const unapprovedDocRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(unapprovedDocRes.status).toBe(422);
    expect(unapprovedDocRes.body?.code).toBe('AGREEMENT_NOT_APPROVED');

    // Admin reviews & approves AGREEMENT_DRAFT
    await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?preview=true`)
      .set('Authorization', `Bearer ${adminToken}`);
    const adminApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: sha256(SAMPLE_PDF),
        adminReviewedConfirmed: true,
      });
    expect(adminApprove.status).toBe(200);

    // 3d. Missing explicit consentAccepted -> 400
    const noConsentRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
      });
    expect(noConsentRes.status).toBe(400);

    // 3e. Investor has NOT reviewed/downloaded the document yet -> 422 AGREEMENT_REVIEW_REQUIRED
    const noReviewRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(noReviewRes.status).toBe(422);
    expect(noReviewRes.body?.code).toBe('AGREEMENT_REVIEW_REQUIRED');
  });

  it('4. Enforces storage integrity, hash mismatch detection, stale version rejection, and role-aware PII redaction', async () => {
    if (!dbReady) return;

    // 4a. GET /deal-rooms/:id redacts IP addresses, raw emails, agreementAccessLogs, internal documentUrl
    const roomRes = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(roomRes.status).toBe(200);
    const sigReq = roomRes.body?.data?.signatureRequest;
    expect(sigReq.agreementDocumentId).toBe(draftDocId);
    expect(sigReq.agreementDocumentHash).toBe(sha256(SAMPLE_PDF));
    expect(sigReq.documentStatus).toBe('APPROVED');
    expect(sigReq.currentUserHasReviewed).toBe(false);
    expect(sigReq.agreementAccessLogs).toBeUndefined();
    expect(sigReq.participants[0].ipAddress).toBeUndefined();
    expect(sigReq.participants[0].email).toBeUndefined();

    // 4b. Investor previews/downloads the AGREEMENT_DRAFT -> logs review access
    const previewRes = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?preview=true`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(previewRes.status).toBe(200);

    const roomAfterReview = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(roomAfterReview.body?.data?.signatureRequest?.currentUserHasReviewed).toBe(true);

    // 4c. Client sends tampered SHA-256 hash -> 409
    const badHashRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: '0'.repeat(64),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(badHashRes.status).toBe(409);

    // 4d. Outsider & reassigned broker are rejected with 403
    const outsiderRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(outsiderRes.status).toBe(403);

    const reassignedRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${reassignedBrokerToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(SAMPLE_PDF),
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(reassignedRes.status).toBe(403);

    // 4e. Storage byte tampering detection -> 409 / 422
    const fullDiskPath = path.join(PRIVATE_STORAGE_DIR, draftStorageRelPath);
    if (fs.existsSync(fullDiskPath)) {
      const orig = fs.readFileSync(fullDiskPath);
      fs.writeFileSync(fullDiskPath, Buffer.from('%PDF-1.4\nTAMPERED'));
      const tamperRes = await request(app)
        .post(`/api/v1/deal-rooms/${roomId}/sign`)
        .set('Authorization', `Bearer ${investorToken}`)
        .send({
          agreementVersion: 1,
          agreementDocumentId: draftDocId,
          agreementDocumentVersion: 1,
          agreementDocumentHash: sha256(SAMPLE_PDF),
          consentAccepted: true,
          otpCode: '123456',
        });
      expect([409, 422]).toContain(tamperRes.status);
      // Restore valid bytes
      fs.writeFileSync(fullDiskPath, orig);
    }
  });

  it('5. Handles concurrent Investor + Franchisor confirmation, duplicate prevention, failure injection, and separates commercial confirmation from CLOSED_WON', async () => {
    if (!dbReady) return;

    // Franchisor also previews the agreement
    const ownerPreview = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?preview=true`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerPreview.status).toBe(200);

    const ledgerSpy = vi.spyOn(commissionService, 'recalculateAgreementLedger');

    // Inject transient notification failure to verify confirmation still commits atomically
    const notifSpy = vi
      .spyOn(NotificationService, 'createDeduplicatedNotification')
      .mockRejectedValueOnce(new Error('Simulated notification outage'));

    const basePayload = {
      agreementVersion: 1,
      agreementDocumentId: draftDocId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: sha256(SAMPLE_PDF),
      consentAccepted: true,
    };
    const invOtpRes = await requestAgreementOtpForTest(app, roomId, investorToken, basePayload);
    const ownOtpRes = await requestAgreementOtpForTest(app, roomId, ownerToken, basePayload);
    expect(invOtpRes.status).toBe(200);
    expect(ownOtpRes.status).toBe(200);
    const invPayload = { ...basePayload, otpCode: invOtpRes.otpCode };
    const ownPayload = { ...basePayload, otpCode: ownOtpRes.otpCode };

    // Concurrent Investor + Franchisor POST /sign
    const [invSign, ownSign] = await Promise.all([
      request(app)
        .post(`/api/v1/deal-rooms/${roomId}/sign`)
        .set('Authorization', `Bearer ${investorToken}`)
        .send(invPayload),
      request(app)
        .post(`/api/v1/deal-rooms/${roomId}/sign`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(ownPayload),
    ]);

    notifSpy.mockRestore();

    // At least one succeeds; if the other hit 409 due to concurrent __v update, retrying succeeds
    expect([200, 409]).toContain(invSign.status);
    expect([200, 409]).toContain(ownSign.status);
    expect(invSign.status === 200 || ownSign.status === 200).toBe(true);

    if (invSign.status === 409) {
      const retryInv = await request(app)
        .post(`/api/v1/deal-rooms/${roomId}/sign`)
        .set('Authorization', `Bearer ${investorToken}`)
        .send(invPayload);
      expect(retryInv.status).toBe(200);
    }
    if (ownSign.status === 409) {
      const retryOwn = await request(app)
        .post(`/api/v1/deal-rooms/${roomId}/sign`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(ownPayload);
      expect(retryOwn.status).toBe(200);
    }

    // Duplicate confirmation by Investor is rejected with 409
    const dupInv = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send(invPayload);
    expect(dupInv.status).toBe(409);

    // Room must be commercially_confirmed — NOT deal_finalized or CLOSED_WON
    const roomAfter = await DealRoom.findById(roomId).lean();
    expect(roomAfter?.stage).toBe('commercially_confirmed');
    expect(roomAfter?.signatureRequest?.status).toBe('commercially_confirmed');
    expect(roomAfter?.signatureRequest?.commerciallyConfirmedAt).toBeTruthy();

    const dealAfter = await BrokerageDeal.findById(dealId).lean();
    expect(dealAfter?.stage).not.toBe('CLOSED_WON');
    expect(dealAfter?.status).not.toBe('WON');
    expect(ledgerSpy).not.toHaveBeenCalled();
    ledgerSpy.mockRestore();

    // Alternative CLOSED_WON closure paths are blocked with 422 FINAL_EXECUTION_REQUIRED
    const crmCloseRes = await request(app)
      .patch(`/api/v1/crm/deals/${dealId}/stage`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({ stage: 'CLOSED_WON' });
    expect(crmCloseRes.status).toBe(422);
    expect(crmCloseRes.body?.code).toBe('FINAL_EXECUTION_REQUIRED');

    const adminCloseRes = await request(app)
      .patch(`/api/v1/admin/deals/${dealId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'CLOSED_WON' });
    expect(adminCloseRes.status).toBe(422);
    expect(adminCloseRes.body?.code).toBe('FINAL_EXECUTION_REQUIRED');

    // AuditLog recorded confirmations
    const logs = await AuditLog.find({
      entityId: roomId,
      action: { $in: ['DEAL_ROOM_DOCUMENT_SIGNED', 'DEAL_ROOM_COMMERCIAL_CONFIRMED'] },
    }).lean();
    expect(logs.length).toBeGreaterThanOrEqual(2);
  });

  it('6. Uploading a new AGREEMENT_DRAFT version resets confirmations and requires fresh approval and review', async () => {
    if (!dbReady) return;

    const v2Res = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', SAMPLE_PDF_V2, { filename: 'master-agreement-v2.pdf', contentType: 'application/pdf' });
    expect(v2Res.status).toBe(200);

    const roomV2 = await DealRoom.findById(roomId).lean();
    expect(roomV2?.signatureRequest?.agreementVersion).toBe(2);
    expect(roomV2?.signatureRequest?.agreementDocumentVersion).toBe(2);
    expect(roomV2?.signatureRequest?.agreementDocumentHash).toBe(sha256(SAMPLE_PDF_V2));
    expect(roomV2?.signatureRequest?.status).toBe('out_for_signature');
    expect(roomV2?.signatureRequest?.commerciallyConfirmedAt).toBeUndefined();
    expect(roomV2?.signatureRequest?.participants.every((p) => p.status === 'pending')).toBe(true);
  });

  it('7. Part A — Complete PDF Validation: rejects malformed, 0-page, encrypted, >20MB, and validates independent of client MIME/filename', async () => {
    if (!dbReady) return;

    await expect(validateAgreementPdfBuffer(TRUNCATED_PDF)).rejects.toMatchObject({
      code: 'MALFORMED_AGREEMENT_PDF',
    });
    await expect(validateAgreementPdfBuffer(ZERO_PAGE_PDF)).rejects.toMatchObject({
      code: 'EMPTY_AGREEMENT_PDF',
    });
    const oversized = Buffer.alloc(20 * 1024 * 1024 + 10);
    await expect(validateAgreementPdfBuffer(oversized)).rejects.toMatchObject({
      code: 'AGREEMENT_PDF_TOO_LARGE',
    });

    // Encrypted PDF rejection (minimal /Encrypt dictionary triggers pdf-lib EncryptedPDFError)
    const encryptedStub = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
        '2 0 obj << /Type /Pages /Count 0 /Kids [] >> endobj\n' +
        '3 0 obj << /Filter /Standard /V 2 /R 3 /O (abc) /U (def) /P -4 /Length 128 >> endobj\n' +
        'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n' +
        'trailer << /Size 4 /Root 1 0 R /Encrypt 3 0 R >>\nstartxref\n205\n%%EOF\n'
    );
    await expect(validateAgreementPdfBuffer(encryptedStub)).rejects.toMatchObject({
      code: 'ENCRYPTED_AGREEMENT_PDF',
    });

    // Malformed PDF via HTTP upload -> 400 MALFORMED_AGREEMENT_PDF
    const malformedHttp = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Truncated Agreement')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', TRUNCATED_PDF, { filename: 'truncated.pdf', contentType: 'application/pdf' });
    expect(malformedHttp.status).toBe(400);
    expect(malformedHttp.body?.code).toBe('MALFORMED_AGREEMENT_PDF');

    // Real PDF with client-supplied wrong MIME/extension succeeds via binary parsing without modifying bytes
    const validWrongMime = await validateAgreementPdfBuffer(SAMPLE_PDF, 'text/plain', 'not-pdf.txt');
    expect(validWrongMime.pageCount).toBe(1);
  });

  it('8. Part C & D — Durable Audit/Notification Recovery on Failure Injection + Presigned URL & Unapproved Review Blocks', async () => {
    if (!dbReady) return;

    // Presigned URLs must be prohibited for AGREEMENT_DRAFT and never grant review eligibility
    const presignedRes = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?format=presigned`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(presignedRes.status).toBe(403);

    // Unapproved v2 preview does NOT grant review eligibility
    const unapprovedPreview = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?preview=true`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(unapprovedPreview.status).toBe(200);
    const roomBeforeApprove = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(roomBeforeApprove.body?.data?.signatureRequest?.currentUserHasReviewed).toBe(false);

    // Admin reviews & approves v2
    await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?preview=true`)
      .set('Authorization', `Bearer ${adminToken}`);
    const approveV2 = await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 2,
        expectedDocumentHash: sha256(SAMPLE_PDF_V2),
        adminReviewedConfirmed: true,
      });
    expect(approveV2.status).toBe(200);

    // Preview approved v2 -> now reviewed
    const approvedPreview = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${draftDocId}/download?preview=true`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(approvedPreview.status).toBe(200);

    const v2OtpRes = await requestAgreementOtpForTest(app, roomId, investorToken, {
      agreementVersion: 2,
      agreementDocumentId: draftDocId,
      agreementDocumentVersion: 2,
      agreementDocumentHash: sha256(SAMPLE_PDF_V2),
    });
    expect(v2OtpRes.status).toBe(200);

    // Failure injection on BOTH AuditLog.create and NotificationService.createDeduplicatedNotification
    const auditSpy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Simulated audit outage'));
    const notifSpy = vi
      .spyOn(NotificationService, 'createDeduplicatedNotification')
      .mockRejectedValueOnce(new Error('Simulated notif outage'));

    const signV2 = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 2,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 2,
        agreementDocumentHash: sha256(SAMPLE_PDF_V2),
        consentAccepted: true,
        otpCode: v2OtpRes.otpCode,
      });
    expect(signV2.status).toBe(200);

    auditSpy.mockRestore();
    notifSpy.mockRestore();

    // Pending side effects durably stored on DealRoom until recovered
    const roomPending = await DealRoom.findById(roomId).lean();
    const v2Effects = (roomPending?.signatureRequest?.pendingSideEffects || []).filter(
      (e: any) => e.agreementVersion === 2
    );
    expect(v2Effects.length).toBeGreaterThanOrEqual(2);
    expect(v2Effects.some((e: any) => !e.completedAt && e.attempts >= 1)).toBe(true);

    // Trigger idempotent recovery via GET /deal-rooms/:id + direct reconcile call
    await request(app).get(`/api/v1/deal-rooms/${roomId}`).set('Authorization', `Bearer ${investorToken}`);
    await reconcileAgreementSideEffects(roomId);
    await reconcileAgreementSideEffects(roomId); // Second call must not duplicate!

    const recoveredAudits = await AuditLog.find({
      entityId: roomId,
      'details.agreementVersion': 2,
      action: 'DEAL_ROOM_DOCUMENT_SIGNED',
    }).lean();
    expect(recoveredAudits.length).toBe(1);

    const recoveredNotifs = await Notification.find({
      dedupKey: `agreement_party_confirmed_v2_${roomId}_${investorId}_${ownerId}`,
    }).lean();
    expect(recoveredNotifs.length).toBe(1);
  });

  it('9. Part E & F — Privacy Serialization across List/Documents Endpoints + Unrelated Standalone CRM Deal Closure Allowed', async () => {
    if (!dbReady) return;

    // GET /deal-rooms list redacts IPs, non-staff emails/phones, pendingSideEffects, and agreementAccessLogs
    const listRes = await request(app)
      .get('/api/v1/deal-rooms')
      .set('Authorization', `Bearer ${investorToken}`);
    expect(listRes.status).toBe(200);
    const listedRoom = (listRes.body?.data || []).find((r: any) => r._id === roomId);
    expect(listedRoom).toBeTruthy();
    expect(listedRoom.ndaIpAddress).toBeUndefined();
    expect(listedRoom.franchisor?.email).toBeUndefined();
    expect(listedRoom.franchisor?.phone).toBeUndefined();
    expect(listedRoom.signatureRequest?.pendingSideEffects).toBeUndefined();
    expect(listedRoom.signatureRequest?.agreementAccessLogs).toBeUndefined();
    expect(listedRoom.signatureRequest?.participants?.[0]?.ipAddress).toBeUndefined();

    // GET /deal-rooms/:id/documents strips storageKey, filePath, and accessHistory for non-staff
    const docsRes = await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(docsRes.status).toBe(200);
    const listedDoc = (docsRes.body?.data || []).find((d: any) => d._id === draftDocId);
    expect(listedDoc).toBeTruthy();
    expect(listedDoc.storageKey).toBeUndefined();
    expect(listedDoc.filePath).toBeUndefined();
    expect(listedDoc.accessHistory).toBeUndefined();

    // Unrelated standalone BrokerageDeal without DealRoom CAN still close as CLOSED_WON once diligence passes
    const standaloneDeal = await BrokerageDeal.create({
      dealCode: `DEAL-STANDALONE-${Date.now()}`,
      dealTitle: 'Standalone Advisory Deal',
      franchiseListing: listingId,
      investor: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'NEGOTIATION',
      dealValue: 1000000,
      commissionRate: 5,
    });
    await DueDiligenceChecklist.create({
      deal: standaloneDeal._id,
      brokerageDeal: standaloneDeal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 100,
      items: [
        {
          itemId: 'standalone_dd_1',
          category: 'Legal',
          title: 'Advisory Review',
          description: 'Completed advisory diligence',
          status: 'APPROVED',
          documentRef: 'standalone-dd.pdf',
          isMandatory: true,
        },
      ],
    });
    const standaloneClose = await request(app)
      .patch(`/api/v1/crm/deals/${standaloneDeal._id}/stage`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .send({ stage: 'CLOSED_WON' });
    expect(standaloneClose.status).toBe(200);
  });

  it('10. Part G — Historical Compatibility across all 8 legacy room/deal states without fabrication or downgrade', async () => {
    if (!dbReady) return;

    const makeLegacyRoom = async (overrides: Record<string, any>) =>
      DealRoom.create({
        dealRef: new mongoose.Types.ObjectId(),
        franchiseListing: listingId,
        investor: investorId,
        franchisor: ownerId,
        businessOwner: ownerId,
        assignedBroker: brokerId,
        broker: brokerId,
        roomName: `Legacy Room ${Math.random().toString(36).slice(2, 7)}`,
        targetTerritory: 'Delhi NCR',
        ...overrides,
      });

    // 1. Existing room without signatureRequest
    const r1 = await makeLegacyRoom({ stage: 'due_diligence', ndaSigned: true, signatureRequest: undefined });
    const g1 = await request(app).get(`/api/v1/deal-rooms/${r1._id}`).set('Authorization', `Bearer ${investorToken}`);
    expect(g1.status).toBe(200);
    expect(g1.body?.data?.signatureRequest?.documentStatus).toBe('MISSING');

    // 2. Unsigned room without bound agreement
    const r2 = await makeLegacyRoom({
      stage: 'out_for_signature',
      ndaSigned: true,
      signatureRequest: { status: 'out_for_signature', agreementVersion: 1, participants: [] },
    });
    const g2 = await request(app).get(`/api/v1/deal-rooms/${r2._id}`).set('Authorization', `Bearer ${investorToken}`);
    expect(g2.status).toBe(200);

    // 3. Existing signed room without document hash
    const r3 = await makeLegacyRoom({
      stage: 'commercially_confirmed',
      ndaSigned: true,
      signatureRequest: { status: 'commercially_confirmed', agreementVersion: 1, participants: [] },
    });
    const g3 = await request(app).get(`/api/v1/deal-rooms/${r3._id}`).set('Authorization', `Bearer ${investorToken}`);
    expect(g3.status).toBe(200);
    expect(g3.body?.data?.signatureRequest?.agreementDocumentHash).toBeUndefined();

    // 4. Partially confirmed historical agreement
    const r4 = await makeLegacyRoom({
      stage: 'out_for_signature',
      ndaSigned: true,
      signatureRequest: {
        status: 'out_for_signature',
        agreementVersion: 1,
        participants: [
          { role: 'investor', userId: investorId, name: 'Inv', email: 'i@t.co', status: 'signed' },
          { role: 'franchisor', userId: ownerId, name: 'Own', email: 'o@t.co', status: 'pending' },
        ],
      },
    });
    const g4 = await request(app).get(`/api/v1/deal-rooms/${r4._id}`).set('Authorization', `Bearer ${investorToken}`);
    expect(g4.status).toBe(200);
    expect(g4.body?.data?.signatureRequest?.currentUserHasConfirmed).toBe(true);

    // 5 & 6. Completed historical agreement & finalized Deal Room remain readable and eligible for closure
    const r5 = await makeLegacyRoom({
      stage: 'deal_finalized',
      ndaSigned: true,
      signatureRequest: { status: 'completed', agreementVersion: 1, completedAt: new Date(), participants: [] },
    });
    const g5 = await request(app).get(`/api/v1/deal-rooms/${r5._id}`).set('Authorization', `Bearer ${investorToken}`);
    expect(g5.status).toBe(200);
    expect(g5.body?.data?.stage).toBe('deal_finalized');
    const c5 = await assertClosureEligibilityForDeal({ deal: {}, room: r5 as any });
    expect(c5.allowed).toBe(true);

    // 7. Existing CLOSED_WON CRM deal stays intact
    const legacyDeal = await BrokerageDeal.create({
      dealCode: `DEAL-HIST-WON-${Date.now()}`,
      dealTitle: 'Historical Won Deal',
      franchiseListing: listingId,
      investor: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'CLOSED_WON',
      dealValue: 2000000,
      commissionRate: 5,
    });
    expect(legacyDeal.stage).toBe('CLOSED_WON');

    // 8. Older agreementVersion without agreementDocumentId stays readable without mutation
    const r8 = await makeLegacyRoom({
      stage: 'out_for_signature',
      ndaSigned: true,
      signatureRequest: { status: 'out_for_signature', agreementVersion: 1, participants: [] },
    });
    const g8 = await request(app).get(`/api/v1/deal-rooms/${r8._id}`).set('Authorization', `Bearer ${investorToken}`);
    expect(g8.status).toBe(200);
    expect(g8.body?.data?.signatureRequest?.agreementVersion).toBe(1);
  });
});
