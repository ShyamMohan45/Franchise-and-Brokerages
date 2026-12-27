import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { BrokerageDeal, DealStage } from '../models/BrokerageDeal';
import { Lead, QualificationStatus } from '../models/Lead';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { FranchiseListing } from '../models/FranchiseListing';
import { InvestorProfile } from '../models/InvestorProfile';
import { Task } from '../models/Task';
import { Meeting } from '../models/Meeting';
import { User } from '../models/User';
import { AuditLog } from '../models/AuditLog';
import { getConfiguredCommissionDefaults } from '../services/commissionService';
import { Notification } from '../models/Notification';
import { DealRoom } from '../models/DealRoom';
import { dispatchMeetingInvitations } from '../services/meetingNotificationService';
import {
  MeetingLifecycleError,
  authorizeMeetingAction,
  atomicMeetingVersionUpdate,
  sanitizeMeetingForViewer,
  validateMeetingScheduleInputs,
  validateMeetingStatusTransition,
} from '../services/meetingLifecycleService';
import {
  validateMandatoryDueDiligence,
  initializeTrustedSignatureParticipants,
  hasAllRequiredConfirmations,
  syncDealRoomAndCrmClosure,
} from '../utils/dealCompliance';
import { assertClosureEligibilityForDeal } from '../services/agreementService';
import {
  getFinancialSummaryAggregation,
  isClosedLostStage,
  isClosedWonStage,
} from '../services/commissionService';
import { getValidInvestorUserIds } from '../utils/privacyAndAuth';
import { synchronizeBrokerAssignment, validateActiveBroker } from '../services/workflowOrchestrationService';
import { sendSuccess, sendError } from '../utils/response';

// -----------------------------------------------------------------------------
// 1. LEAD MANAGEMENT
// -----------------------------------------------------------------------------

export async function getLeads(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const {
    type,
    industry,
    city,
    state,
    status,
    qualificationStatus,
    assignedBroker,
    search,
    page: qPage,
    limit: qLimit,
  } = req.query;

  const page = parseInt(qPage as string) || 1;
  const limit = parseInt(qLimit as string) || 20;

  const filter: any = {};

  // Role-based visibility: brokers strictly see only their own assigned leads
  if (user.role === 'broker') {
    filter.assignedBroker = user._id;
  } else if (assignedBroker && assignedBroker !== 'ALL' && assignedBroker !== 'all') {
    filter.assignedBroker = assignedBroker;
  }

  if (type && type !== 'ALL' && type !== 'all') {
    filter.leadType = type;
  }

  const andConditions: any[] = [];
  if (industry && industry !== 'ALL' && industry !== 'all') {
    andConditions.push({
      $or: [
        { targetIndustry: { $regex: industry, $options: 'i' } },
        { preferredIndustry: { $regex: industry, $options: 'i' } },
      ],
    });
  }

  if (city && city !== 'ALL' && city !== 'all') {
    filter.preferredCity = { $regex: city, $options: 'i' };
  }

  if (state && state !== 'ALL' && state !== 'all') {
    filter.preferredState = { $regex: state, $options: 'i' };
  }

  if (status && status !== 'ALL' && status !== 'all') {
    filter.status = status;
  }

  if (qualificationStatus && qualificationStatus !== 'ALL' && qualificationStatus !== 'all') {
    filter.qualificationStatus = qualificationStatus;
  }

  if (search) {
    const s = String(search).trim();
    andConditions.push({
      $or: [
        { fullName: { $regex: s, $options: 'i' } },
        { email: { $regex: s, $options: 'i' } },
        { phone: { $regex: s, $options: 'i' } },
        { company: { $regex: s, $options: 'i' } },
      ],
    });
  }

  if (andConditions.length > 0) {
    filter.$and = andConditions;
  }

  const total = await Lead.countDocuments(filter);
  const leads = await Lead.find(filter)
    .populate('assignedBroker', 'fullName email phone avatarUrl')
    .populate('assignedBy', 'fullName email')
    .sort({ updatedAt: -1, createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit);

  return sendSuccess(res, leads, 'Leads retrieved successfully', 200, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
}

export async function getLeadById(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Lead not found', 404);
  }

  const lead = await Lead.findById(id)
    .populate('assignedBroker', 'fullName email phone avatarUrl')
    .populate('assignedBy', 'fullName email')
    .populate('convertedToUser', 'fullName email phone')
    .populate('convertedToDeal');

  if (!lead) {
    return sendError(res, 'Lead not found', 404);
  }

  // Access check: only assigned broker or admin/super_admin
  if (user.role === 'broker' && (!lead.assignedBroker || (lead.assignedBroker._id || lead.assignedBroker).toString() !== user._id.toString())) {
    return sendError(res, 'Unauthorized to view this private lead record', 403);
  }

  // Linked tasks and meetings
  const [tasks, meetings] = await Promise.all([
    Task.find({ relatedLead: lead._id }).populate('assignedTo', 'fullName email').sort({ dueDate: 1 }),
    Meeting.find({ relatedLead: lead._id }).populate('organizer participants', 'fullName email').sort({ scheduledStartTime: 1 }),
  ]);

  return sendSuccess(res, { lead, tasks, meetings });
}

export async function createLead(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const data = req.body;

  const lead = await Lead.create({
    ...data,
    assignedBroker: data.assignedBroker || (user.role === 'broker' ? user._id : undefined),
    assignedBy: user._id,
    assignedAt: new Date(),
    activities: [
      {
        type: 'note',
        summary: `Lead created by ${user.fullName} via ${data.source || 'CRM manual entry'}`,
        performedBy: user._id,
        timestamp: new Date(),
      },
    ],
  });

  if (lead.assignedBroker) {
    lead.assignmentHistory.push({
      assignedTo: lead.assignedBroker,
      assignedBy: user._id,
      timestamp: new Date(),
      note: 'Initial assignment upon lead entry',
    });
    await lead.save();
  }

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'LEAD_CREATED',
    entityType: 'Lead',
    entityId: lead._id.toString(),
    details: { fullName: lead.fullName, leadType: lead.leadType },
  });

  return sendSuccess(res, lead, 'Lead created successfully', 201);
}

