import { marketCount } from '../services/liveRedis';
import { Request, Response } from 'express';
import { FranchiseListing } from '../models/FranchiseListing';
import { BusinessProfile } from '../models/BusinessProfile';
import { SavedFranchise } from '../models/SavedFranchise';
import { User } from '../models/User';
import { NotificationService } from '../services/notificationService';
import { sendSuccess, sendError } from '../utils/response';
import { AuditLog } from '../models/AuditLog';
import { EntitlementService } from '../services/entitlementService';

function generateSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '') +
    '-' +
    Math.random().toString(36).substring(2, 6)
  );
}

export async function getFranchises(req: Request, res: Response): Promise<any> {
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 9;
  const search = (req.query.search as string)?.trim();
  const industry = req.query.industry as string;
  const location = req.query.location as string;
  const modelType = req.query.modelType as string;
  const minInvestment = parseFloat(req.query.minInvestment as string);
  const maxInvestment = parseFloat(req.query.maxInvestment as string);
  const sort = (req.query.sort as string) || 'recent';

  // Only approved and published opportunities are visible in the public/investor marketplace
  const filter: any = { status: { $in: ['published', 'PUBLISHED'] } };

  if (search) {
    filter.$or = [
      { brandName: { $regex: search, $options: 'i' } },
      { summary: { $regex: search, $options: 'i' } },
      { tagline: { $regex: search, $options: 'i' } },
      { opportunityTitle: { $regex: search, $options: 'i' } },
      { industry: { $regex: search, $options: 'i' } },
    ];
  }

  if (industry && industry !== 'All') {
    filter.industry = industry;
  }

  if (modelType && modelType !== 'All') {
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [
        { franchiseModelType: { $in: [modelType, 'both'] } },
        { businessModel: { $regex: modelType, $options: 'i' } },
      ],
    });
  }

  if (location && location !== 'All') {
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [
        { expansionLocations: { $regex: location, $options: 'i' } },
        { targetLocations: { $regex: location, $options: 'i' } },
        { availableTerritories: { $regex: location, $options: 'i' } },
      ],
    });
  }

  if (!isNaN(minInvestment) || !isNaN(maxInvestment)) {
    filter.totalInvestmentMin = {};
    if (!isNaN(minInvestment)) filter.totalInvestmentMin.$gte = minInvestment;
    if (!isNaN(maxInvestment)) filter.totalInvestmentMin.$lte = maxInvestment;
  }

  let sortOption: any = { createdAt: -1 };
  if (sort === 'investment_asc') sortOption = { totalInvestmentMin: 1 };
  else if (sort === 'investment_desc') sortOption = { totalInvestmentMin: -1 };
  else if (sort === 'popular') sortOption = { viewsCount: -1 };

  if (req.query.featured === 'true') {
    filter.isFeatured = true;
    const now = new Date();
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [{ featuredUntil: { $exists: false } }, { featuredUntil: { $gt: now } }],
    });
  }

  const count = () => FranchiseListing.countDocuments(filter).exec();
  const total = req.query.featured === "true" ? await count() : await marketCount(filter, count);
  const listings = await FranchiseListing.find(filter)
    .populate('business', 'businessName logoUrl headquarters numberOfOutlets legalBusinessName')
    .sort(sortOption)
    .skip((page - 1) * limit)
    .limit(limit);

  const now = new Date();
  const sanitizedListings = listings.map((l) => {
    const doc = l.toObject();
    if (doc.isFeatured && doc.featuredUntil && now > new Date(doc.featuredUntil)) {
      doc.isFeatured = false;
    }
    return doc;
  });

  return sendSuccess(res, sanitizedListings, 'Franchises fetched successfully', 200, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
}

export async function getFranchiseBySlug(req: Request, res: Response): Promise<any> {
  const { slug } = req.params;
  const isObjectId = /^[0-9a-fA-F]{24}$/.test(slug);
  const query = isObjectId ? { $or: [{ slug }, { _id: slug }] } : { slug };

  const listing = await FranchiseListing.findOne(query).populate(
    'business',
    'businessName legalBusinessName founderName headquarters numberOfOutlets establishedYear category logoUrl description operatingLocations'
  );

  if (!listing) {
    return sendError(res, 'Franchise listing not found', 404);
  }

  // If not published, only owner or admin can view
  const isOwner = req.user && listing.ownerUser.toString() === req.user._id.toString();
  const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'super_admin' || req.user.role === 'broker');
  const isPublished = listing.status === 'published' || listing.status === 'PUBLISHED';

  if (!isPublished && !isOwner && !isAdmin) {
    return sendError(res, 'This franchise opportunity is currently under review or draft', 403);
  }

  // Increment view counter
  listing.viewsCount = (listing.viewsCount || 0) + 1;
  await listing.save();

  let isSaved = false;
  if (req.user) {
    const saved = await SavedFranchise.findOne({ user: req.user._id, franchise: listing._id });
    if (saved) isSaved = true;
  }

  return sendSuccess(res, { listing, isSaved });
}

