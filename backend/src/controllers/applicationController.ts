import { Request, Response } from 'express';
import { FranchiseApplication, ApplicationStatus } from '../models/FranchiseApplication';
import { FranchiseListing } from '../models/FranchiseListing';
import { InvestorProfile } from '../models/InvestorProfile';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { Lead } from '../models/Lead';
import { Meeting } from '../models/Meeting';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import mongoose from 'mongoose';
import { User } from '../models/User';
import { NotificationService } from '../services/notificationService';
import { dispatchMeetingInvitations } from '../services/meetingNotificationService';
import {
  MeetingLifecycleError,
  sanitizeMeetingForViewer,
  validateMeetingScheduleInputs,
} from '../services/meetingLifecycleService';
import {
  ensureLeadForApplication,
  enrichApplicationsWithWorkflow,
  synchronizeBrokerAssignment,
} from '../services/workflowOrchestrationService';
import { sendSuccess, sendError } from '../utils/response';
import {
  getValidInvestorUserIds,
  hasMutualConsentBetweenParties,
  isMutuallyConsentedIntroduction,
  redactContactPII,
} from '../utils/privacyAndAuth';

function sanitizeApplicationForOwner(app: any, isMutuallyConsented: boolean): any {
  const obj = typeof app.toObject === 'function' ? app.toObject() : JSON.parse(JSON.stringify(app));
  delete obj.internalNotes;

  if (isMutuallyConsented) {
    return obj;
  }

  const rawProfileId = (obj.investorProfile?._id || obj.investorProfile || obj._id)?.toString() || 'INVESTOR';
  const rawUserId = (obj.investorUser?._id || obj.investorUser)?.toString() || 'USER';
  const anonId = `INV-${rawProfileId.slice(-6).toUpperCase()}`;

  const sensitiveNames = [
    obj.investorProfile?.fullName,
    obj.investorProfile?.email,
    obj.investorProfile?.phone,
    obj.investorUser?.fullName,
    obj.investorUser?.email,
    obj.investorUser?.phone,
  ];

  obj.businessBackgroundSummary = redactContactPII(obj.businessBackgroundSummary, sensitiveNames);
  if (obj.additionalMessage) {
    obj.additionalMessage = redactContactPII(obj.additionalMessage, sensitiveNames);
  }

  obj.investorUser = {
    _id: rawUserId,
    anonymizedId: anonId,
    role: 'investor',
    isMasked: true,
  };

  if (obj.investorProfile && typeof obj.investorProfile === 'object') {
    delete obj.investorProfile.fullName;
    delete obj.investorProfile.email;
    delete obj.investorProfile.phone;
    delete obj.investorProfile.companyName;
    obj.investorProfile.anonymizedId = anonId;
    obj.investorProfile.isMasked = true;
  }

  return obj;
}

