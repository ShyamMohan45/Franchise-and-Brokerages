import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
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
import { CommissionAgreement } from '../models/CommissionAgreement';
import { Invoice } from '../models/Invoice';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { AuditLog } from '../models/AuditLog';
import { PlatformSettings } from '../models/PlatformSettings';
import { generateToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { InvoiceService } from '../services/invoiceService';
import { enrichApplicationsWithWorkflow } from '../services/workflowOrchestrationService';

async function makePdf(label: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]);
  page.drawText(label, { x: 50, y: 750, size: 16 });
  return Buffer.from(await pdfDoc.save());
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Phase D.7.1 — Financial Workflow, Post-Closure Consistency & Historical Remediation', () => {
  let dbReady = false;
  let investorToken = '';
  let ownerToken = '';
  let brokerToken = '';
  let adminToken = '';
  let superAdminToken = '';

  let investorId = '';
  let ownerId = '';
  let brokerId = '';
  let broker2Id = '';
  let adminId = '';
  let superAdminId = '';
  let createdSuperAdmin = false;

  let businessId = '';
  let listingId = '';
  let listingBId = '';

  let scenarioADealId = '';
  let scenarioARoomId = '';
  let scenarioAAppId = '';
  let scenarioACommissionId = '';
  let scenarioAInvoiceId = '';

  let scenarioBDealId = '';
  let scenarioBRoomId = '';
  let scenarioBAppId = '';

  let executedPdf: Buffer;
  const originalFinalExecFlag = env.FINAL_EXECUTION_ENABLED;

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_d71_test';
    try {
      if (mongoose.connection.readyState === 0) {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      }
      dbReady = true;
    } catch {
      dbReady = false;
      return;
    }

    vi.spyOn(EmailService, 'sendEmail' as any).mockResolvedValue({ success: true, messageId: 'mock-email-d71' } as any);
    env.FINAL_EXECUTION_ENABLED = true;

    executedPdf = await makePdf('Phase D.7.1 Executed Agreement PDF');

    await Promise.all([
      User.deleteMany({ email: /phased71\.test/i }),
    ]);

    const ts = Date.now();
    const [inv, own, bro1, bro2, adm] = await Promise.all([
      User.create({
        fullName: 'D71 Investor',
        email: `phased71.test.inv.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'investor',
        status: 'active',
        emailVerified: true,
        phone: `93001${String(ts).slice(-5)}`,
        normalizedPhone: `93001${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D71 Franchisor',
        email: `phased71.test.own.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'business_owner',
        status: 'active',
        emailVerified: true,
        phone: `93002${String(ts).slice(-5)}`,
        normalizedPhone: `93002${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D71 Broker 1',
        email: `phased71.test.bro1.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `93003${String(ts).slice(-5)}`,
        normalizedPhone: `93003${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D71 Broker 2',
        email: `phased71.test.bro2.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'broker',
        status: 'active',
        emailVerified: true,
        phone: `93004${String(ts).slice(-5)}`,
        normalizedPhone: `93004${String(ts).slice(-5)}`,
      }),
      User.create({
        fullName: 'D71 Admin',
        email: `phased71.test.adm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'admin',
        status: 'active',
        emailVerified: true,
        phone: `93005${String(ts).slice(-5)}`,
        normalizedPhone: `93005${String(ts).slice(-5)}`,
      }),
    ]);

    let sadm = await User.findOne({ role: 'super_admin' });
    if (!sadm) {
      sadm = await User.create({
        fullName: 'D71 Super Admin',
        email: `phased71.test.sadm.${ts}@test.local`,
        passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
        role: 'super_admin',
        status: 'active',
        emailVerified: true,
        phone: `93006${String(ts).slice(-5)}`,
        normalizedPhone: `93006${String(ts).slice(-5)}`,
      });
      createdSuperAdmin = true;
    }

    investorId = inv._id.toString();
    ownerId = own._id.toString();
    brokerId = bro1._id.toString();
    broker2Id = bro2._id.toString();
    adminId = adm._id.toString();
    superAdminId = sadm._id.toString();

    investorToken = generateToken({ userId: investorId, role: 'investor', tokenVersion: 0 });
    ownerToken = generateToken({ userId: ownerId, role: 'business_owner', tokenVersion: 0 });
    brokerToken = generateToken({ userId: brokerId, role: 'broker', tokenVersion: 0 });
    adminToken = generateToken({ userId: adminId, role: 'admin', tokenVersion: 0 });
    superAdminToken = generateToken({ userId: superAdminId, role: 'super_admin', tokenVersion: sadm.tokenVersion ?? 0 });

    await PlatformSettings.findOneAndUpdate(
      {},
      {
        $set: {
          defaultCommissionRate: 0.06,
          defaultGstRate: 0.18,
        },
      },
      { upsert: true, sort: { updatedAt: -1 } }
    );

    const bp = await BusinessProfile.create({
      user: own._id,
      ownerUser: own._id,
      businessName: `D71 BrewNest Brand ${ts}`,
      slug: `d71-brewnest-${ts}`,
      category: 'Food & Beverage',
      founderName: own.fullName,
      contactEmail: own.email,
      contactPhone: own.phone,
      establishedYear: 2020,
      headquarters: { city: 'Jaipur', state: 'Rajasthan', country: 'India' },
      description: 'Phase D.7.1 test franchise brand.',
      businessModel: 'FOFO',
      expansionGoals: 'Pan-India',
      estimatedInvestmentMin: 150000,
      estimatedInvestmentMax: 350000,
      approvalStatus: 'approved',
    });
    businessId = bp._id.toString();

    const listing = await FranchiseListing.create({
      business: bp._id,
      owner: own._id,
      ownerUser: own._id,
      brandName: `D71 BrewNest Brand ${ts}`,
      tagline: 'Specialty coffee expansion opportunity',
      slug: `d71-brewnest-listing-${ts}`,
      opportunityTitle: 'D71 Cafe Expansion',
      industry: 'Food & Beverage',
      summary: 'Specialty coffee expansion opportunity.',
      brandStory: 'Established specialty cafe brand.',
      totalInvestmentMin: 150000,
      totalInvestmentMax: 350000,
      initialFranchiseFee: 50000,
      royaltyPercentage: 6,
      commercialSpaceMinSqFt: 300,
      commercialSpaceMaxSqFt: 700,
      idealFranchiseeProfile: 'Experienced retail operator.',
      status: 'PUBLISHED',
    });
    listingId = listing._id.toString();

    const dummyInvestorProfileId = new mongoose.Types.ObjectId();

    // Scenario A fixtures: commercially_confirmed room with NO financialTerms yet
    const appA = await FranchiseApplication.create({
      franchise: listing._id,
      franchiseListing: listing._id,
      business: bp._id,
      investorUser: inv._id,
      investorProfile: dummyInvestorProfileId,
      businessOwnerUser: own._id,
      investmentBudget: 250000,
      availableLiquidCapital: 400000,
      proposedLocationCity: 'Jaipur',
      proposedLocationState: 'Rajasthan',
      timeline: '0-3 months',
      businessBackgroundSummary: 'F&B operator',
      status: 'approved_for_deal',
      assignedBroker: bro1._id,
      referenceNumber: `APP-D71A-${ts}`,
    });
    scenarioAAppId = appA._id.toString();

    const dealA = await BrokerageDeal.create({
      dealTitle: 'D71 Scenario A Deal',
      franchiseListing: listing._id,
      business: bp._id,
      investor: inv._id,
      investorUser: inv._id,
      businessOwner: own._id,
      brandOwner: own._id,
      assignedBroker: bro1._id,
      applicationRef: appA._id,
      stage: 'AGREEMENT',
    });
    scenarioADealId = dealA._id.toString();

    const roomA = await DealRoom.create({
      deal: dealA._id,
      dealRef: dealA._id,
      franchiseListing: listing._id,
      franchisor: own._id,
      businessOwner: own._id,
      investor: inv._id,
      broker: bro1._id,
      assignedBroker: bro1._id,
      roomName: 'D71 Scenario A Room',
      targetTerritory: 'Jaipur',
      stage: 'commercially_confirmed',
      ndaSigned: true,
      ndaStatus: 'accepted',
      ndaParticipants: [
        { userId: inv._id, role: 'investor', acceptedAt: new Date(), ndaVersion: 1 },
        { userId: own._id, role: 'business_owner', acceptedAt: new Date(), ndaVersion: 1 },
      ],
      signatureRequest: {
        status: 'commercially_confirmed',
        agreementVersion: 1,
        documentTitle: 'D71 Master Agreement',
        commerciallyConfirmedAt: new Date(),
        participants: [
          { userId: inv._id, name: 'D71 Investor', email: inv.email, role: 'investor', status: 'signed', signedAt: new Date(), signedVersion: 1 },
          { userId: own._id, name: 'D71 Franchisor', email: own.email, role: 'business_owner', status: 'signed', signedAt: new Date(), signedVersion: 1 },
        ],
      },
      finalExecution: {
        enabled: true,
        status: 'not_submitted',
      },
    });
    scenarioARoomId = roomA._id.toString();
    await Promise.all([
      BrokerageDeal.findByIdAndUpdate(dealA._id, { dealRoom: roomA._id }),
      FranchiseApplication.findByIdAndUpdate(appA._id, { brokerageDeal: dealA._id, dealRoom: roomA._id }),
    ]);

    // Scenario B fixtures: historical deal_finalized + CLOSED_WON missing dealValue (BrewNest staging case)
    const listingB = await FranchiseListing.create({
      business: bp._id,
      owner: own._id,
      ownerUser: own._id,
      brandName: `D71 BrewNest Brand ${ts}`,
      tagline: 'Historical Jaipur expansion opportunity',
      slug: `d71-brewnest-listing-b-${ts}`,
      opportunityTitle: 'D71 Historical Cafe Expansion',
      industry: 'Food & Beverage',
      summary: 'Historical expansion opportunity.',
      brandStory: 'Established specialty cafe brand.',
      totalInvestmentMin: 150000,
      totalInvestmentMax: 350000,
      initialFranchiseFee: 50000,
      royaltyPercentage: 6,
      commercialSpaceMinSqFt: 300,
      commercialSpaceMaxSqFt: 700,
      idealFranchiseeProfile: 'Experienced retail operator.',
      status: 'PUBLISHED',
    });
    listingBId = listingB._id.toString();

    const appB = await FranchiseApplication.create({
      franchise: listingB._id,
      franchiseListing: listingB._id,
      business: bp._id,
      investorUser: inv._id,
      investorProfile: dummyInvestorProfileId,
      businessOwnerUser: own._id,
      investmentBudget: 250000,
      availableLiquidCapital: 400000,
      proposedLocationCity: 'Jaipur',
      proposedLocationState: 'Rajasthan',
      timeline: '0-3 months',
      businessBackgroundSummary: 'F&B operator',
      status: 'deal_closed',
      assignedBroker: bro1._id,
      referenceNumber: `APP-D71B-${ts}`,
    });
    scenarioBAppId = appB._id.toString();

    const dealB = await BrokerageDeal.create({
      dealTitle: 'BrewNest Historical Finalized Deal',
      franchiseListing: listingB._id,
      business: bp._id,
      investor: inv._id,
      investorUser: inv._id,
      businessOwner: own._id,
      brandOwner: own._id,
      assignedBroker: bro1._id,
      applicationRef: appB._id,
      stage: 'CLOSED_WON',
      closedAt: new Date(),
    });
    scenarioBDealId = dealB._id.toString();

    const roomB = await DealRoom.create({
      deal: dealB._id,
      dealRef: dealB._id,
      franchiseListing: listingB._id,
      franchisor: own._id,
      businessOwner: own._id,
      investor: inv._id,
      broker: bro1._id,
      assignedBroker: bro1._id,
      roomName: 'BrewNest Historical Room',
      targetTerritory: 'Jaipur',
      stage: 'deal_finalized',
      ndaSigned: true,
      ndaStatus: 'accepted',
      signatureRequest: {
        status: 'completed',
        agreementVersion: 1,
        documentTitle: 'BrewNest Master Agreement',
        commerciallyConfirmedAt: new Date(),
        completedAt: new Date(),
        participants: [
          { userId: inv._id, name: 'D71 Investor', email: inv.email, role: 'investor', status: 'signed', signedAt: new Date(), signedVersion: 1 },
          { userId: own._id, name: 'D71 Franchisor', email: own.email, role: 'business_owner', status: 'signed', signedAt: new Date(), signedVersion: 1 },
        ],
      },
      finalExecution: {
        enabled: true,
        status: 'approved',
        reviewedAt: new Date(),
      },
    });
    scenarioBRoomId = roomB._id.toString();
    await Promise.all([
      BrokerageDeal.findByIdAndUpdate(dealB._id, { dealRoom: roomB._id }),
      FranchiseApplication.findByIdAndUpdate(appB._id, { brokerageDeal: dealB._id, dealRoom: roomB._id }),
    ]);
  });

  afterAll(async () => {
    env.FINAL_EXECUTION_ENABLED = originalFinalExecFlag;
    vi.restoreAllMocks();
    if (!dbReady) return;
    await Promise.all([
      DealRoom.deleteMany({ _id: { $in: [scenarioARoomId, scenarioBRoomId].filter(Boolean) } }),
      BrokerageDeal.deleteMany({ _id: { $in: [scenarioADealId, scenarioBDealId].filter(Boolean) } }),
      FranchiseApplication.deleteMany({ _id: { $in: [scenarioAAppId, scenarioBAppId].filter(Boolean) } }),
      DealDocument.deleteMany({ dealRoom: { $in: [scenarioARoomId, scenarioBRoomId].filter(Boolean) } }),
      DueDiligenceChecklist.deleteMany({ dealRoom: { $in: [scenarioARoomId, scenarioBRoomId].filter(Boolean) } }),
      CommissionAgreement.deleteMany({ deal: { $in: [scenarioADealId, scenarioBDealId].filter(Boolean) } }),
      Invoice.deleteMany({ deal: { $in: [scenarioADealId, scenarioBDealId].filter(Boolean) } }),
      PaymentTransaction.deleteMany({ deal: { $in: [scenarioADealId, scenarioBDealId].filter(Boolean) } }),
      AuditLog.deleteMany({ entityId: { $in: [scenarioARoomId, scenarioBRoomId, scenarioADealId, scenarioBDealId].filter(Boolean) } }),
      FranchiseListing.deleteMany({ _id: { $in: [listingId, listingBId].filter(Boolean) } }),
      BusinessProfile.deleteMany({ _id: businessId || undefined }),
      User.deleteMany({ _id: { $in: [investorId, ownerId, brokerId, broker2Id, adminId, ...(createdSuperAdmin ? [superAdminId] : [])].filter(Boolean) } }),
    ]);
  });

  it('Scenario A: preserves null dealValue (never auto-copies budget), enforces non-self-approval, blocks final execution until terms approved, and invalidates confirmation on post-confirm material change', async () => {
    if (!dbReady) return;

    // 1. Workflow enrichment returns dealSummary.dealValue === null (never 0 or budget) and roomSummary.stage
    const [appA] = await Promise.all([FranchiseApplication.findById(scenarioAAppId).lean()]);
    const enriched = await enrichApplicationsWithWorkflow([appA], { viewerRole: 'admin' });
    expect(enriched[0].dealSummary?.dealValue ?? null).toBeNull();
    expect(enriched[0].dealRoomSummary?.stage).toBe('commercially_confirmed');

    // 2. Upload an EXECUTED_AGREEMENT PDF & verify final execution is BLOCKED with 422 FINANCIAL_TERMS_REQUIRED
    const uploadExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioARoomId}/documents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('title', 'Scenario A Executed PDF')
      .field('category', 'EXECUTED_AGREEMENT')
      .attach('file', executedPdf, 'scenario_a_executed.pdf');
    expect(uploadExecRes.status).toBe(201);
    const execDocId = uploadExecRes.body.data._id;

    const blockedExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioARoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        documentId: execDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
      });
    expect(blockedExecRes.status).toBe(422);
    expect(blockedExecRes.body.code).toBe('FINANCIAL_TERMS_REQUIRED');

    // 3. Franchisor proposes financial terms (materially changed on commercially_confirmed room -> resets confirmation!)
    const proposeRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioARoomId}/financial-terms/propose`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        dealValue: 300000,
        franchiseFee: 75000,
        calculationBasis: 'deal_value',
        proposalNotes: 'Negotiated Jaipur flagship terms',
      });
    expect(proposeRes.status).toBe(200);
    expect(proposeRes.body.data.financialTerms.status).toBe('proposed');
    expect(proposeRes.body.data.financialTerms.dealValuePaise).toBe(30000000);
    expect(proposeRes.body.data.financialTerms.franchiseFeePaise).toBe(7500000);
    // Commercial confirmation was invalidated because financial terms materially changed after confirmation
    expect(proposeRes.body.data.signatureRequest.status).toBe('out_for_signature');

    // 4. Proposer (owner) cannot self-approve (403)
    const selfApproveRes = await request(app)
      .patch(`/api/v1/deal-rooms/${scenarioARoomId}/financial-terms/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'APPROVED', expectedVersion: 1 });
    expect(selfApproveRes.status).toBe(403);

    // 5. Admin approves financial terms -> synced to BrokerageDeal in rupees & paise
    const approveRes = await request(app)
      .patch(`/api/v1/deal-rooms/${scenarioARoomId}/financial-terms/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', expectedVersion: 1, reviewerNotes: 'Approved by Admin' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.financialTerms.status).toBe('approved');

    const syncedDeal = await BrokerageDeal.findById(scenarioADealId).lean();
    expect(syncedDeal?.dealValue).toBe(300000);
    expect(syncedDeal?.dealValuePaise).toBe(30000000);
    expect(syncedDeal?.franchiseFee).toBe(75000);
    expect(syncedDeal?.financialTermsStatus).toBe('approved');

    // 6. Re-confirm commercially (simulate OTP confirmation completion) and finalize via final execution
    await DealRoom.findByIdAndUpdate(scenarioARoomId, {
      $set: {
        stage: 'commercially_confirmed',
        'signatureRequest.status': 'commercially_confirmed',
        'signatureRequest.commerciallyConfirmedAt': new Date(),
        'signatureRequest.participants.$[].status': 'signed',
      },
    });

    const submitExecRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioARoomId}/final-execution/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        documentId: execDocId,
        executionMethod: 'wet_ink_scanned',
        executionDate: new Date().toISOString(),
      });
    expect([200, 201]).toContain(submitExecRes.status);
    expect(submitExecRes.body.data.finalExecution.status).toBe('pending_review');

    // Admin previews & approves final execution -> closes deal & room
    const adminDownloadExec = await request(app)
      .get(`/api/v1/deal-rooms/${scenarioARoomId}/documents/${execDocId}/download`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDownloadExec.status).toBe(200);
    const reviewExecRes = await request(app)
      .patch(`/api/v1/deal-rooms/${scenarioARoomId}/final-execution/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        expectedDocumentVersion: 1,
        expectedDocumentHash: sha256(executedPdf),
        adminReviewedConfirmed: true,
        reviewerNotes: 'Final executed PDF verified',
      });
    expect(reviewExecRes.status).toBe(200);
    expect(reviewExecRes.body.data.stage).toBe('deal_finalized');

    // 7. Post-closure: broker reassignment is locked (409 BROKER_REASSIGNMENT_LOCKED)
    const reassignRes = await request(app)
      .post(`/api/v1/applications/${scenarioAAppId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ brokerId: broker2Id });
    expect(reassignRes.status).toBe(409);
    expect(reassignRes.body.code).toBe('BROKER_REASSIGNMENT_LOCKED');

    // 8. Post-closure: dealValue mutation via CRM stage endpoint is locked (409 DEAL_ALREADY_FINALIZED)
    const mutateDealValueRes = await request(app)
      .patch(`/api/v1/crm/deals/${scenarioADealId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'CLOSED_WON', dealValue: 999999 });
    expect(mutateDealValueRes.status).toBe(409);
    expect(mutateDealValueRes.body.code).toBe('DEAL_ALREADY_FINALIZED');

    // 9. Commission Agreement with splitAllocation (60% brand / 40% investor) & PlatformSettings defaults (6% rate, 18% GST)
    const createCommRes = await request(app)
      .post('/api/v1/commissions/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        dealId: scenarioADealId,
        payer: 'split',
        splitAllocation: { brandPercent: 60, investorPercent: 40 },
        commissionType: 'percentage',
        calculationBasis: 'deal_value',
        submitForApproval: false,
      });
    expect(createCommRes.status).toBe(201);
    scenarioACommissionId = createCommRes.body.data._id;
    expect(createCommRes.body.data.commissionRate).toBe(6);
    // 6% of 300,000 = 18,000 principal (1,800,000 paise); 60/40 split -> 1,080,000 / 720,000 paise
    expect(createCommRes.body.data.expectedCommission).toBe(18000);
    expect(createCommRes.body.data.splitAllocation.brandSharePaise).toBe(1080000);
    expect(createCommRes.body.data.splitAllocation.investorSharePaise).toBe(720000);

    // Approve commission & generate invoice (18% GST from PlatformSettings -> 3,240 GST, 21,240 total)
    const approveCommRes = await request(app)
      .patch(`/api/v1/commissions/agreements/${scenarioACommissionId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(approveCommRes.status).toBe(200);

    const inv = await InvoiceService.issueCommissionInvoice({
      agreementId: scenarioACommissionId,
      milestoneTitle: 'Success Fee Full Milestone',
      amountINR: 18000,
      actorId: adminId,
      actorRole: 'admin',
      actorEmail: 'd71.admin@test.local',
      status: 'issued',
    });
    expect(inv.gstAmount).toBe(3240);
    expect(inv.totalAmount).toBe(21240);
    scenarioAInvoiceId = inv._id.toString();

    // 10. Split-payer enforcement: investor cannot pay more than 40% share (7,200 INR)
    const overInvestorPayRes = await request(app)
      .post('/api/v1/commissions/payments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        agreementId: scenarioACommissionId,
        invoiceNumber: inv.invoiceNumber,
        amount: 8000,
        paymentMethod: 'NEFT',
        paymentReference: 'REF-OVER-INV',
        payerName: 'D71 Investor',
        payerRole: 'investor',
      });
    expect(overInvestorPayRes.status).toBe(400);

    const validInvestorPayRes = await request(app)
      .post('/api/v1/commissions/payments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        agreementId: scenarioACommissionId,
        invoiceNumber: inv.invoiceNumber,
        amount: 7200,
        paymentMethod: 'NEFT',
        paymentReference: 'REF-VALID-INV',
        payerName: 'D71 Investor',
        payerRole: 'investor',
      });
    expect(validInvestorPayRes.status).toBe(201);
  });

  it('Scenario B: Historical finalized BrewNest deal shows null dealValue ("Not Recorded"), rejects non-super-admin & stale version, and supports audited Super Admin remediation', async () => {
    if (!dbReady) return;

    // 1. Enrichment returns dealValue: null and roomSummary.stage: 'deal_finalized'
    const appB = await FranchiseApplication.findById(scenarioBAppId).lean();
    const enriched = await enrichApplicationsWithWorkflow([appB], { viewerRole: 'super_admin' });
    expect(enriched[0].dealSummary?.dealValue ?? null).toBeNull();
    expect(enriched[0].dealRoomSummary?.stage).toBe('deal_finalized');
    expect(enriched[0].dealRoomSummary?.finalExecutionStatus).toBe('approved');

    // 2. Non-super-admin (admin) is rejected (403)
    const nonSuperRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioBRoomId}/financial-terms/remediate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        dealValue: 250000,
        franchiseFee: 50000,
        calculationBasis: 'deal_value',
        expectedRoomVersion: 0,
        justification: 'Admin attempt should fail',
        confirmRemediation: true,
      });
    expect(nonSuperRes.status).toBe(403);

    // 3. Stale expectedRoomVersion is rejected (409)
    const roomBefore = await DealRoom.findById(scenarioBRoomId).lean();
    const staleRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioBRoomId}/financial-terms/remediate`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        dealValue: 250000,
        franchiseFee: 50000,
        calculationBasis: 'deal_value',
        expectedRoomVersion: (roomBefore?.__v ?? 0) + 99,
        justification: 'Verified executed BrewNest Jaipur agreement value',
        confirmRemediation: true,
      });
    expect(staleRes.status).toBe(409);

    // 4. Valid Super Admin remediation succeeds and preserves finalExecution + signatureRequest
    const remediateRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioBRoomId}/financial-terms/remediate`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        dealValue: 250000,
        franchiseFee: 50000,
        calculationBasis: 'deal_value',
        expectedRoomVersion: roomBefore?.__v ?? 0,
        justification: 'Verified executed BrewNest Jaipur agreement value from PDF',
        confirmRemediation: true,
      });
    expect(remediateRes.status).toBe(200);
    expect(remediateRes.body.data.financialTerms.status).toBe('approved');
    expect(remediateRes.body.data.financialTerms.dealValue).toBe(250000);
    expect(remediateRes.body.data.financialTerms.dealValuePaise).toBe(25000000);
    expect(remediateRes.body.data.stage).toBe('deal_finalized');
    expect(remediateRes.body.data.finalExecution.status).toBe('approved');
    expect(remediateRes.body.data.signatureRequest.status).toBe('completed');

    const remediatedDeal = await BrokerageDeal.findById(scenarioBDealId).lean();
    expect(remediatedDeal?.dealValue).toBe(250000);
    expect(remediatedDeal?.financialRemediationHistory?.length).toBeGreaterThanOrEqual(1);

    // 5. If CommissionAgreement exists on deal, further remediation requires acknowledgeExistingFinancialRecords: true
    await CommissionAgreement.create({
      agreementNumber: `CA-D71B-${Date.now()}`,
      deal: scenarioBDealId,
      broker: brokerId,
      assignedBroker: brokerId,
      brand: ownerId,
      investor: investorId,
      payer: 'brand',
      commissionType: 'percentage',
      calculationBasis: 'deal_value',
      baseAmount: 250000,
      commissionRate: 6,
      commissionAmount: 15000,
      gstRate: 18,
      gstAmount: 2700,
      totalPayableAmount: 17700,
      status: 'ACTIVE',
      createdBy: superAdminId,
    });

    const roomAfterFirst = await DealRoom.findById(scenarioBRoomId).lean();
    const conflictRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioBRoomId}/financial-terms/remediate`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        dealValue: 260000,
        calculationBasis: 'deal_value',
        expectedRoomVersion: roomAfterFirst?.__v ?? 0,
        justification: 'Correction without acknowledging existing commission',
        confirmRemediation: true,
        acknowledgeExistingFinancialRecords: false,
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe('EXISTING_FINANCIAL_RECORDS_CONFLICT');

    const ackRes = await request(app)
      .post(`/api/v1/deal-rooms/${scenarioBRoomId}/financial-terms/remediate`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        dealValue: 260000,
        calculationBasis: 'deal_value',
        expectedRoomVersion: roomAfterFirst?.__v ?? 0,
        justification: 'Correction with explicit acknowledgement of existing commission',
        confirmRemediation: true,
        acknowledgeExistingFinancialRecords: true,
      });
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.data.financialTerms.dealValue).toBe(260000);
  });
});