export async function updateLead(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Lead not found', 404);
  }

  const lead = await Lead.findById(id);
  if (!lead) {
    return sendError(res, 'Lead not found', 404);
  }

  if (user.role === 'broker' && (!lead.assignedBroker || lead.assignedBroker.toString() !== user._id.toString())) {
    return sendError(res, 'Unauthorized to modify this lead', 403);
  }

  const {
    status,
    internalNotes,
    followUpDate,
    assignedBroker: _ignoredBroker,
    assignedBy: _ignoredAssignedBy,
    convertedToDeal: _ignoredDeal,
    convertedToUser: _ignoredUser,
    ...data
  } = req.body;

  if (status && status !== lead.status) {
    lead.activities.push({
      type: 'status_change',
      summary: `Lead status changed from ${lead.status} to ${status}`,
      performedBy: user._id,
      timestamp: new Date(),
    });
    lead.status = status;
  }

  if (internalNotes !== undefined) {
    lead.internalNotes = internalNotes;
  }

  if (followUpDate) {
    lead.followUpDate = new Date(followUpDate);
  }

  Object.assign(lead, data);
  await lead.save();

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'LEAD_UPDATED',
    entityType: 'Lead',
    entityId: lead._id.toString(),
  });

  return sendSuccess(res, lead, 'Lead updated successfully');
}

// -----------------------------------------------------------------------------
// 2. BROKER ASSIGNMENT
// -----------------------------------------------------------------------------

export async function assignLeadBroker(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { brokerId, note } = req.body;
  const user = req.user!;

  if (user.role !== 'admin' && user.role !== 'super_admin') {
    return sendError(res, 'Only Administrators may assign or reassign brokers.', 403);
  }

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Lead not found', 404);
  }

  if (!brokerId) {
    return sendError(res, 'brokerId is required.', 400);
  }

  try {
    const syncResult = await synchronizeBrokerAssignment({
      brokerId,
      actor: {
        _id: user._id,
        role: user.role,
        email: user.email,
        fullName: user.fullName,
      },
      leadId: id,
      note,
    });

    if (!syncResult.lead) {
      return sendError(res, 'Lead not found', 404);
    }

    return sendSuccess(
      res,
      syncResult.lead,
      syncResult.isReassignment
        ? `Lead and linked workflow reassigned to ${syncResult.broker.fullName}`
        : `Lead assigned to ${syncResult.broker.fullName}`
    );
  } catch (err: any) {
    return sendError(res, err.message || 'Failed to assign broker to lead', err.statusCode || 500);
  }
}

// -----------------------------------------------------------------------------
// 3. INVESTOR QUALIFICATION WORKFLOW
// -----------------------------------------------------------------------------

