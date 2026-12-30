import path from 'path';
import fs from 'fs';
import { Request, Response } from 'express';
import { DealRoom, IDealRoom } from '../models/DealRoom';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { FranchiseListing } from '../models/FranchiseListing';
import { DueDiligenceChecklist, IDueDiligenceCategoryItem } from '../models/DueDiligenceChecklist';
import { DealDocument } from '../models/DealDocument';
import { DealMessage } from '../models/DealMessage';
import { Task } from '../models/Task';
import { Meeting } from '../models/Meeting';
import { AuditLog } from '../models/AuditLog';
import { Notification } from '../models/Notification';
import { NotificationService } from '../services/notificationService';
import { EmailService } from '../services/emailService';
import {
  checkOtpAccountAndIpRateLimit,
  computeAgreementPrerequisiteRevision,
  createAgreementOtpChallenge,
  invalidateAgreementOtpsForRoom,
  markAgreementOtpConsumed,
  maskEmailAddress,
  releaseVerifyingAgreementOtp,
  verifyAndClaimAgreementOtp,
} from '../services/agreementOtpService';
import { User } from '../models/User';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { Invoice } from '../models/Invoice';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { getConfiguredCommissionDefaults } from '../services/commissionService';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';
import { getStorageService } from '../services/storageService';
import { env } from '../config/env';
import { IntroductionRequest } from '../models/IntroductionRequest';
import {
  getDealRoomNdaTerms,
  hasVerifiedNdaAcceptance,
  isMutuallyConsentedIntroduction,
} from '../utils/privacyAndAuth';
import { validateActiveBroker } from '../services/workflowOrchestrationService';
import {
  dispatchMeetingInvitations,
  dispatchMeetingLifecycleNotifications,
} from '../services/meetingNotificationService';
import {
  MeetingLifecycleError,
  authorizeMeetingAction,
  atomicMeetingVersionUpdate,
  parseExpectedVersion,
  sanitizeMeetingForViewer,
  validateMeetingScheduleInputs,
  validateMeetingStatusTransition,
} from '../services/meetingLifecycleService';
import {
  validateMandatoryDueDiligence,
  validateEvidenceDocumentsForRoom,
  initializeTrustedSignatureParticipants,
  hasAllRequiredConfirmations,
  invalidateAgreementConfirmations,
  syncDealRoomAndCrmClosure,
} from '../utils/dealCompliance';
import {
  validateSupportingEvidenceForItem,
  invalidateDiligenceForChangedDocument,
  computeEffectiveChecklistSummary,
  isCategoryAllowedForPillar,
  getAuthorizedAdditionalPillarIds,
} from '../services/diligenceEvidenceService';
import {
  AgreementValidationError,
  computeBufferSha256,
  computeDocumentStorageSha256,
  validateAgreementPdfBuffer,
  verifyDocumentStorageReadableAndHash,
  canUploadAgreementDraft,
  canApproveAgreementDocument,
  hasUserReviewedAgreementVersion,
  isDistinctValidSignatories,
  serializeDealRoomForViewer,
  serializeDealDocumentForViewer,
  reconcileAgreementSideEffects,
} from '../services/agreementService';

export const DEFAULT_11_DILIGENCE_ITEMS: IDueDiligenceCategoryItem[] = [
  {
    itemId: 'dd-brand-legal',
    category: 'Brand Legal Documents',
    title: 'Brand Legal Documents & Corporate Incorporation',
    description:
      'Verify Certificate of Incorporation, Memorandum and Articles of Association (MOA/AOA), active Director Identification Numbers (DIN), and MCA corporate compliance filings.',
    status: 'PENDING',
    notes: 'Awaiting corporate charter documents and board resolution.',
  },
  {
    itemId: 'dd-trademark',
    category: 'Trademark Information',
    title: 'Trademark Registration & Proprietary Rights',
    description:
      'Scrutinize registered trademark certificates in India under Class 35 (Retail/Franchise Management) and Class 43 (Hospitality/Food Services) with territorial protection.',
    status: 'PENDING',
    notes: 'Verify trademark application number, registration certificate, and validity.',
  },
  {
    itemId: 'dd-franchise-agreement',
    category: 'Franchise Agreement Review',
    title: 'Franchise Agreement & Master Terms Review',
    description:
      'Review unit and master franchise agreement drafts, non-compete clauses, default remediation terms, and renewal covenants.',
    status: 'PENDING',
    notes: 'Agreement draft pending legal and brokerage counsel review.',
  },
  {
    itemId: 'dd-fees-royalties',
    category: 'Franchise Fee and Royalty Details',
    title: 'Franchise Fee, Royalty Escrow & Marketing Levies',
    description:
      'Verify one-time franchise fee structure, monthly royalty percentages, national marketing fund utilization, and escrow mechanics.',
    status: 'PENDING',
    notes: 'Disclose net billing schedules and royalty computation formulas.',
  },
  {
    itemId: 'dd-financials',
    category: 'Financial Information',
    title: 'Audited Financial Statements & Tax Filings',
    description:
      'Scrutinize past 3 years of audited balance sheets, profit and loss statements, GST returns, and outstanding debt obligations.',
    status: 'PENDING',
    notes: 'Audited financial statements and CA certification required.',
  },
  {
    itemId: 'dd-outlet-performance',
    category: 'Existing Outlet Performance Evidence',
    title: 'Existing Outlet Performance & Unit Economics',
    description:
      'Analyze average gross sales, food/raw material costs (COGS), labor cost ratios, and net payback period across company-owned and operational franchised outlets.',
    status: 'PENDING',
    notes: 'Unit economics and itemized P&L statements for sample operating units.',
  },
  {
    itemId: 'dd-location-feasibility',
    category: 'Location Feasibility',
    title: 'Location Feasibility & Territory Catchment Analysis',
    description:
      'Analyze exclusive territory radius, catchment demographics, pedestrian footfall, competitor density, and catchment spend potential.',
    status: 'PENDING',
    notes: 'Site viability study and catchment demographics evaluation.',
  },
  {
    itemId: 'dd-property-lease',
    category: 'Property and Lease Documents',
    title: 'Property and Commercial Lease Guidelines',
    description:
      'Review minimum carpet area parameters, power/water specifications, lease tenure (lock-in period), and lessor NOC guidelines.',
    status: 'PENDING',
    notes: 'Commercial lease terms draft and site technical checklist.',
  },
  {
    itemId: 'dd-licenses-approvals',
    category: 'Required Licenses and Approvals',
    title: 'Statutory Licenses & Municipal Approvals',
    description:
      'Verify mandatory business licenses including FSSAI, health trade license, fire safety NOC, shop establishment, and environmental clearances.',
    status: 'PENDING',
    notes: 'Statutory regulatory checklist and municipal operating permissions.',
  },
  {
    itemId: 'dd-training-operations',
    category: 'Training and Operational Support',
    title: 'Training Curriculum & Standard Operating Procedures (SOP)',
    description:
      'Assess comprehensive operations manuals, initial promoter and staff training modules, supply chain SLAs, and POS/ERP integration.',
    status: 'PENDING',
    notes: 'Operations manual and corporate training schedule review.',
  },
  {
    itemId: 'dd-investor-readiness',
    category: 'Investor Financial Readiness',
    title: 'Investor Financial Proof & Background Verification',
    description:
      'Confirm investor liquid capital availability, net worth proof, credit history declaration, and executive background review.',
    status: 'PENDING',
    notes: 'Investor net worth declaration and liquid solvency documentation.',
  },
];

/**
 * Helper to check role-based access for a deal room
 */
export function checkDealRoomAccess(
  user: any,
  room: any
): { allowed: boolean; isInternalPrivileged: boolean; role: string } {
  const role = user.role;
  const userId = (user._id || user.id)?.toString();

  if (role === 'admin' || role === 'super_admin') {
    return { allowed: true, isInternalPrivileged: true, role: 'admin' };
  }

  const brokerId = (
    room.assignedBroker?._id ||
    room.assignedBroker ||
    room.broker?._id ||
    room.broker
  )?.toString();
  if (role === 'broker' && brokerId === userId) {
    return { allowed: true, isInternalPrivileged: true, role: 'broker' };
  }

  const investorId = (room.investor?._id || room.investor)?.toString();
  if (role === 'investor' && investorId === userId) {
    return { allowed: true, isInternalPrivileged: false, role: 'investor' };
  }

  const franchisorId = (
    room.franchisor?._id ||
    room.franchisor ||
    room.businessOwner?._id ||
    room.businessOwner
  )?.toString();
  if ((role === 'business_owner' || role === 'brand_owner') && franchisorId === userId) {
    return { allowed: true, isInternalPrivileged: false, role: 'brand_owner' };
  }

  return { allowed: false, isInternalPrivileged: false, role };
}

/**
 * Ensure DealRoom and DueDiligenceChecklist exist for a given BrokerageDeal
 */