export async function submitApplication(req: Request, res: Response): Promise<any> {
  if (!req.user || req.user.role !== 'investor') {
    return sendError(res, 'Forbidden: Only authorized investor accounts may submit franchise applications.', 403);
  }

  const userId = req.user._id;
  const { franchiseId, ...data } = req.body;

  const franchise = await FranchiseListing.findById(franchiseId);
  if (!franchise || (franchise.status !== 'published' && franchise.status !== 'PUBLISHED')) {
    return sendError(res, 'This franchise opportunity is not currently available for investor enquiries', 400);
  }

  // Ensure investor profile exists or create one
  let investorProfile = await InvestorProfile.findOne({ user: userId });
  if (!investorProfile) {
    investorProfile = await InvestorProfile.create({
      user: userId,
      fullName: req.user!.fullName,
      phone: req.user!.phone || data.contactPhone || '+91 98765 00000',
      city: data.proposedLocationCity || 'Mumbai',
      country: 'India',
      investorType: 'individual',
      investmentBudgetMin: Number(data.investmentBudget) || 2500000,
      investmentBudgetMinPaise: Math.round(Number(data.investmentBudget || 2500000) * 100),
      investmentBudgetMax: Number(data.investmentBudget) * 1.5,
      investmentBudgetMaxPaise: Math.round(Number(data.investmentBudget || 2500000) * 150),
      liquidCapital: Number(data.availableLiquidCapital) || 2000000,
      liquidCapitalPaise: Math.round(Number(data.availableLiquidCapital || 2000000) * 100),
      proposedOutlets: Number(data.unitsInterested) || 1,
    });
  }

  // Check for duplicate active enquiry
  const existingActive = await FranchiseApplication.findOne({
    franchise: franchiseId,
    investorUser: userId,
    status: { $nin: ['rejected', 'REJECTED', 'CLOSED', 'withdrawn', 'deal_closed'] },
  });

  if (existingActive) {
    return sendError(res, 'You already have an active enquiry/application submitted for this franchise', 409);
  }

  // Generate Reference Number: ENQ-YYYYMMDD-XXXX
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  const referenceNumber = `ENQ-${today}-${rand}`;

  let application: any;
  try {
    application = await FranchiseApplication.create({
      referenceNumber,
      franchise: franchiseId,
      brandName: franchise.brandName,
      opportunityTitle: franchise.opportunityTitle || franchise.tagline,
      investorUser: userId,
      investorProfile: investorProfile._id,
      businessOwnerUser: franchise.ownerUser,
      proposedLocationCity: data.proposedLocationCity,
      proposedLocationState: data.proposedLocationState || '',
      unitsInterested: Number(data.unitsInterested) || 1,
      investmentBudget: Number(data.investmentBudget),
      investmentBudgetPaise: Math.round(Number(data.investmentBudget) * 100),
      availableLiquidCapital: Number(data.availableLiquidCapital),
      availableLiquidCapitalPaise: Math.round(Number(data.availableLiquidCapital) * 100),
      timeline: data.timeline,
      businessBackgroundSummary: data.businessBackgroundSummary || 'Vetted Investor Profile',
      additionalMessage: data.additionalMessage || '',
      privacyConsentGiven: Boolean(data.privacyConsentGiven),
      privacyConsentAt: data.privacyConsentGiven ? new Date() : undefined,
      privacyConsentActor: userId,
      activeApplicationKey: `${franchiseId}_${userId}`,
      status: 'NEW',
      statusHistory: [
        {
          status: 'NEW',
          changedBy: userId,
          note: 'Enquiry submitted by investor',
          timestamp: new Date(),
        },
      ],
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      return sendError(res, 'You already have an active enquiry/application submitted for this franchise', 409);
    }
    throw err;
  }

  // Automatically create or link exactly ONE corresponding CRM Lead
  await ensureLeadForApplication(application);

  franchise.enquiriesCount = (franchise.enquiriesCount || 0) + 1;
  franchise.inquiriesCount = (franchise.inquiriesCount || 0) + 1;
  await franchise.save();

  const anonCandidateId = `INV-${investorProfile._id.toString().slice(-6).toUpperCase()}`;

  // Create deduplicated in-app notification for brand owner WITHOUT revealing unconsented investor identity
  await NotificationService.createDeduplicatedNotification({
    dedupKey: `app_received_owner_${application._id}`,
    recipient: franchise.ownerUser,
    type: 'application_received',
    title: `New Investor Enquiry: ${franchise.brandName} (${referenceNumber})`,
    message: `Anonymized candidate ${anonCandidateId} submitted an enquiry for ${data.unitsInterested} unit(s) in ${data.proposedLocationCity}.`,
    actionUrl: `/dashboard/business?tab=enquiries`,
  });

  // Notify brokerage operations team / admins (also avoids leaking unconsented full names in alert text)
  const admins = await User.find({ role: { $in: ['admin', 'super_admin'] } }).limit(5);
  for (const admin of admins) {
    await NotificationService.createDeduplicatedNotification({
      dedupKey: `app_received_admin_${admin._id}_${application._id}`,
      recipient: admin._id,
      type: 'application',
      title: `New Franchise Enquiry: ${referenceNumber}`,
      message: `Candidate ${anonCandidateId} enquired about ${franchise.brandName} (${data.proposedLocationCity}).`,
      actionUrl: `/dashboard/admin?tab=applications`,
    });
  }

  await AuditLog.create({
    actor: userId,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'ENQUIRY_SUBMITTED',
    entityType: 'FranchiseApplication',
    entityId: application._id.toString(),
    details: {
      referenceNumber,
      brandName: franchise.brandName,
      relatedLeadId: application.relatedLead?.toString(),
    },
  });

  return sendSuccess(res, application, 'Enquiry submitted successfully', 201);
}

export async function getMyApplications(req: Request, res: Response): Promise<any> {
  // Investors must NEVER be able to read internal brokerage notes!
  const applications = await FranchiseApplication.find({ investorUser: req.user!._id })
    .select('-internalNotes')
    .populate('franchise', 'brandName logoUrl industry totalInvestmentMin totalInvestmentMax expansionLocations slug')
    .populate('assignedBroker', 'fullName email phone')
    .sort({ createdAt: -1 });

  const enriched = await enrichApplicationsWithWorkflow(applications, 'investor');
  return sendSuccess(res, enriched);
}

export async function getBrokerApplications(req: Request, res: Response): Promise<any> {
  const { status, search, assigned } = req.query;
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 50));
  const skip = (page - 1) * limit;

  const validInvestorIds = await getValidInvestorUserIds();
  const filter: any = {
    investorUser: { $in: validInvestorIds },
  };

  // Least privilege: brokers only see enquiries assigned to them; admins see all valid investor enquiries
  if (req.user!.role === 'broker') {
    filter.assignedBroker = req.user!._id;
  } else if (assigned === 'unassigned') {
    filter.$or = [{ assignedBroker: { $exists: false } }, { assignedBroker: null }];
  } else if (assigned === 'assigned') {
    filter.assignedBroker = { $exists: true, $ne: null };
  }

  if (status && status !== 'ALL' && status !== 'all') {
    filter.status = status;
  }

  if (search) {
    const searchOr = [
      { referenceNumber: { $regex: search, $options: 'i' } },
      { brandName: { $regex: search, $options: 'i' } },
      { proposedLocationCity: { $regex: search, $options: 'i' } },
    ];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
      delete filter.$or;
    } else {
      filter.$or = searchOr;
    }
  }

  const [applications, total] = await Promise.all([
    FranchiseApplication.find(filter)
      .populate('franchise', 'brandName logoUrl category industry totalInvestmentMin totalInvestmentMax')
      .populate('investorProfile')
      .populate('investorUser', 'fullName email phone role')
      .populate('assignedBroker', 'fullName email phone role')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    FranchiseApplication.countDocuments(filter),
  ]);

  const enriched = await enrichApplicationsWithWorkflow(applications, req.user!.role);
  return sendSuccess(res, enriched, 'Applications retrieved successfully', 200, {
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}

export async function getBusinessApplications(req: Request, res: Response): Promise<any> {
  const validInvestorIds = await getValidInvestorUserIds();
  const applications = await FranchiseApplication.find({
    businessOwnerUser: req.user!._id,
    investorUser: { $in: validInvestorIds },
  })
    .select('-internalNotes')
    .populate('franchise', 'brandName logoUrl slug')
    .populate('investorUser', 'fullName email phone role')
    .populate('assignedBroker', 'fullName email phone role')
    .populate({
      path: 'investorProfile',
      select: 'fullName email phone companyName city investmentBudgetMin investmentBudgetMax interestType proposedOutlets businessExperienceYears liquidCapital',
    })
    .sort({ createdAt: -1 });

  const enriched = await enrichApplicationsWithWorkflow(applications, 'business_owner');
  const sanitized = await Promise.all(
    enriched.map(async (app) => {
      const investorUserId = (app.investorUser?._id || app.investorUser)?.toString();
      const franchiseId = (app.franchise?._id || app.franchise)?.toString();
      const isMutual =
        Boolean(app.isMutuallyConsented) ||
        (investorUserId
          ? await hasMutualConsentBetweenParties({
              franchiseId,
              investorUserId,
              businessOwnerUserId: req.user!._id,
            })
          : false);
      return sanitizeApplicationForOwner(app, isMutual);
    })
  );

  return sendSuccess(res, sanitized);
}

export async function getApplicationById(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Enquiry/Application not found', 404);
  }

  const application = await FranchiseApplication.findById(id)
    .populate('franchise')
    .populate('investorProfile')
    .populate('investorUser', 'fullName email phone role')
    .populate('assignedBroker', 'fullName email phone');

  if (!application) {
    return sendError(res, 'Enquiry/Application not found', 404);
  }

  // Access check
  const userId = req.user!._id.toString();
  const investorId = (application.investorUser?._id || application.investorUser)?.toString();
  const ownerId = (application.businessOwnerUser?._id || application.businessOwnerUser)?.toString();
  const assignedBrokerId = (application.assignedBroker?._id || application.assignedBroker)?.toString();
  const isInvestor = investorId === userId;
  const isOwner = ownerId === userId;
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
  const isAssignedBroker = req.user!.role === 'broker' && assignedBrokerId === userId;

  if (!isInvestor && !isOwner && !isAdmin && !isAssignedBroker) {
    return sendError(res, 'Unauthorized to view this enquiry', 403);
  }

  const [enrichedApp] = await enrichApplicationsWithWorkflow([application], req.user!.role);

  if (isOwner && !isAdmin && !isAssignedBroker && investorId) {
    const isMutual =
      Boolean(enrichedApp?.isMutuallyConsented) ||
      (await hasMutualConsentBetweenParties({
        franchiseId: (application.franchise?._id || application.franchise)?.toString(),
        investorUserId: investorId,
        businessOwnerUserId: ownerId,
      }));
    return sendSuccess(res, sanitizeApplicationForOwner(enrichedApp, isMutual));
  }

  // Strict Security Check: Strip internalNotes if user is an investor or unauthorized
  if (!isAdmin && !isAssignedBroker) {
    delete enrichedApp.internalNotes;
  }

  return sendSuccess(res, enrichedApp);
}