export async function getMyFranchises(req: Request, res: Response): Promise<any> {
  const listings = await FranchiseListing.find({ ownerUser: req.user!._id })
    .populate('business', 'businessName legalBusinessName logoUrl')
    .sort({ createdAt: -1 });
  return sendSuccess(res, listings);
}

export async function createFranchiseListing(req: Request, res: Response): Promise<any> {
  // Milestone 5: Enforce Franchisor Subscription Limits on Backend
  if (req.user!.role !== 'admin' && req.user!.role !== 'super_admin') {
    const entitlement = await EntitlementService.canCreateListing(req.user!._id);
    if (!entitlement.allowed) {
      return sendError(res, entitlement.reason || 'Plan listing limit reached.', 403);
    }
  }

  let business = await BusinessProfile.findOne({ user: req.user!._id });
  if (!business) {
    // If brand owner hasn't created a formal business profile yet, create a baseline profile
    business = await BusinessProfile.create({
      user: req.user!._id,
      businessName: req.body.brandName || 'My Brand',
      legalBusinessName: req.body.legalBusinessName || req.body.brandName || 'My Brand Inc.',
      brandName: req.body.brandName || 'My Brand',
      slug: generateSlug(req.body.brandName || 'brand'),
      category: req.body.category || req.body.industry || 'General',
      founderName: req.user!.fullName || 'Founder',
      contactEmail: req.user!.email,
      contactPhone: req.user!.phone || '+91 99999 00000',
      establishedYear: new Date().getFullYear(),
      headquarters: { city: 'Mumbai', country: 'India' },
      numberOfOutlets: 1,
      description: req.body.summary || 'Brand company profile',
      businessModel: req.body.businessModel || 'FOCO',
      expansionGoals: 'National expansion',
      estimatedInvestmentMin: req.body.totalInvestmentMin || 1000000,
      estimatedInvestmentMax: req.body.totalInvestmentMax || 3000000,
      approvalStatus: 'DRAFT',
    });
  }

  const slug = generateSlug(req.body.opportunityTitle || req.body.brandName);
  const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';
  const requestedStatus = String(req.body.status || 'DRAFT').toUpperCase();
  if (!isAdmin && ['APPROVED', 'PUBLISHED'].includes(requestedStatus)) {
    return sendError(
      res,
      'Franchise listings cannot be directly approved or published upon creation. Submit for administrative compliance review.',
      403
    );
  }
  const status = isAdmin ? (req.body.status || 'DRAFT') : (requestedStatus === 'SUBMITTED' ? 'SUBMITTED' : 'DRAFT');

  const listing = await FranchiseListing.create({
    ...req.body,
    opportunityTitle: req.body.opportunityTitle || req.body.tagline || `${req.body.brandName} Franchise Opportunity`,
    tagline: req.body.tagline || req.body.opportunityTitle || 'Premier Franchise Opportunity',
    business: business._id,
    ownerUser: req.user!._id,
    slug,
    status,
    totalInvestmentMinPaise: Math.round(Number(req.body.totalInvestmentMin || 0) * 100),
    totalInvestmentMaxPaise: Math.round(Number(req.body.totalInvestmentMax || 0) * 100),
    initialFranchiseFeePaise: Math.round(Number(req.body.initialFranchiseFee || 0) * 100),
    setupCostsPaise: Math.round(Number(req.body.setupCosts || 0) * 100),
    equipmentCostsPaise: Math.round(Number(req.body.equipmentCosts || 0) * 100),
    workingCapitalEstimatePaise: Math.round(Number(req.body.workingCapitalEstimate || 0) * 100),
  });

  if (status === 'SUBMITTED' || status === 'UNDER_REVIEW') {
    // Notify administrators
    const admins = await User.find({ role: { $in: ['admin', 'super_admin'] } });
    for (const adm of admins) {
      await NotificationService.createNotification({
        recipient: adm._id,
        title: 'New Franchise Opportunity Submitted',
        message: `Brand "${listing.brandName}" submitted a new opportunity "${listing.opportunityTitle || listing.tagline}" for review.`,
        type: 'document_review_requested',
        actionUrl: `/dashboard/admin`,
      });
    }
  }

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'FRANCHISE_OPPORTUNITY_CREATED',
    entityType: 'FranchiseListing',
    entityId: listing._id.toString(),
    details: { status: listing.status, brandName: listing.brandName },
  });

  await EntitlementService.refreshFranchisorUsage(req.user!._id);

  return sendSuccess(res, listing, 'Franchise opportunity created successfully', 201);
}

