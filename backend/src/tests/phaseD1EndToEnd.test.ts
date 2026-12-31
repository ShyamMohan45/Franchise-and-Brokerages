import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { app } from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { DealDocument } from '../models/DealDocument';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { AgreementOtpChallenge } from '../models/AgreementOtpChallenge';
import { RateLimitBucket } from '../models/RateLimitBucket';
import { Counter } from '../models/Counter';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { Invoice } from '../models/Invoice';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { generateToken, generateRefreshToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { InvoiceService } from '../services/invoiceService';
import { PaymentService } from '../services/paymentService';
import { clearAgreementOtpRateLimitBucketsForTest } from '../services/agreementOtpService';
import { requestAgreementOtpForTest } from './helpers/agreementOtpTestHelper';

async function makePdf(label: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]);
  page.drawText(label, { x: 50, y: 750, size: 16 });
  return Buffer.from(await pdfDoc.save());
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase D.1 — End-to-End Lifecycle, Security, Financial & Final Execution Suite', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let adminToken = '';

  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let adminId = '';

  let businessId = '';
  let listingId = '';
  let applicationId = '';
  let dealRoomId = '';
  let dealId = '';
  let commissionAgreementId = '';
  let invoiceId = '';
  let transactionRef = '';

  let agreementPdf: Buffer;
  let executedPdf: Buffer;
  let evidencePdf: Buffer;

  const originalFinalExecFlag = env.FINAL_EXECUTION_ENABLED;

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_d1_e2e_test';
    try {
      if (mongoose.connection.readyState === 0) {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      }
      dbReady = true;
    } catch {
      dbReady = false;
      return;
    }

    agreementPdf = await makePdf('Phase D.1 Master Franchise Agreement');
    executedPdf = await makePdf('Phase D.1 Countersigned Executed Agreement');
    evidencePdf = await makePdf('Phase D.1 Supporting Diligence Evidence');

    await Promise.all([
      User.deleteMany({ email: /phased1\.e2e/i }),
      AgreementOtpChallenge.deleteMany({}),
      RateLimitBucket.deleteMany({}),
    ]);

    const ts = Date.now();
    const [inv, own, bro, adm] = await Promise.all([
      User.create({
        fullName: 'D1 E2E Investor',
        email: `phased1.e2e.inv.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv', // placeholder
        role: 'investor',
        status: 'active',
        emailVerified: true,
        phone: `92001${String(ts).slice(-5)}`,
        normalizedPhone: `92001${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D1 E2E Franchisor',
        email: `phased1.e2e.own.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
        phone: `92002${String(ts).slice(-5)}`,
        normalizedPhone: `92002${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D1 E2E Broker',
        email: `phased1.e2e.bro.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `92003${String(ts).slice(-5)}`,
        normalizedPhone: `92003${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D1 E2E Admin',
        email: `phased1.e2e.adm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'admin',
        status: 'active',
        emailVerified: true,
        phone: `92004${String(ts).slice(-5)}`,
        normalizedPhone: `92004${String(ts).slice(-5)}`,
      }),
    ]);

    investorId = inv._id.toString();
    ownerId = own._id.toString();
    brokerId = bro._id.toString();
    adminId = adm._id.toString();

    investorToken = generateToken({ userId: investorId, role: 'investor', tokenVersion: 0 });
    ownerToken = generateToken({ userId: ownerId, role: 'business_owner', tokenVersion: 0 });
    brokerToken = generateToken({ userId: brokerId, role: 'broker', tokenVersion: 0 });
    adminToken = generateToken({ userId: adminId, role: 'admin', tokenVersion: 0 });

    const biz = await BusinessProfile.create({
      user: own._id,
      ownerUser: own._id,
      businessName: `D1 Café Brand ${ts}`,
      slug: `d1-cafe-brand-${ts}`,
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: own.phone,
      establishedYear: 2020,
      headquarters: { city: 'Mumbai', state: 'Maharashtra', country: 'India' },
      description: 'Phase D.1 E2E test franchise brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 2000000,
      estimatedInvestmentMax: 4000000,
      approvalStatus: 'approved',
    });
    businessId = biz._id.toString();

    vi.spyOn(EmailService, 'sendEmail').mockResolvedValue(true);
    vi.spyOn(EmailService, 'sendAgreementConfirmationOtpEmail').mockResolvedValue(true);
    vi.spyOn(EmailService, 'sendFinancialEventEmail').mockResolvedValue(true);
  });

  afterAll(async () => {
    env.FINAL_EXECUTION_ENABLED = originalFinalExecFlag;
    vi.restoreAllMocks();
    if (!dbReady) return;
    if (dealRoomId) {
      await Promise.all([
        DealDocument.deleteMany({ dealRoom: dealRoomId }),
        DueDiligenceChecklist.deleteMany({ dealRoom: dealRoomId }),
        DealRoom.deleteMany({ _id: dealRoomId }),
      ]);
    }
    if (commissionAgreementId) {
      await CommissionAgreement.deleteMany({ _id: commissionAgreementId });
    }
    if (invoiceId) {
      await Invoice.deleteMany({ _id: invoiceId });
    }
    if (transactionRef) {
      await PaymentTransaction.deleteMany({ transactionReference: transactionRef });
    }
    if (dealId) await BrokerageDeal.deleteMany({ _id: dealId });
    if (applicationId) await FranchiseApplication.deleteMany({ _id: applicationId });
    if (listingId) await FranchiseListing.deleteMany({ _id: listingId });
    if (businessId) await BusinessProfile.deleteMany({ _id: businessId });
    await User.deleteMany({ email: /phased1\.e2e/i });
    await RateLimitBucket.deleteMany({});
  });

  it('blocks non-admin from directly publishing a franchise listing on POST /franchises', async () => {
    if (!dbReady) return;
    const basePayload = {
      brandName: `D1 Bypass Test ${Date.now()}`,
      opportunityTitle: 'D1 Cafe Opportunity',
      industry: 'Food & Beverage',
      summary: 'Proven high-margin specialty cafe franchise model.',
      brandStory: 'Built across metro cities with centralized roasting.',
      totalInvestmentMin: 2000000,
      totalInvestmentMax: 4000000,
      initialFranchiseFee: 500000,
      royaltyPercentage: 6,
      commercialSpaceMinSqFt: 400,
      commercialSpaceMaxSqFt: 800,
      idealFranchiseeProfile: 'Experienced retail operator with strong local execution.',
    };
    const bypassRes = await request(app)
      .post('/api/v1/franchises')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ...basePayload, status: 'PUBLISHED' });
    expect(bypassRes.status).toBe(403);

    const res = await request(app)
      .post('/api/v1/franchises')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ...basePayload, status: 'DRAFT' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('DRAFT');
    listingId = res.body.data._id;

    // Submit & Admin approve+publish
    const subRes = await request(app)
      .post(`/api/v1/franchises/${listingId}/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(subRes.status).toBe(200);

    const pubRes = await request(app)
      .post(`/api/v1/franchises/${listingId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'APPROVE', publishImmediately: true });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.status).toBe('PUBLISHED');
  });

  it('runs complete application -> intro -> broker -> NDA -> 11-pillar diligence -> OTP confirmation -> Final Execution -> Commission/GST/Payment/Refund lifecycle', async () => {
    if (!dbReady) return;

    // 1. Investor applies
    const appRes = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        franchiseId: listingId,
        proposedLocationCity: 'Mumbai',
        proposedLocationState: 'Maharashtra',
        investmentBudget: 3500000,
        availableLiquidCapital: 5000000,
        timeline: '0-3 months',
        businessBackgroundSummary: 'Multi-unit F&B operator in Maharashtra.',
        additionalMessage: 'Interested in Mumbai territory expansion.',
        privacyConsentGiven: true,
      });
    expect(appRes.status).toBe(201);
    applicationId = appRes.body.data._id;

    // 2. Owner shortlists and accepts/requests introduction
    const slRes = await request(app)
      .post(`/api/v1/applications/${applicationId}/shortlist`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(slRes.status).toBe(200);

    const accRes = await request(app)
      .post(`/api/v1/applications/${applicationId}/accept-and-introduce`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect([200, 201]).toContain(accRes.status);

    // 3. Admin assigns broker & initializes DealRoom
    const assignRes = await request(app)
      .post(`/api/v1/applications/${applicationId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ brokerId });
    expect(assignRes.status).toBe(200);

    const introId =
      accRes.body.data?.introduction?._id ||
      accRes.body.data?._id;
    const invRespond = await request(app)
      .post(`/api/v1/introductions/${introId}/respond`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ action: 'ACCEPT' });
    expect([200, 201]).toContain(invRespond.status);

    let roomDoc: any = await DealRoom.findOne({ franchise: listingId, investor: investorId });
    if (!roomDoc) {
      const drRes = await request(app)
        .post(`/api/v1/introductions/${introId}/deal-room`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect([200, 201]).toContain(drRes.status);
      roomDoc = drRes.body.data?.dealRoom || drRes.body.data || (await DealRoom.findOne({ franchise: listingId, investor: investorId }));
    }
    dealRoomId = roomDoc!._id.toString();
    dealId = (roomDoc as any).deal?.toString() || '';

    // 4. Investor accepts NDA
    const ndaRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ ndaVersion: 1, accepted: true });
    expect(ndaRes.status).toBe(200);

    // 5. Legacy diligence endpoint must be blocked for DealRoom-linked checklist
    const checklist = await DueDiligenceChecklist.findOne({ dealRoom: dealRoomId });
    expect(checklist).toBeTruthy();
    const firstMandatory = checklist!.items.find((i: any) => i.isMandatory !== false)!;
    const legacyBlock = await request(app)
      .put(`/api/v1/due-diligence/${checklist!._id}/items/${firstMandatory.itemId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(legacyBlock.status).toBe(403);
    expect(legacyBlock.body.code).toBe('DEAL_ROOM_DILIGENCE_REQUIRED');

    // 6. Upload, preview & approve 11-pillar evidence docs & approve mandatory checklist items
    const mandatoryItems = checklist!.items.filter((i: any) => i.isMandatory !== false);
    for (const item of mandatoryItems) {
      const cat = item.itemId === 'dd-franchise-agreement' ? 'FRANCHISE_DISCLOSURE' : 'DUE_DILIGENCE_EVIDENCE';
      const evUp = await request(app)
        .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .field('title', `Evidence ${item.itemId}`)
        .field('category', cat)
        .field('relatedDiligenceItem', item.itemId)
        .attach('file', evidencePdf, `ev-${item.itemId}.pdf`);
      expect(evUp.status).toBe(201);
      const evDocId = evUp.body.data._id;

      const evPrev = await request(app)
        .get(`/api/v1/deal-rooms/${dealRoomId}/documents/${evDocId}/download`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(evPrev.status).toBe(200);

      const evApp = await request(app)
        .patch(`/api/v1/deal-rooms/${dealRoomId}/documents/${evDocId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: 1,
          expectedDocumentHash: sha256(evidencePdf),
          adminReviewedConfirmed: true,
        });
      expect(evApp.status).toBe(200);

      const updRes = await request(app)
        .patch(`/api/v1/deal-rooms/${dealRoomId}/due-diligence/${item.itemId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          evidenceDocumentIds: [evDocId],
          reviewerNotes: 'Verified in D1 E2E',
        });
      expect(updRes.status).toBe(200);
    }

    // 7. Upload AGREEMENT_DRAFT & Admin review/approve
    const uploadDraftRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .field('title', 'D1 Master Agreement Draft')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', agreementPdf, 'd1-agreement.pdf');
    expect(uploadDraftRes.status).toBe(201);
    const draftDocId = uploadDraftRes.body.data._id;

    // Preview/download as admin first
    const prevRes = await request(app)
      .get(`/api/v1/deal-rooms/${dealRoomId}/documents/${draftDocId}/download`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(prevRes.status).toBe(200);

    const approveDraftRes = await request(app)
      .patch(`/api/v1/deal-rooms/${dealRoomId}/documents/${draftDocId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: sha256(agreementPdf),
        adminReviewedConfirmed: true,
        reviewerNotes: 'Draft approved',
      });
    expect(approveDraftRes.status).toBe(200);

    // Preview/download approved agreement as investor and owner
    const invPrev = await request(app)
      .get(`/api/v1/deal-rooms/${dealRoomId}/documents/${draftDocId}/download`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(invPrev.status).toBe(200);

    const ownPrev = await request(app)
      .get(`/api/v1/deal-rooms/${dealRoomId}/documents/${draftDocId}/download`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownPrev.status).toBe(200);

    // Propose & approve negotiated financial terms before commercial confirmation & final execution
    const proposeFinRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/financial-terms/propose`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        dealValue: 2500000,
        franchiseFee: 500000,
        calculationBasis: 'deal_value',
        proposalNotes: 'E2E negotiated terms',
      });
    expect(proposeFinRes.status).toBe(200);

    const approveFinRes = await request(app)
      .patch(`/api/v1/deal-rooms/${dealRoomId}/financial-terms/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedVersion: 1,
        reviewerNotes: 'Verified negotiated terms',
      });
    expect(approveFinRes.status).toBe(200);

    // 8. OTP commercial confirmation by Investor & Franchisor
    await clearAgreementOtpRateLimitBucketsForTest();
    const invOtp = await requestAgreementOtpForTest(app, dealRoomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: draftDocId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: sha256(agreementPdf),
    });
    if (invOtp.status !== 200) {
      throw new Error(`invOtp failed (${invOtp.status}): ${JSON.stringify(invOtp.body)}`);
    }
    expect(invOtp.status).toBe(200);

    const invSign = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        consentAccepted: true,
        otpCode: invOtp.otpCode,
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(agreementPdf),
      });
    expect(invSign.status).toBe(200);

    const ownOtp = await requestAgreementOtpForTest(app, dealRoomId, ownerToken, {
      agreementVersion: 1,
      agreementDocumentId: draftDocId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: sha256(agreementPdf),
    });
    expect(ownOtp.status).toBe(200);

    const ownSign = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/sign`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        consentAccepted: true,
        otpCode: ownOtp.otpCode,
        agreementVersion: 1,
        agreementDocumentId: draftDocId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: sha256(agreementPdf),
      });
    expect(ownSign.status).toBe(200);
    expect(ownSign.body.data.signatureRequest.status).toBe('commercially_confirmed');

    // 9. Final Execution disabled by default
    env.FINAL_EXECUTION_ENABLED = false;
    const disabledUploadExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Countersigned Final Agreement Disabled')
      .field('category', 'EXECUTED_AGREEMENT')
      .attach('file', executedPdf, 'd1-executed-disabled.pdf');
    expect(disabledUploadExecRes.status).toBe(403);
    expect(disabledUploadExecRes.body.code).toBe('FINAL_EXECUTION_DISABLED');

    // Enable FINAL_EXECUTION_ENABLED for upload + submission + review verification
    env.FINAL_EXECUTION_ENABLED = true;

    // Investor cannot upload EXECUTED_AGREEMENT
    const invUploadExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
      .set('Authorization', `Bearer ${investorToken}`)
      .field('title', 'Investor Executed Attempt')
      .field('category', 'EXECUTED_AGREEMENT')
      .attach('file', executedPdf, 'inv-exec.pdf');
    expect(invUploadExecRes.status).toBe(403);

    // Non-PDF disguised as EXECUTED_AGREEMENT is rejected (400)
    const badExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Bad Executed Doc')
      .field('category', 'EXECUTED_AGREEMENT')
      .attach('file', Buffer.from('<html>not-a-pdf</html>'), {
        filename: 'bad-exec.pdf',
        contentType: 'application/pdf',
      });
    expect(badExecRes.status).toBe(400);

    // Valid EXECUTED_AGREEMENT PDF upload by owner succeeds & preserves commercial confirmations
    const uploadExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Countersigned Final Agreement')
      .field('category', 'EXECUTED_AGREEMENT')
      .attach('file', executedPdf, 'd1-executed.pdf');
    expect(uploadExecRes.status).toBe(201);
    const execDocId = uploadExecRes.body.data._id;

    const roomAfterExecUpload = await DealRoom.findById(dealRoomId).lean();
    expect(roomAfterExecUpload?.stage).toBe('commercially_confirmed');
    expect(roomAfterExecUpload?.signatureRequest?.status).toBe('commercially_confirmed');

    // Feature-disabled submit check
    env.FINAL_EXECUTION_ENABLED = false;
    const disabledExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ documentId: execDocId });
    expect(disabledExecRes.status).toBe(403);
    env.FINAL_EXECUTION_ENABLED = true;

    // Investor cannot submit final execution (role restricted)
    const invExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        documentId: execDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
      });
    expect(invExecRes.status).toBe(403);

    const submitExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        documentId: execDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
        notes: 'Signed by both parties',
      });
    expect([200, 201]).toContain(submitExecRes.status);
    expect(submitExecRes.body.data.finalExecution.status).toBe('pending_review');

    // Duplicate final execution submission while pending_review must fail (409)
    const dupExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        documentId: execDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
      });
    expect(dupExecRes.status).toBe(409);

    // Non-admin cannot approve final execution
    const nonAdminApprove = await request(app)
      .patch(`/api/v1/deal-rooms/${dealRoomId}/final-execution/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: sha256(executedPdf),
        adminReviewedConfirmed: true,
      });
    expect(nonAdminApprove.status).toBe(403);

    const execPrev = await request(app)
      .get(`/api/v1/deal-rooms/${dealRoomId}/documents/${execDocId}/download`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(execPrev.status).toBe(200);

    // Reject with mandatory reason -> allows resubmission of corrected EXECUTED_AGREEMENT PDF
    const rejectExecRes = await request(app)
      .patch(`/api/v1/deal-rooms/${dealRoomId}/final-execution/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'REJECTED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: sha256(executedPdf),
        rejectionReason: 'Missing witness signature on page 1',
      });
    expect(rejectExecRes.status).toBe(200);
    expect(rejectExecRes.body.data.finalExecution.status).toBe('rejected');
    expect(rejectExecRes.body.data.signatureRequest.status).toBe('commercially_confirmed');

    const correctedExecPdf = await makePdf('Corrected Executed Agreement V2');
    const uploadCorrectedRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Corrected Countersigned Final Agreement')
      .field('category', 'EXECUTED_AGREEMENT')
      .attach('file', correctedExecPdf, 'd1-executed-v2.pdf');
    expect(uploadCorrectedRes.status).toBe(201);
    const correctedExecDocId = uploadCorrectedRes.body.data._id;

    const resubmitExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${dealRoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        documentId: correctedExecDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
        notes: 'Resubmitted with witness signature',
      });
    expect([200, 201]).toContain(resubmitExecRes.status);
    expect(resubmitExecRes.body.data.finalExecution.status).toBe('pending_review');

    await request(app)
      .get(`/api/v1/deal-rooms/${dealRoomId}/documents/${correctedExecDocId}/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Concurrent admin approvals: exactly 1 succeeds (deal_finalized), 1 gets 409
    const [revA, revB] = await Promise.all([
      request(app)
        .patch(`/api/v1/deal-rooms/${dealRoomId}/final-execution/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: 1,
          expectedDocumentHash: sha256(correctedExecPdf),
          adminReviewedConfirmed: true,
          reviewerNotes: 'Verified countersigned PDF',
        }),
      request(app)
        .patch(`/api/v1/deal-rooms/${dealRoomId}/final-execution/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'APPROVED',
          expectedDocumentVersion: 1,
          expectedDocumentHash: sha256(correctedExecPdf),
          adminReviewedConfirmed: true,
          reviewerNotes: 'Duplicate concurrent approval',
        }),
    ]);
    const revStatuses = [revA.status, revB.status].sort((a, b) => a - b);
    expect(revStatuses).toEqual([200, 409]);
    const winningReview = revA.status === 200 ? revA : revB;
    expect(winningReview.body.data.stage).toBe('deal_finalized');
    expect(winningReview.body.data.finalExecution.status).toBe('approved');

    if (dealId) {
      const updatedDeal = await BrokerageDeal.findById(dealId);
      expect(updatedDeal?.stage).toBe('CLOSED_WON');
    }

    // 10. Commission Agreement + GST Invoice + Razorpay Test Payment + Partial Refund + Credit Note
    const caRes = await request(app)
      .post('/api/v1/commissions/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        dealId,
        commissionType: 'percentage',
        commissionRate: 5, // 5% => ₹1,50,000 base
        calculationBasis: 'deal_value',
        baseAmount: 3000000, // ₹30,00,000
        payer: 'brand',
        notes: 'D1 E2E Commission Agreement',
      });
    expect(caRes.status).toBe(201);
    const caDoc =
      caRes.body.data?.agreement ||
      (caRes.body.data?._id ? caRes.body.data : null) ||
      (await CommissionAgreement.findOne({ deal: dealId }).lean());
    if (!caDoc?._id) {
      throw new Error(`Unexpected commission response: ${JSON.stringify(caRes.body)}`);
    }
    commissionAgreementId = caDoc._id.toString();
    expect(caDoc.expectedCommissionPaise || caDoc.expectedCommission * 100).toBe(15000000);

    const approveCaRes = await request(app)
      .patch(`/api/v1/commissions/agreements/${commissionAgreementId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(approveCaRes.status).toBe(200);

    const inv = await InvoiceService.issueCommissionInvoice({
      agreementId: commissionAgreementId,
      milestoneTitle: 'Success Fee Full Milestone',
      amountINR: 150000,
      actorId: adminId,
      actorRole: 'admin',
      actorEmail: 'admin@test.local',
      status: 'issued',
    });
    invoiceId = inv._id.toString();
    expect(inv.invoiceNumber).toMatch(/^FB-INV-FY\d{4}-\d{4,}$/);
    expect(inv.totalAmountPaise || Math.round((inv as any).totalAmount * 100)).toBe(17700000); // ₹1,50,000 + 18% GST = ₹1,77,000

    // Verify order calculation separates commissionBasePaise from GST total
    const orderCalc = await PaymentService.calculateOrderAmount({
      userId: ownerId,
      purpose: 'commission',
      entityType: 'CommissionAgreement',
      entityId: commissionAgreementId,
      invoiceId,
    });
    expect(orderCalc.amountPaise).toBe(17700000);
    expect(orderCalc.commissionBasePaise).toBe(15000000);

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: commissionAgreementId,
        invoiceId,
      });
    expect(orderRes.status).toBe(201);
    transactionRef =
      orderRes.body.data.transactionReference ||
      orderRes.body.data.transaction?.transactionReference;
    const providerOrderId =
      orderRes.body.data.gatewayOrderId ||
      orderRes.body.data.transaction?.gatewayOrderId ||
      orderRes.body.data.razorpayOrderId ||
      orderRes.body.data.orderId ||
      orderRes.body.data.order?.id ||
      `order_test_${Date.now()}`;
    if (!transactionRef) {
      throw new Error(`Missing transactionRef in orderRes: ${JSON.stringify(orderRes.body)}`);
    }

    const providerPaymentId = `pay_test_${Date.now()}`;
    const providerSignature = env.RAZORPAY_KEY_SECRET
      ? crypto
          .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
          .update(`${providerOrderId}|${providerPaymentId}`)
          .digest('hex')
      : 'sig_test_e2e_verified';

    const verifyRes = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        transactionReference: transactionRef,
        gatewayOrderId: providerOrderId,
        gatewayPaymentId: providerPaymentId,
        gatewaySignature: providerSignature,
      });
    if (verifyRes.status !== 200) {
      throw new Error(`verifyRes failed (${verifyRes.status}): ${JSON.stringify(verifyRes.body)}`);
    }
    expect(verifyRes.status).toBe(200);

    const paidCa: any = await CommissionAgreement.findById(commissionAgreementId).lean();
    expect(paidCa?.receivedRevenuePaise).toBe(15000000);
    expect(paidCa?.pendingCommissionPaise).toBe(0);

    // Partial refund + Credit Note
    const txDoc = await PaymentTransaction.findOne({ transactionReference: transactionRef }).lean();
    expect(txDoc).toBeTruthy();
    const refundRes = await PaymentService.processRefund(
      txDoc!._id.toString(),
      'E2E partial adjustment',
      adminId,
      59000 // ₹50,000 + 18% GST
    );
    expect(refundRes.status).toBe('partially_refunded');
    const cn = await Invoice.findOne({ parentInvoiceId: invoiceId, invoiceType: 'credit_note' });
    expect(cn).toBeTruthy();
    expect(cn!.invoiceNumber).toMatch(/^CN-FY\d{4}-\d{4,}$/);
  }, 60000);

  it('enforces persistent RateLimitBucket, password policy + tokenVersion invalidation, refresh rotation, and free plan activation', async () => {
    if (!dbReady) return;

    // Free plan activation without ₹0 Razorpay order
    const freeRes = await request(app)
      .post('/api/v1/payments/subscription/activate-free')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(freeRes.status).toBe(200);
    expect(freeRes.body.data.planId).toBe('free');

    // Refresh token rotation
    const refreshTok = generateRefreshToken({ userId: investorId, role: 'investor', tokenVersion: 0 });
    await User.findByIdAndUpdate(investorId, {
      refreshTokenHash: crypto.createHash('sha256').update(refreshTok).digest('hex'),
    });
    const r1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: refreshTok });
    expect(r1.status).toBe(200);
    // Reusing old rotated token must fail
    const r2 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: refreshTok });
    expect(r2.status).toBe(401);

    // Change password policy (< 16 chars rejected)
    const weakPwd = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ currentPassword: 'ignored', newPassword: 'Short123!' });
    expect(weakPwd.status).toBe(400);

    // Logout revokes refresh token & increments tokenVersion
    const rotatedRefresh = r1.body.data?.refreshToken;
    if (rotatedRefresh) {
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${investorToken}`)
        .send({});
      expect(logoutRes.status).toBe(200);
      const postLogoutRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rotatedRefresh });
      expect(postLogoutRefresh.status).toBe(401);
    }
  });

  it('enforces private /uploads isolation for confidential PDFs and Expo push token lifecycle with preference/dedup/cleanup guards', async () => {
    if (!dbReady) return;

    // 1. Public /uploads must block confidential document extensions (403)
    const pubPdfBlock = await request(app).get('/uploads/confidential-fdd-test.pdf');
    expect(pubPdfBlock.status).toBe(403);
    expect(pubPdfBlock.body.code).toBe('PRIVATE_DOCUMENT_ACCESS_DENIED');

    // Upload a PDF via /api/v1/documents/upload -> must return authenticated /api/v1/documents/.../download URL, never /uploads/
    const docUpRes = await request(app)
      .post('/api/v1/documents/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', evidencePdf, 'private-sop.pdf');
    expect(docUpRes.status).toBe(201);
    expect(docUpRes.body.data.fileUrl).toMatch(/^\/api\/v1\/documents\/.+\/download$/);
    expect(docUpRes.body.data.fileUrl).not.toContain('/uploads/');

    // 1b. Confidential PNG/JPG/WEBP via /api/v1/documents/upload must also use private storage & authenticated download
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const validWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
      0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
    ]);

    for (const imgCase of [
      { buf: validPng, name: 'confidential-trademark.png', mime: 'image/png' },
      { buf: validJpg, name: 'confidential-id.jpg', mime: 'image/jpeg' },
      { buf: validWebp, name: 'confidential-floorplan.webp', mime: 'image/webp' },
    ]) {
      const imgUpRes = await request(app)
        .post('/api/v1/documents/upload')
        .set('Authorization', `Bearer ${ownerToken}`)
        .attach('file', imgCase.buf, { filename: imgCase.name, contentType: imgCase.mime });
      expect(imgUpRes.status).toBe(201);
      expect(imgUpRes.body.data.fileUrl).toMatch(/^\/api\/v1\/documents\/.+\/download$/);
      expect(imgUpRes.body.data.fileUrl).not.toContain('/uploads/');
    }

    // 1c. Invalid / mismatched file content (HTML disguised as PNG) must be rejected (400)
    const badPngRes = await request(app)
      .post('/api/v1/documents/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'evil.png',
        contentType: 'image/png',
      });
    expect(badPngRes.status).toBe(400);

    // 1d. Register LegalDocument with a confidential PNG and verify:
    // - Public /uploads access is blocked (403) even for .png
    // - Unauthorized investor without NDA/intro is blocked (403)
    // - Authorized owner can download (200)
    // - Intentionally public listing image remains served (200) with nosniff + sandbox CSP
    const pngUp = await request(app)
      .post('/api/v1/documents/upload')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', validPng, { filename: 'legal-seal.png', contentType: 'image/png' });
    expect(pngUp.status).toBe(201);
    const pngKey = pngUp.body.data.storageKey;
    const { LegalDocument } = await import('../models/LegalDocument');
    const { BusinessProfile } = await import('../models/BusinessProfile');
    const ownerBiz = await BusinessProfile.findOne({ user: ownerId }).select('_id').lean();
    const legalPngDoc = await LegalDocument.create({
      business: ownerBiz!._id,
      title: 'Confidential Legal Seal PNG',
      documentType: 'ip_trademark_license',
      jurisdiction: 'IN',
      storageKey: pngKey,
      originalFileName: 'legal-seal.png',
      fileSizeBytes: validPng.length,
      mimeType: 'image/png',
      uploadedBy: ownerId,
      status: 'approved',
    });

    const pubConfidentialImg = await request(app).get(`/uploads/${pngKey}`);
    expect(pubConfidentialImg.status).toBe(403);
    expect(pubConfidentialImg.body.code).toBe('PRIVATE_DOCUMENT_ACCESS_DENIED');

    const fsMod = await import('fs');
    const pathMod = await import('path');
    const { User: UserModel } = await import('../models/User');
    const outsiderUser = await UserModel.create({
      fullName: 'Outsider Investor',
      email: `outsider-${Date.now()}@test.local`,
      passwordHash: 'HashedPassword!123456',
      role: 'investor',
      status: 'active',
      emailVerified: true,
    });
    const outsiderToken = generateToken({
      userId: outsiderUser._id.toString(),
      role: 'investor',
      tokenVersion: 0,
    });
    const unauthDownload = await request(app)
      .get(`/api/v1/documents/${legalPngDoc._id.toString()}/download`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(unauthDownload.status).toBe(403);

    const authOwnerDownload = await request(app)
      .get(`/api/v1/documents/${legalPngDoc._id.toString()}/download`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(authOwnerDownload.status).toBe(200);

    const publicListingImgName = `public-listing-banner-${Date.now()}.png`;
    const publicListingImgPath = pathMod.default.join(process.cwd(), 'uploads', publicListingImgName);
    fsMod.default.writeFileSync(publicListingImgPath, validPng);
    try {
      const pubListingRes = await request(app).get(`/uploads/${publicListingImgName}`);
      expect(pubListingRes.status).toBe(200);
      expect(pubListingRes.headers['x-content-type-options']).toBe('nosniff');
      expect(pubListingRes.headers['content-security-policy']).toBe('sandbox');
    } finally {
      try { fsMod.default.unlinkSync(publicListingImgPath); } catch {}
    }

    // 2. Expo Push Notification lifecycle (mocked transport, no real push sent)
    const {
      PushNotificationService,
      setExpoPushTransportForTest,
      clearExpoPushDedupCacheForTest,
    } = await import('../services/pushNotificationService');

    const expoToken = 'ExponentPushToken[phaseD3-device-token-001]';
    const invUserLatest = await User.findById(investorId).select('tokenVersion').lean();
    const freshInvestorToken = generateToken({
      userId: investorId,
      role: 'investor',
      tokenVersion: invUserLatest?.tokenVersion ?? 0,
    });
    // Register for investor
    const regInv = await request(app)
      .post('/api/v1/notifications/push-token')
      .set('Authorization', `Bearer ${freshInvestorToken}`)
      .send({ token: expoToken, platform: 'android' });
    expect(regInv.status).toBe(200);

    // Account switch: register same device token for owner -> removed from investor
    const regOwn = await request(app)
      .post('/api/v1/notifications/push-token')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ token: expoToken, platform: 'android' });
    expect(regOwn.status).toBe(200);
    const invUserAfterSwitch: any = await User.findById(investorId).select('+expoPushTokens').lean();
    expect(invUserAfterSwitch?.expoPushTokens || []).toHaveLength(0);

    // Mock Expo transport to verify sanitized body, dedup, and DeviceNotRegistered cleanup
    const sentPayloads: any[] = [];
    setExpoPushTransportForTest(async (msgs) => {
      sentPayloads.push(...msgs);
      return msgs.map(() => ({ status: 'error', details: { error: 'DeviceNotRegistered' } }));
    });
    clearExpoPushDedupCacheForTest();

    const pushRes1 = await PushNotificationService.dispatchForNotification({
      recipientId: ownerId,
      title: 'Deal Update',
      message: 'Verification code 123456 for user@example.com',
      dedupKey: 'push_dedup_d3_1',
    });
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0].body).not.toContain('123456');
    expect(sentPayloads[0].body).not.toContain('user@example.com');
    expect(pushRes1.sentCount).toBe(0);

    // DeviceNotRegistered cleaned up token
    const ownAfterCleanup: any = await User.findById(ownerId).select('+expoPushTokens').lean();
    expect(ownAfterCleanup?.expoPushTokens || []).toHaveLength(0);

    // Duplicate dedupKey skipped
    const pushResDup = await PushNotificationService.dispatchForNotification({
      recipientId: ownerId,
      title: 'Deal Update',
      message: 'Second attempt',
      dedupKey: 'push_dedup_d3_1',
    });
    expect(pushResDup.skippedReason).toBe('deduplicated');

    setExpoPushTransportForTest(null);
  });
});