export async function updateApplicationStatus(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Enquiry not found', 404);
  }

  const { status, note, rejectionReason, brokerNotes, internalNotes, assignedBrokerId } = req.body;

  const application = await FranchiseApplication.findById(id).populate('franchise', 'brandName');
  if (!application) {
    return sendError(res, 'Enquiry not found', 404);
  }

  const userId = req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
  const isAssignedBroker =
    req.user!.role === 'broker' && application.assignedBroker?.toString() === userId;
  const isBrokerOrAdmin = isAdmin || isAssignedBroker;
  const ownerId = (application.businessOwnerUser?._id || application.businessOwnerUser)?.toString();
  const isOwner = ownerId === userId;

  if (!isBrokerOrAdmin && !isOwner) {
    return sendError(res, 'Unauthorized to update enquiry status', 403);
  }

  if (status === 'rejected' && !(rejectionReason || note)?.trim()) {
    return sendError(res, 'A mandatory rejection reason is required when rejecting an application.', 400);
  }

  // Validate active broker assignment only by Admin / Super Admin
  if (assignedBrokerId) {
    if (!isAdmin) {
      return sendError(res, 'Only Admins or Super Admins may assign or reassign brokers.', 403);
    }
    try {
      await synchronizeBrokerAssignment({
        brokerId: assignedBrokerId,
        actor: {
          _id: req.user!._id,
          role: req.user!.role,
          email: req.user!.email,
          fullName: req.user!.fullName,
        },
        applicationId: application._id,
        note,
      });
    } catch (err: any) {
      return sendError(res, err.message || 'Invalid broker assignment.', err.statusCode || 400);
    }
  }

  const reloaded = (await FranchiseApplication.findById(id).populate('franchise', 'brandName')) || application;

  if (status) {
    reloaded.status = status as ApplicationStatus;
    if (status === 'rejected') {
      reloaded.rejectionReason = (rejectionReason || note || '').trim();
      reloaded.rejectedAt = new Date();
      reloaded.rejectedBy = req.user!._id;
      reloaded.activeApplicationKey = undefined;
    } else if (status === 'withdrawn' || status === 'CLOSED' || status === 'deal_closed') {
      reloaded.activeApplicationKey = undefined;
    } else if (status === 'shortlisted') {
      reloaded.shortlistedAt = new Date();
      reloaded.shortlistedBy = req.user!._id;
    }
  }

  if (brokerNotes && isBrokerOrAdmin) {
    reloaded.brokerNotes = brokerNotes;
  }

  if (internalNotes !== undefined && isBrokerOrAdmin) {
    reloaded.internalNotes = internalNotes;
  }

  reloaded.statusHistory.push({
    status: reloaded.status,
    changedBy: req.user!._id,
    note: note || rejectionReason || (internalNotes ? `Internal note added: ${internalNotes}` : `Status updated to ${reloaded.status}`),
    timestamp: new Date(),
  });

  await reloaded.save();
  await ensureLeadForApplication(reloaded);

  // Deduplicated investor notification
  await NotificationService.createDeduplicatedNotification({
    dedupKey: `app_status_${reloaded._id}_${reloaded.status}_${reloaded.statusHistory.length}`,
    recipient: reloaded.investorUser,
    type: reloaded.status === 'rejected' ? 'application_rejected' : 'application_status',
    title: `Application Update: ${(reloaded.franchise as any)?.brandName || reloaded.brandName || 'Franchise'} (${reloaded.referenceNumber})`,
    message: `Your application status is now "${reloaded.status.replace(/_/g, ' ')}". ${rejectionReason || note ? `Note: ${rejectionReason || note}` : ''}`,
    actionUrl: `/dashboard/investor`,
  });

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'ENQUIRY_STATUS_UPDATED',
    entityType: 'FranchiseApplication',
    entityId: reloaded._id.toString(),
    details: { newStatus: reloaded.status, note: rejectionReason || note },
  });

  const appObj = reloaded.toObject();
  if (!isBrokerOrAdmin) {
    delete appObj.internalNotes;
  }

  return sendSuccess(res, appObj, 'Enquiry updated successfully');
}