export async function qualifyInvestorLead(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;
  const {
    budgetMin,
    budgetMax,
    liquidCapital,
    preferredIndustry,
    preferredCity,
    preferredState,
    investmentTimeline,
    businessExperience,
    investmentReadiness,
    qualificationStatus,
    qualificationNotes,
  } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Lead not found', 404);
  }

  const lead = await Lead.findById(id);
  if (!lead) {
    return sendError(res, 'Lead not found', 404);
  }

  if (user.role === 'broker' && (!lead.assignedBroker || lead.assignedBroker.toString() !== user._id.toString())) {
    return sendError(res, 'Unauthorized to qualify this lead record', 403);
  }

  if (budgetMin !== undefined) lead.budgetMin = budgetMin;
  if (budgetMax !== undefined) lead.budgetMax = budgetMax;
  if (liquidCapital !== undefined) lead.liquidCapital = liquidCapital;
  if (preferredIndustry) {
    lead.preferredIndustry = preferredIndustry;
    lead.targetIndustry = preferredIndustry;
  }
  if (preferredCity) lead.preferredCity = preferredCity;
  if (preferredState) lead.preferredState = preferredState;
  if (investmentTimeline) lead.investmentTimeline = investmentTimeline;
  if (businessExperience) lead.businessExperience = businessExperience;
  if (investmentReadiness) lead.investmentReadiness = investmentReadiness;
  if (qualificationStatus) lead.qualificationStatus = qualificationStatus;
  if (qualificationNotes !== undefined) lead.qualificationNotes = qualificationNotes;

  // Set general status accordingly
  if (qualificationStatus === 'QUALIFIED') {
    lead.status = 'qualified';
  } else if (qualificationStatus === 'NOT_QUALIFIED') {
    lead.status = 'not_qualified';
  } else if (qualificationStatus === 'CONTACTED') {
    lead.status = 'contacted';
  }

  lead.lastContactDate = new Date();

  lead.activities.push({
    type: 'qualification',
    summary: `Investor qualification completed by ${user.fullName}. Status: ${qualificationStatus}. Readiness: ${lead.investmentReadiness}`,
    performedBy: user._id,
    timestamp: new Date(),
    details: { qualificationStatus, investmentReadiness, qualificationNotes },
  });

  await lead.save();

  // If this lead is already converted to a user with an InvestorProfile, sync it
  if (lead.convertedToUser) {
    const invProfile = await InvestorProfile.findOne({ user: lead.convertedToUser });
    if (invProfile) {
      if (budgetMin) invProfile.investmentBudgetMin = budgetMin;
      if (budgetMax) invProfile.investmentBudgetMax = budgetMax;
      if (liquidCapital) invProfile.liquidCapital = liquidCapital;
      if (preferredCity) invProfile.city = preferredCity;
      if (preferredState) invProfile.state = preferredState;
      if (investmentTimeline) invProfile.investmentTimeline = investmentTimeline;
      if (businessExperience) invProfile.investmentExperience = businessExperience;
      await invProfile.save();
    }
  }

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'LEAD_QUALIFIED',
    entityType: 'Lead',
    entityId: lead._id.toString(),
    details: { qualificationStatus, readiness: lead.investmentReadiness },
  });

  return sendSuccess(res, lead, 'Investor qualification saved successfully');
}

// -----------------------------------------------------------------------------
// 4. DEAL PIPELINE
// -----------------------------------------------------------------------------

export const MILESTONE5_STAGES: DealStage[] = [
  'NEW_ENQUIRY',
  'INITIAL_CONTACT',
  'QUALIFICATION',
  'BRAND_MATCHING',
  'MEETING_SCHEDULED',
  'NEGOTIATION',
  'DUE_DILIGENCE',
  'AGREEMENT',
  'CLOSED_WON',
  'CLOSED_LOST',
];

export async function getPipelineDeals(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const { stage, assignedBroker, search } = req.query;

  const filter: any = {};

  if (user.role === 'broker') {
    filter.assignedBroker = user._id;
  } else if (assignedBroker && assignedBroker !== 'ALL' && assignedBroker !== 'all') {
    filter.assignedBroker = assignedBroker;
  }

  if (stage && stage !== 'ALL' && stage !== 'all') {
    filter.stage = stage;
  }

  if (search) {
    filter.dealTitle = { $regex: search, $options: 'i' };
  }

  const deals = await BrokerageDeal.find(filter)
    .populate('franchiseListing', 'brandName logoUrl industry totalInvestmentMin totalInvestmentMax')
    .populate('businessOwner', 'fullName email phone')
    .populate('investor', 'fullName email phone')
    .populate('assignedBroker', 'fullName email phone')
    .populate('relatedLead', 'fullName email phone preferredCity')
    .sort({ updatedAt: -1 });

  // Map into exact 10 Milestone 5 columns
  const columns: Record<string, any[]> = {};
  for (const st of MILESTONE5_STAGES) {
    columns[st] = [];
  }

  for (const deal of deals) {
    let st: string = deal.stage;
    // Map legacy stages to 10 milestone stages
    if (st === 'NEW_LEAD' || st === 'lead_received') st = 'NEW_ENQUIRY';
    else if (st === 'CONTACTED' || st === 'initial_discussion') st = 'INITIAL_CONTACT';
    else if (st === 'qualification') st = 'QUALIFICATION';
    else if (st === 'matching' || st === 'OPPORTUNITY_PRESENTED') st = 'BRAND_MATCHING';
    else if (st === 'documentation_review') st = 'DUE_DILIGENCE';
    else if (st === 'agreement_pending') st = 'AGREEMENT';
    else if (st === 'deal_closed') st = 'CLOSED_WON';
    else if (st === 'lost_cancelled') st = 'CLOSED_LOST';

    if (!columns[st]) {
      columns[st] = [];
    }
    columns[st].push(deal);
  }

  const activeDeals = deals.filter((d) => !isClosedWonStage(d.stage) && !isClosedLostStage(d.stage));
  const closedWon = deals.filter((d) => isClosedWonStage(d.stage));
  const closedLost = deals.filter((d) => isClosedLostStage(d.stage));

  const financialSummary = await getFinancialSummaryAggregation({
    brokerId: filter.assignedBroker,
  });

  return sendSuccess(res, {
    deals,
    columns,
    stages: MILESTONE5_STAGES,
    totalDeals: deals.length,
    activeDealsCount: activeDeals.length,
    closedWonCount: closedWon.length,
    closedLostCount: closedLost.length,
    totalPipelineValue: activeDeals.reduce((sum, d) => sum + (d.dealValue || 0), 0),
    totalWonValue: closedWon.reduce((sum, d) => sum + (d.dealValue || 0), 0),
    totalCommissionEarned: financialSummary.earnedCommission,
    expectedCommission: financialSummary.expectedCommission,
    receivedCommission: financialSummary.receivedCommission,
    outstandingCommission: financialSummary.outstandingCommission,
    refundedAmount: financialSummary.refundedAmount,
  });
}

