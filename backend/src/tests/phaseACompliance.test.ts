import { describe, it, expect } from 'vitest';
import { Types } from 'mongoose';
import { registerSchema } from '../validators/authValidators';
import {
  hasAllRequiredConfirmations,
  invalidateAgreementConfirmations,
} from '../utils/dealCompliance';
import { PUBLISHED_LISTING_STATUSES } from '../controllers/matchingEngineController';

describe('Phase A Critical Security & Business Workflow Fixes', () => {
  describe('Fix 1: Public Registration Role Allowlist', () => {
    it('allows investor and business_owner roles', () => {
      const inv = registerSchema.safeParse({
        email: 'investor@example.com',
        password: 'Password123!',
        fullName: 'Investor User',
        role: 'investor',
      });
      const owner = registerSchema.safeParse({
        email: 'owner@example.com',
        password: 'Password123!',
        fullName: 'Owner User',
        role: 'business_owner',
      });
      expect(inv.success).toBe(true);
      expect(owner.success).toBe(true);
    });

    it('rejects privileged roles (admin, super_admin, broker, guest, brand_owner)', () => {
      for (const privilegedRole of ['admin', 'super_admin', 'broker', 'guest', 'brand_owner']) {
        const res = registerSchema.safeParse({
          email: `${privilegedRole}@example.com`,
          password: 'Password123!',
          fullName: 'Attempted Privileged',
          role: privilegedRole,
        });
        expect(res.success).toBe(false);
      }
    });
  });

  describe('Fix 2: Canonical Published Listing Status Filter', () => {
    it('includes canonical PUBLISHED uppercase status cleanly', () => {
      expect(PUBLISHED_LISTING_STATUSES).toContain('PUBLISHED');
      expect(PUBLISHED_LISTING_STATUSES).not.toContain('DRAFT');
      expect(PUBLISHED_LISTING_STATUSES).not.toContain('REJECTED');
    });
  });

  describe('Fix 5: Multi-Party Agreement Confirmation & Version Invalidation', () => {
    const investorId = new Types.ObjectId();
    const franchisorId = new Types.ObjectId();
    const brokerId = new Types.ObjectId();

    const makeRoom = (): any => ({
      _id: new Types.ObjectId(),
      investor: investorId,
      franchisor: franchisorId,
      businessOwner: franchisorId,
      broker: brokerId,
      assignedBroker: brokerId,
      stage: 'out_for_signature',
      signatureRequest: {
        status: 'out_for_signature',
        documentTitle: 'Master Franchise Agreement',
        documentUrl: '',
        agreementVersion: 1,
        requireBrokerApproval: false,
        acknowledgmentType: 'INTERNAL_PLATFORM_ACKNOWLEDGMENT',
        participants: [
          {
            role: 'investor',
            userId: investorId,
            name: 'Investor',
            email: 'inv@test.com',
            status: 'signed',
            signedVersion: 1,
            signedAt: new Date(),
            confirmationMethod: 'platform_acknowledgement',
          },
          {
            role: 'brand_owner',
            userId: franchisorId,
            name: 'Franchisor',
            email: 'fran@test.com',
            status: 'pending',
          },
        ],
        invalidationHistory: [],
      },
    });

    it('never considers bilateral agreement finalized with only one party signed', () => {
      const room = makeRoom();
      expect(hasAllRequiredConfirmations(room)).toBe(false);
    });

    it('confirms only when both Investor and Franchisor sign the current version', () => {
      const room = makeRoom();
      room.signatureRequest.participants[1].status = 'signed';
      room.signatureRequest.participants[1].signedVersion = 1;
      room.signatureRequest.participants[1].signedAt = new Date();
      room.signatureRequest.participants[1].confirmationMethod = 'platform_acknowledgement';
      expect(hasAllRequiredConfirmations(room)).toBe(true);
    });

    it('enforces broker signature only when requireBrokerApproval policy is enabled', () => {
      const room = makeRoom();
      room.signatureRequest.requireBrokerApproval = true;
      room.signatureRequest.participants[1].status = 'signed';
      room.signatureRequest.participants[1].signedVersion = 1;
      room.signatureRequest.participants[1].signedAt = new Date();
      room.signatureRequest.participants[1].confirmationMethod = 'platform_acknowledgement';
      room.signatureRequest.participants.push({
        role: 'broker',
        userId: brokerId,
        name: 'Broker',
        email: 'broker@test.com',
        status: 'pending',
      });
      expect(hasAllRequiredConfirmations(room)).toBe(false);

      room.signatureRequest.participants[2].status = 'signed';
      room.signatureRequest.participants[2].signedVersion = 1;
      room.signatureRequest.participants[2].signedAt = new Date();
      room.signatureRequest.participants[2].confirmationMethod = 'platform_acknowledgement';
      expect(hasAllRequiredConfirmations(room)).toBe(true);
    });

    it('invalidates prior confirmations and bumps agreementVersion when agreement updates', () => {
      const room = makeRoom();
      const result = invalidateAgreementConfirmations(
        room,
        franchisorId,
        'Uploaded v2 draft with revised royalty schedule',
        new Types.ObjectId(),
        2,
        'Master Franchise Agreement v2'
      );

      expect(result.hadPriorConfirmations).toBe(true);
      expect(result.previousVersion).toBe(1);
      expect(result.newVersion).toBe(2);
      expect(room.signatureRequest.agreementVersion).toBe(2);
      expect(room.signatureRequest.participants.every((p: any) => p.status === 'pending')).toBe(true);
      expect(room.signatureRequest.invalidationHistory).toHaveLength(1);
      expect(hasAllRequiredConfirmations(room)).toBe(false);
    });
  });
});
