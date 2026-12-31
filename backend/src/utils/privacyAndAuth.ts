import { Types } from 'mongoose';
import { User } from '../models/User';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { DealRoom } from '../models/DealRoom';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { BusinessProfile } from '../models/BusinessProfile';

/**
 * Redacts contact PII (emails, phone numbers, URLs, and explicit personal names)
 * from free-text fields when viewed prior to mutual introduction consent.
 */
export function redactContactPII(
  text: string | undefined | null,
  sensitiveNames: Array<string | undefined | null> = []
): string {
  if (!text || typeof text !== 'string') return '';

  let sanitized = text
    // Email addresses
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi, '[CONFIDENTIAL EMAIL]')
    // URLs / social handles
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '[CONFIDENTIAL LINK]')
    // Phone numbers (7+ digits with separators)
    .replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, '[CONFIDENTIAL PHONE]');

  const nameTokens = new Set<string>();
  for (const raw of sensitiveNames) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed.length >= 3) nameTokens.add(trimmed);
    for (const part of trimmed.split(/\s+/)) {
      const cleaned = part.replace(/[^A-Za-z0-9]/g, '');
      if (cleaned.length >= 3) nameTokens.add(cleaned);
    }
  }

  for (const token of nameTokens) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    sanitized = sanitized.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '[CONFIDENTIAL IDENTITY]');
  }

  return sanitized;
}

/**
 * Returns ObjectIds for legitimate registered investor users only
 * (excluding admin, super_admin, broker, business_owner, and brand_owner).
 */
export async function getValidInvestorUserIds(): Promise<Types.ObjectId[]> {
  return User.find({ role: 'investor' }).distinct('_id');
}

/**
 * Verifies strict mutual consent on an IntroductionRequest record.
 * Ambiguous records without explicit consent flags & timestamps for both parties return false.
 */
export function isMutuallyConsentedIntroduction(intro: any): boolean {
  if (!intro) return false;
  const statusValid =
    intro.status === 'MUTUALLY_ACCEPTED' || intro.status === 'DEAL_ROOM_CREATED';
  if (!statusValid) return false;

  const fc = intro.franchisorConsent;
  const ic = intro.investorConsent;
  return Boolean(
    fc?.consented === true &&
      fc?.consentedAt &&
      ic?.consented === true &&
      ic?.consentedAt
  );
}

/**
 * Checks whether a DealRoom has an explicit, investor-attributed NDA acceptance
 * (rejecting ambiguous legacy records where ndaSigned was auto-stamped true,
 * and preventing franchisor acceptance from unlocking investor NDA access).
 */
export function hasVerifiedNdaAcceptance(room: any): boolean {
  if (!room) return false;
  const investorId = (room.investor?._id || room.investor)?.toString();
  const expectedVersion = Number(room.ndaVersion || 1);
  const participants = Array.isArray(room.ndaParticipants) ? room.ndaParticipants : [];
  if (participants.length > 0 && investorId) {
    const investorEntries = participants.filter(
      (p: any) => p?.userId?.toString() === investorId && p?.role === 'investor'
    );
    if (investorEntries.length > 0) {
      return investorEntries.some(
        (p: any) => Boolean(p?.acceptedAt) && Number(p?.ndaVersion || 1) === expectedVersion
      );
    }
  }
  return Boolean(
    expectedVersion <= 1 &&
      room.ndaSigned === true &&
      room.ndaAcceptedBy &&
      room.ndaAcceptedAt &&
      (!investorId || room.ndaAcceptedBy.toString() === investorId)
  );
}

/**
 * Canonical Confidentiality & Non-Disclosure Agreement (NDA) terms returned
 * before explicit investor acceptance across web and mobile Deal Rooms.
 */
export function getDealRoomNdaTerms(room: any) {
  const version = Number(room?.ndaVersion || 1);
  const brandName = room?.franchiseListing?.brandName || room?.roomName || 'the Franchisor Brand';
  const targetTerritory = room?.targetTerritory || 'Designated Territory';

  return {
    version,
    title: `FranchiseBridge Mutual Confidentiality & Non-Disclosure Agreement (v${version})`,
    brandName,
    targetTerritory,
    summary: `This Confidentiality NDA governs your private evaluation of ${brandName} (${targetTerritory}) within Deal Room ${room?._id?.toString() || ''}. Acceptance is restricted to this specific opportunity and NDA version v${version}.`,
    clauses: [
      {
        heading: '1. Confidential Information Scope',
        body: `Includes all Franchise Disclosure Documents (FDDs), audited financial statements, unit economics, operational SOPs, store P&Ls, territory analyses, and commercial agreements disclosed by ${brandName} inside this Deal Room.`,
      },
      {
        heading: '2. Strict Non-Disclosure & Permitted Purpose',
        body: 'The Investor shall use Confidential Information solely to evaluate acquiring a franchise license for the named brand and territory, and shall not copy, redistribute, or share files with competing operators or unauthorized third parties.',
      },
      {
        heading: '3. Deal & Version Specificity',
        body: `Your explicit acceptance binds your account strictly to Deal Room ${room?._id?.toString() || ''}, the specified brand entity, and NDA Terms v${version}. It grants zero access to unrelated brands, deals, or internal brokerage notes.`,
      },
      {
        heading: '4. Audit Trail & Revocation',
        body: 'All NDA acceptances, document previews, and downloads are logged with timestamp, actor ID, and version. If updated NDA terms (v>1) are issued, renewed acceptance is required prior to accessing confidential records.',
      },
    ],
  };
}