export async function getDealById(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Deal not found', 404);
  }

  const deal = await BrokerageDeal.findById(id)
    .populate('franchiseListing')
    .populate('businessOwner', 'fullName email phone')
    .populate('investor', 'fullName email phone')
    .populate('assignedBroker', 'fullName email phone')
    .populate('relatedLead');

  if (!deal) {
    return sendError(res, 'Deal not found', 404);
  }

  if (
    user.role === 'broker' &&
    (!deal.assignedBroker || deal.assignedBroker._id?.toString() !== user._id.toString())
  ) {
    return sendError(res, 'Unauthorized to view this deal', 403);
  }

  const [tasks, meetings] = await Promise.all([
    Task.find({ relatedDeal: deal._id }).populate('assignedTo', 'fullName email').sort({ dueDate: 1 }),
    Meeting.find({ relatedDeal: deal._id }).populate('organizer participants', 'fullName email').sort({ scheduledStartTime: 1 }),
  ]);

  return sendSuccess(res, { deal, tasks, meetings });
}

export async function createCrmDeal(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const {
    dealTitle,
    franchiseListingId,
    businessOwnerId,
    investorId,
    applicationId,
    relatedLeadId,
    dealValue,
    franchiseFee,
    commissionType,
    commissionRate,
    expectedCommission,
    notes,
    targetClosingDate,
    initialStage,
  } = req.body;

  const stage = initialStage || 'NEW_ENQUIRY';

  const defaults = await getConfiguredCommissionDefaults();
  const resolvedRate = commissionRate || defaults.defaultCommissionRateDecimal;
  const deal = await BrokerageDeal.create({
    dealTitle,
    franchiseListing: franchiseListingId,
    businessOwner: businessOwnerId,
    investor: investorId,
    applicationRef: applicationId || undefined,
    relatedLead: relatedLeadId || undefined,
    dealValue,
    franchiseFee,
    commissionType: commissionType || 'percentage',
    commissionRate: resolvedRate,
    expectedCommission: expectedCommission || Math.round((dealValue || 0) * resolvedRate),
    assignedBroker: user._id,
    stage,
    notes: notes || '',
    targetClosingDate,
    stageHistory: [
      {
        stage,
        changedBy: user._id,
        note: `Deal created in pipeline at stage ${stage}`,
        timestamp: new Date(),
      },
    ],
    activities: [
      {
        type: 'stage_change',
        summary: `Deal initialized in stage ${stage}`,
        performedBy: user._id,
        timestamp: new Date(),
      },
    ],
  });

  // Link lead if specified
  if (relatedLeadId) {
    await Lead.findByIdAndUpdate(relatedLeadId, {
      convertedToDeal: deal._id,
      status: 'converted',
      $push: {
        activities: {
          type: 'status_change',
          summary: `Lead converted to active Deal: "${dealTitle}"`,
          performedBy: user._id,
          timestamp: new Date(),
        },
      },
    });
  }

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'BROKERAGE_DEAL_CREATED',
    entityType: 'BrokerageDeal',
    entityId: deal._id.toString(),
  });

  return sendSuccess(res, deal, 'Deal created successfully in pipeline', 201);
}