export async function assignEnquiryBroker(req: Request, res: Response): Promise<any> {
  if (req.user!.role !== 'admin' && req.user!.role !== 'super_admin') {
    return sendError(res, 'Forbidden: Only Admin or Super Admin may assign or reassign brokers.', 403);
  }

  const { id } = req.params;
  const { brokerId, note, internalNotes } = req.body;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Enquiry not found', 404);
  }

  const application = await FranchiseApplication.findById(id);
  if (!application) {
    return sendError(res, 'Enquiry not found', 404);
  }

  try {
    const syncResult = await synchronizeBrokerAssignment({
      brokerId,
      actor: {
        _id: req.user!._id,
        role: req.user!.role,
        email: req.user!.email,
        fullName: req.user!.fullName,
      },
      applicationId: application._id,
      note: note || internalNotes,
    });

    if (internalNotes && syncResult.application) {
      syncResult.application.internalNotes = internalNotes;
      await syncResult.application.save();
    }

    const updated = await FranchiseApplication.findById(id)
      .populate('franchise', 'brandName logoUrl category industry')
      .populate('assignedBroker', 'fullName email phone role');

    const [enriched] = updated ? await enrichApplicationsWithWorkflow([updated], req.user!.role) : [null];
    return sendSuccess(res, enriched || syncResult.application, 'Broker assigned and workflow synchronized successfully');
  } catch (err: any) {
    if (err.code) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code,
        message: err.message || 'Failed to assign broker.',
      });
    }
    return sendError(res, err.message || 'Failed to assign broker.', err.statusCode || 400);
  }
}