/**
 * Checks whether a DealRoom agreement confirmation participant entry is explicit & non-ambiguous.
 */
export function isVerifiedAgreementConfirmation(participant: any, currentVersion: number): boolean {
  if (!participant) return false;
  return Boolean(
    participant.userId &&
      participant.status === 'signed' &&
      Number(participant.signedVersion || 0) === Number(currentVersion) &&
      participant.signedAt &&
      participant.confirmationMethod
  );
}

/**
 * Helper to look up whether (franchiseId, investorUserId) has a verified mutually accepted introduction.
 */
export async function hasMutualConsentBetweenParties(params: {
  franchiseId?: Types.ObjectId | string | null;
  businessId?: Types.ObjectId | string | null;
  investorUserId: Types.ObjectId | string;
  businessOwnerUserId?: Types.ObjectId | string | null;
}): Promise<boolean> {
  const query: any = {
    investorUser: params.investorUserId,
    status: { $in: ['MUTUALLY_ACCEPTED', 'DEAL_ROOM_CREATED'] },
  };
  if (params.franchiseId) query.franchise = params.franchiseId;
  if (params.businessId) query.business = params.businessId;
  if (params.businessOwnerUserId) query.businessOwnerUser = params.businessOwnerUserId;

  const intro = await IntroductionRequest.findOne(query).lean();
  return isMutuallyConsentedIntroduction(intro);
}

/**
 * Centralized fail-closed authorization check for confidential Brand / FDD / SOP documents.
 */
export async function authorizeBusinessDocumentAccess(params: {
  user: { _id: Types.ObjectId | string; role: string };
  businessId?: Types.ObjectId | string | null;
  businessOwnerUserId?: Types.ObjectId | string | null;
  authorId?: Types.ObjectId | string | null;
}): Promise<{ allowed: boolean; reason?: string }> {
  const userId = params.user._id.toString();
  const role = params.user.role;

  if (role === 'admin' || role === 'super_admin') {
    return { allowed: true };
  }

  if (params.authorId && params.authorId.toString() === userId) {
    return { allowed: true };
  }

  if (role === 'business_owner' || role === 'brand_owner') {
    if (params.businessOwnerUserId && params.businessOwnerUserId.toString() === userId) {
      return { allowed: true };
    }
    if (params.businessId) {
      const ownsBiz = await BusinessProfile.exists({ _id: params.businessId, user: userId });
      if (ownsBiz) return { allowed: true };
    }
    return { allowed: false, reason: 'Access denied. You do not own this brand document.' };
  }

  if (role === 'broker') {
    const dealMatch = params.businessOwnerUserId
      ? await BrokerageDeal.exists({
          businessOwner: params.businessOwnerUserId,
          assignedBroker: userId,
        })
      : null;
    if (dealMatch) return { allowed: true };

    const roomMatch = params.businessOwnerUserId
      ? await DealRoom.exists({
          $and: [
            { $or: [{ franchisor: params.businessOwnerUserId }, { businessOwner: params.businessOwnerUserId }] },
            { $or: [{ assignedBroker: userId }, { broker: userId }] },
          ],
        })
      : null;
    if (roomMatch) return { allowed: true };

    const introMatch = params.businessId
      ? await IntroductionRequest.exists({ business: params.businessId, assignedBroker: userId })
      : null;
    if (introMatch) return { allowed: true };

    return {
      allowed: false,
      reason: 'Access denied. Only brokers assigned to this brand deal or introduction may access confidential documents.',
    };
  }

  if (role === 'investor') {
    if (!params.businessId) {
      return { allowed: false, reason: 'Confidential document lacks brand association.' };
    }

    let ownerUserId = params.businessOwnerUserId;
    if (!ownerUserId) {
      const biz = await BusinessProfile.findById(params.businessId).select('user').lean();
      ownerUserId = biz?.user;
    }

    if (!ownerUserId) {
      return { allowed: false, reason: 'Associated brand owner could not be verified.' };
    }

    const [intros, rooms] = await Promise.all([
      IntroductionRequest.find({
        business: params.businessId,
        investorUser: userId,
        status: { $in: ['MUTUALLY_ACCEPTED', 'DEAL_ROOM_CREATED'] },
      }).lean(),
      DealRoom.find({
        investor: userId,
        ndaSigned: true,
        ndaAcceptedBy: userId,
        ndaAcceptedAt: { $exists: true, $ne: null },
      })
        .populate('franchiseListing', 'business')
        .populate('introduction', 'business')
        .lean(),
    ]);

    const hasValidConsent = intros.some((intro) => isMutuallyConsentedIntroduction(intro));
    if (!hasValidConsent) {
      return {
        allowed: false,
        reason: 'Access denied. Mutual introduction consent for this brand is required.',
      };
    }

    const introIds = new Set(intros.map((i: any) => i._id.toString()));
    const targetBizId = params.businessId.toString();
    const matchingVerifiedRoom = rooms.find((room: any) => {
      if (!hasVerifiedNdaAcceptance(room)) return false;
      const roomBizId =
        room.franchiseListing?.business?.toString() ||
        room.introduction?.business?.toString();
      const roomIntroId = (room.introduction?._id || room.introduction)?.toString();
      return (roomBizId && roomBizId === targetBizId) || (roomIntroId && introIds.has(roomIntroId));
    });

    if (!matchingVerifiedRoom) {
      return {
        allowed: false,
        reason: 'Access denied. Explicit confidentiality NDA acceptance in this specific brand Deal Room is required.',
      };
    }

    return { allowed: true };
  }

  return { allowed: false, reason: 'Access denied.' };
}