export async function getOrCreateDealRoomForDeal(dealId: string): Promise<any> {
  let room = await DealRoom.findOne({ $or: [{ deal: dealId }, { dealRef: dealId }] });

  const deal = await BrokerageDeal.findById(dealId)
    .populate('franchiseListing')
    .populate('investor')
    .populate('businessOwner')
    .populate('assignedBroker');

  if (!deal) return null;

  const listing: any = deal.franchiseListing;

  if (!room) {
    // Verify mutual introduction consent if an introduction governs this pair/deal
    if (deal.introductionRef) {
      const intro = await IntroductionRequest.findById(deal.introductionRef);
      if (!intro || !isMutuallyConsentedIntroduction(intro)) {
        const err: any = new Error('Mutual consent from both investor and franchisor is required before initializing a Deal Room.');
        err.code = 'MUTUAL_CONSENT_REQUIRED';
        err.statusCode = 403;
        throw err;
      }
    } else {
      const pendingIntro = await IntroductionRequest.findOne({
        investorUser: deal.investor?._id || deal.investor,
        franchise: listing?._id || deal.franchiseListing,
      }).sort({ createdAt: -1 });
      if (pendingIntro && !isMutuallyConsentedIntroduction(pendingIntro)) {
        const err: any = new Error('Mutual introduction consent is required before initializing a Deal Room for this inquiry.');
        err.code = 'MUTUAL_CONSENT_REQUIRED';
        err.statusCode = 403;
        throw err;
      }
    }

    // Require a valid active licensed broker before opening a Deal Room
    const validBroker = await validateActiveBroker((deal.assignedBroker as any)?._id || deal.assignedBroker);
    if (!validBroker) {
      const err: any = new Error('An active licensed broker must be assigned by Administration before opening a Deal Room.');
      err.code = 'BROKER_ASSIGNMENT_REQUIRED';
      err.statusCode = 400;
      throw err;
    }

    // Create new DealRoom safely under potential concurrency (NDA must be explicitly accepted, never auto-signed)
    try {
      room = await DealRoom.create({
        deal: deal._id,
        dealRef: deal._id,
        introduction: deal.introductionRef || undefined,
        franchiseListing: listing?._id || deal.franchiseListing,
        franchisor: deal.businessOwner,
        businessOwner: deal.businessOwner,
        investor: deal.investor,
        broker: deal.assignedBroker,
        assignedBroker: deal.assignedBroker,
        roomName: `${listing?.brandName || 'Brand'} - ${deal.dealTitle || 'Franchise Deal Room'}`,
        targetTerritory: listing?.targetTerritories?.[0] || 'Primary Metro Territory',
        stage: (deal.stage as any) || 'discovery_and_nda',
        ndaSigned: false,
        ndaStatus: 'pending',
        ndaVersion: 1,
        completionPercentage: 0,
        outstandingDocumentsCount: 11,
        rejectedOrClarificationCount: 0,
        dealMilestones: [
          { title: 'Deal Room Initialized (Confidentiality NDA Pending)', completed: false },
          { title: 'Due Diligence & Audit Checklist Review', completed: false },
          { title: 'Territory Exclusivity & Commercial Terms', completed: false },
          { title: 'Franchise Agreement Drafting & E-Sign', completed: false },
          { title: 'Closing Escrow & Franchisee Onboarding', completed: false },
        ],
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        room = await DealRoom.findOne({ $or: [{ deal: dealId }, { dealRef: dealId }] });
      } else {
        throw err;
      }
    }
  }

  if (!room) {
    return null;
  }

  if (await initializeTrustedSignatureParticipants(room)) {
    await room.save();
  }

  // Ensure Due Diligence Checklist exists
  let checklist = await DueDiligenceChecklist.findOne({
    $or: [{ deal: deal._id }, { dealRoom: room._id }, { brokerageDeal: deal._id }],
  });

  if (!checklist) {
    checklist = await DueDiligenceChecklist.create({
      deal: deal._id,
      dealRoom: room._id,
      brokerageDeal: deal._id,
      franchiseListing: listing._id,
      investor: deal.investor,
      businessOwner: deal.businessOwner,
      assignedBroker: deal.assignedBroker,
      items: DEFAULT_11_DILIGENCE_ITEMS,
      overallStatus: 'PENDING',
      completionPercentage: 0,
      riskSummary: 'Due diligence initialized. 11 core statutory, commercial, and operational checks pending review.',
    });
  }

  if (!room.dueDiligenceChecklist || room.dueDiligenceChecklist.toString() !== checklist._id.toString()) {
    room.dueDiligenceChecklist = checklist._id as any;
    await room.save();
  }

  return room;
}

/**
 * 1. GET /api/v1/deal-rooms
 * Retrieve deal rooms authorized for the current user
 */
export const getDealRooms = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const userId = user._id.toString();
    const role = user.role;

    let filter: any = {};
    if (role === 'business_owner' || role === 'brand_owner') {
      filter = { $or: [{ franchisor: userId }, { businessOwner: userId }] };
    } else if (role === 'investor') {
      filter = { investor: userId };
    } else if (role === 'broker') {
      filter = { $or: [{ broker: userId }, { assignedBroker: userId }] };
    }
    // Admin / Super Admin get all

    const rooms = await DealRoom.find(filter)
      .populate('franchiseListing', 'brandName industry slug logoUrl bannerUrl investmentRange')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal')
      .populate('dueDiligenceChecklist')
      .sort({ updatedAt: -1 });

    const enrichedRooms = await Promise.all(
      rooms.map((r: any) =>
        serializeDealRoomForViewer(
          {
            ...r.toObject(),
            hasVerifiedNda: hasVerifiedNdaAcceptance(r),
            ndaStatus: hasVerifiedNdaAcceptance(r) ? 'accepted' : 'pending',
          },
          user
        )
      )
    );

    res.json({
      success: true,
      count: enrichedRooms.length,
      data: enrichedRooms,
      disclaimer:
        'All deal room files and statuses are for brokerage evaluation and transaction due diligence. Uploads do not constitute statutory certification or legal validity without executed counsel agreements.',
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 1B. POST /api/v1/deal-rooms/:id/nda/accept
 * Record explicit Confidentiality NDA acceptance from an actual party (never staff impersonation)
 */
export const acceptDealRoomNda = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const userId = user._id.toString();
    const { accepted, ndaVersion } = req.body || {};

    if (accepted !== true) {
      res.status(400).json({
        success: false,
        message: 'Explicit NDA acceptance confirmation (accepted: true) is required.',
      });
      return;
    }

    if (user.role === 'admin' || user.role === 'super_admin' || user.role === 'broker') {
      res.status(403).json({
        success: false,
        message: 'Admins and brokers cannot accept or execute a Confidentiality NDA on behalf of an investor or franchisor.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found.' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. You are not an authorized party to this Deal Room.',
      });
      return;
    }

    if (room.introduction) {
      const intro = await IntroductionRequest.findById(room.introduction);
      if (intro && !isMutuallyConsentedIntroduction(intro)) {
        res.status(403).json({
          success: false,
          message: 'Mutual introduction consent must be verified before accepting the Confidentiality NDA.',
        });
        return;
      }
    }

    const now = new Date();
    const currentRoomVersion = Number(room.ndaVersion || 1);
    if (ndaVersion !== undefined && Number(ndaVersion) !== currentRoomVersion) {
      res.status(400).json({
        success: false,
        code: 'NDA_VERSION_MISMATCH',
        message: `NDA version mismatch. Current required Confidentiality NDA version is v${currentRoomVersion}. Please review and accept the latest terms.`,
      });
      return;
    }
    const activeVersion = currentRoomVersion;
    const partyRole: 'investor' | 'franchisor' = user.role === 'investor' ? 'investor' : 'franchisor';

    if (!Array.isArray(room.ndaParticipants)) {
      room.ndaParticipants = [];
    }

    const existingParticipant = room.ndaParticipants.find(
      (p: any) => p.role === partyRole && p.userId?.toString() === userId
    );
    if (existingParticipant) {
      existingParticipant.acceptedAt = now;
      existingParticipant.ndaVersion = activeVersion;
      existingParticipant.method = 'explicit_platform_nda';
      existingParticipant.ipAddress = req.ip || '';
    } else {
      room.ndaParticipants.push({
        userId: user._id as any,
        role: partyRole,
        acceptedAt: now,
        ndaVersion: activeVersion,
        method: 'explicit_platform_nda',
        ipAddress: req.ip || '',
      });
    }

    if (partyRole === 'investor') {
      room.ndaSigned = true;
      room.ndaStatus = 'accepted';
      room.ndaSignedAt = now;
      room.ndaAcceptedBy = user._id as any;
      room.ndaAcceptedRole = 'investor';
      room.ndaAcceptedAt = now;
      room.ndaAcceptanceMethod = 'explicit_platform_nda';
      room.ndaVersion = activeVersion;
      room.ndaIpAddress = req.ip || '';

      if (Array.isArray(room.dealMilestones) && room.dealMilestones.length > 0) {
        const ndaMilestone = room.dealMilestones.find((m: any) =>
          String(m.title || '').toLowerCase().includes('nda')
        );
        if (ndaMilestone) {
          ndaMilestone.title = 'Deal Room Initialized & Confidentiality NDA Accepted';
          ndaMilestone.completed = true;
          ndaMilestone.completedAt = now;
        }
      }
    }

    await room.save();

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_NDA_ACCEPTED',
      entityType: 'DealRoom',
      entityId: room._id.toString(),
      ipAddress: req.ip || '',
      details: {
        partyRole,
        ndaVersion: activeVersion,
        acceptedAt: now,
        hasVerifiedNda: hasVerifiedNdaAcceptance(room),
      },
    });

    const counterpartyId =
      partyRole === 'investor'
        ? room.franchisor || room.businessOwner
        : room.investor;
    if (counterpartyId) {
      await Notification.create({
        recipient: counterpartyId,
        type: 'deal',
        title: 'Confidentiality NDA Accepted',
        message: `The ${partyRole === 'investor' ? 'investor' : 'franchisor'} explicitly accepted Confidentiality NDA v${activeVersion} for Deal Room "${room.roomName}".`,
        actionUrl: `/deal-room/${room._id}`,
        metadata: { dealRoomId: room._id.toString(), partyRole, ndaVersion: activeVersion },
      });
    }

    const serializedNdaRoom = await serializeDealRoomForViewer(room, user);
    res.json({
      success: true,
      message:
        partyRole === 'investor'
          ? 'Confidentiality NDA accepted. Deal room document vault unlocked.'
          : 'Franchisor Confidentiality NDA acknowledgement recorded.',
      data: {
        ...serializedNdaRoom,
        hasVerifiedNda: hasVerifiedNdaAcceptance(room),
        ndaStatus: hasVerifiedNdaAcceptance(room) ? 'accepted' : 'pending',
        ndaTerms: getDealRoomNdaTerms(room),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 1C. GET /api/v1/deal-rooms/:id/nda/terms
 * Retrieve full Confidentiality NDA terms & acceptance status prior to acceptance
 */
export const getDealRoomNdaTermsHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id).populate('franchiseListing', 'brandName industry');
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found.' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. You are not authorized to access this Deal Room NDA.',
      });
      return;
    }

    const verifiedNda = hasVerifiedNdaAcceptance(room);
    res.json({
      success: true,
      data: {
        dealRoomId: room._id,
        hasVerifiedNda: verifiedNda,
        ndaStatus: verifiedNda ? 'accepted' : 'pending',
        ndaTerms: getDealRoomNdaTerms(room),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 2. GET /api/v1/deal-rooms/:id
 * Retrieve single deal room with full details, role access verification, tasks, meetings, and activities
 */
export const getDealRoomById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    // Find by room _id or deal _id
    let room = await DealRoom.findOne({
      $or: [{ _id: id.match(/^[0-9a-fA-F]{24}$/) ? id : null }, { deal: id }, { dealRef: id }],
    })
      .populate('franchiseListing')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal')
      .populate('dueDiligenceChecklist');

    // If deal exists but room not yet created, verify authorization BEFORE auto-initializing
    if (!room && id.match(/^[0-9a-fA-F]{24}$/)) {
      const deal = await BrokerageDeal.findById(id);
      if (deal) {
        const preliminaryAccess = checkDealRoomAccess(user, {
          investor: deal.investor,
          businessOwner: deal.businessOwner,
          franchisor: deal.businessOwner,
          assignedBroker: deal.assignedBroker,
          broker: deal.assignedBroker,
        });
        if (!preliminaryAccess.allowed) {
          res.status(403).json({
            success: false,
            message: 'Forbidden. You do not have permission to access this private Deal Room.',
          });
          return;
        }
        try {
          room = await getOrCreateDealRoomForDeal(deal._id.toString());
        } catch (creationErr: any) {
          if (creationErr?.statusCode === 400 || creationErr?.code === 'BROKER_ASSIGNMENT_REQUIRED') {
            res.status(400).json({
              success: false,
              code: creationErr.code || 'BROKER_ASSIGNMENT_REQUIRED',
              message: creationErr.message,
            });
            return;
          }
          if (creationErr?.statusCode === 403 || creationErr?.code === 'MUTUAL_CONSENT_REQUIRED') {
            res.status(403).json({
              success: false,
              code: 'MUTUAL_CONSENT_REQUIRED',
              message: creationErr.message,
            });
            return;
          }
          throw creationErr;
        }
        if (room) {
          room = await DealRoom.findById(room._id)
            .populate('franchiseListing')
            .populate('franchisor', 'fullName email phone role')
            .populate('businessOwner', 'fullName email phone role')
            .populate('investor', 'fullName email phone role')
            .populate('broker', 'fullName email phone role')
            .populate('assignedBroker', 'fullName email phone role')
            .populate('deal')
            .populate('dueDiligenceChecklist');
        }
      }
    }

    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    // Role-based access check
    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to access this private Deal Room.',
      });
      return;
    }

    // Ensure trusted signature participants are initialized on older or newly opened rooms
    if (await initializeTrustedSignatureParticipants(room)) {
      await room.save();
    }

    // Ensure DueDiligenceChecklist is initialized and linked
    if (!room.dueDiligenceChecklist) {
      let checklist = await DueDiligenceChecklist.findOne({
        $or: [{ dealRoom: room._id }, { deal: room.deal || room.dealRef }],
      });
      if (!checklist) {
        checklist = await DueDiligenceChecklist.create({
          dealRoom: room._id,
          deal: room.deal || room.dealRef,
          brokerageDeal: room.deal || room.dealRef,
          franchiseListing: room.franchiseListing,
          investor: room.investor,
          businessOwner: room.franchisor || room.businessOwner,
          assignedBroker: room.assignedBroker || room.broker,
          items: DEFAULT_11_DILIGENCE_ITEMS,
          overallStatus: 'PENDING',
          completionPercentage: 0,
        });
      }
      room.dueDiligenceChecklist = checklist._id as any;
      await room.save();
      const reloaded = await DealRoom.findById(room._id)
        .populate('franchiseListing')
        .populate('franchisor', 'fullName email phone role')
        .populate('businessOwner', 'fullName email phone role')
        .populate('investor', 'fullName email phone role')
        .populate('broker', 'fullName email phone role')
        .populate('assignedBroker', 'fullName email phone role')
        .populate('deal')
        .populate('dueDiligenceChecklist');
      if (reloaded) room = reloaded;
    }

    // Fetch related activities, tasks, meetings
    const dealId = room.deal?._id || room.deal || room.dealRef;
    const [tasks, meetings, documentsCount] = await Promise.all([
      dealId ? Task.find({ relatedDeal: dealId }).sort({ dueDate: 1 }).limit(10) : [],
      Meeting.find({
        $or: [
          { dealRoom: room._id },
          ...(dealId ? [{ relatedDeal: dealId }] : []),
        ],
      })
        .populate('organizer', 'fullName email role')
        .populate('participants', 'fullName email role')
        .sort({ scheduledStartTime: -1 })
        .limit(10),
      DealDocument.countDocuments({ dealRoom: room._id }),
    ]);

    // Calculate live effective progress metrics from DueDiligenceChecklist
    let completionPercentage = room.completionPercentage || 0;
    let effectiveCompletionPercentage = completionPercentage;
    let mandatoryCompletionPercentage = 0;
    let effectiveApprovedCount = 0;
    let effectiveApprovedMandatoryCount = 0;
    let mandatoryItemsCount = 0;
    let reReviewRequiredCount = 0;
    let outstandingCount = 0;
    let rejectedOrClarificationCount = 0;

    const checklist: any = room.dueDiligenceChecklist;
    if (checklist && checklist.items && checklist.items.length > 0) {
      const effectiveSummary = await computeEffectiveChecklistSummary({
        roomId: room._id,
        items: checklist.items,
      });
      completionPercentage = effectiveSummary.effectiveCompletionPercentage;
      effectiveCompletionPercentage = effectiveSummary.effectiveCompletionPercentage;
      mandatoryCompletionPercentage = effectiveSummary.mandatoryCompletionPercentage;
      effectiveApprovedCount = effectiveSummary.effectiveApprovedCount;
      effectiveApprovedMandatoryCount = effectiveSummary.effectiveApprovedMandatoryCount;
      mandatoryItemsCount = effectiveSummary.mandatoryItems;
      reReviewRequiredCount = effectiveSummary.reReviewItems.length;
      outstandingCount = checklist.items.filter(
        (i: any) =>
          i.status === 'PENDING' ||
          i.status === 'IN_PROGRESS' ||
          i.status === 'SUBMITTED' ||
          i.status === 'UNDER_REVIEW' ||
          i.status === 'pending' ||
          i.status === 'in_review'
      ).length;
      rejectedOrClarificationCount = checklist.items.filter(
        (i: any) =>
          i.status === 'REJECTED' ||
          i.status === 'NEEDS_CLARIFICATION' ||
          i.status === 'flagged'
      ).length + effectiveSummary.reReviewItems.filter((r) => {
        const raw = checklist.items.find((i: any) => i.itemId === r.itemId);
        return raw && (raw.status === 'APPROVED' || raw.status === 'verified');
      }).length;
    }

    const verifiedNda = hasVerifiedNdaAcceptance(room);

    // Best-effort idempotent recovery of any pending agreement audit/notification side effects
    try {
      await reconcileAgreementSideEffects(room._id.toString());
    } catch {
      // Non-fatal during room read
    }

    const serializedRoom = await serializeDealRoomForViewer(
      {
        ...room.toObject(),
        ndaSigned: verifiedNda,
        hasVerifiedNda: verifiedNda,
        ndaStatus: verifiedNda ? 'accepted' : 'pending',
        ndaTerms: getDealRoomNdaTerms(room),
        completionPercentage,
        effectiveCompletionPercentage,
        mandatoryCompletionPercentage,
        effectiveApprovedCount,
        effectiveApprovedMandatoryCount,
        mandatoryItemsCount,
        reReviewRequiredCount,
        outstandingCount,
        rejectedOrClarificationCount,
        documentsCount,
        recentTasks: tasks,
        recentMeetings: meetings,
        userRoleInRoom: access.role,
        isInternalPrivileged: access.isInternalPrivileged,
        legalDisclaimer:
          'Private deal workspace for authorized participants. Uploaded files, checklists, and notes do not represent statutory compliance guarantees or legal certifications until formal legal counsel execution.',
      },
      user
    );

    res.json({
      success: true,
      data: serializedRoom,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 3. GET /api/v1/deal-rooms/:id/documents
 * List all documents for this deal room, filtered by user permissions
 */
export const getDealRoomDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied to this deal room.' });
      return;
    }

    if (user.role === 'investor') {
      if (room.introduction) {
        const intro = await IntroductionRequest.findById(room.introduction);
        if (!intro || !isMutuallyConsentedIntroduction(intro)) {
          res.status(403).json({
            success: false,
            code: 'MUTUAL_CONSENT_REQUIRED',
            message: 'Mutual introduction consent is required before accessing deal room documents.',
          });
          return;
        }
      }
      if (!hasVerifiedNdaAcceptance(room)) {
        res.status(403).json({
          success: false,
          code: 'NDA_REQUIRED',
          message: 'Explicit Confidentiality NDA acceptance is required before viewing deal room documents.',
        });
        return;
      }
    }

    const filter: any = { dealRoom: room._id };

    // Investors and brand owners cannot see internal documents or role-restricted files
    if (!access.isInternalPrivileged) {
      filter.isInternalOnly = false;
      const allowedRoleMatches =
        user.role === 'business_owner' || user.role === 'brand_owner'
          ? ['business_owner', 'brand_owner']
          : [user.role];
      filter.allowedRoles = { $in: allowedRoleMatches };
    }

    const documents = await DealDocument.find(filter)
      .populate('uploadedBy', 'fullName email role')
      .populate('reviewedBy', 'fullName email role')
      .sort({ createdAt: -1 });

    const serializedDocs = documents.map((d) => serializeDealDocumentForViewer(d, user));

    res.json({
      success: true,
      count: serializedDocs.length,
      data: serializedDocs,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 4. POST /api/v1/deal-rooms/:id/documents
 * Upload document into private storage with metadata and role permissions
 */
export const uploadDealRoomDocument = async (req: Request, res: Response): Promise<void> => {
  const file = req.file;
  let shouldCleanupFile = false;

  try {
    const { id } = req.params;
    const user = req.user!;

    if (!file) {
      res.status(400).json({ success: false, message: 'No file provided or unsupported file format.' });
      return;
    }

    const storage = getStorageService();
    if (storage.name === 's3') {
      shouldCleanupFile = true;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      shouldCleanupFile = true;
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      shouldCleanupFile = true;
      res.status(403).json({ success: false, message: 'You are not an authorized participant of this deal room.' });
      return;
    }

    const {
      title,
      category,
      isInternalOnly,
      allowedRoles,
      relatedDiligenceItem,
      notes,
    } = req.body;

    if (category === 'AGREEMENT_DRAFT') {
      if (!canUploadAgreementDraft(user, room)) {
        shouldCleanupFile = true;
        res.status(403).json({
          success: false,
          code: 'AGREEMENT_UPLOAD_FORBIDDEN',
          message: 'Only the Franchisor, assigned Broker, or Administrator may upload or replace Franchise Agreement drafts.',
        });
        return;
      }
      if (isInternalOnly === true || isInternalOnly === 'true') {
        shouldCleanupFile = true;
        res.status(400).json({
          success: false,
          code: 'AGREEMENT_INTERNAL_FORBIDDEN',
          message: 'Franchise agreement drafts cannot be marked internal-only because mandatory signatories must review them.',
        });
        return;
      }
      if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
        shouldCleanupFile = true;
        res.status(409).json({
          success: false,
          code: 'AGREEMENT_FINALIZED',
          message: 'Cannot replace or modify an already finalized agreement in a closed Deal Room.',
        });
        return;
      }
    }

    if (category === 'EXECUTED_AGREEMENT') {
      if (!env.FINAL_EXECUTION_ENABLED) {
        shouldCleanupFile = true;
        res.status(403).json({
          success: false,
          code: 'FINAL_EXECUTION_DISABLED',
          message: 'Final agreement execution workflow is not enabled under current platform policy.',
        });
        return;
      }
      if (!canUploadAgreementDraft(user, room)) {
        shouldCleanupFile = true;
        res.status(403).json({
          success: false,
          code: 'FINAL_EXECUTION_ROLE_RESTRICTED',
          message: 'Only the Franchisor, assigned Broker, or Administrator may upload a Final Executed Agreement.',
        });
        return;
      }
      if (isInternalOnly === true || isInternalOnly === 'true') {
        shouldCleanupFile = true;
        res.status(400).json({
          success: false,
          code: 'EXECUTED_AGREEMENT_INTERNAL_FORBIDDEN',
          message: 'Final executed agreements cannot be marked internal-only.',
        });
        return;
      }
      if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
        shouldCleanupFile = true;
        res.status(409).json({
          success: false,
          code: 'ALREADY_FINALIZED',
          message: 'Cannot upload a new executed agreement in an already finalized Deal Room.',
        });
        return;
      }
      if (room.finalExecution?.status === 'pending_review') {
        shouldCleanupFile = true;
        res.status(409).json({
          success: false,
          code: 'FINAL_EXECUTION_ALREADY_PENDING',
          message: 'An executed agreement is already pending administrative review.',
        });
        return;
      }
      if (
        room.stage !== 'commercially_confirmed' ||
        room.signatureRequest?.status !== 'commercially_confirmed'
      ) {
        shouldCleanupFile = true;
        res.status(409).json({
          success: false,
          code: 'COMMERCIAL_CONFIRMATION_REQUIRED',
          message: 'All required parties must complete OTP commercial confirmation before uploading a Final Executed Agreement.',
        });
        return;
      }
    }

    if (relatedDiligenceItem) {
      const targetPillarId = String(relatedDiligenceItem).trim();
      if (!isCategoryAllowedForPillar(targetPillarId, category)) {
        shouldCleanupFile = true;
        res.status(422).json({
          success: false,
          code: 'UNRELATED_EVIDENCE_CATEGORY',
          message: `Document category "${category}" is not eligible evidence for pillar "${targetPillarId}".`,
        });
        return;
      }
      const roomChecklist = await DueDiligenceChecklist.findOne({
        $or: [
          ...(room.dueDiligenceChecklist ? [{ _id: room.dueDiligenceChecklist }] : []),
          { dealRoom: room._id },
        ],
      }).select('items.itemId');
      if (
        roomChecklist &&
        !roomChecklist.items.some((i) => i.itemId === targetPillarId)
      ) {
        shouldCleanupFile = true;
        res.status(400).json({
          success: false,
          code: 'INVALID_PILLAR_ID',
          message: `Unknown diligence pillar "${targetPillarId}" for this Deal Room.`,
        });
        return;
      }
    }

    const fileBuffer = await fs.promises.readFile(file.path);
    if (category === 'AGREEMENT_DRAFT' || category === 'EXECUTED_AGREEMENT') {
      try {
        await validateAgreementPdfBuffer(fileBuffer, file.mimetype, file.originalname);
      } catch (pdfErr: any) {
        shouldCleanupFile = true;
        res.status(pdfErr?.statusCode || 400).json({
          success: false,
          code: pdfErr?.code || 'INVALID_AGREEMENT_PDF',
          message: pdfErr?.message || 'Agreement documents must be valid PDF files.',
        });
        return;
      }
    }
    const contentHash = computeBufferSha256(fileBuffer);

    const parsedInternalOnly =
      access.isInternalPrivileged && (isInternalOnly === true || isInternalOnly === 'true');

    let parsedRoles = ['investor', 'business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'];
    if (allowedRoles) {
      parsedRoles = Array.isArray(allowedRoles)
        ? allowedRoles
        : allowedRoles.split(',').map((r: string) => r.trim());
    }

    let finalKey = file.filename;
    let finalPath = path.relative(process.cwd(), file.path);

    if (storage.name === 's3') {
      const saved = await storage.saveFile(file.filename, fileBuffer, file.mimetype);
      finalKey = saved.key;
      finalPath = `s3://${env.AWS_S3_BUCKET || 'franchisebridge-private-vault'}/${saved.key}`;
    }

    const doc = await DealDocument.create({
      dealRoom: room._id,
      deal: room.deal || room.dealRef,
      title: title || file.originalname,
      fileName: file.originalname,
      storageKey: finalKey,
      filePath: finalPath,
      category: category || 'OTHER_SUPPORTING',
      uploadedBy: user._id,
      uploadedAt: new Date(),
      fileSize: file.size,
      mimeType: file.mimetype,
      contentHash,
      status: 'SUBMITTED',
      isInternalOnly: parsedInternalOnly,
      allowedRoles: parsedRoles as import('../models/DealDocument').IDealDocument['allowedRoles'],
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: file.originalname,
          storageKey: finalKey,
          fileSize: file.size,
          mimeType: file.mimetype,
          contentHash,
          uploadedBy: user._id,
          uploadedAt: new Date(),
          changeNote: notes || 'Initial document upload',
        },
      ],
      reviewerNotes: notes || '',
      relatedDiligenceItem: relatedDiligenceItem || '',
      isLegallyCertified: false,
    });

    // If related to a diligence item, attach to checklist and recompute effective progress
    if (relatedDiligenceItem) {
      const linkedChecklist = await DueDiligenceChecklist.findOne({
        $or: [
          ...(room.dueDiligenceChecklist ? [{ _id: room.dueDiligenceChecklist }] : []),
          { dealRoom: room._id },
        ],
      });
      if (linkedChecklist) {
        const linkedItem = linkedChecklist.items.find((i) => i.itemId === relatedDiligenceItem);
        if (linkedItem) {
          const existingRefs = Array.isArray(linkedItem.evidenceDocuments)
            ? linkedItem.evidenceDocuments.map((id) => id.toString())
            : [];
          if (!existingRefs.includes(doc._id.toString())) {
            linkedItem.evidenceDocuments = [...(linkedItem.evidenceDocuments || []), doc._id as any];
          }
          const wasApproved = linkedItem.status === 'APPROVED' || linkedItem.status === 'verified';
          if (wasApproved) {
            linkedItem.status = 'NEEDS_CLARIFICATION';
            linkedItem.verifiedAt = undefined;
            linkedItem.verifiedBy = undefined;
            linkedItem.approvedEvidenceSnapshot = undefined;
            linkedItem.evidenceInvalidationReason = `New evidence "${doc.title}" was uploaded and linked; explicit checklist re-review is required.`;
            linkedItem.evidenceInvalidatedAt = new Date();
          } else if (linkedItem.status === 'PENDING' || linkedItem.status === 'IN_PROGRESS' || linkedItem.status === 'pending') {
            linkedItem.status = 'SUBMITTED';
          }

          const effectiveSummary = await computeEffectiveChecklistSummary({
            roomId: room._id,
            items: linkedChecklist.items,
          });
          linkedChecklist.completionPercentage = effectiveSummary.effectiveCompletionPercentage;
          if (effectiveSummary.effectiveCompletionPercentage === 100) {
            linkedChecklist.overallStatus = 'APPROVED';
          } else if (linkedChecklist.items.some((i) => i.status === 'REJECTED' || i.status === 'flagged')) {
            linkedChecklist.overallStatus = 'REJECTED';
          } else if (linkedChecklist.items.some((i) => i.status === 'NEEDS_CLARIFICATION')) {
            linkedChecklist.overallStatus = 'NEEDS_CLARIFICATION';
          } else if (linkedChecklist.items.some((i) => i.status === 'UNDER_REVIEW' || i.status === 'in_review')) {
            linkedChecklist.overallStatus = 'UNDER_REVIEW';
          } else {
            linkedChecklist.overallStatus = 'IN_PROGRESS';
          }
          await linkedChecklist.save();

          room.completionPercentage = effectiveSummary.effectiveCompletionPercentage;
          room.outstandingDocumentsCount = linkedChecklist.items.filter(
            (i) =>
              i.status === 'PENDING' ||
              i.status === 'IN_PROGRESS' ||
              i.status === 'SUBMITTED' ||
              i.status === 'UNDER_REVIEW'
          ).length;
          room.rejectedOrClarificationCount = linkedChecklist.items.filter(
            (i) => i.status === 'REJECTED' || i.status === 'NEEDS_CLARIFICATION'
          ).length;

          if (wasApproved) {
            await AuditLog.create({
              actor: user._id,
              actorRole: user.role,
              actorEmail: user.email,
              action: 'DILIGENCE_REOPENED_ON_EVIDENCE_CHANGE',
              entityType: 'DueDiligenceChecklist',
              entityId: linkedChecklist._id.toString(),
              details: {
                dealRoomId: room._id.toString(),
                documentId: doc._id.toString(),
                reopenedItemIds: [linkedItem.itemId],
                reason: linkedItem.evidenceInvalidationReason,
                newCompletionPercentage: linkedChecklist.completionPercentage,
              },
            }).catch(() => undefined);
          }
        }
      }
    }

    // Append to DealRoom legacy sharedDocuments for backwards compatibility
    room.sharedDocuments.push({
      docId: doc._id.toString(),
      title: doc.title,
      docType: doc.category,
      fileUrl: `/api/v1/deal-rooms/${room._id}/documents/${doc._id}/download`,
      uploadedBy: user._id,
      accessRoles: parsedRoles,
      uploadedAt: new Date(),
    });

    // If an agreement draft was uploaded, bind version and invalidate prior participant confirmations
    if (doc.category === 'AGREEMENT_DRAFT') {
      await invalidateAgreementOtpsForRoom(room._id, `New agreement draft uploaded: ${doc.title}`);
      await initializeTrustedSignatureParticipants(room);
      const invResult = invalidateAgreementConfirmations(
        room,
        user._id,
        `New agreement draft uploaded: ${doc.title}`,
        doc._id,
        doc.currentVersion,
        doc.title,
        doc.contentHash,
        doc.status
      );
      if (invResult.hadPriorConfirmations) {
        await AuditLog.create({
          actor: user._id,
          actorRole: user.role,
          actorEmail: user.email,
          action: 'AGREEMENT_CONFIRMATIONS_INVALIDATED',
          entityType: 'DealRoom',
          entityId: room._id.toString(),
          details: {
            reason: `New agreement draft uploaded: ${doc.title}`,
            previousVersion: invResult.previousVersion,
            newVersion: invResult.newVersion,
            documentId: doc._id.toString(),
          },
        });
      }
    }

    const updatedRoomOnUpload = await DealRoom.findOneAndUpdate(
      { _id: room._id, __v: room.__v },
      {
        $set: {
          signatureRequest: room.signatureRequest,
          sharedDocuments: room.sharedDocuments,
          stage: room.stage,
        },
        $inc: { __v: 1 },
      },
      { new: true }
    );
    if (!updatedRoomOnUpload) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_ROOM_CONFLICT',
        message: 'Deal room agreement state changed concurrently during upload. Please retry.',
      });
      return;
    }

    // Log in AuditLog
    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_DOCUMENT_UPLOADED',
      entityType: 'DealDocument',
      entityId: doc._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        category: doc.category,
        fileName: doc.fileName,
        fileSize: doc.fileSize,
      },
    });

    // Record activity in BrokerageDeal
    if (room.deal) {
      await BrokerageDeal.findByIdAndUpdate(room.deal, {
        $push: {
          activities: {
            type: 'note',
            summary: `Document uploaded: ${doc.title} (${doc.category})`,
            performedBy: user._id,
            timestamp: new Date(),
          },
        },
      });
    }

    // Generate notification for deal participants
    const notifyRecipient =
      user.role === 'investor' || user.role === 'business_owner'
        ? (room.assignedBroker || room.broker)
        : room.investor;

    if (notifyRecipient) {
      await Notification.create({
        recipient: notifyRecipient,
        type: 'document',
        title: 'New Deal Room Document Uploaded',
        message: `${doc.title} (${doc.category}) was uploaded to ${room.roomName}.`,
        actionUrl: `/deal-room/${room._id}`,
        metadata: { dealRoomId: room._id, docId: doc._id },
      });
    }

    res.status(201).json({
      success: true,
      message: 'Document uploaded securely to private storage',
      data: serializeDealDocumentForViewer(doc, user),
    });
  } catch (error: any) {
    shouldCleanupFile = true;
    res.status(500).json({ success: false, message: error.message });
  } finally {
    if (file && shouldCleanupFile) {
      try {
        if (fs.existsSync(file.path)) {
          await fs.promises.unlink(file.path);
        }
      } catch (cleanupErr) {
        console.error('Failed to clean up temporary upload file:', cleanupErr);
      }
    }
  }
};

/**
 * 5. POST /api/v1/deal-rooms/:id/documents/:docId/versions
 * Upload a new version for an existing document
 */