/**
 * POST /api/v1/applications/:id/shortlist
 * Shortlists an investor application (authorized brand owner, admin, or assigned broker).
 */
export async function shortlistApplication(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { note } = req.body || {};
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Application not found', 404);
  }

  const existing = await FranchiseApplication.findById(id).populate('franchise', 'brandName');
  if (!existing) {
    return sendError(res, 'Application not found', 404);
  }

  const userId = req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
  const isOwner = existing.businessOwnerUser.toString() === userId;
  const isAssignedBroker = req.user!.role === 'broker' && existing.assignedBroker?.toString() === userId;
  if (!isOwner && !isAdmin && !isAssignedBroker) {
    return sendError(res, 'Unauthorized to shortlist this application', 403);
  }

  if (existing.status === 'rejected' || existing.status === 'withdrawn' || existing.status === 'CLOSED') {
    return sendError(res, `Cannot shortlist an application with status "${existing.status}"`, 400);
  }

  if (existing.status === 'shortlisted') {
    const [enriched] = await enrichApplicationsWithWorkflow([existing], req.user!.role);
    return sendSuccess(res, isOwner ? sanitizeApplicationForOwner(enriched, enriched.isMutuallyConsented) : enriched, 'Application is already shortlisted');
  }

  const updated = await FranchiseApplication.findOneAndUpdate(
    { _id: existing._id, status: { $nin: ['shortlisted', 'rejected', 'withdrawn', 'CLOSED'] } },
    {
      $set: {
        status: 'shortlisted',
        shortlistedAt: new Date(),
        shortlistedBy: req.user!._id,
      },
      $push: {
        statusHistory: {
          status: 'shortlisted',
          changedBy: req.user!._id,
          note: note?.trim() || 'Candidate shortlisted by brand review team',
          timestamp: new Date(),
        },
      },
    },
    { new: true }
  ).populate('franchise', 'brandName logoUrl slug').populate('investorUser', 'fullName email phone role').populate('assignedBroker', 'fullName email phone role').populate('investorProfile');

  if (!updated) {
    return sendError(res, 'Application state changed concurrently; please refresh and retry', 409);
  }

  await ensureLeadForApplication(updated);

  await NotificationService.createDeduplicatedNotification({
    dedupKey: `app_shortlisted_${updated._id}`,
    recipient: updated.investorUser,
    type: 'application_shortlisted',
    title: `Application Shortlisted: ${updated.brandName || 'Franchise'} (${updated.referenceNumber})`,
    message: `Your franchise application for ${updated.brandName || 'this brand'} (${updated.proposedLocationCity}) has been shortlisted for next steps.`,
    actionUrl: '/dashboard/investor',
  });

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'APPLICATION_SHORTLISTED',
    entityType: 'FranchiseApplication',
    entityId: updated._id.toString(),
    details: { referenceNumber: updated.referenceNumber, note },
  });

  const [enriched] = await enrichApplicationsWithWorkflow([updated], req.user!.role);
  return sendSuccess(
    res,
    isOwner ? sanitizeApplicationForOwner(enriched, enriched.isMutuallyConsented) : enriched,
    'Application shortlisted successfully'
  );
}

/**
 * POST /api/v1/applications/:id/reject
 * Rejects an application with a mandatory reason.
 */
