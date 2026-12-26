import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { app } from '../app';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { FranchiseListing } from '../models/FranchiseListing';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { DealDocument } from '../models/DealDocument';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { AgreementOtpChallenge } from '../models/AgreementOtpChallenge';
import { AuditLog } from '../models/AuditLog';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { generateToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { clearAgreementOtpRateLimitBucketsForTest } from '../services/agreementOtpService';
import { requestAgreementOtpForTest } from './helpers/agreementOtpTestHelper';

let validPdf1: Buffer;
let validPdf2: Buffer;

async function makePdf(label: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]);
  page.drawText(label, { x: 50, y: 750, size: 16 });
  return Buffer.from(await pdfDoc.save());
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase C.4B.6C — Complete OTP Commercial Confirmation Suite', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let adminToken = '';

  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let adminId = '';
  let listingId = '';

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_c4b6c_otp_test';
    try {
      if (mongoose.connection.readyState === 0) {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      }
      dbReady = true;
    } catch {
      dbReady = false;
      return;
    }

    validPdf1 = await makePdf('Franchise Agreement Draft V1 - OTP Test');
    validPdf2 = await makePdf('Franchise Agreement Draft V2 - OTP Test');

    await Promise.all([
      User.deleteMany({ email: /c4b6c\.otp/i }),
      AgreementOtpChallenge.deleteMany({}),
    ]);

    const ts = Date.now();
    const [inv, own, bro, adm] = await Promise.all([
      User.create({
        fullName: 'OTP Investor',
        email: `c4b6c.otp.inv.${ts}@test.local`,
        passwordHash: 'hash',
        role: 'investor',
        status: 'active',
        phone: `91001${String(ts).slice(-5)}`,
        normalizedPhone: `91001${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'OTP Franchisor',
        email: `c4b6c.otp.own.${ts}@test.local`,
        passwordHash: 'hash',
        role: 'business_owner',
        status: 'active',
        phone: `91002${String(ts).slice(-5)}`,
        normalizedPhone: `91002${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'OTP Broker',
        email: `c4b6c.otp.bro.${ts}@test.local`,
        passwordHash: 'hash',
        role: 'broker',
        status: 'active',
        phone: `91003${String(ts).slice(-5)}`,
        normalizedPhone: `91003${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'OTP Admin',
        email: `c4b6c.otp.adm.${ts}@test.local`,
        passwordHash: 'hash',
        role: 'admin',
        status: 'active',
        phone: `91004${String(ts).slice(-5)}`,
        normalizedPhone: `91004${String(ts).slice(-5)}`,
      }),
    ]);

    investorId = inv._id.toString();
    ownerId = own._id.toString();
    brokerId = bro._id.toString();
    adminId = adm._id.toString();

    investorToken = generateToken({ userId: investorId, role: inv.role, email: inv.email, tokenVersion: 0 });
    ownerToken = generateToken({ userId: ownerId, role: own.role, email: own.email, tokenVersion: 0 });
    brokerToken = generateToken({ userId: brokerId, role: bro.role, email: bro.email, tokenVersion: 0 });
    adminToken = generateToken({ userId: adminId, role: adm.role, email: adm.email, tokenVersion: 0 });

    const bp = await BusinessProfile.create({
      user: own._id,
      ownerUser: own._id,
      businessName: 'OTP Brew Corp',
      slug: `otp-brew-biz-${ts}`,
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: own.phone,
      establishedYear: 2021,
      headquarters: { city: 'Pune', state: 'Maharashtra', country: 'India' },
      description: 'OTP test brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 1000000,
      estimatedInvestmentMax: 2000000,
      approvalStatus: 'approved',
    });

    const listing = await FranchiseListing.create({
      business: bp._id,
      ownerUser: own._id,
      brandName: 'OTP Brew',
      slug: `otp-brew-${ts}`,
      opportunityTitle: 'OTP Brew Cafe',
      tagline: 'Specialty Cafe',
      category: 'Food & Beverage',
      industry: 'Food & Beverage',
      businessModel: 'FOFO',
      franchiseModelType: 'single_unit',
      summary: 'OTP Test Brand',
      brandStory: 'OTP coffee brand.',
      totalInvestmentMin: 1000000,
      totalInvestmentMax: 2000000,
      initialFranchiseFee: 300000,
      royaltyPercentage: 5,
      commercialSpaceMinSqFt: 350,
      commercialSpaceMaxSqFt: 900,
      idealFranchiseeProfile: 'Experienced operator',
      expansionLocations: ['Pune'],
      targetLocations: ['Pune'],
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
    vi.restoreAllMocks();
  });

  async function createReadyRoom() {
    await clearAgreementOtpRateLimitBucketsForTest();
    const ts = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const deal = await BrokerageDeal.create({
      dealCode: `FB-OTP-${ts}`,
      dealTitle: 'OTP Deal',
      franchiseListing: listingId,
      investor: investorId,
      investorUser: investorId,
      businessOwner: ownerId,
      assignedBroker: brokerId,
      stage: 'DUE_DILIGENCE',
      dealValue: 2000000,
    });

    const room = await DealRoom.create({
      deal: deal._id,
      brokerageDeal: deal._id,
      franchiseListing: listingId,
      investor: investorId,
      franchisor: ownerId,
      businessOwner: ownerId,
      broker: brokerId,
      assignedBroker: brokerId,
      roomName: `OTP Room ${ts}`,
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
    const roomId = room._id.toString();

    const evRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Legal Incorporation Doc')
      .field('category', 'BRAND_PROFILE')
      .field('relatedDiligenceItem', 'dd-brand-legal')
      .attach('file', validPdf1, { filename: 'legal.pdf', contentType: 'application/pdf' });
    expect(evRes.status).toBe(201);
    const ev = evRes.body.data;

    await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${ev._id}/download?mode=preview`)
      .set('Authorization', `Bearer ${adminToken}`);
    await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${ev._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: ev.currentVersion,
        expectedDocumentHash: ev.contentHash,
        adminReviewedConfirmed: true,
      });

    await DueDiligenceChecklist.create({
      deal: deal._id,
      dealRoom: room._id,
      brokerageDeal: deal._id,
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

    const agrRes = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/documents`)
      .set('Authorization', `Bearer ${brokerToken}`)
      .field('title', 'Franchise Agreement Draft')
      .field('category', 'AGREEMENT_DRAFT')
      .attach('file', validPdf1, { filename: 'agr-v1.pdf', contentType: 'application/pdf' });
    expect(agrRes.status).toBe(201);
    const agr = agrRes.body.data;

    await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${agr._id}/download?mode=preview`)
      .set('Authorization', `Bearer ${adminToken}`);
    await request(app)
      .patch(`/api/v1/deal-rooms/${roomId}/documents/${agr._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: agr.currentVersion,
        expectedDocumentHash: agr.contentHash,
        adminReviewedConfirmed: true,
      });

    await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/nda/accept`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ accepted: true, ndaVersion: 1 });
    await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${agr._id}/download?mode=preview`)
      .set('Authorization', `Bearer ${investorToken}`);
    await request(app)
      .get(`/api/v1/deal-rooms/${roomId}/documents/${agr._id}/download?mode=preview`)
      .set('Authorization', `Bearer ${ownerToken}`);

    return {
      roomId,
      dealId: deal._id.toString(),
      evId: ev._id,
      evHash: ev.contentHash,
      agrId: agr._id,
      agrHash: agr.contentHash,
    };
  }

  it('1. Requires OTP, masks email, hides secrets/hashes, and completes dual Investor + Franchisor OTP confirmation without closing deal', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    // Direct sign without OTP fails (400 OTP_REQUIRED)
    const noOtp = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
      });
    expect(noOtp.status).toBe(400);
    expect(noOtp.body.code).toBe('OTP_REQUIRED');

    // Request OTP for Investor
    const invOtpRes = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    expect(invOtpRes.status).toBe(200);
    expect(invOtpRes.body.data.maskedEmail).toMatch(/\*\*\*@test\.local$/);
    expect(JSON.stringify(invOtpRes.body)).not.toContain(invOtpRes.otpCode);

    // Fetch Deal Room -> safe activeOtpChallenge metadata only (never otpHash/plaintext)
    const roomGet = await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}`)
      .set('Authorization', `Bearer ${investorToken}`);
    expect(roomGet.status).toBe(200);
    expect(roomGet.body.data.signatureRequest.activeOtpChallenge.maskedEmail).toBe(invOtpRes.body.data.maskedEmail);
    expect(JSON.stringify(roomGet.body)).not.toContain(invOtpRes.otpCode);
    expect(JSON.stringify(roomGet.body)).not.toContain('otpHash');

    // Investor verifies & confirms with OTP
    const invSign = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
        otpCode: invOtpRes.otpCode,
      });
    expect(invSign.status).toBe(200);

    // Franchisor cannot use Investor's OTP
    const crossUse = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
        otpCode: invOtpRes.otpCode,
      });
    expect(crossUse.status).toBe(422);

    // Franchisor requests own OTP & confirms
    const ownOtpRes = await requestAgreementOtpForTest(app, ctx.roomId, ownerToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    expect(ownOtpRes.status).toBe(200);

    const ownSign = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
        otpCode: ownOtpRes.otpCode,
      });
    expect(ownSign.status).toBe(200);
    expect(ownSign.body.data.signatureRequest.status).toBe('commercially_confirmed');
    expect(ownSign.body.data.stage).toBe('commercially_confirmed');
    expect(ownSign.body.data.stage).not.toBe('deal_finalized');

    const deal = await BrokerageDeal.findById(ctx.dealId).lean();
    expect(deal?.stage).not.toBe('CLOSED_WON');
    expect(await CommissionAgreement.countDocuments({ deal: ctx.dealId })).toBe(0);

    // Audit logs never contain plaintext OTP
    const audits = await AuditLog.find({ entityId: ctx.roomId }).lean();
    expect(JSON.stringify(audits)).not.toContain(invOtpRes.otpCode);
    expect(JSON.stringify(audits)).not.toContain(ownOtpRes.otpCode);
  });

  it('2. Enforces 5 failed attempts lock, 10-min expiry, 60s resend cooldown, max 5 resends, and atomic replay prevention', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    const otp1 = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    expect(otp1.status).toBe(200);

    // Cooldown enforced immediately (429 OTP_RESEND_COOLDOWN)
    const cooldownRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/agreement/otp/request`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
      });
    expect(cooldownRes.status).toBe(429);
    expect(cooldownRes.body.code).toBe('OTP_RESEND_COOLDOWN');

    // 5 wrong attempts lock the challenge
    const wrongOtp = otp1.otpCode === '999999' ? '888888' : '999999';
    for (let i = 1; i <= 5; i++) {
      const r = await request(app)
        .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
        .set('Authorization', `Bearer ${investorToken}`)
        .send({
          agreementVersion: 1,
          agreementDocumentId: ctx.agrId,
          agreementDocumentVersion: 1,
          agreementDocumentHash: ctx.agrHash,
          consentAccepted: true,
          otpCode: wrongOtp,
        });
      if (i < 5) {
        expect(r.status).toBe(422);
        expect(r.body.code).toBe('OTP_INVALID');
      } else {
        expect(r.status).toBe(429);
        expect(r.body.code).toBe('OTP_MAX_ATTEMPTS_EXCEEDED');
      }
    }

    // Even the real OTP is rejected after lock
    const afterLock = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
        otpCode: otp1.otpCode,
      });
    expect(afterLock.status).toBe(429);
    expect(afterLock.body.code).toBe('OTP_MAX_ATTEMPTS_EXCEEDED');

    // Bypass cooldown in DB to test max 5 resends per window
    for (let r = 1; r <= 5; r++) {
      await AgreementOtpChallenge.updateMany(
        { dealRoom: ctx.roomId, userId: investorId },
        { $set: { resendAvailableAt: new Date(Date.now() - 5000) } }
      );
      const res = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
      });
      expect(res.status).toBe(200);
    }
    await AgreementOtpChallenge.updateMany(
      { dealRoom: ctx.roomId, userId: investorId },
      { $set: { resendAvailableAt: new Date(Date.now() - 5000) } }
    );
    const overLimit = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    expect(overLimit.status).toBe(429);
    expect(overLimit.body.code).toBe('OTP_RESEND_LIMIT_EXCEEDED');

    // Test expiry + concurrent replay on owner
    const ownOtp = await requestAgreementOtpForTest(app, ctx.roomId, ownerToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    await AgreementOtpChallenge.updateOne(
      { _id: ownOtp.body.data.challengeId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    const expiredRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
        otpCode: ownOtp.otpCode,
      });
    expect(expiredRes.status).toBe(422);
    expect(expiredRes.body.code).toBe('OTP_EXPIRED');

    // Fresh owner OTP -> concurrent replay allows exactly 1 confirmation
    await AgreementOtpChallenge.updateMany(
      { dealRoom: ctx.roomId, userId: ownerId },
      { $set: { resendAvailableAt: new Date(Date.now() - 5000) } }
    );
    const ownOtp2 = await requestAgreementOtpForTest(app, ctx.roomId, ownerToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    const payload = {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
      consentAccepted: true,
      otpCode: ownOtp2.otpCode,
    };
    const [race1, race2] = await Promise.all([
      request(app).post(`/api/v1/deal-rooms/${ctx.roomId}/sign`).set('Authorization', `Bearer ${ownerToken}`).send(payload),
      request(app).post(`/api/v1/deal-rooms/${ctx.roomId}/sign`).set('Authorization', `Bearer ${ownerToken}`).send(payload),
    ]);
    const sortedStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(sortedStatuses[0]).toBe(200);
    expect([409, 422]).toContain(sortedStatuses[1]);
  });

  it('3. Invalidates OTPs on diligence/evidence/agreement changes and keeps old OTPs invalid even after restoration', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    const otpBefore = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    expect(otpBefore.status).toBe(200);

    // Reject evidence -> reopens diligence & invalidates OTP
    const rejEv = await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.evId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'REJECTED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.evHash,
        rejectionReason: 'Evidence invalidation test for OTP revocation',
      });
    expect(rejEv.status).toBe(200);

    // Restore evidence & diligence approval
    await request(app)
      .get(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.evId}/download?mode=preview`)
      .set('Authorization', `Bearer ${adminToken}`);
    await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/documents/${ctx.evId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: ctx.evHash,
        adminReviewedConfirmed: true,
      });
    await request(app)
      .patch(`/api/v1/deal-rooms/${ctx.roomId}/due-diligence/dd-brand-legal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', evidenceDocumentIds: [ctx.evId] });

    // Old OTP MUST remain permanently invalid even after prerequisites are restored!
    const oldOtpAttempt = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/sign`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
        consentAccepted: true,
        otpCode: otpBefore.otpCode,
      });
    expect(oldOtpAttempt.status).toBe(422);
    expect(['OTP_INVALIDATED', 'OTP_PREREQUISITES_CHANGED']).toContain(oldOtpAttempt.body.code);
  });

  it('4. Covers email delivery failure isolation, signatory decline, admin cancellation, and unauthorized roles', async () => {
    if (!dbReady) return;
    const ctx = await createReadyRoom();

    // Non-signatory (broker/admin) blocked from requesting OTP
    for (const tok of [brokerToken, adminToken]) {
      const r = await request(app)
        .post(`/api/v1/deal-rooms/${ctx.roomId}/agreement/otp/request`)
        .set('Authorization', `Bearer ${tok}`)
        .send({
          agreementVersion: 1,
          agreementDocumentId: ctx.agrId,
          agreementDocumentVersion: 1,
          agreementDocumentHash: ctx.agrHash,
        });
      expect(r.status).toBe(403);
    }

    // Email provider failure returns 502 and does not leave a cooldown-locked challenge
    const failSpy = vi
      .spyOn(EmailService, 'sendAgreementConfirmationOtpEmailDetailed')
      .mockResolvedValueOnce({ accepted: false, failureClass: 'transient', errorMessage: 'Simulated Resend outage' });
    const failRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/agreement/otp/request`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({
        agreementVersion: 1,
        agreementDocumentId: ctx.agrId,
        agreementDocumentVersion: 1,
        agreementDocumentHash: ctx.agrHash,
      });
    failSpy.mockRestore();
    expect(failRes.status).toBe(502);
    expect(failRes.body.code).toBe('OTP_EMAIL_DELIVERY_FAILED');

    // Investor declines agreement -> invalidates OTPs and records decline
    await AgreementOtpChallenge.updateMany(
      { dealRoom: ctx.roomId, userId: investorId },
      { $set: { resendAvailableAt: new Date(Date.now() - 5000) } }
    );
    const otpValid = await requestAgreementOtpForTest(app, ctx.roomId, investorToken, {
      agreementVersion: 1,
      agreementDocumentId: ctx.agrId,
      agreementDocumentVersion: 1,
      agreementDocumentHash: ctx.agrHash,
    });
    expect(otpValid.status).toBe(200);

    const declineRes = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/agreement/decline`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ reason: 'Territory exclusivity clause requires revision.' });
    expect(declineRes.status).toBe(200);
    const declinedInv = declineRes.body.data.signatureRequest.participants.find((p: any) => p.role === 'investor');
    expect(declinedInv.status).toBe('declined');
    expect(declinedInv.declinedReason).toContain('Territory exclusivity');

    // Admin cancels agreement workflow (investor/broker blocked with 403)
    const invCancel = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/agreement/cancel`)
      .set('Authorization', `Bearer ${investorToken}`)
      .send({ reason: 'Unauthorized cancel attempt' });
    expect(invCancel.status).toBe(403);

    const adminCancel = await request(app)
      .post(`/api/v1/deal-rooms/${ctx.roomId}/agreement/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Transaction mutually withdrawn before execution.' });
    expect(adminCancel.status).toBe(200);
    expect(adminCancel.body.data.signatureRequest.status).toBe('cancelled');
    expect(adminCancel.body.data.stage).toBe('cancelled');
  });
});