export const uploadDealDocumentVersion = async (req: Request, res: Response): Promise<void> => {
  const file = req.file;
  let shouldCleanupFile = false;

  try {
    const { id, docId } = req.params;
    const user = req.user!;

    if (!file) {
      res.status(400).json({ success: false, message: 'No file provided for new version.' });
      return;
    }

    const storage = getStorageService();
    if (storage.name === 's3') {
      shouldCleanupFile = true;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      shouldCleanupFile = true;
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      shouldCleanupFile = true;
      res.status(403).json({ success: false, message: 'Unauthorized to upload new version.' });
      return;
    }

    const doc = await DealDocument.findOne({ _id: docId, dealRoom: room._id });
    if (!doc) {
      shouldCleanupFile = true;
      res.status(404).json({ success: false, message: 'Document not found' });
      return;
    }

    const isAgreementDoc =
      doc.category === 'AGREEMENT_DRAFT' ||
      (room.signatureRequest?.agreementDocumentId &&
        room.signatureRequest.agreementDocumentId.toString() === doc._id.toString());

    if (isAgreementDoc) {
      if (!canUploadAgreementDraft(user, room)) {
        shouldCleanupFile = true;
        res.status(403).json({
          success: false,
          code: 'AGREEMENT_UPLOAD_FORBIDDEN',
          message: 'Only the Franchisor, assigned Broker, or Administrator may upload a new agreement version.',
        });
        return;
      }
      if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
        shouldCleanupFile = true;
        res.status(409).json({
          success: false,
          code: 'AGREEMENT_FINALIZED',
          message: 'Cannot upload a new version of a finalized agreement after completion.',
        });
        return;
      }
    }

    const fileBuffer = await fs.promises.readFile(file.path);
    if (isAgreementDoc) {
      try {
        await validateAgreementPdfBuffer(fileBuffer, file.mimetype, file.originalname);
      } catch (pdfErr: any) {
        shouldCleanupFile = true;
        res.status(pdfErr?.statusCode || 400).json({
          success: false,
          code: pdfErr?.code || 'INVALID_AGREEMENT_PDF',
          message: pdfErr?.message || 'Agreement drafts must be valid PDF files.',
        });
        return;
      }
    }
    const contentHash = computeBufferSha256(fileBuffer);

    const newVersionNumber = doc.currentVersion + 1;
    const changeNote = req.body.changeNote || `Version ${newVersionNumber} revision`;

    let finalKey = file.filename;
    let finalPath = path.relative(process.cwd(), file.path);

    if (storage.name === 's3') {
      const saved = await storage.saveFile(file.filename, fileBuffer, file.mimetype);
      finalKey = saved.key;
      finalPath = `s3://${env.AWS_S3_BUCKET || 'franchisebridge-private-vault'}/${saved.key}`;
    }

    // Append to versions array (immutable previous versions)
    doc.versions.push({
      versionNumber: newVersionNumber,
      fileName: file.originalname,
      storageKey: finalKey,
      fileSize: file.size,
      mimeType: file.mimetype,
      contentHash,
      uploadedBy: user._id,
      uploadedAt: new Date(),
      changeNote,
    });

    // Update current active pointers
    const prevStatus = doc.status;
    doc.currentVersion = newVersionNumber;
    doc.fileName = file.originalname;
    doc.storageKey = finalKey;
    doc.filePath = finalPath;
    doc.fileSize = file.size;
    doc.mimeType = file.mimetype;
    doc.contentHash = contentHash;
    doc.status = 'UNDER_REVIEW';
    doc.approvedVersion = undefined;
    doc.approvedContentHash = undefined;
    doc.additionalAuthorizedPillars = [];

    const updatedDoc = await DealDocument.findOneAndUpdate(
      { _id: doc._id, __v: doc.__v },
      {
        $set: {
          currentVersion: doc.currentVersion,
          fileName: doc.fileName,
          storageKey: doc.storageKey,
          filePath: doc.filePath,
          fileSize: doc.fileSize,
          mimeType: doc.mimeType,
          contentHash: doc.contentHash,
          status: doc.status,
          versions: doc.versions,
          additionalAuthorizedPillars: [],
        },
        $unset: {
          approvedVersion: 1,
          approvedContentHash: 1,
        },
        $inc: { __v: 1 },
      },
      { new: true }
    );
    if (!updatedDoc) {
      res.status(409).json({
        success: false,
        code: 'DOCUMENT_VERSION_CONFLICT',
        message: 'Document was modified concurrently. Please refresh and try again.',
      });
      return;
    }

    if (prevStatus === 'APPROVED') {
      await invalidateDiligenceForChangedDocument({
        roomId: room._id,
        documentId: doc._id,
        documentTitle: doc.title,
        documentVersion: newVersionNumber,
        documentRevision: updatedDoc.__v,
        documentHash: contentHash,
        actorId: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        reason: `Evidence document "${doc.title}" was updated to version ${newVersionNumber} and requires re-review.`,
      });
    }

    if (isAgreementDoc) {
      await invalidateAgreementOtpsForRoom(room._id, `Agreement document updated to version ${newVersionNumber}.`);
      await initializeTrustedSignatureParticipants(room);
      const invResult = invalidateAgreementConfirmations(
        room,
        user._id,
        `Agreement document updated to version ${newVersionNumber}: ${changeNote}`,
        doc._id,
        newVersionNumber,
        doc.title,
        contentHash,
        doc.status
      );
      const updatedRoomOnVersion = await DealRoom.findOneAndUpdate(
        { _id: room._id, __v: room.__v },
        {
          $set: {
            signatureRequest: room.signatureRequest,
            stage: room.stage,
          },
          $inc: { __v: 1 },
        },
        { new: true }
      );
      if (!updatedRoomOnVersion) {
        res.status(409).json({
          success: false,
          code: 'CONCURRENT_ROOM_CONFLICT',
          message: 'Deal room agreement state changed concurrently during version upload. Please retry.',
        });
        return;
      }

      if (invResult.hadPriorConfirmations) {
        await AuditLog.create({
          actor: user._id,
          actorRole: user.role,
          actorEmail: user.email,
          action: 'AGREEMENT_CONFIRMATIONS_INVALIDATED',
          entityType: 'DealRoom',
          entityId: room._id.toString(),
          details: {
            reason: `Agreement version ${newVersionNumber} uploaded`,
            previousVersion: invResult.previousVersion,
            newVersion: invResult.newVersion,
            documentId: doc._id.toString(),
          },
        });
      }
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_DOCUMENT_VERSION_UPLOADED',
      entityType: 'DealDocument',
      entityId: doc._id.toString(),
      details: {
        versionNumber: newVersionNumber,
        fileName: file.originalname,
      },
    });

    res.json({
      success: true,
      message: `Document version ${newVersionNumber} uploaded successfully`,
      data: serializeDealDocumentForViewer(doc, user),
    });
  } catch (error: any) {
    shouldCleanupFile = true;
    res.status(500).json({ success: false, message: error.message });
  } finally {
    if (file && shouldCleanupFile) {
      try {
        if (fs.existsSync(file.path)) {
          await fs.promises.unlink(file.path);
        }
      } catch (cleanupErr) {
        console.error('Failed to clean up temporary upload file:', cleanupErr);
      }
    }
  }
};

/**
 * 6. GET /api/v1/deal-rooms/:id/documents/:docId/download
 * Secure document download from private storage with role verification and audit logging
 */
export const downloadDealDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, docId } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Forbidden. You do not have permission to download deal files.' });
      return;
    }

    if (user.role === 'investor') {
      if (room.introduction) {
        const intro = await IntroductionRequest.findById(room.introduction);
        if (!intro || !isMutuallyConsentedIntroduction(intro)) {
          res.status(403).json({
            success: false,
            code: 'MUTUAL_CONSENT_REQUIRED',
            message: 'Mutual introduction consent is required before downloading deal room documents.',
          });
          return;
        }
      }
      if (!hasVerifiedNdaAcceptance(room)) {
        res.status(403).json({
          success: false,
          code: 'NDA_REQUIRED',
          message: 'Explicit Confidentiality NDA acceptance is required before downloading deal room documents.',
        });
        return;
      }
    }

    const doc = await DealDocument.findOne({ _id: docId, dealRoom: room._id });
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found' });
      return;
    }

    // Confidentiality check for internal only docs
    if (doc.isInternalOnly && !access.isInternalPrivileged) {
      res.status(403).json({
        success: false,
        message: 'Access denied. This document is designated for internal brokerage review only.',
      });
      return;
    }

    // Role permission check
    const userRoleKey = user.role === 'business_owner' ? 'business_owner' : user.role;
    const isRolePermitted =
      userRoleKey === 'business_owner' || userRoleKey === 'brand_owner'
        ? doc.allowedRoles.includes('business_owner' as any) || doc.allowedRoles.includes('brand_owner' as any)
        : doc.allowedRoles.includes(userRoleKey as any);
    if (!access.isInternalPrivileged && !isRolePermitted) {
      res.status(403).json({
        success: false,
        message: 'Access denied. Your role is not authorized to download this file.',
      });
      return;
    }

    const storage = getStorageService();

    // Check if client requested a presigned download URL (15-min expiration)
    if (req.query.format === 'presigned' || req.query.presigned === 'true') {
      if (!env.ALLOW_PRESIGNED_URLS) {
        res.status(403).json({
          success: false,
          message: 'Presigned download URLs are disabled by security policy. Use direct authenticated download streaming.',
        });
        return;
      }

      if (doc.isInternalOnly || doc.category === 'AGREEMENT_DRAFT') {
        res.status(403).json({
          success: false,
          code: 'PRESIGNED_PROHIBITED_FOR_AGREEMENT',
          message: 'Presigned URLs are prohibited for internal documents and agreement drafts. Direct authenticated streaming required.',
        });
        return;
      }

      const presignedUrl = await storage.getDownloadUrl(doc.storageKey || doc.fileName, 900);
      res.json({
        success: true,
        data: {
          downloadUrl: presignedUrl,
          expiresInSeconds: 900,
          fileName: doc.fileName,
        },
      });
      return;
    }

    const isPreview = req.query.preview === 'true' || req.query.inline === 'true';
    const dispositionType = isPreview ? 'inline' : 'attachment';

    const isBoundAgreement =
      doc.category === 'AGREEMENT_DRAFT' &&
      room.signatureRequest?.agreementDocumentId?.toString() === doc._id.toString() &&
      Boolean(doc.contentHash);

    let verifiedS3Stream: any = null;
    let verifiedLocalPath = '';

    // Verify storage readability and integrity BEFORE recording review/access evidence
    if (isBoundAgreement) {
      const hashCheck = await verifyDocumentStorageReadableAndHash(doc);
      if (!hashCheck.ok) {
        res.status(hashCheck.statusCode).json({
          success: false,
          code: hashCheck.code,
          message: hashCheck.message,
        });
        return;
      }
    }

    if (storage.name === 's3') {
      try {
        verifiedS3Stream = await storage.getFileStream(doc.storageKey || doc.fileName);
      } catch {
        res.status(404).json({ success: false, message: 'File not found on storage.' });
        return;
      }
    } else {
      verifiedLocalPath = path.isAbsolute(doc.filePath)
        ? doc.filePath
        : path.join(process.cwd(), doc.filePath);

      if (!fs.existsSync(verifiedLocalPath)) {
        res.status(404).json({ success: false, message: 'File is not present on physical storage.' });
        return;
      }
    }

    // Compute SHA-256 of reviewed bytes when missing on legacy documents
    let reviewedContentHash = doc.contentHash;
    if (!reviewedContentHash || !/^[a-f0-9]{64}$/i.test(reviewedContentHash)) {
      if (storage.name === 's3') {
        const hashRes = await computeDocumentStorageSha256(doc);
        if (hashRes.ok) {
          reviewedContentHash = hashRes.hash;
        }
      } else if (verifiedLocalPath) {
        reviewedContentHash = computeBufferSha256(await fs.promises.readFile(verifiedLocalPath));
      }
    }

    // Record access history only after storage object verification succeeded
    doc.accessHistory.push({
      user: user._id,
      action: isPreview ? 'view' : 'download',
      documentVersion: doc.currentVersion,
      ...(reviewedContentHash ? { contentHash: reviewedContentHash } : {}),
      timestamp: new Date(),
      ipAddress: req.ip || '',
    });
    await doc.save();

    // Only record bound AGREEMENT_DRAFT review eligibility when APPROVED and verified readable
    if (isBoundAgreement && doc.status === 'APPROVED') {
      const currentAgVer = room.signatureRequest?.agreementVersion || 1;
      const alreadyLogged = (room.signatureRequest?.agreementAccessLogs || []).some(
        (entry: any) =>
          entry.userId?.toString() === user._id.toString() &&
          entry.documentId?.toString() === doc._id.toString() &&
          Number(entry.documentVersion) === Number(doc.currentVersion) &&
          entry.documentHash === doc.contentHash &&
          Number(entry.agreementVersion) === Number(currentAgVer)
      );
      if (!alreadyLogged) {
        await DealRoom.updateOne(
          { _id: room._id },
          {
            $push: {
              'signatureRequest.agreementAccessLogs': {
                userId: user._id,
                documentId: doc._id,
                documentVersion: doc.currentVersion,
                documentHash: doc.contentHash,
                agreementVersion: currentAgVer,
                accessedAt: new Date(),
              },
            },
            $inc: { __v: 1 },
          }
        );
      }
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_DOCUMENT_DOWNLOADED',
      entityType: 'DealDocument',
      entityId: doc._id.toString(),
      details: {
        fileName: doc.fileName,
        documentVersion: doc.currentVersion,
      },
    });

    if (storage.name === 's3' && verifiedS3Stream) {
      res.setHeader('Content-Type', verifiedS3Stream.mimeType || doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${dispositionType}; filename="${encodeURIComponent(doc.fileName)}"`);
      if (verifiedS3Stream.size > 0) {
        res.setHeader('Content-Length', verifiedS3Stream.size);
      }
      verifiedS3Stream.stream.pipe(res);
      return;
    }

    if (isPreview) {
      res.setHeader('Content-Type', doc.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.fileName)}"`);
      fs.createReadStream(verifiedLocalPath).pipe(res);
      return;
    }

    res.download(verifiedLocalPath, doc.fileName);
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 7. PATCH /api/v1/deal-rooms/:id/documents/:docId/status
 * Update document review status
 */