export async function convertLeadToDeal(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;
  const { franchiseListingId, dealTitle, dealValue, franchiseFee, notes } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Lead not found', 404);
  }

  const lead = await Lead.findById(id);
  if (!lead) {
    return sendError(res, 'Lead not found', 404);
  }

  if (user.role === 'broker' && (!lead.assignedBroker || lead.assignedBroker.toString() !== user._id.toString())) {
    return sendError(res, 'Unauthorized to qualify this lead record', 403);
  }

  if (lead.convertedToDeal) {
    return sendError(res, 'This lead has already been converted into an active deal', 400);
  }

  const franchise = await FranchiseListing.findById(franchiseListingId);
  if (!franchise) {
    return sendError(res, 'Franchise listing not found', 404);
  }

  // Ensure investor User exists or resolve
  let investorUserId = lead.convertedToUser;
  if (!investorUserId) {
    const existingUser = await User.findOne({ email: lead.email });
    if (existingUser) {
      investorUserId = existingUser._id;
    } else {
      // Create pending user record for unregistered lead conversion using CSPRNG hash
      const randomSecret = require('crypto').randomBytes(32).toString('hex');
      const newUser = await User.create({
        email: lead.email,
        passwordHash: require('crypto').createHash('sha256').update(randomSecret).digest('hex'),
        fullName: lead.fullName,
        phone: lead.phone,
        role: 'investor',
        status: 'pending_verification',
        emailVerified: false,
      });
      investorUserId = newUser._id;
      lead.convertedToUser = newUser._id;
    }
  }

  const candidateBrokerId = lead.assignedBroker || (user.role === 'broker' ? user._id : req.body.assignedBrokerId);
  const validBroker = await validateActiveBroker(candidateBrokerId);
  if (!validBroker) {
    return sendError(
      res,
      'An active licensed broker must be assigned to the lead before converting it into a deal.',
      400
    );
  }

  const defaults = await getConfiguredCommissionDefaults();
  const resolvedRateDecimal = Number((defaults.defaultCommissionRatePercent / 100).toFixed(4));
  const calculatedValue = dealValue !== undefined ? Number(dealValue) : undefined;
  const calculatedFee = franchiseFee !== undefined ? Number(franchiseFee) : undefined;
  const expectedCommission = calculatedValue ? Math.round(calculatedValue * resolvedRateDecimal) : 0;

  const deal = await BrokerageDeal.create({
    dealTitle: dealTitle || `${franchise.brandName} - ${lead.fullName} (${lead.preferredCity || 'Expansion'})`,
    franchiseListing: franchise._id,
    businessOwner: franchise.ownerUser,
    investor: investorUserId,
    relatedLead: lead._id,
    applicationRef: lead.relatedApplication || undefined,
    introductionRef: lead.relatedIntroduction || undefined,
    dealValue: calculatedValue,
    franchiseFee: calculatedFee,
    commissionType: 'percentage',
    commissionRate: resolvedRateDecimal,
    expectedCommission,
    assignedBroker: validBroker._id,
    stage: 'BRAND_MATCHING',
    notes: notes || `Converted from CRM Lead: ${lead.fullName}`,
    stageHistory: [
      {
        stage: 'BRAND_MATCHING',
        changedBy: user._id,
        note: `Deal created via lead conversion from Lead #${lead._id}`,
        timestamp: new Date(),
      },
    ],
    activities: [
      {
        type: 'stage_change',
        summary: `Deal spawned from qualified lead: ${lead.fullName}`,
        performedBy: user._id,
        timestamp: new Date(),
      },
    ],
  });

  lead.convertedToDeal = deal._id;
  lead.status = 'converted';
  lead.activities.push({
    type: 'status_change',
    summary: `Converted to deal "${deal.dealTitle}"`,
    performedBy: user._id,
    timestamp: new Date(),
  });
  await lead.save();

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'LEAD_CONVERTED_TO_DEAL',
    entityType: 'BrokerageDeal',
    entityId: deal._id.toString(),
  });

  return sendSuccess(res, deal, 'Lead successfully converted to pipeline deal', 201);
}

export async function updateDealStage(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;
  const { stage, stageChangeNote, notes, dealValue } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Deal not found', 404);
  }

  const deal = await BrokerageDeal.findById(id);
  if (!deal) {
    return sendError(res, 'Deal not found', 404);
  }

  if (user.role === 'broker' && (!deal.assignedBroker || deal.assignedBroker.toString() !== user._id.toString())) {
    return sendError(res, 'Unauthorized to modify this deal record', 403);
  }

  const oldStage = deal.stage;
  const isClosingWon = stage === 'CLOSED_WON' || stage === 'deal_closed';
  const isAlreadyClosedWon = oldStage === 'CLOSED_WON' || oldStage === 'deal_closed';

  if (isAlreadyClosedWon && dealValue !== undefined) {
    return res.status(409).json({
      success: false,
      code: 'DEAL_ALREADY_FINALIZED',
      message: 'Deal value cannot be modified after deal closure. Use Super Admin financial remediation if an audited correction is required.',
    });
  }

  if (isClosingWon && isAlreadyClosedWon) {
    return sendSuccess(res, deal, 'Deal is already closed won; duplicate closure event ignored.');
  }

  const linkedRoom = await DealRoom.findOne({ $or: [{ deal: deal._id }, { dealRef: deal._id }] });

  if (isClosingWon) {
    const ddCheck = await validateMandatoryDueDiligence({
      dealId: deal._id,
      dealRoomId: linkedRoom?._id,
    });

    if (!ddCheck.passed) {
      return res.status(400).json({
        success: false,
        message: ddCheck.message,
        data: {
          completionPercentage: ddCheck.completionPercentage,
          overallStatus: ddCheck.overallStatus,
          outstanding: ddCheck.outstanding,
        },
      });
    }

    if (linkedRoom) {
      await initializeTrustedSignatureParticipants(linkedRoom);
      const closureCheck = await assertClosureEligibilityForDeal({ deal, room: linkedRoom });
      if (!closureCheck.allowed) {
        return res.status(closureCheck.statusCode).json({
          success: false,
          code: closureCheck.code,
          message: closureCheck.message,
          data: {
            dealRoomId: linkedRoom._id,
            agreementVersion: linkedRoom.signatureRequest?.agreementVersion || 1,
            signatureStatus: linkedRoom.signatureRequest?.status || 'draft',
          },
        });
      }
    }
  }

  if (dealValue !== undefined && isAlreadyClosedWon) {
    return res.status(409).json({
      success: false,
      code: 'DEAL_ALREADY_FINALIZED',
      message: 'Deal value is locked after CLOSED_WON closure. Use Super Admin financial remediation for historical records.',
    });
  }

  if (notes !== undefined) deal.notes = notes;
  if (dealValue !== undefined) deal.dealValue = dealValue;

  if (stage && stage !== deal.stage) {
    if (isClosingWon) {
      await deal.save();
      const synced = await syncDealRoomAndCrmClosure({
        room: linkedRoom,
        dealId: deal._id,
        actorId: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        source: 'crm_stage_update',
        note: stageChangeNote,
      });

      await AuditLog.create({
        actor: user._id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'DEAL_STAGE_UPDATED',
        entityType: 'BrokerageDeal',
        entityId: deal._id.toString(),
        details: { oldStage, newStage: 'CLOSED_WON', note: stageChangeNote },
      });

      return sendSuccess(res, synced.deal || deal, 'Deal closed and synchronized with Deal Room (commissions remain pending settlement)');
    }

    deal.stage = stage;
    deal.stageHistory.push({
      stage,
      previousStage: oldStage,
      changedBy: user._id,
      note: stageChangeNote || `Transitioned pipeline from ${oldStage} to ${stage}`,
      timestamp: new Date(),
    });

    deal.activities.push({
      type: 'stage_change',
      summary: `Stage updated from ${oldStage} to ${stage}. ${stageChangeNote || ''}`,
      performedBy: user._id,
      timestamp: new Date(),
    });

    if (stage === 'CLOSED_LOST' || stage === 'lost_cancelled') {
      deal.closedAt = new Date();
      if (linkedRoom && linkedRoom.stage !== 'cancelled') {
        linkedRoom.stage = 'cancelled';
        await linkedRoom.save();
      }
    }
  }

  await deal.save();

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'DEAL_STAGE_UPDATED',
    entityType: 'BrokerageDeal',
    entityId: deal._id.toString(),
    details: { oldStage, newStage: stage, note: stageChangeNote },
  });

  return sendSuccess(res, deal, 'Deal stage updated successfully');
}

