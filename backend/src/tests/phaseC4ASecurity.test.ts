import { describe, it, expect, vi, afterEach } from 'vitest';
import { Types } from 'mongoose';
import {
  redactContactPII,
  hasVerifiedNdaAcceptance,
  isMutuallyConsentedIntroduction,
  isVerifiedAgreementConfirmation,
  getDealRoomNdaTerms,
} from '../utils/privacyAndAuth';
import { submitApplication } from '../controllers/applicationController';
import { updateInvestorProfile } from '../controllers/investorController';
import { respondToIntroduction } from '../controllers/introductionController';
import { acceptDealRoomNda } from '../controllers/dealRoomController';
import { downloadDocument } from '../controllers/documentController';
import { LegalDocument } from '../models/LegalDocument';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { DealRoom } from '../models/DealRoom';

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

describe('Phase C.4A Security, Privacy, RBAC & Document Isolation Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Free-Text Contact PII Redaction', () => {
    it('redacts emails, URLs, phones, and sensitive name tokens from free text', () => {
      const input =
        'Hi I am Rahul Sharma, reach me at rahul.sharma@gmail.com or +91 9876543210 or https://rahulventures.in for Cafe expansion.';
      const redacted = redactContactPII(input, ['Rahul Sharma']);
      expect(redacted).not.toContain('rahul.sharma@gmail.com');
      expect(redacted).not.toContain('9876543210');
      expect(redacted).not.toContain('https://rahulventures.in');
      expect(redacted).not.toContain('Rahul');
      expect(redacted).not.toContain('Sharma');
      expect(redacted).toContain('Cafe expansion');
    });
  });

  describe('2. Explicit Mutual Consent & NDA Verification Helpers', () => {
    it('treats legacy auto-stamped ndaSigned=true without actor/timestamp as unverified', () => {
      const legacyRoom = {
        ndaSigned: true,
        ndaSignedAt: new Date(),
      };
      expect(hasVerifiedNdaAcceptance(legacyRoom)).toBe(false);
    });

    it('requires explicit investor acceptance metadata matching current ndaVersion', () => {
      const investorId = new Types.ObjectId();
      const verifiedRoom = {
        investor: investorId,
        ndaSigned: true,
        ndaVersion: 1,
        ndaAcceptedBy: investorId,
        ndaAcceptedAt: new Date(),
        ndaParticipants: [
          {
            userId: investorId,
            role: 'investor',
            acceptedAt: new Date(),
            ndaVersion: 1,
          },
        ],
      };
      expect(hasVerifiedNdaAcceptance(verifiedRoom)).toBe(true);

      // Bumping ndaVersion invalidates prior v1 NDA acceptance until renewed
      const bumpedRoom = { ...verifiedRoom, ndaVersion: 2 };
      expect(hasVerifiedNdaAcceptance(bumpedRoom)).toBe(false);

      const terms = getDealRoomNdaTerms(bumpedRoom);
      expect(terms.version).toBe(2);
      expect(terms.clauses.length).toBeGreaterThanOrEqual(3);
    });

    it('rejects ambiguous MUTUALLY_ACCEPTED introduction missing party consent timestamps', () => {
      expect(
        isMutuallyConsentedIntroduction({
          status: 'MUTUALLY_ACCEPTED',
          franchisorConsent: { consented: true },
          investorConsent: { consented: true, consentedAt: new Date() },
        })
      ).toBe(false);

      expect(
        isMutuallyConsentedIntroduction({
          status: 'MUTUALLY_ACCEPTED',
          franchisorConsent: { consented: true, consentedAt: new Date() },
          investorConsent: { consented: true, consentedAt: new Date() },
        })
      ).toBe(true);
    });

    it('rejects agreement signatures lacking signedAt, confirmationMethod, or current version', () => {
      const uid = new Types.ObjectId();
      expect(
        isVerifiedAgreementConfirmation(
          { userId: uid, status: 'signed', signedVersion: 2 },
          2
        )
      ).toBe(false);

      expect(
        isVerifiedAgreementConfirmation(
          {
            userId: uid,
            status: 'signed',
            signedVersion: 2,
            signedAt: new Date(),
            confirmationMethod: 'platform_acknowledgement',
          },
          2
        )
      ).toBe(true);
    });
  });

  describe('3. Strict Role & Anti-Impersonation Guards', () => {
    it.each(['super_admin', 'admin', 'broker', 'business_owner', 'brand_owner'])(
      'rejects submitApplication with 403 for role %s',
      async (role) => {
        const req: any = {
          user: { _id: new Types.ObjectId(), role },
          body: { franchiseId: new Types.ObjectId().toString() },
        };
        const res = createMockRes();
        await submitApplication(req, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.body?.success).toBe(false);
      }
    );

    it.each(['super_admin', 'admin', 'broker', 'business_owner'])(
      'rejects updateInvestorProfile with 403 for role %s',
      async (role) => {
        const req: any = {
          user: { _id: new Types.ObjectId(), role },
          body: { investmentBudgetMin: 1000000 },
        };
        const res = createMockRes();
        await updateInvestorProfile(req, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.body?.success).toBe(false);
      }
    );

    it.each(['super_admin', 'admin', 'broker'])(
      'blocks respondToIntroduction ACCEPT impersonation for role %s',
      async (role) => {
        const actorId = new Types.ObjectId();
        const mockIntro = {
          _id: new Types.ObjectId(),
          assignedBroker: actorId,
          investorUser: new Types.ObjectId(),
          businessOwnerUser: new Types.ObjectId(),
          status: 'PENDING',
          investorConsent: {},
          franchisorConsent: {},
        };
        const populateChain: any = {
          populate: vi.fn(),
        };
        populateChain.populate
          .mockReturnValueOnce(populateChain)
          .mockReturnValueOnce(populateChain)
          .mockResolvedValueOnce(mockIntro);
        vi.spyOn(IntroductionRequest, 'findById').mockReturnValueOnce(populateChain);

        const req: any = {
          params: { id: new Types.ObjectId().toString() },
          user: { _id: actorId, role, email: 'staff@franchisebridge.cv' },
          body: { action: 'ACCEPT', asParty: 'investor' },
        };
        const res = createMockRes();
        await respondToIntroduction(req, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.body?.success).toBe(false);
      }
    );

    it.each(['super_admin', 'admin', 'broker'])(
      'blocks acceptDealRoomNda staff impersonation for role %s',
      async (role) => {
        const req: any = {
          params: { id: new Types.ObjectId().toString() },
          user: { _id: new Types.ObjectId(), role, email: 'staff@franchisebridge.cv' },
          body: { accepted: true },
        };
        const res = createMockRes();
        await acceptDealRoomNda(req, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.body?.success).toBe(false);
      }
    );

    it('rejects downloadDocument with 403 for approved LegalDocument when investor has no NDA/consent', async () => {
      const legalId = new Types.ObjectId();
      const businessId = new Types.ObjectId();
      vi.spyOn(LegalDocument, 'findById').mockReturnValueOnce({
        populate: vi.fn().mockResolvedValueOnce({
          _id: legalId,
          business: { _id: businessId, user: new Types.ObjectId() },
          status: 'approved',
          storageKey: 'private/legal/test-fdd.pdf',
        }),
      } as any);

      vi.spyOn(IntroductionRequest, 'find').mockReturnValueOnce({
        lean: async () => [],
      } as any);
      const roomChain: any = {
        populate: vi.fn(),
        lean: vi.fn().mockResolvedValueOnce([]),
      };
      roomChain.populate.mockReturnValue(roomChain);
      vi.spyOn(DealRoom, 'find').mockReturnValueOnce(roomChain);

      const req: any = {
        params: { id: legalId.toString() },
        query: { type: 'legal' },
        user: { _id: new Types.ObjectId(), role: 'investor', email: 'inv@test.com' },
        ip: '127.0.0.1',
      };
      const res = createMockRes();
      await downloadDocument(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.body?.success).toBe(false);
    });
  });
});