export const updateDealDocumentStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, docId } = req.params;
    const {
      status,
      reviewerNotes,
      rejectionReason,
      expectedDocumentVersion,
      expectedDocumentHash,
      adminReviewedConfirmed,
    } = req.body;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.isInternalPrivileged) {
      res.status(403).json({ success: false, message: 'Only brokers and admins can approve or reject documents.' });
      return;
    }

    const doc = await DealDocument.findOne({ _id: docId, dealRoom: room._id });
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found' });
      return;
    }

    const isAgreementDoc =
      doc.category === 'AGREEMENT_DRAFT' ||
      (room.signatureRequest?.agreementDocumentId &&
        room.signatureRequest.agreementDocumentId.toString() === doc._id.toString());

    if (req.body?.category && req.body.category !== doc.category) {
      res.status(403).json({
        success: false,
        code: 'CATEGORY_IMMUTABLE',
        message: 'Document category cannot be altered after upload.',
      });
      return;
    }

    if (isAgreementDoc && !canApproveAgreementDocument(user)) {
      res.status(403).json({
        success: false,
        code: 'AGREEMENT_APPROVAL_RESTRICTED',
        message: 'Only Admin or Super Admin may approve or reject Franchise Agreement drafts.',
      });
      return;
    }

    if (
      user.role === 'broker' &&
      status === 'APPROVED' &&
      doc.uploadedBy?.toString() === user._id.toString()
    ) {
      res.status(403).json({
        success: false,
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'Brokers cannot approve documents they uploaded themselves. An Admin or Super Admin must review and approve this document.',
      });
      return;
    }

    if (
      isAgreementDoc &&
      (room.stage === 'deal_finalized' ||
        room.signatureRequest?.status === 'completed' ||
        room.stage === 'commercially_confirmed' ||
        room.signatureRequest?.status === 'commercially_confirmed')
    ) {
      res.status(409).json({
        success: false,
        code: 'AGREEMENT_FINALIZED',
        message: 'Cannot alter approval status of a commercially confirmed or finalized agreement document.',
      });
      return;
    }

    if (
      isAgreementDoc &&
      (!room.signatureRequest?.agreementDocumentId ||
        room.signatureRequest.agreementDocumentId.toString() !== doc._id.toString())
    ) {
      res.status(409).json({
        success: false,
        code: 'UNBOUND_AGREEMENT_DOCUMENT',
        message: 'This agreement draft is no longer the currently bound agreement for this Deal Room.',
      });
      return;
    }

    const hasStoredHash = Boolean(doc.contentHash && /^[a-f0-9]{64}$/i.test(doc.contentHash));

    if (status === 'APPROVED' || status === 'REJECTED') {
      if (expectedDocumentVersion === undefined || !Number.isInteger(Number(expectedDocumentVersion))) {
        res.status(400).json({
          success: false,
          code: 'EXPECTED_DOCUMENT_VERSION_REQUIRED',
          message: 'expectedDocumentVersion is required when approving or rejecting a document.',
        });
        return;
      }
      if (
        (isAgreementDoc || hasStoredHash) &&
        (typeof expectedDocumentHash !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedDocumentHash))
      ) {
        res.status(400).json({
          success: false,
          code: 'EXPECTED_DOCUMENT_HASH_REQUIRED',
          message: 'expectedDocumentHash (64-char SHA-256) is required when approving or rejecting a document.',
        });
        return;
      }
    }

    if (
      expectedDocumentVersion !== undefined &&
      Number(expectedDocumentVersion) !== Number(doc.currentVersion)
    ) {
      res.status(409).json({
        success: false,
        code: 'STALE_DOCUMENT_VERSION',
        message: `Document version changed to v${doc.currentVersion}. Please refresh and review the latest version.`,
      });
      return;
    }

    if (
      expectedDocumentHash &&
      doc.contentHash &&
      expectedDocumentHash.toLowerCase() !== doc.contentHash.toLowerCase()
    ) {
      res.status(409).json({
        success: false,
        code: 'DOCUMENT_HASH_MISMATCH',
        message: 'Document hash no longer matches. Please refresh and review the updated document.',
      });
      return;
    }

    let resolvedContentHash = doc.contentHash || '';

    if (status === 'APPROVED') {
      if (adminReviewedConfirmed !== true) {
        res.status(400).json({
          success: false,
          code: 'ADMIN_CONFIRMATION_REQUIRED',
          message: 'Explicit review confirmation (adminReviewedConfirmed: true) is required before approving.',
        });
        return;
      }

      if (
        doc.status === 'APPROVED' &&
        Number(doc.approvedVersion || doc.currentVersion) === Number(doc.currentVersion)
      ) {
        res.status(409).json({
          success: false,
          code: 'ALREADY_APPROVED',
          message: 'This document version is already approved.',
        });
        return;
      }

      const reviewerHasAccessed =
        Array.isArray(doc.accessHistory) &&
        doc.accessHistory.some(
          (entry: any) =>
            entry.user?.toString() === user._id.toString() &&
            Number(entry.documentVersion) === Number(doc.currentVersion)
        );
      if (!reviewerHasAccessed) {
        res.status(422).json({
          success: false,
          code: 'ADMIN_REVIEW_REQUIRED',
          message: 'Reviewer must preview or download the current document version before approving it.',
        });
        return;
      }

      const storageCheck =
        !isAgreementDoc && !hasStoredHash
          ? await computeDocumentStorageSha256(doc)
          : await verifyDocumentStorageReadableAndHash(doc);
      if (!storageCheck.ok) {
        res.status(storageCheck.statusCode).json({
          success: false,
          code: storageCheck.code,
          message: storageCheck.message,
        });
        return;
      }
      resolvedContentHash = storageCheck.hash;
      if (!isAgreementDoc && !hasStoredHash) {
        const reviewedExactBytes =
          Array.isArray(doc.accessHistory) &&
          doc.accessHistory.some(
            (entry: any) =>
              entry.user?.toString() === user._id.toString() &&
              Number(entry.documentVersion) === Number(doc.currentVersion) &&
              typeof entry.contentHash === 'string' &&
              entry.contentHash.toLowerCase() === resolvedContentHash.toLowerCase()
          );
        if (!reviewedExactBytes) {
          res.status(409).json({
            success: false,
            code: 'DOCUMENT_HASH_MISMATCH',
            message:
              'Document storage content changed since your last review. Please preview or download the document again before approving.',
          });
          return;
        }
      }
      doc.contentHash = resolvedContentHash;
    }

    const effectiveRejectionReason =
      typeof rejectionReason === 'string' && rejectionReason.trim().length > 0
        ? rejectionReason.trim()
        : typeof reviewerNotes === 'string'
        ? reviewerNotes.trim()
        : '';

    if (status === 'REJECTED' && effectiveRejectionReason.length < 5) {
      res.status(400).json({
        success: false,
        code: 'REJECTION_REASON_REQUIRED',
        message: 'A clear rejection reason (at least 5 characters) is required when rejecting a document.',
      });
      return;
    }

    if (isAgreementDoc) {
      if (
        status !== 'APPROVED' &&
        room.signatureRequest?.agreementDocumentId?.toString() === doc._id.toString()
      ) {
        await invalidateAgreementOtpsForRoom(room._id, `Agreement status changed to ${status}.`);
        invalidateAgreementConfirmations(
          room,
          user._id,
          `Agreement approval revoked/changed to ${status}`,
          doc._id,
          doc.currentVersion,
          doc.title,
          doc.contentHash,
          status
        );
      } else if (room.signatureRequest?.agreementDocumentId?.toString() === doc._id.toString()) {
        room.signatureRequest.agreementDocumentStatus = status;
      }

      const roomSync = await DealRoom.findOneAndUpdate(
        {
          _id: room._id,
          __v: room.__v,
          'signatureRequest.status': { $nin: ['commercially_confirmed', 'completed'] },
        },
        {
          $set: {
            signatureRequest: room.signatureRequest,
            stage: room.stage,
          },
          $inc: { __v: 1 },
        },
        { new: true }
      );
      if (!roomSync) {
        res.status(409).json({
          success: false,
          code: 'CONCURRENT_ROOM_CONFLICT',
          message: 'Deal room state changed concurrently while updating agreement document status.',
        });
        return;
      }
    }

    const prevStatus = doc.status;
    const now = new Date();
    const approvalEntry = {
      status,
      documentVersion: doc.currentVersion,
      contentHash: doc.contentHash || '',
      reviewedBy: user._id,
      reviewerRole: user.role,
      reviewedAt: now,
      ...(status === 'REJECTED' ? { rejectionReason: effectiveRejectionReason } : {}),
      ...(reviewerNotes !== undefined ? { reviewerNotes: String(reviewerNotes) } : {}),
    };

    const setFields: Record<string, any> = {
      status,
      reviewedBy: user._id,
      reviewedAt: now,
    };
    const unsetFields: Record<string, any> = {};

    if (reviewerNotes !== undefined) {
      setFields.reviewerNotes = reviewerNotes;
    }
    if (status === 'APPROVED') {
      setFields.contentHash = resolvedContentHash;
      setFields.approvedVersion = doc.currentVersion;
      setFields.approvedContentHash = resolvedContentHash;
      unsetFields.rejectionReason = 1;
    } else if (status === 'REJECTED') {
      setFields.rejectionReason = effectiveRejectionReason;
      unsetFields.approvedVersion = 1;
      unsetFields.approvedContentHash = 1;
    } else {
      unsetFields.approvedVersion = 1;
      unsetFields.approvedContentHash = 1;
    }

    const updateQuery: Record<string, any> = {
      $set: setFields,
      $push: { approvalHistory: approvalEntry },
      $inc: { __v: 1 },
    };
    if (Object.keys(unsetFields).length > 0) {
      updateQuery.$unset = unsetFields;
    }

    const updatedDoc = await DealDocument.findOneAndUpdate(
      { _id: doc._id, __v: doc.__v },
      updateQuery,
      { new: true }
    );
    if (!updatedDoc) {
      res.status(409).json({
        success: false,
        code: 'DOCUMENT_VERSION_CONFLICT',
        message: 'Document was modified concurrently. Please refresh and try again.',
      });
      return;
    }

    if (prevStatus === 'APPROVED' && status !== 'APPROVED') {
      await invalidateDiligenceForChangedDocument({
        roomId: room._id,
        documentId: doc._id,
        documentTitle: doc.title,
        documentVersion: doc.currentVersion,
        documentRevision: updatedDoc.__v,
        documentHash: doc.contentHash,
        actorId: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        reason:
          status === 'REJECTED'
            ? `Supporting document "${doc.title}" was rejected: ${effectiveRejectionReason}`
            : `Supporting document "${doc.title}" status changed from APPROVED to ${status}.`,
      });
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_DOCUMENT_STATUS_UPDATED',
      entityType: 'DealDocument',
      entityId: doc._id.toString(),
      details: {
        status,
        documentVersion: updatedDoc.currentVersion,
        ...(status === 'REJECTED' ? { rejectionReason: effectiveRejectionReason } : {}),
      },
    });

    res.json({ success: true, message: 'Document status updated', data: serializeDealDocumentForViewer(updatedDoc, user) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 7b. PATCH /api/v1/deal-rooms/:id/documents/:docId/pillar-assignments
 * Controlled primary pillar & Admin/Super Admin cross-pillar sharing authorization
 */
export const updateDocumentPillarAssignments = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, docId } = req.params;
    const { primaryPillar, additionalPillars, justification, expectedDocumentVersion } = req.body;
    const user = req.user!;

    const roleLower = String(user.role || '').toLowerCase();
    if (roleLower !== 'admin' && roleLower !== 'super_admin') {
      res.status(403).json({
        success: false,
        code: 'PILLAR_SHARING_FORBIDDEN',
        message: 'Only Admin or Super Admin may authorize or modify document pillar assignments and cross-pillar sharing.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const doc = await DealDocument.findOne({ _id: docId, dealRoom: room._id });
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found' });
      return;
    }

    if (
      doc.category === 'AGREEMENT_DRAFT' &&
      (room.stage === 'deal_finalized' ||
        room.signatureRequest?.status === 'completed' ||
        room.stage === 'commercially_confirmed' ||
        room.signatureRequest?.status === 'commercially_confirmed')
    ) {
      res.status(409).json({
        success: false,
        code: 'AGREEMENT_FINALIZED',
        message: 'Cannot modify pillar assignments of a commercially confirmed or finalized agreement document.',
      });
      return;
    }

    if (
      expectedDocumentVersion !== undefined &&
      Number(expectedDocumentVersion) !== Number(doc.currentVersion)
    ) {
      res.status(409).json({
        success: false,
        code: 'STALE_DOCUMENT_VERSION',
        message: `Document version changed to v${doc.currentVersion}. Please refresh before modifying pillar assignments.`,
      });
      return;
    }

    const checklist = await DueDiligenceChecklist.findOne({
      $or: [
        ...(room.dueDiligenceChecklist ? [{ _id: room.dueDiligenceChecklist }] : []),
        { dealRoom: room._id },
      ],
    });
    if (!checklist || !Array.isArray(checklist.items) || checklist.items.length === 0) {
      res.status(404).json({ success: false, message: 'Due diligence checklist not found for this Deal Room.' });
      return;
    }

    const validPillarIds = new Set(checklist.items.map((i) => i.itemId));
    const nextPrimary =
      primaryPillar !== undefined
        ? String(primaryPillar).trim()
        : String(doc.relatedDiligenceItem || '').trim();

    if (nextPrimary && (nextPrimary === '*' || !validPillarIds.has(nextPrimary))) {
      res.status(400).json({
        success: false,
        code: 'INVALID_PILLAR_ID',
        message: `Unknown or invalid primary diligence pillar "${nextPrimary}".`,
      });
      return;
    }
    if (nextPrimary && !isCategoryAllowedForPillar(nextPrimary, doc.category)) {
      res.status(422).json({
        success: false,
        code: 'UNRELATED_EVIDENCE_CATEGORY',
        message: `Document category "${doc.category}" is not compatible with primary pillar "${nextPrimary}".`,
      });
      return;
    }

    let nextAdditionalList: string[] = [];
    if (additionalPillars !== undefined) {
      if (!Array.isArray(additionalPillars)) {
        res.status(400).json({ success: false, message: 'additionalPillars must be an array.' });
        return;
      }
      const trimmed = additionalPillars.map((p: any) => String(p || '').trim());
      if (trimmed.some((p) => !p || p === '*' || !validPillarIds.has(p))) {
        res.status(400).json({
          success: false,
          code: 'INVALID_PILLAR_ID',
          message: 'One or more additional diligence pillar IDs are unknown or invalid.',
        });
        return;
      }
      const deduped = Array.from(new Set(trimmed));
      if (deduped.length !== trimmed.length) {
        res.status(400).json({
          success: false,
          code: 'DUPLICATE_PILLAR_ID',
          message: 'Duplicate pillar IDs are not permitted in additionalPillars.',
        });
        return;
      }
      if (nextPrimary && deduped.includes(nextPrimary)) {
        res.status(400).json({
          success: false,
          code: 'DUPLICATE_PILLAR_ID',
          message: `Primary pillar "${nextPrimary}" cannot be duplicated in additionalPillars.`,
        });
        return;
      }
      if (deduped.length >= checklist.items.length) {
        res.status(400).json({
          success: false,
          code: 'WILDCARD_SHARING_FORBIDDEN',
          message: 'Wildcard sharing across all checklist pillars is not permitted.',
        });
        return;
      }
      for (const targetId of deduped) {
        if (!isCategoryAllowedForPillar(targetId, doc.category)) {
          res.status(422).json({
            success: false,
            code: 'UNRELATED_EVIDENCE_CATEGORY',
            message: `Document category "${doc.category}" is not compatible with additional pillar "${targetId}".`,
          });
          return;
        }
      }
      if (deduped.length > 0 && (typeof justification !== 'string' || justification.trim().length < 5)) {
        res.status(400).json({
          success: false,
          code: 'SHARING_JUSTIFICATION_REQUIRED',
          message: 'A clear justification (at least 5 characters) is required when authorizing cross-pillar sharing.',
        });
        return;
      }
      nextAdditionalList = deduped;
    } else {
      nextAdditionalList = getAuthorizedAdditionalPillarIds(doc).filter((p) => p !== nextPrimary);
    }

    let resolvedHash = String(doc.contentHash || '').trim();
    if (!resolvedHash || !/^[a-f0-9]{64}$/i.test(resolvedHash)) {
      const hashRes = await computeDocumentStorageSha256(doc);
      if (!hashRes.ok) {
        res.status(hashRes.statusCode).json({
          success: false,
          code: hashRes.code,
          message: hashRes.message,
        });
        return;
      }
      resolvedHash = hashRes.hash;
    }

    const now = new Date();
    const existingById = new Map(
      (doc.additionalAuthorizedPillars || []).map((ap: any) => [String(ap.itemId), ap])
    );
    const nextAuthorizedEntries = nextAdditionalList.map((itemId) => {
      const prev = existingById.get(itemId);
      if (
        additionalPillars === undefined &&
        prev &&
        Number(prev.documentVersion) === Number(doc.currentVersion) &&
        String(prev.contentHash || '') === resolvedHash
      ) {
        return prev;
      }
      return {
        itemId,
        justification: String(justification || prev?.justification || '').trim(),
        authorizedBy: user._id,
        authorizedByRole: user.role,
        authorizedAt: now,
        documentVersion: doc.currentVersion,
        contentHash: resolvedHash,
      };
    });

    const prevAuthorizedSet = new Set<string>(
      [
        String(doc.relatedDiligenceItem || '').trim(),
        ...getAuthorizedAdditionalPillarIds(doc),
      ].filter(Boolean)
    );
    const nextAuthorizedSet = new Set<string>([nextPrimary, ...nextAdditionalList].filter(Boolean));
    const removedPillarIds = Array.from(prevAuthorizedSet).filter((p) => !nextAuthorizedSet.has(p));

    const updatedDoc = await DealDocument.findOneAndUpdate(
      { _id: doc._id, __v: doc.__v },
      {
        $set: {
          relatedDiligenceItem: nextPrimary,
          additionalAuthorizedPillars: nextAuthorizedEntries,
          contentHash: resolvedHash,
        },
        $inc: { __v: 1 },
      },
      { new: true }
    );
    if (!updatedDoc) {
      res.status(409).json({
        success: false,
        code: 'DOCUMENT_VERSION_CONFLICT',
        message: 'Document was modified concurrently. Please refresh and try again.',
      });
      return;
    }

    if (removedPillarIds.length > 0) {
      await invalidateDiligenceForChangedDocument({
        roomId: room._id,
        documentId: doc._id,
        documentTitle: doc.title,
        documentVersion: doc.currentVersion,
        documentRevision: updatedDoc.__v,
        documentHash: resolvedHash,
        actorId: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        reason: `Pillar assignment for "${doc.title}" was removed for ${removedPillarIds.join(', ')}; explicit checklist re-review is required.`,
        onlyItemIds: removedPillarIds,
      });
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_DOCUMENT_PILLAR_ASSIGNMENTS_UPDATED',
      entityType: 'DealDocument',
      entityId: doc._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        documentVersion: updatedDoc.currentVersion,
        contentHash: resolvedHash,
        primaryPillar: nextPrimary,
        additionalPillars: nextAdditionalList,
        removedPillarIds,
        ...(nextAdditionalList.length > 0 ? { justification: String(justification || '').trim() } : {}),
      },
    });

    res.json({
      success: true,
      message: 'Document pillar assignments updated',
      data: serializeDealDocumentForViewer(updatedDoc, user),
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 8. DELETE /api/v1/deal-rooms/:id/documents/:docId
 * Delete document or supersede
 */
export const deleteDealDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, docId } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const doc = await DealDocument.findOne({ _id: docId, dealRoom: room._id });
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found' });
      return;
    }

    const isAgreementDoc =
      doc.category === 'AGREEMENT_DRAFT' ||
      (room.signatureRequest?.agreementDocumentId &&
        room.signatureRequest.agreementDocumentId.toString() === doc._id.toString());

    if (req.body?.category && req.body.category !== doc.category) {
      res.status(403).json({
        success: false,
        code: 'CATEGORY_IMMUTABLE',
        message: 'Document category cannot be altered after upload.',
      });
      return;
    }

    if (isAgreementDoc && !canApproveAgreementDocument(user)) {
      res.status(403).json({
        success: false,
        code: 'AGREEMENT_DELETE_RESTRICTED',
        message: 'Only Admin or Super Admin may delete Franchise Agreement drafts.',
      });
      return;
    }

    if (
      isAgreementDoc &&
      (room.stage === 'deal_finalized' ||
        room.signatureRequest?.status === 'completed' ||
        room.stage === 'commercially_confirmed' ||
        room.signatureRequest?.status === 'commercially_confirmed')
    ) {
      res.status(409).json({
        success: false,
        code: 'AGREEMENT_FINALIZED',
        message: 'Cannot delete a commercially confirmed or finalized agreement document.',
      });
      return;
    }

    const isUploader = doc.uploadedBy.toString() === user._id.toString();
    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const isAssignedBroker =
      user.role === 'broker' &&
      (room.assignedBroker?._id || room.assignedBroker || room.broker)?.toString() === user._id.toString();

    if (!isUploader && !isAdmin && !isAssignedBroker) {
      res.status(403).json({ success: false, message: 'Unauthorized to delete this document.' });
      return;
    }

    // Remove file from storage provider (S3 or local)
    const storage = getStorageService();
    if (doc.storageKey) {
      const deleteSuccess = await storage.deleteFile(doc.storageKey);
      if (!deleteSuccess) {
        res.status(502).json({
          success: false,
          message: 'Failed to delete file from object storage. Document record was preserved.',
        });
        return;
      }
    }

    // Also remove physical file from local private storage if present
    const absolutePath = path.isAbsolute(doc.filePath)
      ? doc.filePath
      : path.join(process.cwd(), doc.filePath);
    if (fs.existsSync(absolutePath)) {
      try {
        fs.unlinkSync(absolutePath);
      } catch (err) {
        console.error('Failed to unlink private file:', err);
      }
    }

    const deletedDocTitle = doc.title;
    const deletedDocVersion = doc.currentVersion;
    const deletedDocHash = doc.contentHash;

    await DealDocument.deleteOne({ _id: doc._id });

    // Also remove from room.sharedDocuments and clear dangling signatureRequest binding if agreement draft was deleted
    room.sharedDocuments = room.sharedDocuments.filter((sd) => sd.docId !== docId);
    if (
      isAgreementDoc &&
      room.signatureRequest?.agreementDocumentId?.toString() === doc._id.toString()
    ) {
      await invalidateAgreementOtpsForRoom(room._id, `Bound agreement draft "${deletedDocTitle}" was deleted.`);
      room.signatureRequest.agreementDocumentId = undefined;
      room.signatureRequest.agreementDocumentVersion = undefined;
      room.signatureRequest.agreementDocumentHash = undefined;
      room.signatureRequest.agreementDocumentStatus = 'MISSING';
      room.signatureRequest.status = 'draft';
      room.signatureRequest.participants = (room.signatureRequest.participants || []).map((p: any) => {
        const plain = typeof p.toObject === 'function' ? p.toObject() : { ...p };
        return {
          ...plain,
          status: 'pending',
          signedAt: undefined,
          signedVersion: undefined,
          consentAccepted: false,
          agreementDocumentHash: undefined,
          otpChallengeId: undefined,
          otpVerifiedAt: undefined,
        };
      });
    }
    await room.save();

    await invalidateDiligenceForChangedDocument({
      roomId: room._id,
      documentId: doc._id,
      documentTitle: deletedDocTitle,
      documentVersion: deletedDocVersion,
      documentRevision: (doc.__v ?? 0) + 1,
      documentHash: deletedDocHash,
      actorId: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      reason: `Supporting document "${deletedDocTitle}" was deleted from the Deal Room.`,
      detachDeletedDocument: true,
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_DOCUMENT_DELETED',
      entityType: 'DealDocument',
      entityId: docId,
    });

    res.json({ success: true, message: 'Document deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 9. GET /api/v1/deal-rooms/:id/due-diligence
 * Get Due Diligence Checklist with all 11 categories and completion percentage
 */
export const getDealRoomDueDiligence = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied to this deal room.' });
      return;
    }

    let checklist = await DueDiligenceChecklist.findOne({
      $or: [{ dealRoom: room._id }, { deal: room.deal || room.dealRef }],
    }).populate({
      path: 'items.evidenceDocuments',
      select:
        'title fileName fileSize category status isInternalOnly currentVersion relatedDiligenceItem additionalAuthorizedPillars.itemId additionalAuthorizedPillars.documentVersion additionalAuthorizedPillars.authorizedAt createdAt',
    });

    if (!checklist) {
      checklist = await DueDiligenceChecklist.create({
        deal: room.deal || room.dealRef,
        dealRoom: room._id,
        brokerageDeal: room.deal || room.dealRef,
        franchiseListing: room.franchiseListing,
        investor: room.investor,
        businessOwner: room.franchisor || room.businessOwner,
        assignedBroker: room.assignedBroker || room.broker,
        items: DEFAULT_11_DILIGENCE_ITEMS,
        overallStatus: 'PENDING',
        completionPercentage: 0,
      });
      room.dueDiligenceChecklist = checklist._id as any;
      await room.save();
    }

    const investorNdaVerified = user.role !== 'investor' || hasVerifiedNdaAcceptance(room);
    const effectiveSummary = await computeEffectiveChecklistSummary({
      roomId: room._id,
      items: checklist.items,
    });

    // Filter evidence documents for non-privileged users & pre-NDA investors
    const sanitizedItems = checklist.items.map((item) => {
      const itemObj = (item as any).toObject ? (item as any).toObject() : { ...item };
      const evalItem = effectiveSummary.evaluatedByItemId.get(item.itemId);
      if (!investorNdaVerified) {
        itemObj.evidenceDocuments = [];
      } else if (!access.isInternalPrivileged && itemObj.evidenceDocuments) {
        itemObj.evidenceDocuments = itemObj.evidenceDocuments.filter(
          (doc: any) => !doc.isInternalOnly
        );
      }
      if (evalItem) {
        itemObj.effectiveStatus = evalItem.effectiveStatus;
        itemObj.isEffectivelyApproved = evalItem.isEffectivelyApproved;
        itemObj.requiresReReview = evalItem.requiresReReview;
        if (evalItem.reReviewReason) {
          itemObj.reReviewReason = evalItem.reReviewReason;
        }
      }
      return itemObj;
    });

    res.json({
      success: true,
      data: {
        ...checklist.toObject(),
        completionPercentage: effectiveSummary.effectiveCompletionPercentage,
        effectiveCompletionPercentage: effectiveSummary.effectiveCompletionPercentage,
        mandatoryCompletionPercentage: effectiveSummary.mandatoryCompletionPercentage,
        effectiveApprovedCount: effectiveSummary.effectiveApprovedCount,
        effectiveApprovedMandatoryCount: effectiveSummary.effectiveApprovedMandatoryCount,
        mandatoryItemsCount: effectiveSummary.mandatoryItems,
        reReviewItems: effectiveSummary.reReviewItems,
        items: sanitizedItems,
        disclaimer:
          'Due diligence checklist marks administrative brokerage reviews. Uploads and approved checks do not constitute statutory legal certifications or investment warranties.',
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 10. PATCH /api/v1/deal-rooms/:id/due-diligence/:itemId
 * Update due diligence item status, reviewer notes, evidence documents, and clarification request
 */
export const updateDealRoomDueDiligenceItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, itemId } = req.params;
    const { status, notes, reviewerNotes, documentRef, evidenceDocumentIds, clarificationRequest, deadline } =
      req.body;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Unauthorized to update due diligence checklist.' });
      return;
    }

    let checklist = await DueDiligenceChecklist.findOne({
      $or: [{ dealRoom: room._id }, { deal: room.deal || room.dealRef }],
    });

    if (!checklist) {
      res.status(404).json({ success: false, message: 'Due diligence checklist not initialized.' });
      return;
    }

    const item = checklist.items.find((i) => i.itemId === itemId);
    if (!item) {
      res.status(404).json({ success: false, message: `Checklist item ${itemId} not found.` });
      return;
    }

    // Strict reviewer role enforcement & unauthorized checklist protection
    const privilegedStatuses = new Set([
      'APPROVED',
      'REJECTED',
      'NEEDS_CLARIFICATION',
      'UNDER_REVIEW',
      'verified',
      'flagged',
      'in_review',
      'not_applicable',
    ]);
    const participantSubmissionStatuses = new Set(['IN_PROGRESS', 'SUBMITTED']);

    if (status && !access.isInternalPrivileged) {
      if (privilegedStatuses.has(status) || !participantSubmissionStatuses.has(status)) {
        res.status(403).json({
          success: false,
          message:
            'Only authorized brokers or admins can approve, reject, flag for clarification, or override checklist statuses.',
        });
        return;
      }
      if (item.status === 'APPROVED' || item.status === 'verified') {
        res.status(403).json({
          success: false,
          message: 'Cannot modify an already approved mandatory due diligence item.',
        });
        return;
      }
    }

    if (!access.isInternalPrivileged && (reviewerNotes !== undefined || clarificationRequest !== undefined || deadline !== undefined)) {
      res.status(403).json({
        success: false,
        message: 'Only authorized brokers or admins can set reviewer notes, clarification requests, or deadlines.',
      });
      return;
    }

    // Validate evidenceDocumentIds belong to this DealRoom vault
    if (evidenceDocumentIds !== undefined) {
      if (!Array.isArray(evidenceDocumentIds)) {
        res.status(400).json({ success: false, message: 'evidenceDocumentIds must be an array.' });
        return;
      }
      const docCheck = await validateEvidenceDocumentsForRoom(room._id, evidenceDocumentIds);
      if (!docCheck.valid) {
        res.status(400).json({
          success: false,
          message: `One or more evidence document IDs do not belong to this deal room: ${docCheck.missingIds.join(', ')}`,
        });
        return;
      }
    }

    const nextEvidenceIds =
      evidenceDocumentIds !== undefined
        ? evidenceDocumentIds
        : Array.isArray(item.evidenceDocuments)
        ? item.evidenceDocuments
        : [];
    const nextDocRef = documentRef !== undefined ? String(documentRef).trim() : String(item.documentRef || '').trim();
    const isApproving = status === 'APPROVED' || status === 'verified';
    const effectiveStatus = status || item.status;
    const isApprovingOrApproved = effectiveStatus === 'APPROVED' || effectiveStatus === 'verified';

    let validatedEvidenceDocs: any[] = [];
    if (isApprovingOrApproved || evidenceDocumentIds !== undefined) {
      const evidenceValidation = await validateSupportingEvidenceForItem({
        roomId: room._id,
        item,
        evidenceDocumentIds: nextEvidenceIds,
        requireApproved: isApprovingOrApproved,
        skipSnapshotCheck: isApproving,
        verifyStorage: isApprovingOrApproved,
      });
      if (!evidenceValidation.valid) {
        res.status(422).json({
          success: false,
          code: evidenceValidation.code || 'INVALID_SUPPORTING_EVIDENCE',
          message:
            evidenceValidation.message ||
            `Approved Deal Room evidence is required before approving "${item.title}".`,
          invalidDocuments: evidenceValidation.failures,
        });
        return;
      }
      validatedEvidenceDocs = evidenceValidation.validatedDocs;
    }

    if (status) item.status = status;
    if (notes !== undefined) item.notes = notes;
    if (documentRef !== undefined) item.documentRef = nextDocRef;
    if (reviewerNotes !== undefined && access.isInternalPrivileged) {
      item.reviewerNotes = reviewerNotes;
    }
    if (clarificationRequest !== undefined && access.isInternalPrivileged) {
      item.clarificationRequest = clarificationRequest;
    }
    if (deadline && access.isInternalPrivileged) {
      item.deadline = new Date(deadline);
    }
    if (evidenceDocumentIds && Array.isArray(evidenceDocumentIds)) {
      item.evidenceDocuments = evidenceDocumentIds as any;
    }

    if (isApproving) {
      item.verifiedAt = new Date();
      item.verifiedBy = user._id;
      item.reviewedAt = new Date();
      item.reviewedBy = user._id;
      item.approvedEvidenceSnapshot = validatedEvidenceDocs.map((vd) => ({
        documentId: vd._id,
        documentVersion: vd.currentVersion,
        contentHash: vd.contentHash || '',
        assignedPillar: String(vd.relatedDiligenceItem || '').trim(),
        authorizedAdditionalPillars: getAuthorizedAdditionalPillarIds(vd),
      }));
      item.evidenceInvalidationReason = undefined;
      item.evidenceInvalidatedAt = undefined;
    } else if (status) {
      item.verifiedAt = undefined;
      item.verifiedBy = undefined;
      item.approvedEvidenceSnapshot = undefined;
    }

    // Recalculate effective completion percentage
    const effectiveSummary = await computeEffectiveChecklistSummary({
      roomId: room._id,
      items: checklist.items,
    });
    checklist.completionPercentage = effectiveSummary.effectiveCompletionPercentage;

    // Update overallStatus
    if (effectiveSummary.effectiveCompletionPercentage === 100) {
      checklist.overallStatus = 'APPROVED';
    } else if (checklist.items.some((i) => i.status === 'REJECTED' || i.status === 'flagged')) {
      checklist.overallStatus = 'REJECTED';
    } else if (
      checklist.items.some((i) => i.status === 'NEEDS_CLARIFICATION') ||
      effectiveSummary.reReviewItems.length > 0
    ) {
      checklist.overallStatus = 'NEEDS_CLARIFICATION';
    } else if (checklist.items.some((i) => i.status === 'UNDER_REVIEW' || i.status === 'in_review')) {
      checklist.overallStatus = 'UNDER_REVIEW';
    } else {
      checklist.overallStatus = 'IN_PROGRESS';
    }

    checklist.reviewedByBroker = user._id;
    await checklist.save();

    // Sync with DealRoom
    room.completionPercentage = checklist.completionPercentage;
    room.outstandingDocumentsCount = checklist.items.filter(
      (i) =>
        i.status === 'PENDING' ||
        i.status === 'IN_PROGRESS' ||
        i.status === 'SUBMITTED' ||
        i.status === 'UNDER_REVIEW'
    ).length;
    room.rejectedOrClarificationCount = checklist.items.filter(
      (i) => i.status === 'REJECTED' || i.status === 'NEEDS_CLARIFICATION'
    ).length;
    await room.save();

    if (item.isMandatory && status) {
      await invalidateAgreementOtpsForRoom(
        room._id,
        `Mandatory diligence item "${item.title}" updated to ${status}.`
      );
    }

    // Log in AuditLog
    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DUE_DILIGENCE_ITEM_UPDATED',
      entityType: 'DueDiligenceChecklist',
      entityId: checklist._id.toString(),
      details: {
        itemId,
        newStatus: status,
        completionPercentage: checklist.completionPercentage,
      },
    });

    // Generate notification for diligence update
    if (status === 'NEEDS_CLARIFICATION' || status === 'REJECTED' || status === 'APPROVED') {
      const recipient = room.investor || room.franchisor;
      if (recipient) {
        await Notification.create({
          recipient,
          type: 'deal',
          title: `Due Diligence Update: ${item.title}`,
          message: `Checklist item ${item.title} has been updated to ${status}.${clarificationRequest ? ' Action required: ' + clarificationRequest : ''}`,
          actionUrl: `/deal-room/${room._id}`,
          metadata: { dealRoomId: room._id, itemId },
        });
      }
    }

    res.json({
      success: true,
      message: `Due diligence item ${itemId} updated successfully`,
      data: checklist,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 11. GET /api/v1/deal-rooms/:id/messages
 * Retrieve deal messages with strict privacy for internal broker notes
 */
export const getDealRoomMessages = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const filter: any = { dealRoom: room._id };

    // Strict internal note privacy: investors and brand owners NEVER receive isInternal: true messages
    if (!access.isInternalPrivileged) {
      filter.isInternal = false;
    }

    const messages = await DealMessage.find(filter)
      .populate('sender', 'fullName email role')
      .populate('relatedDocument', 'title fileName category')
      .sort({ createdAt: 1 });

    res.json({
      success: true,
      count: messages.length,
      data: messages,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 12. POST /api/v1/deal-rooms/:id/messages
 * Post message or internal broker note with role validation
 */
export const postDealRoomMessage = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { text, isInternal, relatedDocument, relatedDiligenceItem } = req.body;
    const user = req.user!;

    if (!text || !text.trim()) {
      res.status(400).json({ success: false, message: 'Message text is required.' });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied to post in this deal room.' });
      return;
    }

    // Only broker and admin can mark a message as internal
    const isInternalNote = access.isInternalPrivileged && Boolean(isInternal);

    const message = await DealMessage.create({
      dealRoom: room._id,
      deal: room.deal || room.dealRef,
      sender: user._id,
      senderRole: user.role as import('../models/DealMessage').IDealMessage['senderRole'],
      text: text.trim(),
      isInternal: isInternalNote,
      relatedDocument: relatedDocument || undefined,
      relatedDiligenceItem: relatedDiligenceItem || undefined,
    });

    // Populate sender before returning
    await message.populate('sender', 'fullName email role');

    // Also sync to DealRoom embedded messages for legacy UI compatibility if not internal
    if (!isInternalNote) {
      const senderRoleKey =
        user.role === 'business_owner'
          ? 'franchisor'
          : user.role === 'investor'
          ? 'investor'
          : 'broker';
      room.messages.push({
        sender: user._id,
        senderRole: senderRoleKey,
        text: text.trim(),
        isInternal: false,
        createdAt: new Date(),
      });
      await room.save();
    }

    res.status(201).json({
      success: true,
      data: message,
    });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: error.message,
    });
  }
};


/**
 * 13. POST /api/v1/deal-rooms/:id/sign
 * Multi-party commercial agreement confirmation (internal platform acknowledgment).
 * Note: This does NOT replace a certified statutory electronic signature provider.
 */
export const signDealRoomDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const userId = user._id.toString();

    if (user.status && user.status !== 'active') {
      res.status(403).json({
        success: false,
        code: 'INACTIVE_USER',
        message: 'Your account must be active to confirm an agreement.',
      });
      return;
    }

    const {
      agreementVersion: rawAgVersion,
      agreementDocumentId: rawDocId,
      agreementDocumentVersion: rawDocVersion,
      agreementDocumentHash: rawDocHash,
      consentAccepted,
      otpCode: rawOtpCode,
    } = req.body || {};

    if (consentAccepted !== true) {
      res.status(400).json({
        success: false,
        code: 'CONSENT_REQUIRED',
        message: 'Explicit consentAccepted: true is required before recording commercial confirmation.',
      });
      return;
    }

    const reqOtpCode = typeof rawOtpCode === 'string' ? rawOtpCode.trim() : '';
    if (!reqOtpCode) {
      res.status(400).json({
        success: false,
        code: 'OTP_REQUIRED',
        message: 'A 6-digit email verification code (otpCode) is required before confirming the agreement.',
      });
      return;
    }
    if (!/^\d{6}$/.test(reqOtpCode)) {
      res.status(400).json({
        success: false,
        code: 'INVALID_OTP_FORMAT',
        message: 'Verification code must be a 6-digit numeric code.',
      });
      return;
    }

    const reqAgVersion = Number(rawAgVersion);
    const reqDocVersion = Number(rawDocVersion);
    const reqDocId = typeof rawDocId === 'string' ? rawDocId.trim() : '';
    const reqDocHash = typeof rawDocHash === 'string' ? rawDocHash.trim().toLowerCase() : '';

    if (
      !Number.isInteger(reqAgVersion) ||
      reqAgVersion < 1 ||
      !Number.isInteger(reqDocVersion) ||
      reqDocVersion < 1 ||
      !/^[0-9a-fA-F]{24}$/.test(reqDocId) ||
      !/^[a-f0-9]{64}$/.test(reqDocHash)
    ) {
      res.status(400).json({
        success: false,
        code: 'INVALID_CONFIRMATION_PAYLOAD',
        message:
          'agreementVersion, agreementDocumentId, agreementDocumentVersion, agreementDocumentHash, and consentAccepted: true are all required.',
      });
      return;
    }

    // Load room and verify access + prerequisites before atomic update loop
    const initialRoom = await DealRoom.findById(id);
    if (!initialRoom) {
      res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, initialRoom);
    if (!access.allowed) {
      res.status(403).json({
        success: false,
        code: 'DEAL_ROOM_ACCESS_DENIED',
        message: 'Access denied to confirm this agreement.',
      });
      return;
    }

    // Revalidate linked BrokerageDeal assigned broker if broker
    const linkedDealId = initialRoom.deal || initialRoom.dealRef;
    if (user.role === 'broker' && linkedDealId) {
      const linkedDeal = await BrokerageDeal.findById(linkedDealId).select('assignedBroker').lean();
      if (linkedDeal?.assignedBroker && linkedDeal.assignedBroker.toString() !== userId) {
        res.status(403).json({
          success: false,
          code: 'BROKER_REASSIGNED',
          message: 'You are no longer the assigned broker for this deal.',
        });
        return;
      }
    }

    if (!hasVerifiedNdaAcceptance(initialRoom)) {
      res.status(422).json({
        success: false,
        code: 'NDA_REQUIRED',
        message: 'Explicit Confidentiality NDA acceptance is required before agreement confirmation.',
      });
      return;
    }

    // Mandatory Due Diligence gate prior to confirming agreement
    const ddCheck = await validateMandatoryDueDiligence({
      dealRoomId: initialRoom._id,
      dealId: linkedDealId,
    });
    if (!ddCheck.passed) {
      res.status(422).json({
        success: false,
        code: 'DILIGENCE_INCOMPLETE',
        message: ddCheck.message,
        data: {
          completionPercentage: ddCheck.completionPercentage,
          overallStatus: ddCheck.overallStatus,
          outstanding: ddCheck.outstanding,
        },
      });
      return;
    }

    const maxRetries = 3;
    let savedRoom: any = null;
    let allConfirmed = false;
    let confirmedParticipantName = user.fullName || 'Signatory';
    let currentVersion = 1;
    let claimedChallengeId: any = null;
    let otpVerifiedAt = new Date();

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (attempt > 0) {
        const retryDdCheck = await validateMandatoryDueDiligence({
          dealRoomId: initialRoom._id,
          dealId: linkedDealId,
        });
        if (!retryDdCheck.passed) {
          if (claimedChallengeId) {
            await releaseVerifyingAgreementOtp(
              claimedChallengeId,
              'Mandatory due diligence changed concurrently.'
            );
          }
          res.status(422).json({
            success: false,
            code: 'DILIGENCE_INCOMPLETE',
            message: retryDdCheck.message,
            data: {
              completionPercentage: retryDdCheck.completionPercentage,
              overallStatus: retryDdCheck.overallStatus,
              outstanding: retryDdCheck.outstanding,
            },
          });
          return;
        }
      }

      const room = await DealRoom.findById(id);
      if (!room) {
        res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
        return;
      }

      if (await initializeTrustedSignatureParticipants(room)) {
        // Persist initialized participants if needed before atomic confirmation
        await DealRoom.updateOne(
          { _id: room._id, __v: room.__v },
          {
            $set: { 'signatureRequest.participants': room.signatureRequest.participants },
            $inc: { __v: 1 },
          }
        );
        const reloaded = await DealRoom.findById(id);
        if (!reloaded) continue;
        Object.assign(room, reloaded.toObject());
        room.__v = reloaded.__v;
      }

      const sig = room.signatureRequest;
      if (!sig || sig.status !== 'out_for_signature') {
        const curStatus = sig?.status || 'draft';
        const statusCode = curStatus === 'draft' ? 422 : 409;
        res.status(statusCode).json({
          success: false,
          code: `AGREEMENT_STATE_${curStatus.toUpperCase()}`,
          message:
            curStatus === 'completed' || curStatus === 'commercially_confirmed'
              ? 'Agreement has already completed commercial confirmation.'
              : curStatus === 'cancelled'
              ? 'Agreement has been cancelled and cannot be confirmed.'
              : 'Agreement is not ready for confirmation (an approved agreement draft is required).',
        });
        return;
      }

      const sigCheck = isDistinctValidSignatories(room);
      if (!sigCheck.valid) {
        res.status(422).json({
          success: false,
          code: sigCheck.code || 'INVALID_SIGNATORIES',
          message: sigCheck.message,
        });
        return;
      }

      currentVersion = sig.agreementVersion || 1;
      if (reqAgVersion !== currentVersion) {
        res.status(409).json({
          success: false,
          code: 'STALE_AGREEMENT_VERSION',
          message: `Agreement version mismatch. Latest version is v${currentVersion}; please review the updated agreement before confirming.`,
          data: { expectedVersion: currentVersion, providedVersion: reqAgVersion },
        });
        return;
      }

      const boundDocId = sig.agreementDocumentId?.toString();
      if (!boundDocId) {
        res.status(422).json({
          success: false,
          code: 'AGREEMENT_DOCUMENT_REQUIRED',
          message: 'An approved Franchise Agreement PDF must be uploaded before confirming.',
        });
        return;
      }

      if (reqDocId !== boundDocId || reqDocVersion !== (sig.agreementDocumentVersion || 1)) {
        res.status(409).json({
          success: false,
          code: 'STALE_AGREEMENT_DOCUMENT',
          message: 'Provided agreement document ID or version does not match the current Deal Room agreement.',
        });
        return;
      }

      const doc = await DealDocument.findOne({ _id: boundDocId, dealRoom: room._id });
      if (!doc || doc.category !== 'AGREEMENT_DRAFT') {
        res.status(422).json({
          success: false,
          code: 'AGREEMENT_DOCUMENT_REQUIRED',
          message: 'Bound agreement document was not found in this Deal Room.',
        });
        return;
      }

      if (doc.status !== 'APPROVED') {
        res.status(422).json({
          success: false,
          code: 'AGREEMENT_NOT_APPROVED',
          message: `Agreement document must be APPROVED by Admin before confirmation (current status: ${doc.status}).`,
        });
        return;
      }

      if (doc.currentVersion !== reqDocVersion) {
        res.status(409).json({
          success: false,
          code: 'STALE_DOCUMENT_VERSION',
          message: 'Agreement document version has changed. Please refresh and review the latest version.',
        });
        return;
      }

      const hashCheck = await verifyDocumentStorageReadableAndHash(doc);
      if (!hashCheck.ok) {
        res.status(hashCheck.statusCode).json({
          success: false,
          code: hashCheck.code,
          message: hashCheck.message,
        });
        return;
      }

      if (reqDocHash !== hashCheck.hash || (sig.agreementDocumentHash && sig.agreementDocumentHash !== hashCheck.hash)) {
        res.status(409).json({
          success: false,
          code: 'DOCUMENT_HASH_MISMATCH',
          message: 'Submitted document hash does not match the authoritative agreement document.',
        });
        return;
      }

      const participant = sig.participants.find((p) => p.userId.toString() === userId);
      if (!participant) {
        res.status(403).json({
          success: false,
          code: 'UNAUTHORIZED_SIGNATORY',
          message:
            'Only authorized Investor and Franchisor signatories (or Broker when configured by policy) may confirm for themselves.',
        });
        return;
      }
      confirmedParticipantName = participant.name;

      if (participant.status === 'signed' && (participant.signedVersion || 1) === currentVersion) {
        res.status(409).json({
          success: false,
          code: 'DUPLICATE_CONFIRMATION',
          message: `Duplicate confirmation rejected: you have already confirmed agreement v${currentVersion}.`,
        });
        return;
      }

      if (
        !hasUserReviewedAgreementVersion({
          room,
          userId,
          documentId: doc._id.toString(),
          documentVersion: doc.currentVersion,
          documentHash: hashCheck.hash,
          agreementVersion: currentVersion,
        })
      ) {
        res.status(422).json({
          success: false,
          code: 'AGREEMENT_REVIEW_REQUIRED',
          message: 'You must preview or download this exact agreement version before confirming.',
        });
        return;
      }

      // Verify and atomically claim single-use email OTP bound to participant, room, agreement, doc, hash, email, and prerequisite revision
      const now = new Date();
      if (!claimedChallengeId) {
        const checklistForRev = await DueDiligenceChecklist.findOne({
          $or: [{ dealRoom: room._id }, ...(linkedDealId ? [{ deal: linkedDealId }] : [])],
        }).lean();
        const prerequisiteRevision = computeAgreementPrerequisiteRevision({
          room,
          agreementDoc: doc,
          checklist: checklistForRev,
          requiredParticipants: sig.participants,
        });
        const otpClaim = await verifyAndClaimAgreementOtp({
          dealRoomId: room._id,
          userId,
          email: user.email,
          otpCode: reqOtpCode,
          agreementVersion: currentVersion,
          agreementDocumentId: boundDocId,
          agreementDocumentVersion: reqDocVersion,
          agreementDocumentHash: hashCheck.hash,
          prerequisiteRevision,
          verifyIp: req.ip,
          now,
        });
        if (!otpClaim.ok) {
          try {
            await AuditLog.create({
              actor: user._id,
              actorRole: user.role,
              actorEmail: user.email,
              action: 'AGREEMENT_OTP_VERIFICATION_FAILED',
              entityType: 'DealRoom',
              entityId: id,
              ipAddress: req.ip,
              details: {
                code: otpClaim.code,
                agreementVersion: currentVersion,
                agreementDocumentId: boundDocId,
                agreementDocumentVersion: reqDocVersion,
              },
            });
          } catch {
            // Audit log failure should not mask OTP error
          }
          res.status(otpClaim.statusCode).json({
            success: false,
            code: otpClaim.code,
            message: otpClaim.message,
            ...(otpClaim.attemptsRemaining !== undefined
              ? { attemptsRemaining: otpClaim.attemptsRemaining }
              : {}),
          });
          return;
        }
        claimedChallengeId = otpClaim.challengeId;
        otpVerifiedAt = now;
      }

      // Compute next participant state & completion from authoritative participants list
      const updatedParticipants = sig.participants.map((p: any) => {
        const plain = typeof p.toObject === 'function' ? p.toObject() : { ...p };
        if (plain.userId.toString() === userId) {
          return {
            ...plain,
            status: 'signed',
            signedAt: now,
            signedVersion: currentVersion,
            confirmationMethod: 'email_otp_commercial_confirmation',
            consentAccepted: true,
            agreementDocumentHash: hashCheck.hash,
            otpChallengeId: claimedChallengeId,
            otpVerifiedAt,
            ipAddress: req.ip || '127.0.0.1',
          };
        }
        return plain;
      });

      const tempRoom = { ...room.toObject(), signatureRequest: { ...sig, participants: updatedParticipants } } as any;
      allConfirmed = hasAllRequiredConfirmations(tempRoom);

      // Re-verify DealDocument concurrency token (__v) and APPROVED status immediately before commit
      const docStillValid = await DealDocument.exists({
        _id: doc._id,
        __v: doc.__v,
        status: 'APPROVED',
        currentVersion: reqDocVersion,
        contentHash: hashCheck.hash,
      });
      if (!docStillValid) {
        if (claimedChallengeId) {
          await releaseVerifyingAgreementOtp(
            claimedChallengeId,
            'Agreement document status or version changed concurrently.'
          );
        }
        res.status(409).json({
          success: false,
          code: 'AGREEMENT_DOCUMENT_MODIFIED',
          message: 'Agreement document status or version changed concurrently. Please refresh and review.',
        });
        return;
      }

      const $set: Record<string, any> = {
        'signatureRequest.participants': updatedParticipants,
        'signatureRequest.agreementDocumentHash': hashCheck.hash,
      };
      if (allConfirmed) {
        $set['signatureRequest.status'] = 'commercially_confirmed';
        $set['signatureRequest.commerciallyConfirmedAt'] = now;
        $set['stage'] = 'commercially_confirmed';
      } else {
        $set['signatureRequest.status'] = 'out_for_signature';
        if (room.stage !== 'deal_finalized' && room.stage !== 'commercially_confirmed') {
          $set['stage'] = 'out_for_signature';
        }
      }

      // Build durable outbox side effects atomically with the confirmation write
      const sideEffects: any[] = [
        {
          effectId: `audit_${room._id}_v${currentVersion}_${userId}`,
          type: 'audit',
          action: allConfirmed ? 'DEAL_ROOM_COMMERCIAL_CONFIRMED' : 'DEAL_ROOM_DOCUMENT_SIGNED',
          actorId: userId,
          actorRole: user.role,
          actorEmail: user.email,
          agreementVersion: currentVersion,
          documentId: reqDocId,
          documentVersion: reqDocVersion,
          documentHash: hashCheck.hash,
          allConfirmed,
          confirmedAt: now,
          attempts: 0,
        },
      ];

      if (allConfirmed) {
        const notifyIds = Array.from(
          new Set(
            updatedParticipants
              .map((p: any) => p.userId?.toString())
              .filter(Boolean)
          )
        );
        for (const rid of notifyIds) {
          sideEffects.push({
            effectId: `agreement_commercially_confirmed_v${currentVersion}_${room._id}_${rid}`,
            type: 'notification',
            action: 'DEAL_ROOM_COMMERCIAL_CONFIRMED_NOTIFY',
            actorId: userId,
            actorRole: user.role,
            recipientId: rid,
            title: 'Commercial Agreement Confirmed — Awaiting Final Execution',
            message: `All required parties confirmed agreement v${currentVersion} for ${room.roomName}. Status is now Awaiting Final Execution.`,
            agreementVersion: currentVersion,
            documentId: reqDocId,
            documentVersion: reqDocVersion,
            documentHash: hashCheck.hash,
            allConfirmed: true,
            confirmedAt: now,
            attempts: 0,
          });
        }
      } else {
        const pendingCounterparties = updatedParticipants.filter(
          (p: any) => p.status !== 'signed' && p.userId.toString() !== userId
        );
        for (const cp of pendingCounterparties) {
          sideEffects.push({
            effectId: `agreement_party_confirmed_v${currentVersion}_${room._id}_${userId}_${cp.userId}`,
            type: 'notification',
            action: 'DEAL_ROOM_PARTY_CONFIRMED_NOTIFY',
            actorId: userId,
            actorRole: user.role,
            recipientId: cp.userId.toString(),
            title: 'Counterparty Agreement Confirmation Recorded',
            message: `${confirmedParticipantName} confirmed agreement v${currentVersion} for ${room.roomName}. Your confirmation is required.`,
            agreementVersion: currentVersion,
            documentId: reqDocId,
            documentVersion: reqDocVersion,
            documentHash: hashCheck.hash,
            allConfirmed: false,
            confirmedAt: now,
            attempts: 0,
          });
        }
      }

      const updated = await DealRoom.findOneAndUpdate(
        {
          _id: room._id,
          __v: room.__v,
          'signatureRequest.status': 'out_for_signature',
          'signatureRequest.agreementVersion': currentVersion,
          'signatureRequest.agreementDocumentId': doc._id,
          'signatureRequest.agreementDocumentVersion': doc.currentVersion,
          $or: [
            { 'signatureRequest.agreementDocumentStatus': 'APPROVED' },
            { 'signatureRequest.agreementDocumentStatus': { $exists: false } },
          ],
        },
        {
          $set,
          $push: {
            'signatureRequest.pendingSideEffects': { $each: sideEffects },
          },
          $inc: { __v: 1 },
        },
        { new: true }
      )
        .populate('franchiseListing')
        .populate('franchisor', 'fullName email phone role')
        .populate('businessOwner', 'fullName email phone role')
        .populate('investor', 'fullName email phone role')
        .populate('broker', 'fullName email phone role')
        .populate('assignedBroker', 'fullName email phone role')
        .populate('deal');

      if (updated) {
        savedRoom = updated;
        break;
      }
      // Retry loop on concurrent __v conflict when another party confirmed simultaneously
    }

    if (!savedRoom) {
      if (claimedChallengeId) {
        await releaseVerifyingAgreementOtp(claimedChallengeId);
      }
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_CONFIRMATION_CONFLICT',
        message: 'Agreement state changed concurrently. Please refresh and review before retrying.',
      });
      return;
    }

    if (claimedChallengeId) {
      await markAgreementOtpConsumed(claimedChallengeId);
    }

    // Execute & reconcile durable audit logs and notifications (survives transient failures & recovers idempotently)
    try {
      await reconcileAgreementSideEffects(savedRoom._id.toString());
    } catch {
      // Pending side effects remain persisted in DealRoom.signatureRequest.pendingSideEffects for idempotent recovery
    }

    const serialized = await serializeDealRoomForViewer(savedRoom, user);

    res.json({
      success: true,
      message: allConfirmed
        ? `Agreement v${currentVersion} commercially confirmed by all required parties. Status is now Awaiting Final Execution.`
        : `Your commercial confirmation for agreement v${currentVersion} was recorded. Awaiting remaining required signatory.`,
      data: serialized,
      acknowledgmentMetadata: {
        isSimulatedAcknowledgment: true,
        legallyVerifiedEsign: false,
        provider: 'INTERNAL_PLATFORM_ACKNOWLEDGMENT',
        agreementVersion: currentVersion,
        agreementDocumentId: reqDocId,
        agreementDocumentVersion: reqDocVersion,
        agreementDocumentHash: reqDocHash,
        allRequiredPartiesConfirmed: allConfirmed,
        awaitingFinalExecution: allConfirmed,
      },
    });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: error.message,
    });
  }
};