export async function rejectApplication(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const reason = String(req.body?.reason || '').trim();
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Application not found', 404);
  }
  if (reason.length < 5) {
    return sendError(res, 'A rejection reason of at least 5 characters is mandatory.', 400);
  }

  const existing = await FranchiseApplication.findById(id);
  if (!existing) {
    return sendError(res, 'Application not found', 404);
  }

  const userId = req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
  const isOwner = existing.businessOwnerUser.toString() === userId;
  const isAssignedBroker = req.user!.role === 'broker' && existing.assignedBroker?.toString() === userId;
  if (!isOwner && !isAdmin && !isAssignedBroker) {
    return sendError(res, 'Unauthorized to reject this application', 403);
  }

  if (existing.status === 'rejected' || existing.status === 'deal_closed') {
    return sendError(res, `Application cannot be rejected from status "${existing.status}"`, 400);
  }

  const updated = await FranchiseApplication.findOneAndUpdate(
    { _id: existing._id, status: { $nin: ['rejected', 'deal_closed'] } },
    {
      $set: {
        status: 'rejected',
        rejectionReason: reason,
        rejectedAt: new Date(),
        rejectedBy: req.user!._id,
      },
      $unset: {
        activeApplicationKey: 1,
      },
      $push: {
        statusHistory: {
          status: 'rejected',
          changedBy: req.user!._id,
          note: `Rejected: ${reason}`,
          timestamp: new Date(),
        },
      },
    },
    { new: true }
  ).populate('franchise', 'brandName logoUrl slug').populate('investorUser', 'fullName email phone role').populate('assignedBroker', 'fullName email phone role').populate('investorProfile');

  if (!updated) {
    return sendError(res, 'Application was already rejected or closed concurrently.', 409);
  }

  const lead = await ensureLeadForApplication(updated);
  if (lead && lead.status !== 'converted') {
    lead.status = 'not_qualified';
    lead.qualificationStatus = 'NOT_QUALIFIED';
    lead.activities.push({
      type: 'status_change',
      summary: `Application ${updated.referenceNumber} rejected: ${reason}`,
      performedBy: req.user!._id,
      timestamp: new Date(),
    });
    await lead.save();
  }

  // If a pending unconsented introduction was linked, mark it REJECTED cleanly
  if (updated.introductionRequest) {
    const linkedIntro = await IntroductionRequest.findById(updated.introductionRequest);
    if (linkedIntro && !isMutuallyConsentedIntroduction(linkedIntro) && linkedIntro.status !== 'REJECTED') {
      linkedIntro.status = 'REJECTED';
      linkedIntro.history.push({
        status: 'REJECTED',
        changedBy: req.user!._id,
        changedByRole: req.user!.role,
        note: `Application rejected: ${reason}`,
        timestamp: new Date(),
      });
      await linkedIntro.save();
    }
  }

  await NotificationService.createDeduplicatedNotification({
    dedupKey: `app_rejected_${updated._id}`,
    recipient: updated.investorUser,
    type: 'application_rejected',
    title: `Application Declined: ${updated.brandName || 'Franchise'} (${updated.referenceNumber})`,
    message: `Your application for ${updated.brandName || 'this franchise'} was declined. Reason: ${reason}`,
    actionUrl: '/dashboard/investor',
  });

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'APPLICATION_REJECTED',
    entityType: 'FranchiseApplication',
    entityId: updated._id.toString(),
    details: { referenceNumber: updated.referenceNumber, reason },
  });

  const [enriched] = await enrichApplicationsWithWorkflow([updated], req.user!.role);
  return sendSuccess(
    res,
    isOwner ? sanitizeApplicationForOwner(enriched, enriched.isMutuallyConsented) : enriched,
    'Application rejected successfully'
  );
}

/**
 * POST /api/v1/applications/:id/accept-and-introduce
 * Authorized Franchisor ONLY accepts an investor application and initiates an explicit IntroductionRequest.
 * Does NOT bypass investor consent; masks identities until investor explicitly accepts.
 */
