import { describe, it, expect, vi, afterEach } from 'vitest';
import { Types } from 'mongoose';
import { deriveUnifiedApplicationStage } from '../services/workflowOrchestrationService';
import { NotificationService } from '../services/notificationService';
import { Notification } from '../models/Notification';
import {
  shortlistApplication,
  rejectApplication,
  acceptApplicationAndRequestIntro,
  assignEnquiryBroker,
} from '../controllers/applicationController';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { User } from '../models/User';

function createMockRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status: vi.fn().mockImplementation(function (this: any, code: number) {
      this.statusCode = code;
      return this;
    }),
    json: vi.fn().mockImplementation(function (this: any, payload: any) {
      this.body = payload;
      return this;
    }),
  };
  return res;
}

describe('Phase C.4B Unified Workflow & Orchestration Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. deriveUnifiedApplicationStage mapping', () => {
    it('returns Deal Room Available when DealRoom exists', () => {
      expect(
        deriveUnifiedApplicationStage({
          application: { status: 'approved_for_deal' },
          dealRoom: { _id: new Types.ObjectId() },
        })
      ).toBe('Deal Room Available');
    });

    it('returns Broker Assigned when mutually consented with active broker', () => {
      expect(
        deriveUnifiedApplicationStage({
          application: { status: 'approved_for_deal', assignedBroker: new Types.ObjectId() },
          introduction: {
            status: 'MUTUALLY_ACCEPTED',
            franchisorConsent: { consented: true, consentedAt: new Date() },
            investorConsent: { consented: true, consentedAt: new Date() },
          },
        })
      ).toBe('Broker Assigned');
    });

    it('returns Introduction Accepted when mutually consented before broker assignment', () => {
      expect(
        deriveUnifiedApplicationStage({
          application: { status: 'approved_for_deal' },
          introduction: {
            status: 'MUTUALLY_ACCEPTED',
            franchisorConsent: { consented: true, consentedAt: new Date() },
            investorConsent: { consented: true, consentedAt: new Date() },
          },
        })
      ).toBe('Introduction Accepted');
    });

    it('returns Introduction Requested when franchisor consented and investor has not yet', () => {
      expect(
        deriveUnifiedApplicationStage({
          application: { status: 'introduced_to_owner' },
          introduction: {
            status: 'ACCEPTED_BY_FRANCHISOR',
            franchisorConsent: { consented: true, consentedAt: new Date() },
            investorConsent: { consented: false },
          },
        })
      ).toBe('Introduction Requested');
    });

    it('returns Awaiting Mutual Consent when introduction is ACCEPTED_BY_INVESTOR or PENDING', () => {
      expect(
        deriveUnifiedApplicationStage({
          application: { status: 'under_review' },
          introduction: {
            status: 'ACCEPTED_BY_INVESTOR',
            franchisorConsent: { consented: false },
            investorConsent: { consented: true, consentedAt: new Date() },
          },
        })
      ).toBe('Awaiting Mutual Consent');
    });

    it('returns Rejected or Withdrawn for terminal states', () => {
      expect(deriveUnifiedApplicationStage({ application: { status: 'rejected' } })).toBe('Rejected');
      expect(deriveUnifiedApplicationStage({ application: { status: 'withdrawn' } })).toBe('Withdrawn');
    });
  });

  describe('2. Deduplicated notification helper', () => {
    it('returns existing notification safely on E11000 duplicate race', async () => {
      const recipientId = new Types.ObjectId();
      const existingDoc = { _id: new Types.ObjectId(), dedupKey: 'key_1' };
      vi.spyOn(Notification, 'findOneAndUpdate').mockRejectedValueOnce({ code: 11000 });
      vi.spyOn(Notification, 'findOne').mockResolvedValueOnce(existingDoc as any);

      const res = await NotificationService.createDeduplicatedNotification({
        dedupKey: 'key_1',
        recipient: recipientId,
        title: 'Test',
        message: 'Test message',
        type: 'broker_assigned',
      });

      expect(res).toBe(existingDoc);
    });
  });

  describe('3. Franchisor ownership & Admin-only broker assignment guards', () => {
    it('rejects cross-brand shortlist attempt with 403', async () => {
      const ownerA = new Types.ObjectId();
      const ownerB = new Types.ObjectId();
      vi.spyOn(FranchiseApplication, 'findById').mockReturnValueOnce({
        populate: vi.fn().mockResolvedValueOnce({
          _id: new Types.ObjectId(),
          businessOwnerUser: ownerA,
          franchise: { ownerUser: ownerA },
          status: 'submitted',
        }),
      } as any);

      const req: any = {
        params: { id: new Types.ObjectId().toString() },
        body: {},
        user: { _id: ownerB, role: 'business_owner' },
      };
      const res = createMockRes();
      await shortlistApplication(req, res);
      expect(res.statusCode).toBe(403);
    });

    it('rejects rejectApplication without mandatory reason (>=5 chars) with 400', async () => {
      const ownerA = new Types.ObjectId();
      vi.spyOn(FranchiseApplication, 'findById').mockReturnValueOnce({
        populate: vi.fn().mockResolvedValueOnce({
          _id: new Types.ObjectId(),
          businessOwnerUser: ownerA,
          franchise: { ownerUser: ownerA },
          status: 'submitted',
        }),
      } as any);

      const req: any = {
        params: { id: new Types.ObjectId().toString() },
        body: { reason: 'no' },
        user: { _id: ownerA, role: 'business_owner' },
      };
      const res = createMockRes();
      await rejectApplication(req, res);
      expect(res.statusCode).toBe(400);
    });

    it('prevents non-admin broker from calling assignEnquiryBroker (403)', async () => {
      const req: any = {
        params: { id: new Types.ObjectId().toString() },
        body: { brokerId: new Types.ObjectId().toString() },
        user: { _id: new Types.ObjectId(), role: 'broker', email: 'broker@test.com' },
      };
      const res = createMockRes();
      await assignEnquiryBroker(req, res);
      expect(res.statusCode).toBe(403);
    });

    it('rejects non-broker user when admin attempts assignment (400)', async () => {
      vi.spyOn(FranchiseApplication, 'findById').mockResolvedValueOnce({
        _id: new Types.ObjectId(),
      } as any);
      vi.spyOn(User, 'findOne').mockReturnValueOnce({
        select: vi.fn().mockResolvedValueOnce(null),
      } as any);

      const req: any = {
        params: { id: new Types.ObjectId().toString() },
        body: { brokerId: new Types.ObjectId().toString() },
        user: { _id: new Types.ObjectId(), role: 'admin', email: 'admin@test.com' },
      };
      const res = createMockRes();
      await assignEnquiryBroker(req, res);
      expect(res.statusCode).toBe(400);
    });

    it('prevents franchisor from accepting/introducing an application owned by another brand', async () => {
      const ownerA = new Types.ObjectId();
      const ownerB = new Types.ObjectId();
      const appDoc = {
        _id: new Types.ObjectId(),
        businessOwnerUser: ownerA,
        franchise: { ownerUser: ownerA },
        status: 'submitted',
      };
      vi.spyOn(FranchiseApplication, 'findById').mockReturnValueOnce({
        populate: vi.fn().mockReturnValueOnce({
          populate: vi.fn().mockReturnValueOnce({
            populate: vi.fn().mockResolvedValueOnce(appDoc),
          }),
        }),
      } as any);

      const req: any = {
        params: { id: new Types.ObjectId().toString() },
        body: {},
        user: { _id: ownerB, role: 'business_owner' },
      };
      const res = createMockRes();
      await acceptApplicationAndRequestIntro(req, res);
      expect(res.statusCode).toBe(403);
    });
  });
});
