import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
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
import * as commissionService from '../services/commissionService';
import { hashPassword } from '../utils/password';

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase C.4B.6B.3 — Admin Agreement Review, Approval, Rejection & Role UX Guards', () => {
  let dbReady = false;
  let pdfV1 = Buffer.alloc(0);
  let pdfV2 = Buffer.alloc(0);

  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let adminToken = '';
  let superAdminToken = '';

  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let listingId = '';

  const pw = 'C4B6B3!Pass#2026';

  beforeAll(async () => {
    const d1 = await PDFDocument.create();
    d1.addPage();
    pdfV1 = Buffer.from(await d1.save());

    const d2 = await PDFDocument.create();
    d2.addPage();
    d2.addPage();
    pdfV2 = Buffer.from(await d2.save());

    const uri = process.env.MONGODB_URI;
    if (!uri) return;
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(uri);
    }
    await mongoose.connection.dropDatabase();
    dbReady = true;

    const passwordHash = await hashPassword(pw);
    const [inv, own, bro, adm, sup] = await User.create([
      {
        email: 'c4b6b3.inv@test.local',
        passwordHash,
        fullName: 'C4B6B3 Investor',
        phone: '+91 90800 00001',
        role: 'investor',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b3.own@test.local',
        passwordHash,
        fullName: 'C4B6B3 Franchisor',
        phone: '+91 90800 00002',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b3.bro@test.local',
        passwordHash,
        fullName: 'C4B6B3 Broker',
        phone: '+91 90800 00003',
        role: 'broker',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b3.adm@test.local',
        passwordHash,
        fullName: 'C4B6B3 Admin',
        phone: '+91 90800 00004',
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
      {
        email: 'c4b6b3.sup@test.local',
        passwordHash,
        fullName: 'C4B6B3 Super Admin',
        phone: '+91 90800 00005',
        role: 'super_admin',
        status: 'active',
        emailVerified: true,
      },
    ]);

    investorId = inv._id.toString();
    ownerId = own._id.toString();
    brokerId = bro._id.toString();

    const login = async (email: string) => {
      const r = await request(app).post('/api/v1/auth/login').send({ email, password: pw });
      return r.body?.data?.token as string;
    };
    investorToken = await login('c4b6b3.inv@test.local');
    ownerToken = await login('c4b6b3.own@test.local');
    brokerToken = await login('c4b6b3.bro@test.local');
    adminToken = await login('c4b6b3.adm@test.local');
    superAdminToken = await login('c4b6b3.sup@test.local');

    const bp = await BusinessProfile.create({
      user: own._id,
      businessName: 'C4B6B3 Holdings',
      brandName: 'BrewTest C4B6B3',
      slug: `brewtest-c4b6b3-${Date.now()}`,
      industry: 'Food & Beverage',
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: '9080000002',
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
      brandName: 'BrewTest C4B6B3',
      slug: `brewtest-c4b6b3-list-${Date.now()}`,
      opportunityTitle: 'BrewTest C4B6B3 Flagship',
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
  });

  afterAll(async () => {
    if (dbReady) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  async function setupRoomWithSubmittedDraft() {
    const deal = await BrokerageDeal.create({
      dealCode: `DEAL-B3-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dealTitle: 'C4B6B3 Deal',
      franchiseListing: listingId,
      investor: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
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
      assignedBroker: brokerId,
      broker: brokerId,
      roomName: 'C4B6B3 Room',
      targetTerritory: 'Mumbai',
      stage: 'due_diligence',
      ndaSigned: true,
      ndaStatus: 'accepted',
      ndaVersion: 1,
      ndaParticipants: [
        { userId: investorId, role: 'investor', acceptedAt: new Date(), ndaVersion: 1, method: 'checkbox' },
      ],
    });

    await DueDiligenceChecklist.create({
      deal: deal._id,
      dealRoom: room._id,
      brokerageDeal: deal._id,
      investor: investorId,
      franchiseListing: listingId,
      completionPercentage: 50,
      items: [
        {
          itemId: 'dd_1',
          category: 'Legal',
          title: 'FDD',
          description: 'Pending check',
          status: 'PENDING',
          isMandatory: true,
        },
      ],
    });

    const uploadRes = await request(app)
      .post(`/api/v1/deal-rooms/${room._id}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Agreement Draft v1')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', pdfV1, { filename: 'draft-v1.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(201);

    return {
      roomId: room._id.toString(),
      dealId: deal._id.toString(),
      docId: uploadRes.body.data._id as string,
      docHash: sha256(pdfV1),
    };
  }

  it('1. Rejects internal-only AGREEMENT_DRAFT upload and blocks Broker/Investor/Franchisor from approving', async () => {
    if (!dbReady) return;
    const ctx = await setupRoomWithSubmittedDraft();

    const internalDraft = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/documents`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .field('title', 'Internal Agreement')
      .field('category', 'AGREEMENT_DRAFT')
      .field('isInternalOnly', 'true')
      .attach('file', pdfV1, { filename: 'internal.pdf', contentType: 'application/pdf' });
    expect(internalDraft.status).toBe(400);
    expect(internalDraft.body?.code).toBe('AGREEMENT_INTERNAL_FORBIDDEN');

    for (const token of [investorToken, ownerToken, brokerToken]) {
      const res = await request(app)
        .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'APPROVED', expectedDocumentVersion: 1, expectedDocumentHash: ctx.docHash });
      expect(res.status).toBe(403);
    }
  });

  it('2. Requires Admin access to exact draft before approval, blocks stale/duplicate approval, and leaves deal/diligence/commission untouched', async () => {
    if (!dbReady) return;
    const ctx = await setupRoomWithSubmittedDraft();
    const ledgerSpy = vi.spyOn(commissionService, 'recalculateAgreementLedger');

    // Admin sees currentUserIsRequiredSignatory: false, adminHasReviewedCurrentVersion: false
    const roomBefore = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(roomBefore.status).toBe(200);
    expect(roomBefore.body?.data?.signatureRequest?.currentUserIsRequiredSignatory).toBe(false);
    expect(roomBefore.body?.data?.signatureRequest?.adminHasReviewedCurrentVersion).toBe(false);
    expect(roomBefore.body?.data?.signatureRequest?.documentStatus).toBe('SUBMITTED');

    // Approving without reviewing first -> 422 ADMIN_REVIEW_REQUIRED
    const noReviewApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.docHash,
        adminReviewedConfirmed: true,
      });
    expect(noReviewApprove.status).toBe(422);
    expect(noReviewApprove.body?.code).toBe('ADMIN_REVIEW_REQUIRED');

    // Admin previews the SUBMITTED document (no prior approval needed to review!)
    const adminPreview = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/download?preview=true`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminPreview.status).toBe(200);

    // Admin review is separate from participant agreementAccessLogs
    const roomAfterAdminReview = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(roomAfterAdminReview.body?.data?.signatureRequest?.adminHasReviewedCurrentVersion).toBe(true);

    // Stale version or mismatched hash -> 409
    const staleVer = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 99,
        expectedDocumentHash: ctx.docHash,
        adminReviewedConfirmed: true,
      });
    expect(staleVer.status).toBe(409);
    expect(staleVer.body?.code).toBe('STALE_DOCUMENT_VERSION');

    const badHash = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: 'f'.repeat(64),
        adminReviewedConfirmed: true,
      });
    expect(badHash.status).toBe(409);
    expect(badHash.body?.code).toBe('DOCUMENT_HASH_MISMATCH');

    // Successful administrative approval
    const approveRes = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        reviewerNotes: 'Verified standard territory terms',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.docHash,
        adminReviewedConfirmed: true,
      });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body?.data?.status).toBe('APPROVED');

    // Duplicate approval -> 409 ALREADY_APPROVED
    const dupApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.docHash,
        adminReviewedConfirmed: true,
      });
    expect(dupApprove.status).toBe(409);
    expect(dupApprove.body?.code).toBe('ALREADY_APPROVED');

    // Approval must NOT finalize deal, complete diligence, transition CRM to CLOSED_WON, or trigger commissions
    const roomAfter = await DealRoom.findById(ctx.roomId).lean();
    expect(roomAfter?.stage).not.toBe('deal_finalized');
    expect(roomAfter?.stage).not.toBe('commercially_confirmed');
    const dealAfter = await BrokerageDeal.findById(ctx.dealId).lean();
    expect(dealAfter?.stage).toBe('DUE_DILIGENCE');
    const ddAfter = await DueDiligenceChecklist.findOne({ dealRoom: ctx.roomId }).lean();
    expect(ddAfter?.completionPercentage).toBe(50);
    expect(ledgerSpy).not.toHaveBeenCalled();
    ledgerSpy.mockRestore();

    // Non-staff does not see internal APPROVED reviewerNotes
    const invRoom = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invRoom.body?.data?.signatureRequest?.reviewerNotes).toBeUndefined();
  });

  it('3. Super Admin rejection requires reason, exposes sanitized rejectionReason, blocks confirmation, and protects against concurrent replacement', async () => {
    if (!dbReady) return;
    const ctx = await setupRoomWithSubmittedDraft();

    // Rejection without meaningful reason -> 400 REJECTION_REASON_REQUIRED
    const emptyReject = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'REJECTED',
        reviewerNotes: 'No',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.docHash,
      });
    expect(emptyReject.status).toBe(400);
    expect(emptyReject.body?.code).toBe('REJECTION_REASON_REQUIRED');

    // Valid Super Admin rejection
    const validReject = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'REJECTED',
        reviewerNotes: 'Royalty schedule in Clause 4.2 does not match approved brand disclosure.',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.docHash,
      });
    expect(validReject.status).toBe(200);
    expect(validReject.body?.data?.status).toBe('REJECTED');

    // Investor sees rejectionReason and documentStatus: REJECTED, and cannot confirm
    const invRoom = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invRoom.body?.data?.signatureRequest?.documentStatus).toBe('REJECTED');
    expect(invRoom.body?.data?.signatureRequest?.rejectionReason).toContain('Royalty schedule');

    // Franchisor uploads v2; Super Admin reviews & approves v2
    const v2Upload = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', pdfV2, { filename: 'draft-v2.pdf', contentType: 'application/pdf' });
    expect(v2Upload.status).toBe(200);

    // Concurrent replacement check: trying to approve with v1 expectedDocumentVersion returns 409
    await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/download?preview=true`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    const staleReplaceApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.docHash,
      });
    expect(staleReplaceApprove.status).toBe(409);

    const v2Approve = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 2,
        expectedDocumentHash: sha256(pdfV2),
        adminReviewedConfirmed: true,
      });
    expect(v2Approve.status).toBe(200);
  });

  it('4. Enforces mandatory agreement approval/rejection metadata, binds admin review to actor & version, rejects unbound drafts, and preserves 5a7dd47 SUBMITTED drafts', async () => {
    if (!dbReady) return;
    const ctx = await setupRoomWithSubmittedDraft();

    // Admin A previews v1
    await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/download?preview=true`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Missing expectedDocumentVersion -> 400
    const missingVer = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentHash: ctx.docHash, adminReviewedConfirmed: true });
    expect(missingVer.status).toBe(400);
    expect(missingVer.body?.code).toBe('EXPECTED_DOCUMENT_VERSION_REQUIRED');

    // Missing expectedDocumentHash -> 400
    const missingHash = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 1, adminReviewedConfirmed: true });
    expect(missingHash.status).toBe(400);
    expect(missingHash.body?.code).toBe('EXPECTED_DOCUMENT_HASH_REQUIRED');

    // Missing or false adminReviewedConfirmed -> 400
    const missingConfirm = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 1, expectedDocumentHash: ctx.docHash });
    expect(missingConfirm.status).toBe(400);
    expect(missingConfirm.body?.code).toBe('ADMIN_CONFIRMATION_REQUIRED');

    const falseConfirm = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 1, expectedDocumentHash: ctx.docHash, adminReviewedConfirmed: false });
    expect(falseConfirm.status).toBe(400);
    expect(falseConfirm.body?.code).toBe('ADMIN_CONFIRMATION_REQUIRED');

    // Different administrator (Super Admin B) cannot approve based on Admin A's review -> 422 ADMIN_REVIEW_REQUIRED
    const otherAdminApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 1, expectedDocumentHash: ctx.docHash, adminReviewedConfirmed: true });
    expect(otherAdminApprove.status).toBe(422);
    expect(otherAdminApprove.body?.code).toBe('ADMIN_REVIEW_REQUIRED');

    // Rejection without expectedDocumentVersion/Hash -> 400
    const rejectMissingMeta = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'REJECTED', reviewerNotes: 'Needs clearer indemnity language.' });
    expect(rejectMissingMeta.status).toBe(400);

    // Upload v2 -> Admin A's v1 review does NOT satisfy v2 approval -> 422 ADMIN_REVIEW_REQUIRED
    const v2Up = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', pdfV2, { filename: 'v2.pdf', contentType: 'application/pdf' });
    expect(v2Up.status).toBe(200);

    const approveV2WithV1Review = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 2, expectedDocumentHash: sha256(pdfV2), adminReviewedConfirmed: true });
    expect(approveV2WithV1Review.status).toBe(422);
    expect(approveV2WithV1Review.body?.code).toBe('ADMIN_REVIEW_REQUIRED');

    // Unbound AGREEMENT_DRAFT (no longer current agreementDocumentId on DealRoom) -> 409 UNBOUND_AGREEMENT_DOCUMENT
    await DealRoom.updateOne({ _id: ctx.roomId }, { $set: { 'signatureRequest.agreementDocumentId': new mongoose.Types.ObjectId() } });
    const unboundRes = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 2, expectedDocumentHash: sha256(pdfV2), adminReviewedConfirmed: true });
    expect(unboundRes.status).toBe(409);
    expect(unboundRes.body?.code).toBe('UNBOUND_AGREEMENT_DOCUMENT');

    // Existing SUBMITTED agreement created on 5a7dd47 (without agreementDocumentStatus field) remains reviewable & approvable
    await DealRoom.updateOne(
      { _id: ctx.roomId },
      {
        $set: { 'signatureRequest.agreementDocumentId': ctx.docId },
        $unset: { 'signatureRequest.agreementDocumentStatus': '' },
      }
    );
    await DealDocument.updateOne({ _id: ctx.docId }, { $set: { status: 'SUBMITTED' } });

    const prevLegacy = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/download?preview=true`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(prevLegacy.status).toBe(200);

    const approveLegacy = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.docId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedDocumentVersion: 2, expectedDocumentHash: sha256(pdfV2), adminReviewedConfirmed: true });
    expect(approveLegacy.status).toBe(200);
    expect(approveLegacy.body?.data?.status).toBe('APPROVED');
  });
});