export async function acceptApplicationAndRequestIntro(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { notes } = req.body || {};
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Application not found', 404);
  }

  const application = await FranchiseApplication.findById(id)
    .populate('franchise')
    .populate('investorUser', 'fullName email phone role')
    .populate('investorProfile');
  if (!application) {
    return sendError(res, 'Application not found', 404);
  }

  const userId = req.user!._id.toString();
  const ownerId = (application.businessOwnerUser?._id || application.businessOwnerUser)?.toString();
  if (
    (req.user!.role !== 'business_owner' && req.user!.role !== 'brand_owner') ||
    ownerId !== userId
  ) {
    return sendError(
      res,
      'Forbidden: Only the verified brand owner of this listing may accept the application and provide franchisor introduction consent.',
      403
    );
  }

  if (application.status === 'rejected' || application.status === 'withdrawn' || application.status === 'CLOSED') {
    return sendError(res, `Cannot initiate introduction for an application with status "${application.status}".`, 400);
  }

  const franchiseObj: any = application.franchise;
  if (!franchiseObj?._id) {
    return sendError(res, 'Associated franchise listing not found.', 404);
  }

  const investorUserObj: any = application.investorUser;
  if (!investorUserObj?._id || investorUserObj.role !== 'investor') {
    return sendError(res, 'Historical non-investor applications cannot be converted into introductions.', 400);
  }

  const lead = await ensureLeadForApplication(application);
  const now = new Date();

  // Reuse linked or active introduction atomically (never duplicate!)
  let intro = application.introductionRequest
    ? await IntroductionRequest.findById(application.introductionRequest)
    : await IntroductionRequest.findOne({
        $or: [
          { relatedApplication: application._id },
          {
            franchise: franchiseObj._id,
            investorUser: investorUserObj._id,
            status: { $nin: ['REJECTED', 'CANCELLED'] },
          },
        ],
      });

  let createdNewIntro = false;
  if (!intro) {
    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '').slice(0, 6);
    const rand = Math.floor(10000 + Math.random() * 90000);
    const referenceNumber = `INTRO-${dateStr}-${rand}`;

    try {
      intro = await IntroductionRequest.create({
        referenceNumber,
        franchise: franchiseObj._id,
        brandName: franchiseObj.brandName || application.brandName || 'Brand',
        business: franchiseObj.business,
        businessOwnerUser: application.businessOwnerUser,
        investorUser: investorUserObj._id,
        investorProfile: application.investorProfile?._id || application.investorProfile,
        initiatedBy: 'franchisor',
        status: 'ACCEPTED_BY_FRANCHISOR',
        franchisorConsent: {
          consented: true,
          consentedBy: req.user!._id,
          consentedAt: now,
          consentVersion: 1,
          notes: notes?.trim() || 'Franchisor accepted application and requested mutual introduction.',
          ipAddress: req.ip || '',
        },
        investorConsent: {
          // Investor application submission is NEVER treated as introduction consent
          consented: false,
        },
        targetCity: application.proposedLocationCity,
        targetState: application.proposedLocationState,
        investmentBudget: application.investmentBudget,
        availableLiquidCapital: application.availableLiquidCapital,
        unitsInterested: application.unitsInterested || 1,
        initialMessage:
          notes?.trim() ||
          `We reviewed your application (${application.referenceNumber}) and invite you to accept this formal introduction.`,
        assignedBroker: application.assignedBroker || lead?.assignedBroker || undefined,
        relatedApplication: application._id,
        relatedLead: lead?._id,
        history: [
          {
            status: 'ACCEPTED_BY_FRANCHISOR',
            changedBy: req.user!._id,
            changedByRole: req.user!.role,
            note: `Introduction requested from application ${application.referenceNumber}`,
            timestamp: now,
          },
        ],
      });
      createdNewIntro = true;
    } catch (err: any) {
      if (err?.code === 11000) {
        intro = await IntroductionRequest.findOne({
          $or: [
            { relatedApplication: application._id },
            {
              franchise: franchiseObj._id,
              investorUser: investorUserObj._id,
              status: { $nin: ['REJECTED', 'CANCELLED'] },
            },
          ],
        });
      } else {
        throw err;
      }
    }
  } else if (!intro.franchisorConsent?.consented) {
    intro.franchisorConsent = {
      consented: true,
      consentedBy: req.user!._id,
      consentedAt: now,
      consentVersion: 1,
      notes: notes?.trim() || 'Franchisor confirmed consent from application review.',
      ipAddress: req.ip || '',
    };
    if (!intro.relatedApplication) intro.relatedApplication = application._id as any;
    if (!intro.relatedLead && lead?._id) intro.relatedLead = lead._id as any;
    if (intro.investorConsent?.consented) {
      intro.status = 'MUTUALLY_ACCEPTED';
      intro.mutuallyAcceptedAt = now;
    } else {
      intro.status = 'ACCEPTED_BY_FRANCHISOR';
    }
    intro.history.push({
      status: intro.status,
      changedBy: req.user!._id,
      changedByRole: req.user!.role,
      note: `Franchisor accepted application ${application.referenceNumber} and consented to introduction.`,
      timestamp: now,
    });
    await intro.save();
  }

  // Link application & lead cleanly
  application.introductionRequest = intro!._id as any;
  application.status = 'introduced_to_owner';
  application.acceptedAt = application.acceptedAt || now;
  application.acceptedBy = application.acceptedBy || (req.user!._id as any);
  application.statusHistory.push({
    status: 'introduced_to_owner',
    changedBy: req.user!._id,
    note: `Franchisor accepted application & requested introduction (${intro!.referenceNumber})`,
    timestamp: now,
  });
  await application.save();

  if (lead) {
    lead.relatedIntroduction = intro!._id as any;
    if (lead.status === 'new') lead.status = 'contacted';
    lead.activities.push({
      type: 'status_change',
      summary: `Introduction ${intro!.referenceNumber} initiated by brand owner for application ${application.referenceNumber}`,
      performedBy: req.user!._id,
      timestamp: now,
    });
    await lead.save();
  }

  // Privacy-safe notification to investor prompting explicit consent
  await NotificationService.createDeduplicatedNotification({
    dedupKey: `intro_requested_from_app_${application._id}`,
    recipient: investorUserObj._id,
    type: 'introduction_request',
    title: `Introduction Invitation: ${franchiseObj.brandName} (${intro!.referenceNumber})`,
    message: `${franchiseObj.brandName} reviewed your application (${application.referenceNumber}) and invited you to accept an official introduction.`,
    actionUrl: '/dashboard/investor',
    metadata: {
      applicationId: application._id.toString(),
      introductionId: intro!._id.toString(),
    },
  });

  // Notify brokerage operations / admins if unassigned so broker assignment happens cleanly
  if (!intro!.assignedBroker) {
    const admins = await User.find({ role: { $in: ['admin', 'super_admin'] } }).limit(5);
    for (const admin of admins) {
      await NotificationService.createDeduplicatedNotification({
        dedupKey: `intro_needs_broker_${admin._id}_${intro!._id}`,
        recipient: admin._id,
        type: 'application',
        title: `Broker Assignment Needed: ${intro!.referenceNumber}`,
        message: `${franchiseObj.brandName} accepted application ${application.referenceNumber}; assign an active broker to coordinate introduction.`,
        actionUrl: '/dashboard/admin?tab=applications',
      });
    }
  }

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'APPLICATION_ACCEPTED_INTRO_REQUESTED',
    entityType: 'FranchiseApplication',
    entityId: application._id.toString(),
    details: {
      introductionId: intro!._id.toString(),
      introReference: intro!.referenceNumber,
      createdNewIntro,
    },
  });

  const [enriched] = await enrichApplicationsWithWorkflow([application], req.user!.role);
  return sendSuccess(
    res,
    {
      application: sanitizeApplicationForOwner(enriched, enriched.isMutuallyConsented),
      introduction: intro,
      lead: lead ? { _id: lead._id, qualificationStatus: lead.qualificationStatus } : null,
    },
    'Application accepted and introduction request dispatched to investor.',
    createdNewIntro ? 201 : 200
  );
}