// -----------------------------------------------------------------------------
// 5. FOLLOW-UPS & ACTIVITIES
// -----------------------------------------------------------------------------

export async function logLeadActivity(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;
  const { type, summary, details } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Lead not found', 404);
  }

  const lead = await Lead.findById(id);
  if (!lead) {
    return sendError(res, 'Lead not found', 404);
  }

  if (user.role === 'broker' && (!lead.assignedBroker || lead.assignedBroker.toString() !== user._id.toString())) {
    return sendError(res, 'Unauthorized to qualify this lead record', 403);
  }

  lead.activities.push({
    type,
    summary,
    performedBy: user._id,
    timestamp: new Date(),
    details,
  });
  lead.lastContactDate = new Date();
  await lead.save();

  return sendSuccess(res, lead.activities, 'Activity logged successfully', 201);
}

export async function logDealActivity(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const user = req.user!;
  const { type, summary, details } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Deal not found', 404);
  }

  const deal = await BrokerageDeal.findById(id);
  if (!deal) {
    return sendError(res, 'Deal not found', 404);
  }

  deal.activities.push({
    type,
    summary,
    performedBy: user._id,
    timestamp: new Date(),
    details,
  });
  await deal.save();

  return sendSuccess(res, deal.activities, 'Deal activity logged successfully', 201);
}

export async function getCrmTasks(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const { filterType, status, priority, brokerId } = req.query;

  const filter: any = {};

  if (user.role === 'broker' && !brokerId) {
    filter.assignedTo = user._id;
  } else if (brokerId && brokerId !== 'ALL' && brokerId !== 'all') {
    filter.assignedTo = brokerId;
  }

  if (status && status !== 'ALL' && status !== 'all') {
    filter.status = status;
  }

  if (priority && priority !== 'ALL' && priority !== 'all') {
    filter.priority = priority;
  }

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (filterType === 'overdue') {
    filter.dueDate = { $lt: startOfDay };
    filter.status = { $ne: 'completed' };
  } else if (filterType === 'today') {
    filter.dueDate = { $gte: startOfDay, $lte: endOfDay };
  } else if (filterType === 'upcoming') {
    filter.dueDate = { $gt: endOfDay };
  }

  const tasks = await Task.find(filter)
    .populate('assignedTo', 'fullName email')
    .populate('relatedDeal', 'dealTitle stage')
    .populate('relatedLead', 'fullName company phone')
    .sort({ dueDate: 1 });

  return sendSuccess(res, tasks);
}

// -----------------------------------------------------------------------------
// 6. MEETING MANAGEMENT
// -----------------------------------------------------------------------------

export async function getCrmMeetings(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const { status, dealId, leadId, brokerId } = req.query;

  const filter: any = {};

  if (status && status !== 'ALL' && status !== 'all') {
    filter.status = status;
  }

  if (dealId) filter.relatedDeal = dealId;
  if (leadId) filter.relatedLead = leadId;

  if (user.role === 'broker') {
    filter.participants = user._id;
  } else if (brokerId && brokerId !== 'ALL' && brokerId !== 'all') {
    filter.participants = brokerId;
  }

  const meetings = await Meeting.find(filter)
    .populate('organizer', 'fullName email')
    .populate('participants', 'fullName email phone role')
    .populate('relatedFranchise', 'brandName logoUrl')
    .populate('relatedDeal', 'dealTitle stage assignedBroker')
    .populate('dealRoom', 'roomName assignedBroker broker')
    .populate('relatedLead', 'fullName company')
    .sort({ scheduledStartTime: -1 });

  const scopedMeetings =
    user.role === 'broker'
      ? meetings.filter((m: any) => {
          const userId = user._id.toString();
          if (m.dealRoom) {
            const roomBroker = (
              m.dealRoom.assignedBroker || m.dealRoom.broker
            )?.toString();
            return Boolean(roomBroker && roomBroker === userId);
          }
          if (m.relatedDeal?.assignedBroker) {
            return m.relatedDeal.assignedBroker.toString() === userId;
          }
          return true;
        })
      : meetings;

  return sendSuccess(
    res,
    scopedMeetings.map((m) => sanitizeMeetingForViewer(m, user.role))
  );
}

