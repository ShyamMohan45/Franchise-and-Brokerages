import { describe, it, expect } from 'vitest';
import { Request, Response } from 'express';
import { Types } from 'mongoose';
import {
  submitFranchiseOpportunity,
  reviewFranchiseOpportunity,
  publishFranchiseOpportunity,
  updateFranchiseListing,
} from '../controllers/franchiseController';
import { updateFranchiseListingStatus } from '../controllers/adminController';
import { FranchiseListing } from '../models/FranchiseListing';
import { BusinessProfile } from '../models/BusinessProfile';

function createMockReqRes(options: {
  user?: any;
  params?: any;
  body?: any;
  query?: any;
}) {
  const req = {
    user: options.user,
    params: options.params || {},
    body: options.body || {},
    query: options.query || {},
    headers: {},
  } as unknown as Request;

  let statusCode = 200;
  let responseData: any = null;

  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(data: any) {
      responseData = data;
      return this;
    },
  } as unknown as Response;

  return {
    req,
    res,
    getStatusCode: () => statusCode,
    getResponseData: () => responseData,
  };
}

describe('Phase C.3 Franchise Listing Approval Security & Status Transition Suite', () => {
  it('Rejects reviewFranchiseOpportunity from non-admin users (403)', async () => {
    const { req, res, getStatusCode } = createMockReqRes({
      user: { _id: new Types.ObjectId(), role: 'business_owner', email: 'owner@test.com' },
      params: { id: new Types.ObjectId().toString() },
      body: { action: 'APPROVE', publishImmediately: true },
    });

    await reviewFranchiseOpportunity(req, res);
    expect(getStatusCode()).toBe(403);
  });

  it('Rejects REJECT without non-empty rejectionReason and REQUEST_CORRECTIONS without correctionNotes (400)', async () => {
    const listingId = new Types.ObjectId().toString();
    const adminUser = { _id: new Types.ObjectId(), role: 'super_admin', email: 'admin@test.com' };

    const rejectRes = createMockReqRes({
      user: adminUser,
      params: { id: listingId },
      body: { action: 'REJECT', rejectionReason: '   ' },
    });
    await reviewFranchiseOpportunity(rejectRes.req, rejectRes.res);
    expect(rejectRes.getStatusCode()).toBe(400);
    expect(rejectRes.getResponseData().message).toMatch(/rejection reason is required/i);

    const corrRes = createMockReqRes({
      user: adminUser,
      params: { id: listingId },
      body: { action: 'REQUEST_CORRECTIONS', correctionNotes: '' },
    });
    await reviewFranchiseOpportunity(corrRes.req, corrRes.res);
    expect(corrRes.getStatusCode()).toBe(400);
    expect(corrRes.getResponseData().message).toMatch(/correction notes are required/i);
  });

  it('Blocks admin approval when linked BusinessProfile is not approved (400)', async () => {
    const listingId = new Types.ObjectId();
    const bizId = new Types.ObjectId();
    const origListingFind = FranchiseListing.findById;
    const origBizFind = BusinessProfile.findById;

    FranchiseListing.findById = (async () => ({
      _id: listingId,
      business: bizId,
      ownerUser: new Types.ObjectId(),
      status: 'SUBMITTED',
    })) as any;
    BusinessProfile.findById = (async () => ({
      _id: bizId,
      approvalStatus: 'under_review',
    })) as any;

    try {
      const { req, res, getStatusCode, getResponseData } = createMockReqRes({
        user: { _id: new Types.ObjectId(), role: 'admin', email: 'admin@test.com' },
        params: { id: listingId.toString() },
        body: { action: 'APPROVE', publishImmediately: true },
      });
      await reviewFranchiseOpportunity(req, res);
      expect(getStatusCode()).toBe(400);
      expect(getResponseData().message).toMatch(/brand profile must be approved/i);
    } finally {
      FranchiseListing.findById = origListingFind;
      BusinessProfile.findById = origBizFind;
    }
  });

  it('Blocks publishing unapproved or already published listings via publishFranchiseOpportunity (400)', async () => {
    const listingId = new Types.ObjectId();
    const adminId = new Types.ObjectId();
    const origListingFind = FranchiseListing.findById;

    try {
      FranchiseListing.findById = (async () => ({
        _id: listingId,
        business: new Types.ObjectId(),
        ownerUser: new Types.ObjectId(),
        status: 'DRAFT',
      })) as any;

      const draftPublish = createMockReqRes({
        user: { _id: adminId, role: 'super_admin', email: 'admin@test.com' },
        params: { id: listingId.toString() },
      });
      await publishFranchiseOpportunity(draftPublish.req, draftPublish.res);
      expect(draftPublish.getStatusCode()).toBe(400);
      expect(draftPublish.getResponseData().message).toMatch(/must be approved/i);

      FranchiseListing.findById = (async () => ({
        _id: listingId,
        business: new Types.ObjectId(),
        ownerUser: new Types.ObjectId(),
        status: 'PUBLISHED',
      })) as any;

      const dupPublish = createMockReqRes({
        user: { _id: adminId, role: 'admin', email: 'admin@test.com' },
        params: { id: listingId.toString() },
      });
      await publishFranchiseOpportunity(dupPublish.req, dupPublish.res);
      expect(dupPublish.getStatusCode()).toBe(400);
      expect(dupPublish.getResponseData().message).toMatch(/already published/i);
    } finally {
      FranchiseListing.findById = origListingFind;
    }
  });

  it('Prevents legacy PATCH /admin/franchises/:id/status from jumping SUBMITTED -> PUBLISHED without review (400)', async () => {
    const listingId = new Types.ObjectId();
    const origListingFind = FranchiseListing.findById;

    FranchiseListing.findById = (() => ({
      populate: async () => ({
        _id: listingId,
        brandName: 'TestCafe',
        ownerUser: new Types.ObjectId(),
        business: new Types.ObjectId(),
        status: 'SUBMITTED',
      }),
    })) as any;

    try {
      const { req, res, getStatusCode, getResponseData } = createMockReqRes({
        user: { _id: new Types.ObjectId(), role: 'admin', email: 'admin@test.com' },
        params: { id: listingId.toString() },
        body: { status: 'published' },
      });
      await updateFranchiseListingStatus(req, res);
      expect(getStatusCode()).toBe(400);
      expect(getResponseData().message).toMatch(/Unapproved listings cannot be published directly/i);
    } finally {
      FranchiseListing.findById = origListingFind;
    }
  });

  it('Prevents duplicate submit when listing is already SUBMITTED (400)', async () => {
    const ownerId = new Types.ObjectId();
    const origListingFind = FranchiseListing.findById;

    FranchiseListing.findById = (async () => ({
      _id: new Types.ObjectId(),
      ownerUser: ownerId,
      status: 'SUBMITTED',
    })) as any;

    try {
      const { req, res, getStatusCode } = createMockReqRes({
        user: { _id: ownerId, role: 'business_owner', email: 'owner@test.com' },
        params: { id: new Types.ObjectId().toString() },
      });
      await submitFranchiseOpportunity(req, res);
      expect(getStatusCode()).toBe(400);
    } finally {
      FranchiseListing.findById = origListingFind;
    }
  });

  it('Prevents brand owner from setting APPROVED status directly via PUT /franchises/:id (403)', async () => {
    const ownerId = new Types.ObjectId();
    const origListingFind = FranchiseListing.findById;

    FranchiseListing.findById = (async () => ({
      _id: new Types.ObjectId(),
      ownerUser: ownerId,
      status: 'DRAFT',
    })) as any;

    try {
      const { req, res, getStatusCode } = createMockReqRes({
        user: { _id: ownerId, role: 'business_owner', email: 'owner@test.com' },
        params: { id: new Types.ObjectId().toString() },
        body: { status: 'APPROVED' },
      });
      await updateFranchiseListing(req, res);
      expect(getStatusCode()).toBe(403);
    } finally {
      FranchiseListing.findById = origListingFind;
    }
  });
});