/**
 * POST /api/v1/applications/:id/schedule-meeting
 * Schedules a brokerage-coordinated discovery/review meeting linked to the application.
 */
export async function scheduleApplicationMeeting(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Application not found', 404);
  }

  const application = await FranchiseApplication.findById(id)
    .populate('franchise', 'brandName')
    .populate('investorProfile');
  if (!application) {
    return sendError(res, 'Application not found', 404);
  }

  const userId = req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
  const isOwner = application.businessOwnerUser.toString() === userId;
  const isAssignedBroker = req.user!.role === 'broker' && application.assignedBroker?.toString() === userId;
  if (!isOwner && !isAdmin && !isAssignedBroker) {
    return sendError(res, 'Unauthorized to schedule meetings for this application', 403);
  }

  if (application.status === 'rejected' || application.status === 'withdrawn') {
    return sendError(res, `Cannot schedule meeting on ${application.status} application`, 400);
  }

  const { title, meetingType, scheduledStartTime, scheduledEndTime, meetingUrl, locationDetails, agenda } = req.body;

  let validated;
  try {
    validated = validateMeetingScheduleInputs({
      title,
      agenda,
      scheduledStartTime,
      scheduledEndTime,
      meetingUrl,
      requireFutureStart: true,
      requireTitleAndAgenda: true,
    });
  } catch (err: any) {
    if (err instanceof MeetingLifecycleError) {
      return sendError(res, err.message, err.statusCode);
    }
    throw err;
  }

  const participants = Array.from(
    new Set([
      req.user!._id.toString(),
      application.investorUser.toString(),
      application.businessOwnerUser.toString(),
      ...(application.assignedBroker ? [application.assignedBroker.toString()] : []),
    ])
  ).map((pid) => new mongoose.Types.ObjectId(pid));

  const meeting = await Meeting.create({
    title: String(title).trim(),
    meetingType: meetingType || 'franchise_intro',
    scheduledStartTime: validated.start!,
    scheduledEndTime: validated.end!,
    meetingUrl: validated.sanitizedUrl ?? '',
    locationDetails: typeof locationDetails === 'string' ? locationDetails.trim() : undefined,
    agenda: String(agenda).trim(),
    organizer: req.user!._id,
    participants,
    relatedFranchise: (application.franchise as any)?._id || application.franchise,
    relatedLead: application.relatedLead || undefined,
    relatedDeal: application.brokerageDeal || undefined,
    status: 'scheduled',
    meetingVersion: 1,
  });

  application.statusHistory.push({
    status: application.status,
    changedBy: req.user!._id,
    note: `Meeting scheduled: ${title} (${new Date(scheduledStartTime).toLocaleDateString()})`,
    timestamp: new Date(),
  });
  await application.save();

  await meeting.populate('participants', 'fullName email role');
  await dispatchMeetingInvitations({
    meeting,
    organizerId: userId,
    organizerName: req.user!.fullName || 'FranchiseBridge Advisory',
    brandOrRoomName: application.brandName || (application.franchise as any)?.brandName || 'Franchise Consultation',
    dedupPrefix: 'app_meeting',
    notificationType: 'meeting_invite',
    actionUrlResolver: (p) =>
      p._id.toString() === application.investorUser.toString()
        ? '/dashboard/investor'
        : '/dashboard/business',
  });

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'APPLICATION_MEETING_SCHEDULED',
    entityType: 'Meeting',
    entityId: meeting._id.toString(),
    details: { applicationId: application._id.toString(), title, meetingVersion: 1 },
  });

  return sendSuccess(
    res,
    sanitizeMeetingForViewer(meeting, req.user!.role),
    'Meeting scheduled successfully',
    201
  );
}