/**
 * 13b. POST /api/v1/deal-rooms/:id/agreement/otp/request
 * Issue or resend a 6-digit single-use email OTP bound to participant, room, agreement, doc, hash, and prerequisite revision
 */
export const requestAgreementConfirmationOtp = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const userId = user._id.toString();

    if (user.status && user.status !== 'active') {
      res.status(403).json({
        success: false,
        code: 'INACTIVE_USER',
        message: 'Your account must be active to request a verification code.',
      });
      return;
    }

    if (env.NODE_ENV === 'production' && user.emailVerified === false) {
      res.status(403).json({
        success: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        message: 'Please verify your registered email address before requesting a confirmation OTP.',
      });
      return;
    }

    const rateCheck = await checkOtpAccountAndIpRateLimit(userId, req.ip);
    if (!rateCheck.allowed) {
      res.status(429).json({
        success: false,
        code: rateCheck.code,
        message: rateCheck.message,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      });
      return;
    }

    const {
      agreementVersion: rawAgVersion,
      agreementDocumentId: rawDocId,
      agreementDocumentVersion: rawDocVersion,
      agreementDocumentHash: rawDocHash,
    } = req.body || {};

    const reqAgVersion = Number(rawAgVersion);
    const reqDocVersion = Number(rawDocVersion);
    const reqDocId = String(rawDocId || '').trim();
    const reqDocHash = String(rawDocHash || '').trim().toLowerCase();

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({
        success: false,
        code: 'DEAL_ROOM_ACCESS_DENIED',
        message: 'Access denied to request verification code for this Deal Room.',
      });
      return;
    }

    const linkedDealId = room.deal || room.dealRef;
    if (user.role === 'broker' && linkedDealId) {
      const linkedDeal = await BrokerageDeal.findById(linkedDealId).select('assignedBroker').lean();
      if (linkedDeal?.assignedBroker && linkedDeal.assignedBroker.toString() !== userId) {
        res.status(403).json({
          success: false,
          code: 'BROKER_REASSIGNED',
          message: 'You are no longer the assigned broker for this deal.',
        });
        return;
      }
    }

    if (!hasVerifiedNdaAcceptance(room)) {
      res.status(422).json({
        success: false,
        code: 'NDA_REQUIRED',
        message: 'Explicit Confidentiality NDA acceptance is required before requesting a verification code.',
      });
      return;
    }

    const ddCheck = await validateMandatoryDueDiligence({
      dealRoomId: room._id,
      dealId: linkedDealId,
    });
    if (!ddCheck.passed) {
      res.status(422).json({
        success: false,
        code: 'DILIGENCE_INCOMPLETE',
        message: ddCheck.message,
        data: {
          completionPercentage: ddCheck.completionPercentage,
          overallStatus: ddCheck.overallStatus,
          outstanding: ddCheck.outstanding,
        },
      });
      return;
    }

    if (await initializeTrustedSignatureParticipants(room)) {
      await DealRoom.updateOne(
        { _id: room._id, __v: room.__v },
        {
          $set: { 'signatureRequest.participants': room.signatureRequest.participants },
          $inc: { __v: 1 },
        }
      );
    }

    const sig = room.signatureRequest;
    if (!sig || sig.status !== 'out_for_signature') {
      const curStatus = sig?.status || 'draft';
      res.status(curStatus === 'draft' ? 422 : 409).json({
        success: false,
        code: `AGREEMENT_STATE_${curStatus.toUpperCase()}`,
        message:
          curStatus === 'completed' || curStatus === 'commercially_confirmed'
            ? 'Agreement has already completed commercial confirmation.'
            : curStatus === 'cancelled'
            ? 'Agreement has been cancelled.'
            : 'Agreement is not ready for confirmation (an approved agreement draft is required).',
      });
      return;
    }

    const sigCheck = isDistinctValidSignatories(room);
    if (!sigCheck.valid) {
      res.status(422).json({
        success: false,
        code: sigCheck.code || 'INVALID_SIGNATORIES',
        message: sigCheck.message,
      });
      return;
    }

    const currentVersion = sig.agreementVersion || 1;
    if (reqAgVersion !== currentVersion) {
      res.status(409).json({
        success: false,
        code: 'STALE_AGREEMENT_VERSION',
        message: `Agreement version mismatch. Latest version is v${currentVersion}.`,
      });
      return;
    }

    const boundDocId = sig.agreementDocumentId?.toString();
    if (!boundDocId || reqDocId !== boundDocId || reqDocVersion !== (sig.agreementDocumentVersion || 1)) {
      res.status(409).json({
        success: false,
        code: 'STALE_AGREEMENT_DOCUMENT',
        message: 'Agreement document ID or version does not match the current Deal Room agreement.',
      });
      return;
    }

    const doc = await DealDocument.findOne({ _id: boundDocId, dealRoom: room._id });
    if (!doc || doc.category !== 'AGREEMENT_DRAFT' || doc.status !== 'APPROVED') {
      res.status(422).json({
        success: false,
        code: 'AGREEMENT_NOT_APPROVED',
        message: 'An Admin-approved Franchise Agreement PDF is required before requesting a verification code.',
      });
      return;
    }

    if (doc.currentVersion !== reqDocVersion) {
      res.status(409).json({
        success: false,
        code: 'STALE_DOCUMENT_VERSION',
        message: 'Agreement document version has changed. Please refresh and review the latest version.',
      });
      return;
    }

    const hashCheck = await verifyDocumentStorageReadableAndHash(doc);
    if (!hashCheck.ok) {
      res.status(hashCheck.statusCode).json({
        success: false,
        code: hashCheck.code,
        message: hashCheck.message,
      });
      return;
    }

    if (reqDocHash !== hashCheck.hash || (sig.agreementDocumentHash && sig.agreementDocumentHash !== hashCheck.hash)) {
      res.status(409).json({
        success: false,
        code: 'DOCUMENT_HASH_MISMATCH',
        message: 'Submitted document hash does not match the authoritative agreement document.',
      });
      return;
    }

    const participant = sig.participants.find((p) => p.userId.toString() === userId);
    if (!participant) {
      res.status(403).json({
        success: false,
        code: 'UNAUTHORIZED_SIGNATORY',
        message: 'Only required signatories for this agreement may request a confirmation verification code.',
      });
      return;
    }

    if (participant.status === 'signed' && (participant.signedVersion || 1) === currentVersion) {
      res.status(409).json({
        success: false,
        code: 'DUPLICATE_CONFIRMATION',
        message: `You have already confirmed agreement v${currentVersion}.`,
      });
      return;
    }

    if (
      !hasUserReviewedAgreementVersion({
        room,
        userId,
        documentId: doc._id.toString(),
        documentVersion: doc.currentVersion,
        documentHash: hashCheck.hash,
        agreementVersion: currentVersion,
      })
    ) {
      res.status(422).json({
        success: false,
        code: 'AGREEMENT_REVIEW_REQUIRED',
        message: 'You must preview or download this exact agreement version before requesting a verification code.',
      });
      return;
    }

    const checklistForRev = await DueDiligenceChecklist.findOne({
      $or: [{ dealRoom: room._id }, ...(linkedDealId ? [{ deal: linkedDealId }] : [])],
    }).lean();
    const prerequisiteRevision = computeAgreementPrerequisiteRevision({
      room,
      agreementDoc: doc,
      checklist: checklistForRev,
      requiredParticipants: sig.participants,
    });

    const created = await createAgreementOtpChallenge({
      dealRoomId: room._id,
      userId,
      role: participant.role,
      email: user.email,
      agreementVersion: currentVersion,
      agreementDocumentId: doc._id,
      agreementDocumentVersion: doc.currentVersion,
      agreementDocumentHash: hashCheck.hash,
      prerequisiteRevision,
      requestIp: req.ip,
    });

    if (!created.ok) {
      res.status(created.statusCode).json({
        success: false,
        code: created.code,
        message: created.message,
        ...(created.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: created.retryAfterSeconds }
          : {}),
      });
      return;
    }

    const dealRoomUrl = `${String(env.CLIENT_URL || 'http://localhost:3004').replace(/\/+$/, '')}/deal-room/${room._id}?tab=esign`;
    const emailResult = await EmailService.sendAgreementConfirmationOtpEmailDetailed({
      to: user.email,
      recipientName: user.fullName || participant.name || 'Participant',
      roomName: room.roomName,
      agreementTitle: doc.title || sig.documentTitle || 'Franchise Agreement Draft',
      agreementVersion: currentVersion,
      documentVersion: doc.currentVersion,
      otpCode: created.otpCode,
      expiresInMinutes: 10,
      dealRoomUrl,
      idempotencyKey: `agreement-otp:${created.challenge._id.toString()}`,
    });

    if (!emailResult.accepted) {
      await created.challenge.updateOne({
        $set: {
          status: 'invalidated',
          invalidatedAt: new Date(),
          invalidatedReason: 'Email provider rejected or timed out OTP delivery.',
        },
      });
      res.status(502).json({
        success: false,
        code: 'OTP_EMAIL_DELIVERY_FAILED',
        message: 'Unable to deliver verification code email right now. Please try again shortly.',
      });
      return;
    }

    try {
      await AuditLog.create({
        actor: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'AGREEMENT_OTP_REQUESTED',
        entityType: 'DealRoom',
        entityId: id,
        ipAddress: req.ip,
        details: {
          challengeId: created.challenge._id.toString(),
          maskedEmail: created.maskedEmail,
          agreementVersion: currentVersion,
          agreementDocumentId: doc._id.toString(),
          agreementDocumentVersion: doc.currentVersion,
          resendsRemaining: created.resendsRemaining,
        },
      });
    } catch {
      // Audit log failure does not invalidate already-dispatched OTP
    }

    res.json({
      success: true,
      message: `Verification code sent to ${created.maskedEmail}.`,
      data: {
        challengeId: created.challenge._id.toString(),
        maskedEmail: created.maskedEmail,
        expiresAt: created.challenge.expiresAt.toISOString(),
        resendAvailableAt: created.challenge.resendAvailableAt.toISOString(),
        expiresInSeconds: 600,
        cooldownSeconds: 60,
        attemptsRemaining: created.challenge.maxAttempts,
        resendsRemaining: created.resendsRemaining,
      },
    });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: error.message,
    });
  }
};