/**
 * Returns the exact set of BusinessProfile ObjectIds an investor is authorized to inspect FDD/SOP docs for.
 */
export async function getAuthorizedInvestorBusinessIds(investorUserId: string): Promise<string[]> {
  const [consentedIntros, verifiedRooms] = await Promise.all([
    IntroductionRequest.find({
      investorUser: investorUserId,
      status: { $in: ['MUTUALLY_ACCEPTED', 'DEAL_ROOM_CREATED'] },
    }).lean(),
    DealRoom.find({
      investor: investorUserId,
      ndaSigned: true,
      ndaAcceptedBy: investorUserId,
      ndaAcceptedAt: { $exists: true, $ne: null },
    })
      .populate('franchiseListing', 'business')
      .populate('introduction', 'business')
      .lean(),
  ]);

  if (consentedIntros.length === 0 || verifiedRooms.length === 0) {
    return [];
  }

  const ndaBizIds = new Set<string>();
  const ndaIntroIds = new Set<string>();
  for (const room of verifiedRooms as any[]) {
    if (!hasVerifiedNdaAcceptance(room)) continue;
    const roomBizId =
      room.franchiseListing?.business?.toString() ||
      room.introduction?.business?.toString();
    if (roomBizId) ndaBizIds.add(roomBizId);
    const introRef = (room.introduction?._id || room.introduction)?.toString();
    if (introRef) ndaIntroIds.add(introRef);
  }

  const authorizedBizIds = new Set<string>();
  for (const intro of consentedIntros) {
    if (!isMutuallyConsentedIntroduction(intro)) continue;
    const bizId = intro.business?.toString();
    if (bizId && (ndaIntroIds.has(intro._id.toString()) || ndaBizIds.has(bizId))) {
      authorizedBizIds.add(bizId);
    }
  }

  return Array.from(authorizedBizIds);
}

/**
 * Returns BusinessProfile ObjectIds tied to active Deals, DealRooms, or Introductions assigned to a broker.
 */
export async function getAssignedBrokerBusinessIds(brokerUserId: string): Promise<string[]> {
  const [intros, deals, rooms] = await Promise.all([
    IntroductionRequest.find({ assignedBroker: brokerUserId }).select('business').lean(),
    BrokerageDeal.find({ assignedBroker: brokerUserId }).select('businessOwner').lean(),
    DealRoom.find({ $or: [{ assignedBroker: brokerUserId }, { broker: brokerUserId }] })
      .select('franchisor businessOwner')
      .lean(),
  ]);

  const bizIds = new Set<string>(
    intros.map((i) => i.business?.toString()).filter(Boolean) as string[]
  );

  const ownerIds = Array.from(
    new Set(
      [
        ...deals.map((d) => d.businessOwner?.toString()),
        ...rooms.map((r) => (r.franchisor || r.businessOwner)?.toString()),
      ].filter(Boolean) as string[]
    )
  );

  if (ownerIds.length > 0) {
    const ownedBusinesses = await BusinessProfile.find({ user: { $in: ownerIds } })
      .select('_id')
      .lean();
    for (const b of ownedBusinesses) {
      bizIds.add(b._id.toString());
    }
  }

  return Array.from(bizIds);
}