export async function updateFranchiseListing(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const listing = await FranchiseListing.findById(id);

  if (!listing) {
    return sendError(res, 'Franchise opportunity not found', 404);
  }

  // Security Check: Only the owner or an administrator can modify this opportunity
  const isOwner = listing.ownerUser.toString() === req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';

  if (!isOwner && !isAdmin) {
    return sendError(res, "Access denied. You cannot modify another brand's franchise opportunity.", 403);
  }

  // Prevent non-admin users from bypassing review/approval workflow or overwriting governance fields
  const protectedAdminFields = [
    'ownerUser',
    'business',
    'approvedBy',
    'reviewedBy',
    'reviewedAt',
    'publishedAt',
    'isFeatured',
    'featuredPackageId',
    'featuredUntil',
    'featuredApprovedBy',
    'featuredPaymentId',
    'rejectionReason',
    'correctionNotes',
  ];

  const payload = { ...req.body };
  if (!isAdmin) {
    for (const field of protectedAdminFields) {
      delete payload[field];
    }

    if (payload.status !== undefined) {
      const requestedStatus = String(payload.status).toUpperCase();
      const currentStatus = String(listing.status || '').toUpperCase();

      if (requestedStatus === 'PUBLISHED') {
        if (currentStatus !== 'APPROVED') {
          return sendError(res, 'Opportunities must be approved by an administrator before publishing.', 400);
        }
        const business = await BusinessProfile.findById(listing.business);
        if (!business || !['approved', 'APPROVED'].includes(String(business.approvalStatus))) {
          return sendError(res, 'Associated brand profile must be approved before publishing.', 400);
        }
        payload.status = 'PUBLISHED';
        payload.publishedAt = new Date();
      } else if (['APPROVED', 'UNDER_REVIEW', 'REJECTED'].includes(requestedStatus) && requestedStatus !== currentStatus) {
        return sendError(res, 'Only administrators can set approval or review statuses.', 403);
      }
    }
  }

  Object.assign(listing, payload);
  await listing.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'FRANCHISE_OPPORTUNITY_UPDATED',
    entityType: 'FranchiseListing',
    entityId: listing._id.toString(),
  });

  return sendSuccess(res, listing, 'Franchise opportunity updated successfully');
}

export async function submitFranchiseOpportunity(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const listing = await FranchiseListing.findById(id);

  if (!listing) {
    return sendError(res, 'Franchise opportunity not found', 404);
  }

  // Security Check: Only the owner or platform admins can submit
  const isOwner = listing.ownerUser.toString() === req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
  if (!isOwner && !isAdmin) {
    return sendError(res, "Access denied. You cannot submit another brand's opportunity.", 403);
  }

  const currentStatus = String(listing.status || '');
  const canSubmit =
    ['DRAFT', 'draft', 'REJECTED', 'rejected', 'changes_requested'].includes(currentStatus) ||
    (['UNDER_REVIEW', 'under_review'].includes(currentStatus) && Boolean(listing.correctionNotes));

  if (!canSubmit) {
    return sendError(
      res,
      `Cannot submit a listing currently in ${currentStatus} status.`,
      400
    );
  }

  listing.status = 'SUBMITTED';
  listing.rejectionReason = undefined;
  listing.correctionNotes = undefined;
  await listing.save();

  // Notify admins
  const admins = await User.find({ role: { $in: ['admin', 'super_admin'] } });
  for (const adm of admins) {
    await NotificationService.createNotification({
      recipient: adm._id,
      title: 'Franchise Opportunity Awaiting Review',
      message: `"${listing.brandName}" submitted opportunity "${listing.opportunityTitle || listing.tagline}" for review.`,
      type: 'document_review_requested',
      actionUrl: `/dashboard/admin`,
    });
  }

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'FRANCHISE_OPPORTUNITY_SUBMITTED',
    entityType: 'FranchiseListing',
    entityId: listing._id.toString(),
  });

  return sendSuccess(res, listing, 'Franchise opportunity submitted for review');
}

