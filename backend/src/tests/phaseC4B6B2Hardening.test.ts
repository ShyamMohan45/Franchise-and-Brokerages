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
import {
  validateAgreementPdfBuffer,
  reconcileAgreementSideEffects,
  reconcilePendingAgreementSideEffects,
  assertClosureEligibilityForDeal,
} from '../services/agreementService';
import { hashPassword } from '../utils/password';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { requestAgreementOtpForTest } from './helpers/agreementOtpTestHelper';

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase C.4B.6B.2 — Targeted Concurrency, Coverage Gaps, Audit Recovery & Legacy Consistency', () => {
  let dbReady = false;
  let validPdf = Buffer.alloc(0);
  let validPdfV2 = Buffer.alloc(0);

  let investorToken = '';
  let ownerToken = '';
  let broker1Token = '';
  let broker2Token = '';
  let adminToken = '';

  let investorId = '';
  let ownerId = '';
  let broker1Id = '';
  let broker2Id = '';
  let listingId = '';

  const pw = 'C4B6B2!Pass#2026';

  beforeAll(async () => {
    const d1 = await PDFDocument.create();
    d1.addPage();
    validPdf = Buffer.from(await d1.save());

    const d2 = await PDFDocument.create();
    d2.addPage();
    d2.addPage();
    validPdfV2 = Buffer.from(await d2.save());

    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    // Ensure all model indexes including AuditLog.uniq_audit_effect_id are built
    await Promise.all([AuditLog.syncIndexes(), Notification.syncIndexes()]);
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [inv, own, b1, b2, adm] = await User.create([
      {
        email: 'c4b6b2.inv@test.local',
        passwordHash,
        fullName: 'C4B6B2 Investor',
        phone: '+91 90700 00001',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b2.own@test.local',
        passwordHash,
        fullName: 'C4B6B2 Franchisor',
        phone: '+91 90700 00002',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b2.b1@test.local',
        passwordHash,
        fullName: 'C4B6B2 Broker 1',
        phone: '+91 90700 00003',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b2.b2@test.local',
        passwordHash,
        fullName: 'C4B6B2 Broker 2',
        phone: '+91 90700 00004',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b2.adm@test.local',
        passwordHash,
        fullName: 'C4B6B2 Admin',
        phone: '+91 90700 00005',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    investorId = inv._id.toString();
    ownerId = own._id.toString();
    broker1Id = b1._id.toString();
    broker2Id = b2._id.toString();

    const login = async (email: string) => {
      const r = await request(app).post('/api/v1/auth/login').send({ email, password: pw });
      return r.body?.data?.token as string;
    };
    investorToken = await login('c4b6b2.inv@test.local');
    ownerToken = await login('c4b6b2.own@test.local');
    broker1Token = await login('c4b6b2.b1@test.local');
    broker2Token = await login('c4b6b2.b2@test.local');
    adminToken = await login('c4b6b2.adm@test.local');

    const bp = await BusinessProfile.create({
      user: own._id,
      businessName: 'C4B6B2 Holdings',
      brandName: 'BrewTest C4B6B2',
      slug: `brewtest-c4b6b2-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: '9070000002',
      establishedYear: 2022,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'Test brand',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1000000,
      estimatedInvestmentMax: 2500000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      ownerUser: own._id,
      brandName: 'BrewTest C4B6B2',
      slug: `brewtest-c4b6b2-list-${Date.now()}`,
      opportunityTitle: 'BrewTest C4B6B2 Flagship',
      tagline: 'Specialty Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'Summary',
      brandStory: 'Story',
      totalInvestmentMin: 1000000,
      totalInvestmentMax: 2500000,
      initialFranchiseFee: 400000,
      royaltyPercentage: 5,
      commercialSpaceMinSqFt: 300,
      commercialSpaceMaxSqFt: 800,
      idealFranchiseeProfile: 'Operator',
      expansionLocations: ['Mumbai'],
      targetLocations: ['Mumbai'],
      status: 'PUBLISHED',
      isPublished: true,
      isVerified: true,
    });
    listingId = listing._id.toString();
  }, 30000);

  afterAll(async () => {
    if (dbReady) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  async function createReadyRoom(options: { requireBrokerApproval?: boolean } = {}) {
    const deal = await BrokerageDeal.create({
      dealCode: `DEAL-B2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dealTitle: 'C4B6B2 Deal',
      franchiseListing: listingId,
      investor: investorId,
      businessOwner: ownerId,
      assignedBroker: broker1Id,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
      commissionRate: 5,
    });

    const room = await DealRoom.create({
      deal: deal._id,
      dealRef: deal.dealCode,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      assignedBroker: broker1Id,
      broker: broker1Id,
      roomName: 'C4B6B2 Test Room',
      targetTerritory: 'Mumbai',
      stage: 'due_diligence',
      ndaSigned: true,
      ndaStatus: 'accepted',
      ndaVersion: 1,
      ndaParticipants: [
        { userId: investorId, role: 'investor', acceptedAt: new Date(), ndaVersion: 1, method: 'checkbox' },
      ],
      signatureRequest: {
        status: 'out_for_signature',
        documentTitle: 'C4B6B2 Agreement',
        documentUrl: '',
        agreementVersion: 1,
        requireBrokerApproval: Boolean(options.requireBrokerApproval),
        participants: [
          { role: 'investor', userId: investorId, name: 'C4B6B2 Investor', email: 'c4b6b2.inv@test.local', status: 'pending' },
          { role: 'franchisor', userId: ownerId, name: 'C4B6B2 Franchisor', email: 'c4b6b2.own@test.local', status: 'pending' },
          ...(options.requireBrokerApproval
            ? [{ role: 'broker', userId: broker1Id, name: 'C4B6B2 Broker 1', email: 'c4b6b2.b1@test.local', status: 'pending' }]
            : []),
        ],
      },
    });

    const ddStorageKey = `c4b6b2-dd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.pdf`;
    const ddFilePath = path.join(PRIVATE_STORAGE_DIR, ddStorageKey);
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    fs.writeFileSync(ddFilePath, validPdf);
    const ddHash = sha256(validPdf);

    const ddEvidenceDoc = await DealDocument.create({
      dealRoom: room._id,
      deal: deal._id,
      title: 'FDD Supporting Evidence',
      fileName: 'dd-verified.pdf',
      storageKey: ddStorageKey,
      filePath: ddFilePath,
      category: 'FRANCHISE_DISCLOSURE',
      relatedDiligenceItem: 'dd_item_1',
      uploadedBy: ownerId,
      fileSize: validPdf.length,
      mimeType: 'application/pdf',
      contentHash: ddHash,
      status: 'APPROVED',
      approvedVersion: 1,
      approvedContentHash: ddHash,
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: 'dd-verified.pdf',
          storageKey: ddStorageKey,
          fileSize: validPdf.length,
          mimeType: 'application/pdf',
          contentHash: ddHash,
          uploadedBy: ownerId,
        },
      ],
    });

    await DueDiligenceChecklist.create({
      deal: deal._id,
      dealRoom: room._id,
      brokerageDeal: deal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 100,
      items: [
        {
          itemId: 'dd_item_1',
          category: 'Legal',
          title: 'FDD Check',
          description: 'Verified',
          status: 'APPROVED',
          documentRef: 'dd-verified.pdf',
          evidenceDocuments: [ddEvidenceDoc._id],
          verifiedBy: broker1Id,
          verifiedAt: new Date(),
          approvedEvidenceSnapshot: [
            {
              documentId: ddEvidenceDoc._id,
              documentVersion: 1,
              contentHash: ddHash,
              assignedPillar: 'dd_item_1',
              authorizedAdditionalPillars: [],
            },
          ],
          isMandatory: true,
        },
      ],
    });

    const upload = await request(app)
      .post(`/api/v1/deal-rooms/${room._id}/documents`)
      .set('Authorization', `Bearer ${broker1Token}`) // Also tests authorized assigned broker upload!
      .field('title', 'Agreement Draft v1')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', validPdf, { filename: 'agreement-v1.pdf', contentType: 'application/pdf' });
    expect(upload.status).toBe(201);
    const docId = upload.body?.data?._id as string;

    await request(app)
      .get(`/api/v1/deal-rooms/${room._id}/documents/${docId}/download?preview=true`)
      .set('Authorization', `Bearer ${adminToken}`);
    const approve = await request(app)
      .patch(`/api/v1/deal-rooms/${room._id}/documents/${docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: sha256(validPdf),
        adminReviewedConfirmed: true,
      });
    expect(approve.status).toBe(200);

    // Investor & Owner review the approved document
    await request(app)
      .get(`/api/v1/deal-rooms/${room._id}/documents/${docId}/download?preview=true`)
      .set('Authorization', `Bearer ${investorToken}`);
    await request(app)
      .get(`/api/v1/deal-rooms/${room._id}/documents/${docId}/download?preview=true`)
      .set('Authorization', `Bearer ${ownerToken}`);

    const loadedRoom = await DealRoom.findById(room._id).lean();
    return {
      roomId: room._id.toString(),
      dealId: deal._id.toString(),
      docId,
      agreementVersion: loadedRoom?.signatureRequest?.agreementVersion || 1,
      docHash: sha256(validPdf),
    };
  }

  it('1.1 Deterministic Barrier: Approval revocation between DealDocument.exists and DealRoom.findOneAndUpdate is rejected (409)', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    const otp11 = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: ctx.agreementVersion,
      agreementDocumentId: ctx.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.docHash,
    });
    expect(otp11.status).toBe(200);

    const origExists = DealDocument.exists.bind(DealDocument);
    let intercepted = false;
    const existsSpy = vi.spyOn(DealDocument, 'exists').mockImplementation(async (filter: any) => {
      const res = await origExists(filter);
      if (!intercepted) {
        intercepted = true;
        // Interleave approval revocation BEFORE DealRoom.findOneAndUpdate runs!
        const revokeRes = await request(app)
          .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            status: 'REJECTED',
            reviewerNotes: 'Revoked mid-flight',
            expectedDocumentVersion: 1,
            expectedDocumentHash: ctx.docHash,
          });
        expect(revokeRes.status).toBe(200);
      }
      return res;
    });

    const signRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctx.agreementVersion,
        agreementDocumentId: ctx.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.docHash,
        consentAccepted: true,
        otpCode: otp11.otpCode,
      });

    existsSpy.mockRestore();
    expect(signRes.status).toBe(409);

    const roomAfter = await DealRoom.findById(ctx.roomId).lean();
    expect(roomAfter?.signatureRequest?.participants.every((p) => p.status === 'pending')).toBe(true);
    expect(roomAfter?.signatureRequest?.agreementDocumentStatus).toBe('REJECTED');
  });

  it('1.2 Deterministic Barrier: Agreement version replacement between DealDocument.exists and DealRoom.findOneAndUpdate is rejected (409)', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    const otp11 = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: ctx.agreementVersion,
      agreementDocumentId: ctx.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.docHash,
    });
    expect(otp11.status).toBe(200);

    const origExists = DealDocument.exists.bind(DealDocument);
    let intercepted = false;
    const existsSpy = vi.spyOn(DealDocument, 'exists').mockImplementation(async (filter: any) => {
      const res = await origExists(filter);
      if (!intercepted) {
        intercepted = true;
        const verRes = await request(app)
          .post(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/versions`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .attach('file', validPdfV2, { filename: 'v2.pdf', contentType: 'application/pdf' });
        expect(verRes.status).toBe(200);
      }
      return res;
    });

    const signRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctx.agreementVersion,
        agreementDocumentId: ctx.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.docHash,
        consentAccepted: true,
        otpCode: otp11.otpCode,
      });

    existsSpy.mockRestore();
    expect(signRes.status).toBe(409);

    const roomAfter = await DealRoom.findById(ctx.roomId).lean();
    expect(roomAfter?.signatureRequest?.agreementDocumentVersion).toBe(2);
    expect(roomAfter?.signatureRequest?.participants.every((p) => p.status === 'pending')).toBe(true);
  });

  it('1.3 Concurrent duplicate confirmation by same user via Promise.all allows exactly 1 success and 1 conflict', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    const otp13 = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: ctx.agreementVersion,
      agreementDocumentId: ctx.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.docHash,
    });
    expect(otp13.status).toBe(200);

    const payload = {
      agreementVersion: ctx.agreementVersion,
      agreementDocumentId: ctx.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.docHash,
      consentAccepted: true,
      otpCode: otp13.otpCode,
    };

    const [r1, r2] = await Promise.all([
      request(app).post(`/api/v1/deal-rooms/${ctx.roomId}/sign`).set('Authorization', `Bearer ${investorToken}`).send(payload),
      request(app).post(`/api/v1/deal-rooms/${ctx.roomId}/sign`).set('Authorization', `Bearer ${investorToken}`).send(payload),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses[0]).toBe(200);
    expect([409, 422]).toContain(statuses[1]);
  });

  it('2A. Covers missing doc, cross-room doc, missing hash, missing storage object, missing/malformed version, stale version', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();
    const otherCtx = await createReadyRoom();

    // Missing agreementVersion & malformed agreementVersion
    const missingVer = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementDocumentId: ctx.docId, agreementDocumentVersion: 1, agreementDocumentHash: ctx.docHash, consentAccepted: true, otpCode: '123456' });
    expect(missingVer.status).toBe(400);

    const malformedVer = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementVersion: 'abc', agreementDocumentId: ctx.docId, agreementDocumentVersion: 1, agreementDocumentHash: ctx.docHash, consentAccepted: true, otpCode: '123456' });
    expect(malformedVer.status).toBe(400);

    // Stale agreementDocumentVersion
    const staleDocVer = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementVersion: ctx.agreementVersion, agreementDocumentId: ctx.docId, agreementDocumentVersion: 99, agreementDocumentHash: ctx.docHash, consentAccepted: true, otpCode: '123456' });
    expect(staleDocVer.status).toBe(409);

    // Cross-room document ID
    const crossRoom = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementVersion: ctx.agreementVersion, agreementDocumentId: otherCtx.docId, agreementDocumentVersion: 1, agreementDocumentHash: otherCtx.docHash, consentAccepted: true, otpCode: '123456' });
    expect([409, 422]).toContain(crossRoom.status);

    // Missing storage object -> review fails & sign returns 422 MISSING_STORAGE_OBJECT
    const docRecord = await DealDocument.findById(ctx.docId);
    const fullDiskPath = path.join(PRIVATE_STORAGE_DIR, docRecord!.storageKey!);
    const backup = fs.readFileSync(fullDiskPath);
    fs.unlinkSync(fullDiskPath);

    const dlMissing = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/download?preview=true`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(dlMissing.status).toBe(422);
    expect(dlMissing.body?.code).toBe('MISSING_STORAGE_OBJECT');

    const signMissingStorage = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementVersion: ctx.agreementVersion, agreementDocumentId: ctx.docId, agreementDocumentVersion: 1, agreementDocumentHash: ctx.docHash, consentAccepted: true, otpCode: '123456' });
    expect(signMissingStorage.status).toBe(422);
    expect(signMissingStorage.body?.code).toBe('MISSING_STORAGE_OBJECT');

    fs.writeFileSync(fullDiskPath, backup);

    // Missing document hash
    await DealDocument.updateOne({ _id: ctx.docId }, { $unset: { contentHash: '' } });
    const missingHashSign = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementVersion: ctx.agreementVersion, agreementDocumentId: ctx.docId, agreementDocumentVersion: 1, agreementDocumentHash: ctx.docHash, consentAccepted: true, otpCode: '123456' });
    expect(missingHashSign.status).toBe(422);
    expect(missingHashSign.body?.code).toBe('MISSING_DOCUMENT_HASH');

    // Missing agreement document on room
    await DealRoom.updateOne({ _id: ctx.roomId }, { $unset: { 'signatureRequest.agreementDocumentId': '' } });
    const missingDocSign = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ agreementVersion: ctx.agreementVersion, agreementDocumentId: ctx.docId, agreementDocumentVersion: 1, agreementDocumentHash: ctx.docHash, consentAccepted: true, otpCode: '123456' });
    expect(missingDocSign.status).toBe(422);
    expect(missingDocSign.body?.code).toBe('AGREEMENT_DOCUMENT_REQUIRED');
  });

  it('2B. Covers inactive signatory, revoked broker, required broker approval, missing required broker, cancelled/finalized immutability, diligence evidence missing, ordinary upload, >500 page PDF', async () => {
    if (!dbReady) return;

    // 1. Required broker approval enabled -> requires Investor, Franchisor, AND Broker 1
    const ctxBroker = await createReadyRoom({ requireBrokerApproval: true });
    await request(app)
      .get(`/api/v1/deal-rooms/${ctxBroker.roomId}/documents/${ctxBroker.docId}/download?preview=true`)
      .set('Authorization', `Bearer ${broker1Token}`);

    const baseBrokerPayload = {
      agreementVersion: ctxBroker.agreementVersion,
      agreementDocumentId: ctxBroker.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctxBroker.docHash,
      consentAccepted: true,
    };
    const invB = await requestAgreementOtpForTest(app, ctxBroker.roomId, investorToken, baseBrokerPayload);
    const ownB = await requestAgreementOtpForTest(app, ctxBroker.roomId, ownerToken, baseBrokerPayload);
    const broB = await requestAgreementOtpForTest(app, ctxBroker.roomId, broker1Token, baseBrokerPayload);
    expect(invB.status).toBe(200);
    expect(ownB.status).toBe(200);
    expect(broB.status).toBe(200);

    const invConfirm = await request(app).post(`/api/v1/deal-rooms/${ctxBroker.roomId}/sign`).set('Authorization', `Bearer ${investorToken}`).send({ ...baseBrokerPayload, otpCode: invB.otpCode });
    expect(invConfirm.status).toBe(200);
    const ownConfirm = await request(app).post(`/api/v1/deal-rooms/${ctxBroker.roomId}/sign`).set('Authorization', `Bearer ${ownerToken}`).send({ ...baseBrokerPayload, otpCode: ownB.otpCode });
    expect(ownConfirm.status).toBe(200);
    expect(ownConfirm.body?.data?.signatureRequest?.status).toBe('out_for_signature'); // Broker still pending!

    const broConfirm = await request(app).post(`/api/v1/deal-rooms/${ctxBroker.roomId}/sign`).set('Authorization', `Bearer ${broker1Token}`).send({ ...baseBrokerPayload, otpCode: broB.otpCode });
    expect(broConfirm.status).toBe(200);
    expect(broConfirm.body?.data?.signatureRequest?.status).toBe('commercially_confirmed');

    // 2. Required broker missing -> 422 BROKER_REQUIRED_FOR_AGREEMENT
    const ctxMissingBroker = await createReadyRoom({ requireBrokerApproval: true });
    await DealRoom.updateOne({ _id: ctxMissingBroker.roomId }, { $unset: { assignedBroker: '', broker: '' } });
    const missingBrokerRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctxMissingBroker.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctxMissingBroker.agreementVersion,
        agreementDocumentId: ctxMissingBroker.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctxMissingBroker.docHash,
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(missingBrokerRes.status).toBe(422);
    expect(missingBrokerRes.body?.code).toBe('BROKER_REQUIRED_FOR_AGREEMENT');

    // 3. Revoked broker (reassigned to broker2) -> broker1 rejected with 403
    const ctxRevoked = await createReadyRoom();
    await DealRoom.updateOne({ _id: ctxRevoked.roomId }, { $set: { assignedBroker: broker2Id, broker: broker2Id } });
    await BrokerageDeal.updateOne({ _id: ctxRevoked.dealId }, { $set: { assignedBroker: broker2Id } });
    const revokedRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctxRevoked.roomId}/sign`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({
        agreementVersion: ctxRevoked.agreementVersion,
        agreementDocumentId: ctxRevoked.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctxRevoked.docHash,
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(revokedRes.status).toBe(403);

    // 4. Cancelled agreement rejection & Already finalized immutability
    await DealRoom.updateOne({ _id: ctxRevoked.roomId }, { $set: { 'signatureRequest.status': 'cancelled' } });
    const cancelledRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctxRevoked.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctxRevoked.agreementVersion,
        agreementDocumentId: ctxRevoked.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctxRevoked.docHash,
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(cancelledRes.status).toBe(409);

    await DealRoom.updateOne({ _id: ctxRevoked.roomId }, { $set: { stage: 'deal_finalized', 'signatureRequest.status': 'completed' } });
    const finalizedUpload = await request(app)
      .post(`/api/v1/deal-rooms/${ctxRevoked.roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Attempt Finalized Override')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', validPdf, { filename: 'override.pdf', contentType: 'application/pdf' });
    expect(finalizedUpload.status).toBe(409);

    // 5. Ordinary non-agreement upload regression (Investor uploads BRAND_PROFILE / supporting doc)
    const ordinaryUpload = await request(app)
      .post(`/api/v1/deal-rooms/${ctxRevoked.roomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`)
      .field('title', 'Investor Solvency Letter')
      .field('category', 'OTHER_SUPPORTING')
      .attach('file', validPdf, { filename: 'solvency.pdf', contentType: 'application/pdf' });
    expect(ordinaryUpload.status).toBe(201);

    // 6. Mandatory diligence evidence missing -> 422 DILIGENCE_INCOMPLETE
    const ctxNoEvidence = await createReadyRoom();
    await DueDiligenceChecklist.updateOne({ dealRoom: ctxNoEvidence.roomId }, { $set: { 'items.0.documentRef': '', 'items.0.evidenceDocuments': [] } });
    const noEvRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctxNoEvidence.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctxNoEvidence.agreementVersion,
        agreementDocumentId: ctxNoEvidence.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctxNoEvidence.docHash,
        consentAccepted: true,
        otpCode: '123456',
      });
    expect(noEvRes.status).toBe(422);
    expect(noEvRes.body?.code).toBe('DILIGENCE_INCOMPLETE');

    // 7. Inactive signatory -> 401/403
    await User.updateOne({ _id: investorId }, { $set: { status: 'suspended' } });
    const inactiveRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctxNoEvidence.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctxNoEvidence.agreementVersion,
        agreementDocumentId: ctxNoEvidence.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctxNoEvidence.docHash,
        consentAccepted: true,
        otpCode: '123456',
      });
    expect([401, 403]).toContain(inactiveRes.status);
    await User.updateOne({ _id: investorId }, { $set: { status: 'active' } });

    // 8. PDF exceeding 500 pages -> 400 AGREEMENT_PDF_PAGE_LIMIT
    const bigPdf = await PDFDocument.create();
    for (let i = 0; i < 501; i++) {
      bigPdf.addPage();
    }
    const bigPdfBuf = Buffer.from(await bigPdf.save());
    await expect(validateAgreementPdfBuffer(bigPdfBuf)).rejects.toMatchObject({
      code: 'AGREEMENT_PDF_PAGE_LIMIT',
    });
  });

  it('3. Concurrent reconcileAgreementSideEffects enforces DB uniqueness & reconcilePendingAgreementSideEffects recovers abandoned rooms', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();
    const otp3a = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: ctx.agreementVersion,
      agreementDocumentId: ctx.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.docHash,
    });
    expect(otp3a.status).toBe(200);

    const auditSpy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Audit DB blip'));
    const notifSpy = vi.spyOn(NotificationService, 'createDeduplicatedNotification').mockRejectedValueOnce(new Error('Notif blip'));

    const signRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: ctx.agreementVersion,
        agreementDocumentId: ctx.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.docHash,
        consentAccepted: true,
        otpCode: otp3a.otpCode,
      });
    expect(signRes.status).toBe(200);
    auditSpy.mockRestore();
    notifSpy.mockRestore();

    // Concurrent calls to reconcileAgreementSideEffects must NOT create duplicates
    await Promise.all([
      reconcileAgreementSideEffects(ctx.roomId),
      reconcileAgreementSideEffects(ctx.roomId),
    ]);

    const audits = await AuditLog.find({ entityId: ctx.roomId, action: 'DEAL_ROOM_DOCUMENT_SIGNED' }).lean();
    expect(audits.length).toBe(1);

    const notifs = await Notification.find({
      dedupKey: `agreement_party_confirmed_v${ctx.agreementVersion}_${ctx.roomId}_${investorId}_${ownerId}`,
    }).lean();
    expect(notifs.length).toBe(1);

    // Simulate process restart with abandoned uncompleted side effect where room is NEVER reopened
    const abandonedCtx = await createReadyRoom();
    const otp3b = await requestAgreementOtpForTest(app, abandonedCtx.roomId, investorToken, {
      agreementVersion: abandonedCtx.agreementVersion,
      agreementDocumentId: abandonedCtx.docId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: abandonedCtx.docHash,
    });
    expect(otp3b.status).toBe(200);
    const auditSpy2 = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Audit outage before restart'));
    await request(app)
      .post(`/api/v1/deal-rooms/${abandonedCtx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: abandonedCtx.agreementVersion,
        agreementDocumentId: abandonedCtx.docId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: abandonedCtx.docHash,
        consentAccepted: true,
        otpCode: otp3b.otpCode,
      });
    auditSpy2.mockRestore();

    const batchRes = await reconcilePendingAgreementSideEffects({ maxRooms: 10, maxAttempts: 5 });
    expect(batchRes.scannedRooms).toBeGreaterThanOrEqual(1);
    expect(batchRes.succeeded).toBeGreaterThanOrEqual(1);

    const recovered = await AuditLog.find({ entityId: abandonedCtx.roomId, action: 'DEAL_ROOM_DOCUMENT_SIGNED' }).lean();
    expect(recovered.length).toBe(1);
  });

  it('4. Closure & Legacy Consistency: signatureRequest.status === completed alone cannot bypass final execution without stage === deal_finalized', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    // Simulate a room whose signatureRequest.status is 'completed' while stage is still 'commercially_confirmed' (NOT deal_finalized)
    await DealRoom.updateOne(
      { _id: ctx.roomId },
      { $set: { stage: 'commercially_confirmed', 'signatureRequest.status': 'completed' } }
    );

    const closeRes = await request(app)
      .patch(`/api/v1/crm/deals/${ctx.dealId}/stage`)
      .set('Authorization', `Bearer ${broker1Token}`)
      .send({ stage: 'CLOSED_WON' });
    expect(closeRes.status).toBe(422);
    expect(closeRes.body?.code).toBe('FINAL_EXECUTION_REQUIRED');

    // Genuinely finalized historical room (stage === 'deal_finalized') IS allowed
    const histRoom = { stage: 'deal_finalized', signatureRequest: { status: 'completed' } } as any;
    const histCheck = await assertClosureEligibilityForDeal({ deal: { stage: 'NEGOTIATION' }, room: histRoom });
    expect(histCheck.allowed).toBe(true);
  });
});