/**
 * 13c. POST /api/v1/deal-rooms/:id/agreement/decline
 * Allow a required signatory to formally decline an agreement draft with mandatory reason
 */
export const declineDealRoomAgreement = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const userId = user._id.toString();
    const reason = String(req.body?.reason || '').trim();

    if (reason.length < 5) {
      res.status(400).json({
        success: false,
        code: 'DECLINE_REASON_REQUIRED',
        message: 'A decline reason of at least 5 characters is required.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const sig = room.signatureRequest;
    if (!sig || sig.status !== 'out_for_signature') {
      res.status(409).json({
        success: false,
        code: 'AGREEMENT_NOT_DECLINABLE',
        message: 'Only active agreements awaiting confirmation can be declined.',
      });
      return;
    }

    const participantIdx = (sig.participants || []).findIndex(
      (p) => p.userId.toString() === userId
    );
    if (participantIdx === -1) {
      res.status(403).json({
        success: false,
        code: 'UNAUTHORIZED_SIGNATORY',
        message: 'Only required signatories may decline this agreement.',
      });
      return;
    }

    const now = new Date();
    const updatedParticipants = sig.participants.map((p: any, idx: number) => {
      const plain = typeof p.toObject === 'function' ? p.toObject() : { ...p };
      if (idx === participantIdx) {
        return {
          ...plain,
          status: 'declined',
          declinedAt: now,
          declinedReason: reason,
        };
      }
      return plain;
    });

    const updatedRoom = await DealRoom.findOneAndUpdate(
      { _id: room._id, __v: room.__v, 'signatureRequest.status': 'out_for_signature' },
      {
        $set: {
          'signatureRequest.participants': updatedParticipants,
        },
        $inc: { __v: 1 },
      },
      { new: true }
    )
      .populate('franchiseListing')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal');

    if (!updatedRoom) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Agreement state changed concurrently. Please refresh.',
      });
      return;
    }

    await invalidateAgreementOtpsForRoom(room._id, `Agreement declined by ${user.fullName || user.role}.`);

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'AGREEMENT_CONFIRMATION_DECLINED',
      entityType: 'DealRoom',
      entityId: id,
      ipAddress: req.ip,
      details: {
        reason,
        agreementVersion: sig.agreementVersion || 1,
      },
    });

    const recipientIds = Array.from(
      new Set(
        [
          room.investor?.toString(),
          room.franchisor?.toString(),
          room.businessOwner?.toString(),
          (room.assignedBroker || room.broker)?.toString(),
        ].filter((uid): uid is string => Boolean(uid) && uid !== userId)
      )
    );
    for (const rid of recipientIds) {
      try {
        await NotificationService.createDeduplicatedNotification({
          recipient: rid,
          title: 'Agreement Confirmation Declined',
          message: `${user.fullName || 'A participant'} declined agreement v${sig.agreementVersion || 1} in ${room.roomName}: ${reason}`,
          type: 'deal',
          actionUrl: `/deal-room/${room._id}?tab=esign`,
          dedupKey: `agreement_declined_${room._id}_v${sig.agreementVersion || 1}_${userId}_${rid}_${now.getTime()}`,
        });
      } catch {
        // Non-fatal notification failure
      }
    }

    const serialized = await serializeDealRoomForViewer(updatedRoom, user);
    res.json({
      success: true,
      message: 'Agreement confirmation declined. A revised agreement draft can now be uploaded.',
      data: serialized,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * 13d. POST /api/v1/deal-rooms/:id/agreement/cancel
 * Admin / Super Admin cancels an active agreement confirmation request
 */
export const cancelDealRoomAgreement = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const roleLower = String(user.role || '').toLowerCase();

    if (roleLower !== 'admin' && roleLower !== 'super_admin') {
      res.status(403).json({
        success: false,
        code: 'AGREEMENT_CANCEL_FORBIDDEN',
        message: 'Only Admin or Super Admin may cancel an agreement confirmation workflow.',
      });
      return;
    }

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(400).json({
        success: false,
        code: 'CANCELLATION_REASON_REQUIRED',
        message: 'A cancellation reason of at least 5 characters is required.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
      return;
    }

    const curSigStatus = room.signatureRequest?.status;
    if (curSigStatus === 'completed' || room.stage === 'deal_finalized') {
      res.status(409).json({
        success: false,
        code: 'AGREEMENT_FINALIZED',
        message: 'Cannot cancel an agreement that has already been finalized.',
      });
      return;
    }

    if (curSigStatus === 'cancelled') {
      res.status(409).json({
        success: false,
        code: 'ALREADY_CANCELLED',
        message: 'Agreement workflow is already cancelled.',
      });
      return;
    }

    const now = new Date();
    const updatedRoom = await DealRoom.findOneAndUpdate(
      { _id: room._id, __v: room.__v },
      {
        $set: {
          'signatureRequest.status': 'cancelled',
          'signatureRequest.cancelledAt': now,
          'signatureRequest.cancelledBy': user._id,
          'signatureRequest.cancellationReason': reason,
          stage: 'cancelled',
        },
        $inc: { __v: 1 },
      },
      { new: true }
    )
      .populate('franchiseListing')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal');

    if (!updatedRoom) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Deal Room modified concurrently. Please refresh.',
      });
      return;
    }

    await invalidateAgreementOtpsForRoom(room._id, `Agreement cancelled by Administrator: ${reason}`);

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'AGREEMENT_REQUEST_CANCELLED',
      entityType: 'DealRoom',
      entityId: id,
      ipAddress: req.ip,
      details: {
        reason,
        previousStatus: curSigStatus,
        agreementVersion: room.signatureRequest?.agreementVersion || 1,
      },
    });

    const recipientIds = Array.from(
      new Set(
        [
          room.investor?.toString(),
          room.franchisor?.toString(),
          room.businessOwner?.toString(),
          (room.assignedBroker || room.broker)?.toString(),
        ].filter((uid): uid is string => Boolean(uid) && uid !== user._id.toString())
      )
    );
    for (const rid of recipientIds) {
      try {
        await NotificationService.createDeduplicatedNotification({
          recipient: rid,
          title: 'Agreement Workflow Cancelled',
          message: `Administrator cancelled the agreement confirmation request in ${room.roomName}: ${reason}`,
          type: 'deal',
          actionUrl: `/deal-room/${room._id}?tab=esign`,
          dedupKey: `agreement_cancelled_${room._id}_v${room.signatureRequest?.agreementVersion || 1}_${rid}`,
        });
      } catch {
        // Non-fatal notification failure
      }
    }

    const serialized = await serializeDealRoomForViewer(updatedRoom, user);
    res.json({
      success: true,
      message: 'Agreement workflow cancelled.',
      data: serialized,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * 13e. POST /api/v1/deal-rooms/:id/final-execution/submit
 * Submit externally executed agreement PDF for Admin verification (disabled by default via FINAL_EXECUTION_ENABLED)
 */
export const submitFinalExecutedAgreement = async (req: Request, res: Response): Promise<void> => {
  let shouldCleanupFile = false;
  const file = req.file;
  try {
    if (!env.FINAL_EXECUTION_ENABLED) {
      shouldCleanupFile = true;
      res.status(403).json({
        success: false,
        code: 'FINAL_EXECUTION_DISABLED',
        message: 'Final agreement execution workflow is not enabled under current platform policy.',
      });
      return;
    }

    const { id } = req.params;
    const user = req.user!;
    const userId = user._id.toString();

    const room = await DealRoom.findById(id);
    if (!room) {
      shouldCleanupFile = true;
      res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      shouldCleanupFile = true;
      res.status(403).json({ success: false, message: 'Access denied to this Deal Room.' });
      return;
    }

    if (user.role === 'broker') {
      const linkedDealId = room.deal || room.dealRef;
      if (linkedDealId) {
        const linkedDeal = await BrokerageDeal.findById(linkedDealId).select('assignedBroker').lean();
        if (linkedDeal?.assignedBroker && linkedDeal.assignedBroker.toString() !== userId) {
          shouldCleanupFile = true;
          res.status(403).json({
            success: false,
            code: 'BROKER_REASSIGNED',
            message: 'You are no longer the assigned broker for this deal.',
          });
          return;
        }
      }
    }

    if (
      !['business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'].includes(
        String(user.role || '').toLowerCase()
      )
    ) {
      shouldCleanupFile = true;
      res.status(403).json({
        success: false,
        code: 'FINAL_EXECUTION_ROLE_RESTRICTED',
        message: 'Only the franchisor, assigned broker, or administrator may submit a final executed agreement.',
      });
      return;
    }

    if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
      shouldCleanupFile = true;
      res.status(409).json({
        success: false,
        code: 'ALREADY_FINALIZED',
        message: 'This Deal Room has already completed final legal execution.',
      });
      return;
    }

    if (room.finalExecution?.status === 'pending_review') {
      shouldCleanupFile = true;
      res.status(409).json({
        success: false,
        code: 'FINAL_EXECUTION_ALREADY_PENDING',
        message: 'An executed agreement is already pending administrative review.',
      });
      return;
    }

    if (
      room.stage !== 'commercially_confirmed' ||
      room.signatureRequest?.status !== 'commercially_confirmed'
    ) {
      shouldCleanupFile = true;
      res.status(409).json({
        success: false,
        code: 'COMMERCIAL_CONFIRMATION_REQUIRED',
        message: 'All required parties must complete OTP commercial confirmation before submitting final execution.',
      });
      return;
    }

    if (
      room.financialTerms?.status !== 'approved' ||
      typeof room.financialTerms?.dealValue !== 'number' ||
      room.financialTerms.dealValue < 0
    ) {
      shouldCleanupFile = true;
      res.status(422).json({
        success: false,
        code: 'FINANCIAL_TERMS_REQUIRED',
        message: 'Negotiated financial terms (deal value & franchise fee) must be proposed and approved by an Administrator before final execution.',
      });
      return;
    }

    const validMethods = new Set([
      'wet_ink_scanned',
      'aadhaar_esign',
      'docusign',
      'notarized_counterpart',
      'other_certified',
    ]);
    const executionMethod = String(req.body?.executionMethod || '').trim();
    if (!validMethods.has(executionMethod)) {
      shouldCleanupFile = true;
      res.status(400).json({
        success: false,
        code: 'INVALID_EXECUTION_METHOD',
        message: 'A valid executionMethod is required (wet_ink_scanned, aadhaar_esign, docusign, notarized_counterpart, other_certified).',
      });
      return;
    }

    const executionDate = new Date(req.body?.executionDate);
    if (!req.body?.executionDate || Number.isNaN(executionDate.getTime())) {
      shouldCleanupFile = true;
      res.status(400).json({
        success: false,
        code: 'INVALID_EXECUTION_DATE',
        message: 'A valid executionDate is required.',
      });
      return;
    }

    const submissionNotes = String(req.body?.notes || '').trim();
    let boundDoc: any = null;

    if (file) {
      const fileBuffer = file.buffer || (await fs.promises.readFile(file.path));
      await validateAgreementPdfBuffer(fileBuffer, file.mimetype, file.originalname);
      const contentHash = require('crypto').createHash('sha256').update(fileBuffer).digest('hex');
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageKey = `${room._id.toString()}/executed-${Date.now()}-${safeName}`;
      const storage = getStorageService();
      await storage.saveFile(storageKey, fileBuffer, 'application/pdf');
      shouldCleanupFile = true;

      boundDoc = await DealDocument.create({
        dealRoom: room._id,
        deal: room.deal || room.dealRef,
        title: String(req.body?.title || `Executed Agreement (${executionMethod})`).trim(),
        fileName: file.originalname,
        storageKey,
        filePath: storageKey,
        category: 'EXECUTED_AGREEMENT',
        uploadedBy: user._id,
        fileSize: fileBuffer.length,
        mimeType: 'application/pdf',
        contentHash,
        status: 'SUBMITTED',
        currentVersion: 1,
        versions: [
          {
            versionNumber: 1,
            fileName: file.originalname,
            storageKey,
            fileSize: fileBuffer.length,
            mimeType: 'application/pdf',
            contentHash,
            uploadedBy: user._id,
            changeNote: `Final execution submitted (${executionMethod})`,
          },
        ],
      });
    } else if (req.body?.documentId) {
      boundDoc = await DealDocument.findOne({
        _id: req.body.documentId,
        dealRoom: room._id,
        category: 'EXECUTED_AGREEMENT',
      });
      if (!boundDoc) {
        res.status(404).json({
          success: false,
          code: 'EXECUTED_DOCUMENT_NOT_FOUND',
          message: 'Referenced EXECUTED_AGREEMENT document was not found in this Deal Room.',
        });
        return;
      }
      const hashCheck = await verifyDocumentStorageReadableAndHash(boundDoc);
      if (!hashCheck.ok) {
        res.status(hashCheck.statusCode).json({
          success: false,
          code: hashCheck.code,
          message: hashCheck.message,
        });
        return;
      }
    } else {
      res.status(400).json({
        success: false,
        code: 'EXECUTED_DOCUMENT_REQUIRED',
        message: 'An executed agreement PDF file or existing EXECUTED_AGREEMENT documentId is required.',
      });
      return;
    }

    const now = new Date();
    const updatedRoom = await DealRoom.findOneAndUpdate(
      {
        _id: room._id,
        __v: room.__v,
        stage: 'commercially_confirmed',
        $or: [
          { 'finalExecution.status': { $exists: false } },
          { 'finalExecution.status': null },
          { 'finalExecution.status': { $nin: ['pending_review', 'approved'] } },
        ],
      },
      {
        $set: {
          'finalExecution.status': 'pending_review',
          'finalExecution.documentId': boundDoc._id,
          'finalExecution.documentVersion': boundDoc.currentVersion,
          'finalExecution.documentHash': boundDoc.contentHash,
          'finalExecution.executionMethod': executionMethod,
          'finalExecution.executionDate': executionDate,
          'finalExecution.submittedBy': user._id,
          'finalExecution.submittedAt': now,
          'finalExecution.submissionNotes': submissionNotes,
          'finalExecution.rejectionReason': undefined,
        },
        $push: {
          'finalExecution.history': {
            action: 'SUBMITTED',
            actor: user._id,
            actorRole: user.role,
            at: now,
            documentId: boundDoc._id,
            documentVersion: boundDoc.currentVersion,
            documentHash: boundDoc.contentHash,
            executionMethod,
            notes: submissionNotes,
          },
        },
        $inc: { __v: 1 },
      },
      { new: true }
    )
      .populate('franchiseListing')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal');

    if (!updatedRoom) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Deal Room state changed concurrently. Please refresh and retry.',
      });
      return;
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_FINAL_EXECUTION_SUBMITTED',
      entityType: 'DealRoom',
      entityId: id,
      ipAddress: req.ip,
      details: {
        documentId: boundDoc._id.toString(),
        documentVersion: boundDoc.currentVersion,
        documentHash: boundDoc.contentHash,
        executionMethod,
        executionDate: executionDate.toISOString(),
      },
    });

    const admins = await User.find({ role: { $in: ['admin', 'super_admin'] }, status: 'active' }).select('_id').lean();
    for (const adm of admins) {
      try {
        await NotificationService.createDeduplicatedNotification({
          recipient: adm._id.toString(),
          title: 'Final Executed Agreement Submitted for Review',
          message: `${user.fullName || 'Participant'} submitted executed agreement (${executionMethod}) for ${room.roomName}.`,
          type: 'deal',
          actionUrl: `/deal-room/${room._id}?tab=esign`,
          dedupKey: `final_exec_sub_${room._id}_${boundDoc._id}_v${boundDoc.currentVersion}_${adm._id}`,
        });
      } catch {
        // Non-fatal
      }
    }

    const serialized = await serializeDealRoomForViewer(updatedRoom, user);
    res.status(201).json({
      success: true,
      message: 'Executed agreement submitted for administrative verification.',
      data: serialized,
    });
  } catch (error: any) {
    shouldCleanupFile = true;
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: error.message,
    });
  } finally {
    if (shouldCleanupFile && file?.path && fs.existsSync(file.path)) {
      fs.unlink(file.path, () => {});
    }
  }
};