// Administrator Review Endpoint
export async function reviewFranchiseOpportunity(req: Request, res: Response): Promise<any> {
  if (!req.user || !['admin', 'super_admin'].includes(req.user.role)) {
    return sendError(res, 'Forbidden: Only administrators can review franchise opportunities.', 403);
  }

  const { id } = req.params;
  const { action, rejectionReason, correctionNotes, publishImmediately } = req.body;

  if (!['APPROVE', 'REJECT', 'REQUEST_CORRECTIONS'].includes(action)) {
    return sendError(res, 'Invalid action. Must be APPROVE, REJECT, or REQUEST_CORRECTIONS', 400);
  }

  const trimmedRejectionReason = typeof rejectionReason === 'string' ? rejectionReason.trim() : '';
  const trimmedCorrectionNotes = typeof correctionNotes === 'string' ? correctionNotes.trim() : '';

  if (action === 'REJECT' && !trimmedRejectionReason) {
    return sendError(res, 'A rejection reason is required when rejecting a franchise listing.', 400);
  }
  if (action === 'REQUEST_CORRECTIONS' && !trimmedCorrectionNotes) {
    return sendError(res, 'Correction notes are required when requesting revisions.', 400);
  }

  const listing = await FranchiseListing.findById(id);
  if (!listing) {
    return sendError(res, 'Franchise opportunity not found', 404);
  }

  const currentStatus = String(listing.status || '');
  if (['ARCHIVED', 'archived'].includes(currentStatus)) {
    return sendError(res, 'Archived listings cannot be reviewed or reopened here.', 400);
  }

  if (action === 'APPROVE') {
    if (['PUBLISHED', 'published'].includes(currentStatus)) {
      return sendError(res, 'This franchise listing is already published.', 400);
    }
    if (!publishImmediately && ['APPROVED', 'approved'].includes(currentStatus)) {
      return sendError(res, 'This franchise listing is already approved.', 400);
    }
    if (!['SUBMITTED', 'submitted', 'pending_approval', 'UNDER_REVIEW', 'under_review', 'changes_requested', 'APPROVED', 'approved'].includes(currentStatus)) {
      return sendError(
        res,
        `Listing in ${currentStatus} status must be submitted before approval.`,
        400
      );
    }

    const business = await BusinessProfile.findById(listing.business);
    if (!business || !['approved', 'APPROVED'].includes(String(business.approvalStatus))) {
      return sendError(
        res,
        'Associated brand profile must be approved before approving or publishing this franchise listing.',
        400
      );
    }
  } else if (action === 'REJECT') {
    if (['REJECTED', 'rejected'].includes(currentStatus)) {
      return sendError(res, 'This franchise listing is already rejected.', 400);
    }
    if (['DRAFT', 'draft'].includes(currentStatus)) {
      return sendError(res, 'Draft listings must be submitted before they can be rejected.', 400);
    }
  } else if (action === 'REQUEST_CORRECTIONS') {
    if (['DRAFT', 'draft'].includes(currentStatus)) {
      return sendError(res, 'Draft listings must be submitted before requesting corrections.', 400);
    }
  }

  listing.reviewedBy = req.user!._id;
  listing.reviewedAt = new Date();

  if (action === 'APPROVE') {
    listing.status = publishImmediately ? 'PUBLISHED' : 'APPROVED';
    listing.approvedBy = req.user!._id;
    if (publishImmediately) {
      listing.publishedAt = new Date();
    }
    listing.rejectionReason = undefined;
    listing.correctionNotes = undefined;

    await NotificationService.createNotification({
      recipient: listing.ownerUser,
      title: publishImmediately ? 'Franchise Opportunity Approved & Published' : 'Franchise Opportunity Approved',
      message: `Congratulations! Your franchise opportunity "${listing.opportunityTitle || listing.tagline}" has been approved${publishImmediately ? ' and published to the investor marketplace' : '. You can now publish it to the marketplace from your dashboard'}.`,
      type: 'document_approved',
      actionUrl: `/dashboard/business`,
    });
  } else if (action === 'REJECT') {
    listing.status = 'REJECTED';
    listing.rejectionReason = trimmedRejectionReason;
    listing.correctionNotes = undefined;

    await NotificationService.createNotification({
      recipient: listing.ownerUser,
      title: 'Franchise Opportunity Review Notice',
      message: `Your franchise opportunity was not approved. Reason: ${listing.rejectionReason}`,
      type: 'application_status',
      actionUrl: `/dashboard/business`,
    });
  } else if (action === 'REQUEST_CORRECTIONS') {
    listing.status = 'UNDER_REVIEW';
    listing.correctionNotes = trimmedCorrectionNotes;
    listing.rejectionReason = undefined;

    await NotificationService.createNotification({
      recipient: listing.ownerUser,
      title: 'Corrections Requested on Franchise Opportunity',
      message: `Admin review requested updates: ${listing.correctionNotes}`,
      type: 'application_status',
      actionUrl: `/dashboard/business`,
    });
  } else {
    return sendError(res, 'Invalid action. Must be APPROVE, REJECT, or REQUEST_CORRECTIONS', 400);
  }

  await listing.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: `FRANCHISE_OPPORTUNITY_${action}`,
    entityType: 'FranchiseListing',
    entityId: listing._id.toString(),
    details: {
      action,
      rejectionReason: trimmedRejectionReason || undefined,
      correctionNotes: trimmedCorrectionNotes || undefined,
      status: listing.status,
    },
  });

  return sendSuccess(res, listing, `Opportunity review complete: ${listing.status}`);
}