export async function scheduleCrmMeeting(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const {
    title,
    meetingType,
    participantIds,
    scheduledStartTime,
    scheduledEndTime,
    relatedDeal,
    relatedLead,
    relatedFranchise,
    agenda,
    notes,
    meetingUrl,
    locationDetails,
  } = req.body;

  try {
    const validated = validateMeetingScheduleInputs({
      title,
      agenda,
      scheduledStartTime,
      scheduledEndTime,
      meetingUrl,
      requireFutureStart: true,
      requireTitleAndAgenda: true,
    });

    if (relatedDeal) {
      const dealDoc = await BrokerageDeal.findById(relatedDeal).select('assignedBroker').lean();
      if (!dealDoc) {
        return sendError(res, 'Referenced brokerage deal not found', 404);
      }
      if (user.role === 'broker' && dealDoc.assignedBroker?.toString() !== user._id.toString()) {
        return sendError(res, 'Unauthorized to schedule meetings for an unassigned deal', 403);
      }
    }
    if (relatedLead) {
      const leadDoc = await Lead.findById(relatedLead).select('assignedBroker').lean();
      if (!leadDoc) {
        return sendError(res, 'Referenced lead not found', 404);
      }
      if (user.role === 'broker' && leadDoc.assignedBroker?.toString() !== user._id.toString()) {
        return sendError(res, 'Unauthorized to schedule meetings for an unassigned lead', 403);
      }
    }

    const participants = Array.from(new Set([...(participantIds || []), user._id.toString()]));

    const meeting = await Meeting.create({
      title: String(title).trim(),
      meetingType: meetingType || 'franchise_intro',
      organizer: user._id,
      participants,
      scheduledStartTime: validated.start!,
      scheduledEndTime: validated.end!,
      relatedDeal: relatedDeal || undefined,
      relatedLead: relatedLead || undefined,
      relatedFranchise: relatedFranchise || undefined,
      agenda: String(agenda).trim(),
      notes: typeof notes === 'string' ? notes.trim() : '',
      meetingUrl: validated.sanitizedUrl ?? '',
      locationDetails: typeof locationDetails === 'string' ? locationDetails.trim() : '',
      status: 'scheduled',
      meetingVersion: 1,
    });

    // Log activity on linked Lead or Deal
    if (relatedLead) {
      await Lead.findByIdAndUpdate(relatedLead, {
        $push: {
          activities: {
            type: 'meeting',
            summary: `Meeting scheduled: "${meeting.title}" for ${new Date(meeting.scheduledStartTime).toLocaleString()}`,
            performedBy: user._id,
            timestamp: new Date(),
          },
        },
      });
    }

    if (relatedDeal) {
      await BrokerageDeal.findByIdAndUpdate(relatedDeal, {
        $push: {
          activities: {
            type: 'meeting',
            summary: `Meeting scheduled: "${meeting.title}"`,
            performedBy: user._id,
            timestamp: new Date(),
          },
        },
      });
    }

    await meeting.populate('organizer', 'fullName email role');
    await meeting.populate('participants', 'fullName email role');

    await dispatchMeetingInvitations({
      meeting,
      organizerId: user._id.toString(),
      organizerName: user.fullName || 'FranchiseBridge Advisory',
      brandOrRoomName: 'FranchiseBridge Brokerage Consultation',
      dedupPrefix: 'crm_meeting',
      notificationType: 'meeting_invite',
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'MEETING_SCHEDULED',
      entityType: 'Meeting',
      entityId: meeting._id.toString(),
      details: { meetingVersion: 1 },
    });

    return sendSuccess(
      res,
      sanitizeMeetingForViewer(meeting, user.role),
      'Meeting scheduled successfully',
      201
    );
  } catch (err: any) {
    if (err instanceof MeetingLifecycleError) {
      return sendError(res, err.message, err.statusCode);
    }
    throw err;
  }
}