/**
 * 13f. PATCH /api/v1/deal-rooms/:id/final-execution/review
 * Admin / Super Admin verifies or rejects final executed agreement -> deal_finalized
 */
export const reviewFinalExecutedAgreement = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!env.FINAL_EXECUTION_ENABLED) {
      res.status(403).json({
        success: false,
        code: 'FINAL_EXECUTION_DISABLED',
        message: 'Final agreement execution workflow is not enabled under current platform policy.',
      });
      return;
    }

    const { id } = req.params;
    const user = req.user!;
    const roleLower = String(user.role || '').toLowerCase();
    if (roleLower !== 'admin' && roleLower !== 'super_admin') {
      res.status(403).json({
        success: false,
        code: 'FINAL_EXECUTION_REVIEW_FORBIDDEN',
        message: 'Only Admin or Super Admin may verify or reject final executed agreements.',
      });
      return;
    }

    const {
      status,
      expectedDocumentVersion,
      expectedDocumentHash,
      adminReviewedConfirmed,
      rejectionReason,
      reviewerNotes,
    } = req.body || {};

    if (status === 'APPROVED' && adminReviewedConfirmed !== true) {
      res.status(400).json({
        success: false,
        code: 'ADMIN_REVIEW_CONFIRMATION_REQUIRED',
        message: 'Explicit adminReviewedConfirmed: true is required to approve final execution.',
      });
      return;
    }

    if (status === 'REJECTED' && String(rejectionReason || '').trim().length < 5) {
      res.status(400).json({
        success: false,
        code: 'REJECTION_REASON_REQUIRED',
        message: 'A rejection reason of at least 5 characters is required.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, code: 'DEAL_ROOM_NOT_FOUND', message: 'Deal room not found' });
      return;
    }

    if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
      res.status(409).json({
        success: false,
        code: 'ALREADY_FINALIZED',
        message: 'This Deal Room has already been finalized.',
      });
      return;
    }

    if (room.stage !== 'commercially_confirmed' || room.finalExecution?.status !== 'pending_review') {
      res.status(409).json({
        success: false,
        code: 'FINAL_EXECUTION_NOT_PENDING',
        message: 'No executed agreement is currently pending administrative review.',
      });
      return;
    }

    const doc = await DealDocument.findOne({
      _id: room.finalExecution.documentId,
      dealRoom: room._id,
      category: 'EXECUTED_AGREEMENT',
    });
    if (!doc) {
      res.status(404).json({
        success: false,
        code: 'EXECUTED_DOCUMENT_NOT_FOUND',
        message: 'Bound executed agreement document was not found.',
      });
      return;
    }

    if (Number(doc.currentVersion) !== Number(expectedDocumentVersion)) {
      res.status(409).json({
        success: false,
        code: 'STALE_DOCUMENT_VERSION',
        message: 'Executed document version has changed; refresh before reviewing.',
      });
      return;
    }

    const hashCheck = await verifyDocumentStorageReadableAndHash(doc);
    if (!hashCheck.ok) {
      res.status(hashCheck.statusCode).json({
        success: false,
        code: hashCheck.code,
        message: hashCheck.message,
      });
      return;
    }

    if (String(expectedDocumentHash).toLowerCase() !== hashCheck.hash.toLowerCase()) {
      res.status(409).json({
        success: false,
        code: 'DOCUMENT_HASH_MISMATCH',
        message: 'Executed document hash mismatch; refresh before reviewing.',
      });
      return;
    }

    const now = new Date();
    if (status === 'APPROVED') {
      if (
        room.financialTerms?.status !== 'approved' ||
        typeof room.financialTerms?.dealValue !== 'number' ||
        room.financialTerms.dealValue < 0
      ) {
        res.status(422).json({
          success: false,
          code: 'FINANCIAL_TERMS_REQUIRED',
          message: 'Approved negotiated financial terms are required before finalizing deal execution.',
        });
        return;
      }
      doc.status = 'APPROVED';
      doc.approvedVersion = doc.currentVersion;
      doc.approvedContentHash = hashCheck.hash;
      doc.reviewedBy = user._id;
      doc.reviewedAt = now;
      doc.isLegallyCertified = true;
      if (reviewerNotes) doc.reviewerNotes = String(reviewerNotes).trim();
      await doc.save();

      const updatedRoom = await DealRoom.findOneAndUpdate(
        {
          _id: room._id,
          __v: room.__v,
          stage: 'commercially_confirmed',
          'finalExecution.status': 'pending_review',
        },
        {
          $set: {
            'finalExecution.status': 'approved',
            'finalExecution.reviewedBy': user._id,
            'finalExecution.reviewedAt': now,
            'finalExecution.reviewerNotes': reviewerNotes ? String(reviewerNotes).trim() : undefined,
            'signatureRequest.status': 'completed',
            'signatureRequest.completedAt': now,
            stage: 'deal_finalized',
          },
          $push: {
            'finalExecution.history': {
              action: 'APPROVED',
              actor: user._id,
              actorRole: user.role,
              at: now,
              documentId: doc._id,
              documentVersion: doc.currentVersion,
              documentHash: hashCheck.hash,
              executionMethod: room.finalExecution.executionMethod,
              notes: reviewerNotes ? String(reviewerNotes).trim() : 'Approved for final legal execution.',
            },
          },
          $inc: { __v: 1 },
        },
        { new: true }
      )
        .populate('franchiseListing')
        .populate('franchisor', 'fullName email phone role')
        .populate('businessOwner', 'fullName email phone role')
        .populate('investor', 'fullName email phone role')
        .populate('broker', 'fullName email phone role')
        .populate('assignedBroker', 'fullName email phone role')
        .populate('deal');

      if (!updatedRoom) {
        res.status(409).json({
          success: false,
          code: 'CONCURRENT_MODIFICATION',
          message: 'Deal Room modified concurrently. Please refresh.',
        });
        return;
      }

      await AuditLog.create({
        actor: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'DEAL_ROOM_FINAL_EXECUTION_APPROVED',
        entityType: 'DealRoom',
        entityId: id,
        ipAddress: req.ip,
        details: {
          documentId: doc._id.toString(),
          documentVersion: doc.currentVersion,
          documentHash: hashCheck.hash,
          executionMethod: room.finalExecution.executionMethod,
        },
      });

      const recipientIds = Array.from(
        new Set(
          [
            room.investor?.toString(),
            room.franchisor?.toString(),
            room.businessOwner?.toString(),
            (room.assignedBroker || room.broker)?.toString(),
          ].filter((uid): uid is string => Boolean(uid) && uid !== user._id.toString())
        )
      );
      for (const rid of recipientIds) {
        try {
          await NotificationService.createDeduplicatedNotification({
            recipient: rid,
            title: 'Final Agreement Execution Verified',
            message: `Administrator verified the executed agreement for ${room.roomName}. Deal Room is now finalized and eligible for CRM closure.`,
            type: 'deal',
            actionUrl: `/deal-room/${room._id}?tab=esign`,
            dedupKey: `final_exec_approved_${room._id}_${doc._id}_v${doc.currentVersion}_${rid}`,
          });
        } catch {
          // Non-fatal
        }
      }

      const linkedDealId = (room.deal || room.dealRef)?.toString();
      if (linkedDealId) {
        try {
          await BrokerageDeal.findOneAndUpdate(
            { _id: linkedDealId, stage: { $nin: ['CLOSED_WON', 'CLOSED_LOST'] } },
            {
              $set: { stage: 'CLOSED_WON', closedAt: now },
              $push: {
                stageHistory: {
                  stage: 'CLOSED_WON',
                  changedBy: user._id,
                  changedAt: now,
                  notes: 'Controlled closure after admin verification of final executed agreement.',
                },
              },
            }
          );
        } catch {
          // Non-fatal: Deal Room finalization remains recorded
        }
      }

      const serialized = await serializeDealRoomForViewer(updatedRoom, user);
      res.json({
        success: true,
        message: 'Final executed agreement verified. Deal Room is now finalized.',
        data: serialized,
      });
      return;
    }

    // REJECTED branch
    const cleanReason = String(rejectionReason || '').trim();
    doc.status = 'REJECTED';
    doc.rejectionReason = cleanReason;
    doc.reviewedBy = user._id;
    doc.reviewedAt = now;
    if (reviewerNotes) doc.reviewerNotes = String(reviewerNotes).trim();
    await doc.save();

    const updatedRoom = await DealRoom.findOneAndUpdate(
      {
        _id: room._id,
        __v: room.__v,
        stage: 'commercially_confirmed',
        'finalExecution.status': 'pending_review',
      },
      {
        $set: {
          'finalExecution.status': 'rejected',
          'finalExecution.reviewedBy': user._id,
          'finalExecution.reviewedAt': now,
          'finalExecution.rejectionReason': cleanReason,
          'finalExecution.reviewerNotes': reviewerNotes ? String(reviewerNotes).trim() : undefined,
        },
        $push: {
          'finalExecution.history': {
            action: 'REJECTED',
            actor: user._id,
            actorRole: user.role,
            at: now,
            documentId: doc._id,
            documentVersion: doc.currentVersion,
            documentHash: hashCheck.hash,
            executionMethod: room.finalExecution.executionMethod,
            notes: cleanReason,
          },
        },
        $inc: { __v: 1 },
      },
      { new: true }
    )
      .populate('franchiseListing')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal');

    if (!updatedRoom) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Deal Room modified concurrently. Please refresh.',
      });
      return;
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_FINAL_EXECUTION_REJECTED',
      entityType: 'DealRoom',
      entityId: id,
      ipAddress: req.ip,
      details: {
        documentId: doc._id.toString(),
        documentVersion: doc.currentVersion,
        rejectionReason: cleanReason,
      },
    });

    const serialized = await serializeDealRoomForViewer(updatedRoom, user);
    res.json({
      success: true,
      message: 'Executed agreement rejected; resubmission required.',
      data: serialized,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * 14. GET /api/v1/deal-rooms/:id/meetings
 * Retrieve all scheduled negotiation and diligence meetings for this deal room
 */
export const getDealRoomMeetings = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const dealId = room.deal?._id || room.deal || room.dealRef;
    const meetings = await Meeting.find({
      $or: [
        { dealRoom: room._id },
        ...(dealId ? [{ relatedDeal: dealId }] : []),
      ],
    })
      .populate('organizer', 'fullName email role')
      .populate('participants', 'fullName email role')
      .sort({ scheduledStartTime: -1 });

    res.json({
      success: true,
      count: meetings.length,
      data: meetings.map((m) => sanitizeMeetingForViewer(m, user.role)),
    });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

/**
 * 15. POST /api/v1/deal-rooms/:id/meetings
 * Schedule a new negotiation, FDD review, or closing meeting for this deal room
 */
export const scheduleDealRoomMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const {
      title,
      meetingType,
      scheduledStartTime,
      scheduledEndTime,
      meetingUrl,
      locationDetails,
      agenda,
    } = req.body;

    if (!title || !scheduledStartTime || !scheduledEndTime || !agenda) {
      res.status(400).json({
        success: false,
        message: 'Title, scheduledStartTime, scheduledEndTime, and agenda are required.',
      });
      return;
    }

    const validated = validateMeetingScheduleInputs({
      title,
      agenda,
      scheduledStartTime,
      scheduledEndTime,
      meetingUrl,
      requireFutureStart: true,
      requireTitleAndAgenda: true,
    });

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({
        success: false,
        message: 'Unauthorized to schedule meetings in this deal room.',
      });
      return;
    }

    const participants = Array.from(
      new Set(
        [
          user._id.toString(),
          (room.investor?._id || room.investor)?.toString(),
          (room.franchisor?._id || room.franchisor || room.businessOwner?._id || room.businessOwner)?.toString(),
          (room.broker?._id || room.broker || room.assignedBroker?._id || room.assignedBroker)?.toString(),
        ].filter(Boolean)
      )
    );

    const meeting = await Meeting.create({
      title: String(title).trim(),
      meetingType: meetingType || 'negotiation',
      organizer: user._id,
      participants,
      dealRoom: room._id,
      relatedDeal: room.deal || room.dealRef,
      relatedFranchise: room.franchiseListing,
      scheduledStartTime: validated.start!,
      scheduledEndTime: validated.end!,
      meetingUrl: validated.sanitizedUrl ?? '',
      locationDetails: typeof locationDetails === 'string' ? locationDetails.trim() : '',
      agenda: String(agenda).trim(),
      status: 'scheduled',
      meetingVersion: 1,
    });

    await meeting.populate('organizer', 'fullName email role');
    await meeting.populate('participants', 'fullName email role');

    // Deduplicated in-app notifications + idempotent Resend email invitations
    await dispatchMeetingInvitations({
      meeting,
      organizerId: user._id.toString(),
      organizerName: user.fullName || 'FranchiseBridge Advisory',
      brandOrRoomName: room.roomName || 'Deal Room',
      dedupPrefix: 'deal_room_meeting',
      notificationType: 'deal',
      dealRoomId: room._id.toString(),
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_MEETING_SCHEDULED',
      entityType: 'Meeting',
      entityId: meeting._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        title: meeting.title,
        scheduledStartTime: meeting.scheduledStartTime,
        meetingVersion: 1,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Meeting scheduled successfully',
      data: sanitizeMeetingForViewer(meeting, user.role),
    });
  } catch (error: any) {
    res.status(error instanceof MeetingLifecycleError ? error.statusCode : 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 16. PATCH /api/v1/deal-rooms/:id/meetings/:meetingId
 * Edit active meeting details (title, agenda, meetingUrl, locationDetails)
 */
export const updateDealRoomMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, meetingId } = req.params;
    const user = req.user!;
    const { expectedVersion, title, agenda, meetingUrl, locationDetails } = req.body || {};

    const parsedVersion = parseExpectedVersion(expectedVersion);

    const [room, existing] = await Promise.all([DealRoom.findById(id), Meeting.findById(meetingId)]);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }
    if (!existing) {
      res.status(404).json({ success: false, message: 'Meeting not found' });
      return;
    }

    await authorizeMeetingAction({ user, meeting: existing, room, action: 'edit' });

    if (
      existing.status === 'completed' ||
      existing.status === 'cancelled' ||
      existing.status === 'no_show'
    ) {
      res.status(409).json({
        success: false,
        message: `Cannot edit a meeting in terminal status "${existing.status}".`,
      });
      return;
    }

    const validated = validateMeetingScheduleInputs({
      title,
      agenda,
      meetingUrl,
    });

    const $set: Record<string, any> = {};
    if (title !== undefined && title.trim() !== existing.title) $set.title = title.trim();
    if (agenda !== undefined && agenda.trim() !== existing.agenda) $set.agenda = agenda.trim();
    if (validated.sanitizedUrl !== undefined && validated.sanitizedUrl !== (existing.meetingUrl || '')) {
      $set.meetingUrl = validated.sanitizedUrl;
    }
    if (
      locationDetails !== undefined &&
      String(locationDetails).trim() !== (existing.locationDetails || '')
    ) {
      $set.locationDetails = String(locationDetails).trim();
    }

    if (Object.keys($set).length === 0) {
      await existing.populate('organizer', 'fullName email role');
      await existing.populate('participants', 'fullName email role');
      res.json({
        success: true,
        message: 'No material meeting changes detected.',
        data: sanitizeMeetingForViewer(existing, user.role),
      });
      return;
    }

    const updated = await atomicMeetingVersionUpdate({
      meetingId: existing._id.toString(),
      expectedVersion: parsedVersion,
      update: { $set },
    });

    await dispatchMeetingLifecycleNotifications({
      meeting: updated,
      eventType: 'updated',
      actorId: user._id.toString(),
      actorName: user.fullName || 'FranchiseBridge Advisory',
      brandOrRoomName: room.roomName || 'Deal Room',
      dedupPrefix: 'deal_room_meeting',
      notificationType: 'deal',
      dealRoomId: room._id.toString(),
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_MEETING_UPDATED',
      entityType: 'Meeting',
      entityId: updated._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        meetingVersion: updated.meetingVersion,
        updatedFields: Object.keys($set),
      },
    });

    res.json({
      success: true,
      message: 'Meeting updated successfully',
      data: sanitizeMeetingForViewer(updated, user.role),
    });
  } catch (error: any) {
    res.status(error instanceof MeetingLifecycleError ? error.statusCode : 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 17. POST /api/v1/deal-rooms/:id/meetings/:meetingId/reschedule
 * Reschedule active meeting with mandatory reason and reschedule history
 */
export const rescheduleDealRoomMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, meetingId } = req.params;
    const user = req.user!;
    const {
      expectedVersion,
      scheduledStartTime,
      scheduledEndTime,
      meetingUrl,
      reason,
    } = req.body || {};

    const parsedVersion = parseExpectedVersion(expectedVersion);

    const [room, existing] = await Promise.all([DealRoom.findById(id), Meeting.findById(meetingId)]);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }
    if (!existing) {
      res.status(404).json({ success: false, message: 'Meeting not found' });
      return;
    }

    await authorizeMeetingAction({ user, meeting: existing, room, action: 'reschedule' });
    validateMeetingStatusTransition(existing.status, 'rescheduled', existing);

    const validated = validateMeetingScheduleInputs({
      scheduledStartTime,
      scheduledEndTime,
      meetingUrl,
      reason,
      requireFutureStart: true,
      requireReason: true,
    });

    if (!validated.start || !validated.end) {
      res.status(400).json({
        success: false,
        message: 'scheduledStartTime and scheduledEndTime are required.',
      });
      return;
    }

    const prevStart = existing.scheduledStartTime;
    const prevEnd = existing.scheduledEndTime;
    const trimmedReason = String(reason).trim();

    const nextScheduleRevision =
      (existing.scheduleRevision || (Array.isArray(existing.rescheduleHistory) ? existing.rescheduleHistory.length : 0) + 1) + 1;

    const $set: Record<string, any> = {
      status: 'rescheduled',
      scheduledStartTime: validated.start,
      scheduledEndTime: validated.end,
      scheduleRevision: nextScheduleRevision,
      scheduleUpdatedAt: new Date(),
    };
    if (validated.sanitizedUrl !== undefined) {
      $set.meetingUrl = validated.sanitizedUrl;
    }

    const updated = await atomicMeetingVersionUpdate({
      meetingId: existing._id.toString(),
      expectedVersion: parsedVersion,
      allowedCurrentStatuses: ['scheduled', 'rescheduled'],
      update: {
        $set,
        $push: {
          rescheduleHistory: {
            version: parsedVersion + 1,
            previousStartTime: prevStart,
            previousEndTime: prevEnd,
            newStartTime: validated.start,
            newEndTime: validated.end,
            previousMeetingUrl: existing.meetingUrl || '',
            newMeetingUrl: validated.sanitizedUrl ?? existing.meetingUrl ?? '',
            reason: trimmedReason,
            changedBy: user._id,
            changedByRole: user.role,
            changedAt: new Date(),
          },
        },
      },
    });

    await dispatchMeetingLifecycleNotifications({
      meeting: updated,
      eventType: 'rescheduled',
      actorId: user._id.toString(),
      actorName: user.fullName || 'FranchiseBridge Advisory',
      brandOrRoomName: room.roomName || 'Deal Room',
      dedupPrefix: 'deal_room_meeting',
      notificationType: 'deal',
      dealRoomId: room._id.toString(),
      previousStartTime: prevStart,
      previousEndTime: prevEnd,
      reason: trimmedReason,
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_MEETING_RESCHEDULED',
      entityType: 'Meeting',
      entityId: updated._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        meetingVersion: updated.meetingVersion,
        previousStartTime: prevStart,
        newStartTime: validated.start,
        reason: trimmedReason,
      },
    });

    res.json({
      success: true,
      message: 'Meeting rescheduled successfully',
      data: sanitizeMeetingForViewer(updated, user.role),
    });
  } catch (error: any) {
    res.status(error instanceof MeetingLifecycleError ? error.statusCode : 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 18. POST /api/v1/deal-rooms/:id/meetings/:meetingId/cancel
 * Cancel active meeting with mandatory reason and terminal status guard
 */
export const cancelDealRoomMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, meetingId } = req.params;
    const user = req.user!;
    const { expectedVersion, reason } = req.body || {};

    const parsedVersion = parseExpectedVersion(expectedVersion);

    const [room, existing] = await Promise.all([DealRoom.findById(id), Meeting.findById(meetingId)]);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }
    if (!existing) {
      res.status(404).json({ success: false, message: 'Meeting not found' });
      return;
    }

    await authorizeMeetingAction({ user, meeting: existing, room, action: 'cancel' });
    validateMeetingStatusTransition(existing.status, 'cancelled', existing);

    validateMeetingScheduleInputs({ reason, requireReason: true });
    const trimmedReason = String(reason).trim();
    const now = new Date();

    const updated = await atomicMeetingVersionUpdate({
      meetingId: existing._id.toString(),
      expectedVersion: parsedVersion,
      allowedCurrentStatuses: ['requested', 'scheduled', 'rescheduled'],
      update: {
        $set: {
          status: 'cancelled',
          cancellationReason: trimmedReason,
          cancelledBy: user._id,
          cancelledAt: now,
        },
      },
    });

    await dispatchMeetingLifecycleNotifications({
      meeting: updated,
      eventType: 'cancelled',
      actorId: user._id.toString(),
      actorName: user.fullName || 'FranchiseBridge Advisory',
      brandOrRoomName: room.roomName || 'Deal Room',
      dedupPrefix: 'deal_room_meeting',
      notificationType: 'deal',
      dealRoomId: room._id.toString(),
      reason: trimmedReason,
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_MEETING_CANCELLED',
      entityType: 'Meeting',
      entityId: updated._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        meetingVersion: updated.meetingVersion,
        reason: trimmedReason,
      },
    });

    res.json({
      success: true,
      message: 'Meeting cancelled successfully',
      data: sanitizeMeetingForViewer(updated, user.role),
    });
  } catch (error: any) {
    res.status(error instanceof MeetingLifecycleError ? error.statusCode : 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 19. PATCH /api/v1/deal-rooms/:id/meetings/:meetingId/status
 * Broker/Admin-only completion or no_show transition with temporal guards
 */
export const updateDealRoomMeetingStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id, meetingId } = req.params;
    const user = req.user!;
    const { expectedVersion, status, notes, actionItems } = req.body || {};

    const parsedVersion = parseExpectedVersion(expectedVersion);
    if (status !== 'completed' && status !== 'no_show') {
      res.status(400).json({
        success: false,
        message: 'Status must be "completed" or "no_show".',
      });
      return;
    }

    const [room, existing] = await Promise.all([DealRoom.findById(id), Meeting.findById(meetingId)]);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }
    if (!existing) {
      res.status(404).json({ success: false, message: 'Meeting not found' });
      return;
    }

    await authorizeMeetingAction({
      user,
      meeting: existing,
      room,
      action: status === 'completed' ? 'complete' : 'no_show',
    });
    validateMeetingStatusTransition(existing.status, status, existing);

    const now = new Date();
    const $set: Record<string, any> = { status };
    if (status === 'completed') {
      $set.completedAt = now;
      $set.completedBy = user._id;
    } else {
      $set.noShowAt = now;
      $set.noShowBy = user._id;
    }
    if (typeof notes === 'string') $set.notes = notes.trim();
    if (Array.isArray(actionItems)) $set.actionItems = actionItems;

    const updated = await atomicMeetingVersionUpdate({
      meetingId: existing._id.toString(),
      expectedVersion: parsedVersion,
      allowedCurrentStatuses: ['scheduled', 'rescheduled'],
      update: { $set },
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action:
        status === 'completed' ? 'DEAL_ROOM_MEETING_COMPLETED' : 'DEAL_ROOM_MEETING_NO_SHOW',
      entityType: 'Meeting',
      entityId: updated._id.toString(),
      details: {
        dealRoomId: room._id.toString(),
        meetingVersion: updated.meetingVersion,
        status,
      },
    });

    res.json({
      success: true,
      message: `Meeting marked as ${status}`,
      data: sanitizeMeetingForViewer(updated, user.role),
    });
  } catch (error: any) {
    res.status(error instanceof MeetingLifecycleError ? error.statusCode : 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * POST /api/v1/deal-rooms/:id/financial-terms/propose
 */
export const proposeDealRoomFinancialTerms = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const userId = user._id.toString();
    const { dealValue, franchiseFee, calculationBasis, proposalNotes } = req.body;

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    const access = checkDealRoomAccess(user, room);
    if (!access.allowed) {
      res.status(403).json({ success: false, message: 'Access denied to this Deal Room.' });
      return;
    }

    const role = String(user.role || '').toLowerCase();
    if (!['business_owner', 'brand_owner', 'broker', 'admin', 'super_admin'].includes(role)) {
      res.status(403).json({
        success: false,
        code: 'FINANCIAL_TERMS_PROPOSE_FORBIDDEN',
        message: 'Only the Franchisor, assigned Broker, or Administrator may propose financial terms.',
      });
      return;
    }

    if (role === 'broker') {
      const linkedDealId = room.deal || room.dealRef;
      if (linkedDealId) {
        const linkedDeal = await BrokerageDeal.findById(linkedDealId).select('assignedBroker').lean();
        if (linkedDeal?.assignedBroker && linkedDeal.assignedBroker.toString() !== userId) {
          res.status(403).json({
            success: false,
            code: 'BROKER_REASSIGNED',
            message: 'You are no longer the assigned broker for this deal.',
          });
          return;
        }
      }
    }

    if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
      res.status(409).json({
        success: false,
        code: 'DEAL_ALREADY_FINALIZED',
        message: 'Financial terms cannot be modified via proposal after deal finalization. Super Admin remediation is required.',
      });
      return;
    }

    const dealValueNum = Number(dealValue);
    const franchiseFeeNum = Number(franchiseFee ?? 0);
    if (!Number.isFinite(dealValueNum) || dealValueNum < 0 || !Number.isFinite(franchiseFeeNum) || franchiseFeeNum < 0) {
      res.status(400).json({ success: false, message: 'Financial amounts must be valid non-negative numbers.' });
      return;
    }

    const dealValuePaise = Math.round(dealValueNum * 100);
    const franchiseFeePaise = Math.round(franchiseFeeNum * 100);
    const normalizedDealValue = dealValuePaise / 100;
    const normalizedFranchiseFee = franchiseFeePaise / 100;
    const nextVersion = (room.financialTerms?.version || 0) + 1;
    const now = new Date();

    const wasConfirmed =
      room.stage === 'commercially_confirmed' ||
      room.signatureRequest?.status === 'commercially_confirmed';

    const prevTerms = room.financialTerms;
    const materialChange =
      !prevTerms ||
      prevTerms.dealValuePaise !== dealValuePaise ||
      prevTerms.franchiseFeePaise !== franchiseFeePaise ||
      prevTerms.calculationBasis !== calculationBasis;

    const existingHistory = Array.isArray(room.financialTerms?.history) ? room.financialTerms!.history : [];
    existingHistory.push({
      action: 'PROPOSED',
      version: nextVersion,
      dealValue: normalizedDealValue,
      dealValuePaise,
      franchiseFee: normalizedFranchiseFee,
      franchiseFeePaise,
      calculationBasis,
      actor: user._id,
      actorRole: user.role,
      at: now,
      notes: proposalNotes || `Proposed financial terms v${nextVersion}`,
    });

    room.financialTerms = {
      status: 'proposed',
      version: nextVersion,
      dealValue: normalizedDealValue,
      dealValuePaise,
      franchiseFee: normalizedFranchiseFee,
      franchiseFeePaise,
      calculationBasis,
      currency: 'INR',
      proposalNotes: proposalNotes || undefined,
      proposedBy: user._id,
      proposedAt: now,
      reviewedBy: undefined,
      reviewedAt: undefined,
      reviewNotes: undefined,
      rejectionReason: undefined,
      boundAgreementVersion: room.signatureRequest?.agreementVersion || 1,
      history: existingHistory,
    };

    if (wasConfirmed && materialChange) {
      await invalidateAgreementOtpsForRoom(room._id, 'Material financial terms changed after commercial confirmation.');
      invalidateAgreementConfirmations(
        room,
        user._id,
        `Negotiated financial terms v${nextVersion} modified after commercial confirmation.`
      );
    }

    const savedRoom = await room.save();

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'DEAL_ROOM_FINANCIAL_TERMS_PROPOSED',
      entityType: 'DealRoom',
      entityId: room._id.toString(),
      details: {
        version: nextVersion,
        dealValue: normalizedDealValue,
        dealValuePaise,
        franchiseFee: normalizedFranchiseFee,
        franchiseFeePaise,
        calculationBasis,
        invalidatedConfirmations: Boolean(wasConfirmed && materialChange),
      },
    });

    const serialized = await serializeDealRoomForViewer(savedRoom, user);
    res.json({
      success: true,
      message: `Financial terms v${nextVersion} proposed and awaiting administrative approval.`,
      data: serialized,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/v1/deal-rooms/:id/financial-terms/review
 */
export const reviewDealRoomFinancialTerms = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const { status, expectedVersion, rejectionReason, reviewerNotes } = req.body;

    if (user.role !== 'admin' && user.role !== 'super_admin') {
      res.status(403).json({
        success: false,
        code: 'FINANCIAL_TERMS_REVIEW_FORBIDDEN',
        message: 'Only Administrators may approve or reject negotiated financial terms.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    if (room.stage === 'deal_finalized' || room.signatureRequest?.status === 'completed') {
      res.status(409).json({
        success: false,
        code: 'DEAL_ALREADY_FINALIZED',
        message: 'Deal is already finalized.',
      });
      return;
    }

    if (!room.financialTerms || room.financialTerms.status !== 'proposed') {
      res.status(409).json({
        success: false,
        code: 'FINANCIAL_TERMS_NOT_PROPOSED',
        message: 'No proposed financial terms are currently awaiting review.',
      });
      return;
    }

    if (expectedVersion !== undefined && Number(room.financialTerms.version) !== Number(expectedVersion)) {
      res.status(409).json({
        success: false,
        code: 'STALE_FINANCIAL_TERMS_VERSION',
        message: 'Financial terms version has changed; refresh before reviewing.',
      });
      return;
    }

    if (status === 'APPROVED' && room.financialTerms.proposedBy?.toString() === user._id.toString()) {
      res.status(403).json({
        success: false,
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'A different Administrator must approve financial terms that you proposed.',
      });
      return;
    }

    if (status === 'REJECTED' && (!rejectionReason || String(rejectionReason).trim().length < 5)) {
      res.status(400).json({
        success: false,
        message: 'A rejection reason (minimum 5 characters) is required.',
      });
      return;
    }

    const now = new Date();
    const curVer = room.financialTerms.version;
    const history = Array.isArray(room.financialTerms.history) ? room.financialTerms.history : [];

    if (status === 'APPROVED') {
      room.financialTerms.status = 'approved';
      room.financialTerms.reviewedBy = user._id;
      room.financialTerms.reviewedAt = now;
      room.financialTerms.reviewNotes = reviewerNotes || undefined;
      room.financialTerms.rejectionReason = undefined;
      room.financialTerms.boundAgreementVersion = room.signatureRequest?.agreementVersion || 1;
      history.push({
        action: 'APPROVED',
        version: curVer,
        dealValue: room.financialTerms.dealValue,
        dealValuePaise: room.financialTerms.dealValuePaise,
        franchiseFee: room.financialTerms.franchiseFee,
        franchiseFeePaise: room.financialTerms.franchiseFeePaise,
        calculationBasis: room.financialTerms.calculationBasis,
        actor: user._id,
        actorRole: user.role,
        at: now,
        notes: reviewerNotes || 'Financial terms approved',
      });
      room.financialTerms.history = history;

      const linkedDealId = (room.deal || room.dealRef)?.toString();
      if (linkedDealId) {
        const defaults = await getConfiguredCommissionDefaults();
        const deal = await BrokerageDeal.findById(linkedDealId);
        if (deal) {
          deal.dealValue = room.financialTerms.dealValue ?? 0;
          deal.dealValuePaise = room.financialTerms.dealValuePaise ?? 0;
          deal.franchiseFee = room.financialTerms.franchiseFee ?? 0;
          deal.franchiseFeePaise = room.financialTerms.franchiseFeePaise ?? 0;
          const rateDecimal = deal.commissionRate && deal.commissionRate > 0 ? deal.commissionRate : defaults.defaultCommissionRateDecimal;
          const basisPaise =
            room.financialTerms.calculationBasis === 'franchise_fee'
              ? deal.franchiseFeePaise
              : deal.dealValuePaise;
          deal.commissionRate = rateDecimal;
          deal.expectedCommissionPaise = Math.round(basisPaise * rateDecimal);
          deal.expectedCommission = deal.expectedCommissionPaise / 100;
          deal.financialTermsStatus = 'approved';
          deal.financialTermsVersion = curVer;
          await deal.save();
        }
      }
    } else {
      room.financialTerms.status = 'rejected';
      room.financialTerms.reviewedBy = user._id;
      room.financialTerms.reviewedAt = now;
      room.financialTerms.rejectionReason = String(rejectionReason).trim();
      room.financialTerms.reviewNotes = reviewerNotes || undefined;
      history.push({
        action: 'REJECTED',
        version: curVer,
        dealValue: room.financialTerms.dealValue,
        dealValuePaise: room.financialTerms.dealValuePaise,
        franchiseFee: room.financialTerms.franchiseFee,
        franchiseFeePaise: room.financialTerms.franchiseFeePaise,
        calculationBasis: room.financialTerms.calculationBasis,
        actor: user._id,
        actorRole: user.role,
        at: now,
        notes: String(rejectionReason).trim(),
      });
      room.financialTerms.history = history;
    }

    const savedRoom = await room.save();

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: status === 'APPROVED' ? 'DEAL_ROOM_FINANCIAL_TERMS_APPROVED' : 'DEAL_ROOM_FINANCIAL_TERMS_REJECTED',
      entityType: 'DealRoom',
      entityId: room._id.toString(),
      details: {
        version: curVer,
        status,
        dealValue: room.financialTerms.dealValue,
        franchiseFee: room.financialTerms.franchiseFee,
        rejectionReason: status === 'REJECTED' ? room.financialTerms.rejectionReason : undefined,
      },
    });

    const serialized = await serializeDealRoomForViewer(savedRoom, user);
    res.json({
      success: true,
      message: status === 'APPROVED' ? 'Financial terms approved and bound to Deal Room.' : 'Financial terms rejected.',
      data: serialized,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/v1/deal-rooms/:id/financial-terms/remediate
 */
export const remediateHistoricalFinancialTerms = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const {
      dealValue,
      franchiseFee,
      calculationBasis,
      expectedRoomVersion,
      justification,
      acknowledgeExistingFinancialRecords,
    } = req.body;

    if (user.role !== 'super_admin') {
      res.status(403).json({
        success: false,
        code: 'SUPER_ADMIN_ONLY',
        message: 'Only a Super Admin may perform historical financial remediation on finalized deals.',
      });
      return;
    }

    const room = await DealRoom.findById(id);
    if (!room) {
      res.status(404).json({ success: false, message: 'Deal room not found' });
      return;
    }

    if (room.stage !== 'deal_finalized') {
      res.status(409).json({
        success: false,
        code: 'REMEDIATION_FINALIZED_ONLY',
        message: 'Use the standard financial terms proposal and approval workflow for non-finalized Deal Rooms.',
      });
      return;
    }

    if (Number(room.__v ?? 0) !== Number(expectedRoomVersion)) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Deal Room was updated concurrently. Refresh and review current values before remediating.',
      });
      return;
    }

    const linkedDealId = (room.deal || room.dealRef)?.toString();
    const deal = linkedDealId ? await BrokerageDeal.findById(linkedDealId) : null;

    if (linkedDealId) {
      const [existingCommission, existingInvoiceCount, existingPaymentCount] = await Promise.all([
        CommissionAgreement.findOne({
          deal: linkedDealId,
          status: { $in: ['APPROVED', 'ACTIVE', 'COMPLETED'] },
        }).lean(),
        Invoice.countDocuments({ deal: linkedDealId, status: { $ne: 'cancelled' } }),
        PaymentTransaction.countDocuments({
          purpose: 'commission',
          entityId: {
            $in: await CommissionAgreement.find({ deal: linkedDealId }).distinct('_id'),
          },
        }).where('status').in(['captured', 'verified', 'refunded', 'partially_refunded']),
      ]);

      if ((existingCommission || existingInvoiceCount > 0 || existingPaymentCount > 0) && !acknowledgeExistingFinancialRecords) {
        res.status(409).json({
          success: false,
          code: 'EXISTING_FINANCIAL_RECORDS_CONFLICT',
          message:
            'Approved commission agreements, invoices, or verified payments already exist for this deal. Existing financial obligations cannot be silently altered; acknowledge existing records to log a controlled metadata reconciliation only.',
        });
        return;
      }
    }

    const dealValuePaise = Math.round(Number(dealValue) * 100);
    const franchiseFeePaise = Math.round(Number(franchiseFee ?? 0) * 100);
    const normDealValue = dealValuePaise / 100;
    const normFranchiseFee = franchiseFeePaise / 100;
    const now = new Date();
    const nextVersion = (room.financialTerms?.version || 0) + 1;

    const beforeSnapshot = {
      dealRoomFinancialTerms: room.financialTerms
        ? {
            status: room.financialTerms.status,
            dealValue: room.financialTerms.dealValue,
            franchiseFee: room.financialTerms.franchiseFee,
            calculationBasis: room.financialTerms.calculationBasis,
          }
        : null,
      brokerageDeal: deal
        ? {
            dealValue: deal.dealValue,
            franchiseFee: deal.franchiseFee,
            expectedCommission: deal.expectedCommission,
          }
        : null,
    };

    const history = Array.isArray(room.financialTerms?.history) ? room.financialTerms!.history : [];
    history.push({
      action: 'REMEDIATED',
      version: nextVersion,
      dealValue: normDealValue,
      dealValuePaise,
      franchiseFee: normFranchiseFee,
      franchiseFeePaise,
      calculationBasis,
      actor: user._id,
      actorRole: user.role,
      at: now,
      notes: String(justification).trim(),
    });

    const updatedRoom = await DealRoom.findOneAndUpdate(
      { _id: room._id, __v: room.__v, stage: 'deal_finalized' },
      {
        $set: {
          financialTerms: {
            status: 'approved',
            version: nextVersion,
            dealValue: normDealValue,
            dealValuePaise,
            franchiseFee: normFranchiseFee,
            franchiseFeePaise,
            calculationBasis,
            currency: 'INR',
            proposalNotes: String(justification).trim(),
            proposedBy: room.financialTerms?.proposedBy || user._id,
            proposedAt: room.financialTerms?.proposedAt || now,
            reviewedBy: user._id,
            reviewedAt: now,
            reviewNotes: `Historical remediation by Super Admin: ${String(justification).trim()}`,
            boundAgreementVersion: room.signatureRequest?.agreementVersion || 1,
            history,
          },
        },
        $inc: { __v: 1 },
      },
      { new: true }
    )
      .populate('franchiseListing')
      .populate('franchisor', 'fullName email phone role')
      .populate('businessOwner', 'fullName email phone role')
      .populate('investor', 'fullName email phone role')
      .populate('broker', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .populate('deal');

    if (!updatedRoom) {
      res.status(409).json({
        success: false,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Deal Room modified concurrently. Please refresh and retry.',
      });
      return;
    }

    let afterDealExpectedCommission: number | undefined;
    if (deal) {
      const defaults = await getConfiguredCommissionDefaults();
      const rateDecimal = deal.commissionRate && deal.commissionRate > 0 ? deal.commissionRate : defaults.defaultCommissionRateDecimal;
      const basisPaise = calculationBasis === 'franchise_fee' ? franchiseFeePaise : dealValuePaise;
      const nextExpectedPaise = Math.round(basisPaise * rateDecimal);
      afterDealExpectedCommission = nextExpectedPaise / 100;

      deal.financialRemediationHistory = Array.isArray(deal.financialRemediationHistory)
        ? deal.financialRemediationHistory
        : [];
      deal.financialRemediationHistory.push({
        actor: user._id,
        actorRole: user.role,
        at: now,
        justification: String(justification).trim(),
        before: {
          dealValue: deal.dealValue,
          franchiseFee: deal.franchiseFee,
          expectedCommission: deal.expectedCommission,
        },
        after: {
          dealValue: normDealValue,
          franchiseFee: normFranchiseFee,
          expectedCommission: afterDealExpectedCommission,
        },
      });
      deal.dealValue = normDealValue;
      deal.dealValuePaise = dealValuePaise;
      deal.franchiseFee = normFranchiseFee;
      deal.franchiseFeePaise = franchiseFeePaise;
      deal.commissionRate = rateDecimal;
      deal.expectedCommissionPaise = nextExpectedPaise;
      deal.expectedCommission = afterDealExpectedCommission;
      deal.financialTermsStatus = 'approved';
      deal.financialTermsVersion = nextVersion;
      await deal.save();
    }

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'HISTORICAL_FINANCIAL_TERMS_REMEDIATED',
      entityType: 'DealRoom',
      entityId: room._id.toString(),
      ipAddress: req.ip,
      details: {
        version: nextVersion,
        justification: String(justification).trim(),
        before: beforeSnapshot,
        after: {
          dealValue: normDealValue,
          franchiseFee: normFranchiseFee,
          calculationBasis,
          expectedCommission: afterDealExpectedCommission,
        },
      },
    });

    const serialized = await serializeDealRoomForViewer(updatedRoom, user);
    res.json({
      success: true,
      message: 'Historical financial details remediated with full audit trail.',
      data: serialized,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