export async function publishFranchiseOpportunity(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const listing = await FranchiseListing.findById(id);

  if (!listing) {
    return sendError(res, 'Franchise opportunity not found', 404);
  }

  const isOwner = listing.ownerUser.toString() === req.user!._id.toString();
  const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';

  if (!isOwner && !isAdmin) {
    return sendError(res, 'Unauthorized to publish this opportunity', 403);
  }

  const currentStatus = String(listing.status || '');
  if (currentStatus === 'PUBLISHED' || currentStatus === 'published') {
    return sendError(res, 'This opportunity is already published to the marketplace.', 400);
  }

  const isApproved = currentStatus === 'APPROVED' || currentStatus === 'approved';
  if (!isApproved) {
    return sendError(res, 'Opportunity must be approved by an administrator before it can be published.', 400);
  }

  const business = await BusinessProfile.findById(listing.business);
  if (!business || !['approved', 'APPROVED'].includes(String(business.approvalStatus))) {
    return sendError(res, 'Associated brand profile must be approved before this listing can be published.', 400);
  }

  listing.status = 'PUBLISHED';
  listing.publishedAt = new Date();
  await listing.save();

  await AuditLog.create({
    actor: req.user!._id,
    actorRole: req.user!.role,
    actorEmail: req.user!.email,
    action: 'FRANCHISE_OPPORTUNITY_PUBLISHED',
    entityType: 'FranchiseListing',
    entityId: listing._id.toString(),
  });

  if (isAdmin && !isOwner) {
    await NotificationService.createNotification({
      recipient: listing.ownerUser,
      title: 'Franchise Opportunity Published',
      message: `Your approved franchise opportunity "${listing.opportunityTitle || listing.brandName}" is now live on the Dealbranzo marketplace.`,
      type: 'document_approved',
      actionUrl: '/dashboard/business',
    });
  }

  return sendSuccess(res, listing, 'Opportunity published to investor marketplace successfully');
}

export async function toggleSaveFranchise(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const existing = await SavedFranchise.findOne({ user: req.user!._id, franchise: id });

  if (existing) {
    await SavedFranchise.deleteOne({ _id: existing._id });
    return sendSuccess(res, { isSaved: false }, 'Franchise removed from saved list');
  } else {
    await SavedFranchise.create({ user: req.user!._id, franchise: id });
    return sendSuccess(res, { isSaved: true }, 'Franchise saved to your portfolio');
  }
}

export async function getSavedFranchises(req: Request, res: Response): Promise<any> {
  const saved = await SavedFranchise.find({ user: req.user!._id })
    .populate('franchise')
    .sort({ createdAt: -1 });

  return sendSuccess(res, saved);
}