export async function updateCrmMeetingStatus(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { status, notes, actionItems, expectedVersion } = req.body;
  const user = req.user!;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Meeting not found', 404);
  }

  const meeting = await Meeting.findById(id);
  if (!meeting) {
    return sendError(res, 'Meeting not found', 404);
  }

  try {
    const action =
      status === 'completed' || status === 'no_show'
        ? status
        : status === 'cancelled'
        ? 'cancel'
        : 'edit';
    await authorizeMeetingAction({ user, meeting, action });

    if (status) {
      validateMeetingStatusTransition(meeting.status, status, meeting);
    }

    const versionToCheck =
      expectedVersion !== undefined ? Number(expectedVersion) : meeting.meetingVersion || 1;
    const $set: Record<string, any> = {};
    if (status) {
      $set.status = status;
      if (status === 'completed') {
        $set.completedAt = new Date();
        $set.completedBy = user._id;
      } else if (status === 'no_show') {
        $set.noShowAt = new Date();
        $set.noShowBy = user._id;
      }
    }
    if (typeof notes === 'string') $set.notes = notes.trim();
    if (Array.isArray(actionItems)) $set.actionItems = actionItems;

    const updated = await atomicMeetingVersionUpdate({
      meetingId: meeting._id.toString(),
      expectedVersion: versionToCheck,
      update: { $set },
    });

    await AuditLog.create({
      actor: user._id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'MEETING_STATUS_UPDATED',
      entityType: 'Meeting',
      entityId: updated._id.toString(),
      details: { status: updated.status, meetingVersion: updated.meetingVersion },
    });

    return sendSuccess(
      res,
      sanitizeMeetingForViewer(updated, user.role),
      'Meeting status updated successfully'
    );
  } catch (err: any) {
    if (err instanceof MeetingLifecycleError) {
      return sendError(res, err.message, err.statusCode);
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// 7. CRM DASHBOARD & METRICS
// -----------------------------------------------------------------------------

export async function getCrmMetrics(req: Request, res: Response): Promise<any> {
  const user = req.user!;
  const filter: any = {};

  if (user.role === 'broker') {
    filter.assignedBroker = user._id;
  }

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const validInvestorIds = await getValidInvestorUserIds();
  const appCountFilter: any = {
    status: 'NEW',
    investorUser: { $in: validInvestorIds },
  };
  if (user.role === 'broker') {
    appCountFilter.assignedBroker = user._id;
  }

  const [
    totalLeads,
    brandLeads,
    investorLeads,
    qualifiedInvestors,
    newEnquiriesCount,
    deals,
    scheduledMeetingsCount,
    overdueFollowUpsCount,
    brokers,
  ] = await Promise.all([
    Lead.countDocuments(filter),
    Lead.countDocuments({ ...filter, leadType: { $in: ['brand_owner', 'brand_partnership'] } }),
    Lead.countDocuments({ ...filter, leadType: { $in: ['franchise_investor', 'multi_unit_operator', 'investor'] } }),
    Lead.countDocuments({ ...filter, qualificationStatus: 'QUALIFIED' }),
    FranchiseApplication.countDocuments(appCountFilter),
    BrokerageDeal.find(filter),
    Meeting.countDocuments(
      user.role === 'broker'
        ? { participants: user._id, status: { $in: ['scheduled', 'rescheduled'] } }
        : { status: { $in: ['scheduled', 'rescheduled'] } }
    ),
    Task.countDocuments({
      ...(user.role === 'broker' ? { assignedTo: user._id } : {}),
      dueDate: { $lt: startOfDay },
      status: { $ne: 'completed' },
    }),
    User.find({ role: { $in: ['broker', 'admin'] } }).select('fullName email phone role avatarUrl'),
  ]);

  const activeDeals = deals.filter((d) => !isClosedWonStage(d.stage) && !isClosedLostStage(d.stage));
  const dealsWon = deals.filter((d) => isClosedWonStage(d.stage));
  const dealsLost = deals.filter((d) => isClosedLostStage(d.stage));

  const financialSummary = await getFinancialSummaryAggregation({
    brokerId: filter.assignedBroker,
  });

  // Broker-wise performance
  const brokerPerformance = await Promise.all(
    brokers.map(async (b) => {
      const [assignedLeads, qualifiedLeads, brokerFin] = await Promise.all([
        Lead.countDocuments({ assignedBroker: b._id }),
        Lead.countDocuments({ assignedBroker: b._id, qualificationStatus: 'QUALIFIED' }),
        getFinancialSummaryAggregation({ brokerId: b._id }),
      ]);
      return {
        brokerId: b._id,
        name: b.fullName,
        email: b.email,
        assignedLeads,
        qualifiedLeads,
        activeDeals: brokerFin.activeDealsCount,
        dealsWon: brokerFin.closedWonDealsCount,
        volumeWon: brokerFin.totalWonValue,
        expectedCommission: brokerFin.expectedCommission,
        commissionEarned: brokerFin.earnedCommission,
        receivedCommission: brokerFin.receivedCommission,
        outstandingCommission: brokerFin.outstandingCommission,
        refundedAmount: brokerFin.refundedAmount,
      };
    })
  );

  return sendSuccess(res, {
    totalLeads,
    brandLeads,
    investorLeads,
    qualifiedInvestors,
    newEnquiries: newEnquiriesCount,
    totalDeals: financialSummary.totalDeals,
    activeDeals: activeDeals.length,
    meetingsScheduled: scheduledMeetingsCount,
    dealsWon: dealsWon.length,
    dealsLost: dealsLost.length,
    pipelineValue: financialSummary.pipelineValue,
    totalWonValue: financialSummary.totalWonValue,
    expectedCommission: financialSummary.expectedCommission,
    totalCommissionEarned: financialSummary.earnedCommission,
    receivedCommission: financialSummary.receivedCommission,
    outstandingCommission: financialSummary.outstandingCommission,
    refundedAmount: financialSummary.refundedAmount,
    overdueFollowUps: overdueFollowUpsCount,
    overdueFollowups: overdueFollowUpsCount,
    brokerPerformance,
  });
}
