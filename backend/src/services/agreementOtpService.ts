import crypto from 'crypto';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { AgreementOtpChallenge, IAgreementOtpChallenge } from '../models/AgreementOtpChallenge';
import { RateLimitBucket } from '../models/RateLimitBucket';
import { IDealDocument } from '../models/DealDocument';
import { IDealRoom, ISignatureParticipant } from '../models/DealRoom';
import { IDueDiligenceChecklist } from '../models/DueDiligenceChecklist';

export const AGREEMENT_OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
export const AGREEMENT_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const AGREEMENT_OTP_MAX_ATTEMPTS = 5;
export const AGREEMENT_OTP_MAX_RESENDS_PER_WINDOW = 5;
export const AGREEMENT_OTP_RESEND_WINDOW_MS = 60 * 60 * 1000; // 1 hour

const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_REQUESTS = 20;
const ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
const ACCOUNT_MAX_REQUESTS = 15;

async function checkPersistentSlidingBucket(
  key: string,
  windowMs: number,
  maxRequests: number,
  nowMs: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  if (!key) return { allowed: true, retryAfterSeconds: 0 };
  const now = new Date(nowMs);
  const windowCutoff = new Date(nowMs - windowMs);
  const expiresAt = new Date(nowMs + windowMs);

  // Reset expired window atomically if windowStart <= windowCutoff, otherwise increment
  await RateLimitBucket.updateOne(
    { key, windowStart: { $lte: windowCutoff } },
    { $set: { count: 0, windowStart: now, expiresAt } }
  );

  const updated = await RateLimitBucket.findOneAndUpdate(
    { key },
    {
      $inc: { count: 1 },
      $setOnInsert: { windowStart: now },
      $set: { expiresAt },
    },
    { upsert: true, new: true }
  );

  if (updated && updated.count > maxRequests) {
    const windowEndMs = new Date(updated.windowStart).getTime() + windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export async function clearAgreementOtpRateLimitBucketsForTest(): Promise<void> {
  try {
    await RateLimitBucket.deleteMany({ key: /^otp_/ });
  } catch {
    // Ignore if DB not connected
  }
}

export async function checkOtpAccountAndIpRateLimit(
  userId: string,
  ipAddress?: string,
  nowMs = Date.now()
): Promise<
  | { allowed: true }
  | { allowed: false; code: string; message: string; retryAfterSeconds: number }
> {
  const acctCheck = await checkPersistentSlidingBucket(
    `otp_acct:${userId}`,
    ACCOUNT_WINDOW_MS,
    ACCOUNT_MAX_REQUESTS,
    nowMs
  );
  if (!acctCheck.allowed) {
    return {
      allowed: false,
      code: 'OTP_ACCOUNT_RATE_LIMITED',
      message: `Too many verification code requests for this account. Please wait ${acctCheck.retryAfterSeconds}s before trying again.`,
      retryAfterSeconds: acctCheck.retryAfterSeconds,
    };
  }

  const normalizedIp = String(ipAddress || '').trim();
  if (normalizedIp && env.NODE_ENV !== 'test') {
    const ipCheck = await checkPersistentSlidingBucket(
      `otp_ip:${normalizedIp}`,
      IP_WINDOW_MS,
      IP_MAX_REQUESTS,
      nowMs
    );
    if (!ipCheck.allowed) {
      return {
        allowed: false,
        code: 'OTP_IP_RATE_LIMITED',
        message: `Too many verification code requests from this network. Please wait ${ipCheck.retryAfterSeconds}s before trying again.`,
        retryAfterSeconds: ipCheck.retryAfterSeconds,
      };
    }
  }

  return { allowed: true };
}

export function getAgreementOtpSecret(): string {
  const configured = String(env.AGREEMENT_OTP_SECRET || '').trim();
  if (configured.length >= 32) {
    return configured;
  }
  if (env.NODE_ENV === 'production') {
    const err: any = new Error(
      'AGREEMENT_OTP_SECRET is not configured in production environment.'
    );
    err.statusCode = 500;
    err.code = 'OTP_SECRET_NOT_CONFIGURED';
    throw err;
  }
  return crypto
    .createHmac('sha256', env.JWT_SECRET || 'franchisebridge-dev-secret')
    .update('franchisebridge-agreement-otp-dev-domain')
    .digest('hex');
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function hashAgreementOtp(challengeId: string, otpCode: string): string {
  const secret = getAgreementOtpSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${challengeId}:${otpCode.trim()}`)
    .digest('hex');
}

export function verifyAgreementOtpHash(
  challengeId: string,
  otpCode: string,
  storedHash: string
): boolean {
  if (!storedHash || !/^[a-f0-9]{64}$/i.test(storedHash)) return false;
  const computed = hashAgreementOtp(challengeId, otpCode);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function maskEmailAddress(email: string): string {
  const trimmed = String(email || '').trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

export function computeAgreementPrerequisiteRevision(params: {
  room: Pick<IDealRoom, '_id' | 'ndaSigned' | 'ndaStatus' | 'ndaVersion' | 'ndaAcceptedAt' | 'signatureRequest' | 'assignedBroker' | 'broker'>;
  agreementDoc: Pick<IDealDocument, '_id' | 'status' | 'currentVersion' | 'contentHash' | 'approvedVersion' | 'approvedContentHash'>;
  checklist?: Pick<IDueDiligenceChecklist, 'items'> | null;
  requiredParticipants: Pick<ISignatureParticipant, 'userId' | 'role' | 'email'>[];
}): string {
  const mandatoryItems = (params.checklist?.items || [])
    .filter((i) => i.isMandatory)
    .map((i) => ({
      itemId: i.itemId,
      status: i.status,
      verifiedAt: i.verifiedAt ? new Date(i.verifiedAt).toISOString() : '',
      evidenceIds: (i.evidenceDocuments || []).map((id) => id.toString()).sort(),
      snapshot: (i.approvedEvidenceSnapshot || [])
        .map((s) => ({
          id: s.documentId.toString(),
          v: s.documentVersion,
          h: s.contentHash,
          p: s.assignedPillar || '',
          a: [...(s.authorizedAdditionalPillars || [])].sort(),
        }))
        .sort((x, y) => x.id.localeCompare(y.id)),
    }))
    .sort((a, b) => a.itemId.localeCompare(b.itemId));

  const participants = [...params.requiredParticipants]
    .map((p) => `${p.userId.toString()}:${p.role}:${String(p.email || '').toLowerCase()}`)
    .sort();

  const payload = {
    roomId: params.room._id.toString(),
    ndaSigned: Boolean(params.room.ndaSigned || params.room.ndaStatus === 'accepted'),
    ndaVersion: params.room.ndaVersion || 1,
    assignedBroker: (params.room.assignedBroker || params.room.broker || '').toString(),
    agreementVersion: params.room.signatureRequest?.agreementVersion || 1,
    docId: params.agreementDoc._id.toString(),
    docStatus: params.agreementDoc.status,
    docVersion: params.agreementDoc.currentVersion,
    docHash: params.agreementDoc.contentHash,
    docApprovedVersion: params.agreementDoc.approvedVersion,
    docApprovedHash: params.agreementDoc.approvedContentHash,
    participants,
    mandatoryItems,
  };

  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function invalidateAgreementOtpsForRoom(
  dealRoomId: Types.ObjectId | string,
  reason: string
): Promise<number> {
  const res = await AgreementOtpChallenge.updateMany(
    {
      dealRoom: dealRoomId,
      status: { $in: ['pending', 'verifying'] },
    },
    {
      $set: {
        status: 'invalidated',
        invalidatedAt: new Date(),
        invalidatedReason: reason,
      },
    }
  );
  return res.modifiedCount || 0;
}

export async function getActiveOtpMetadataForViewer(
  dealRoomId: Types.ObjectId | string,
  userId: Types.ObjectId | string
): Promise<{
  challengeId: string;
  maskedEmail: string;
  expiresAt: string;
  resendAvailableAt: string;
  attemptsRemaining: number;
  resendsRemaining: number;
} | null> {
  const now = new Date();
  const challenge = await AgreementOtpChallenge.findOne({
    dealRoom: dealRoomId,
    userId,
    status: 'pending',
    expiresAt: { $gt: now },
  })
    .sort({ createdAt: -1 })
    .select('_id maskedEmail expiresAt resendAvailableAt attempts maxAttempts resendsInWindow windowStartedAt')
    .lean();

  if (!challenge) return null;
  const windowActive =
    now.getTime() - new Date(challenge.windowStartedAt).getTime() < AGREEMENT_OTP_RESEND_WINDOW_MS;
  const usedResends = windowActive ? Number(challenge.resendsInWindow || 0) : 0;

  return {
    challengeId: challenge._id.toString(),
    maskedEmail: challenge.maskedEmail,
    expiresAt: new Date(challenge.expiresAt).toISOString(),
    resendAvailableAt: new Date(challenge.resendAvailableAt).toISOString(),
    attemptsRemaining: Math.max(0, Number(challenge.maxAttempts || 5) - Number(challenge.attempts || 0)),
    resendsRemaining: Math.max(0, AGREEMENT_OTP_MAX_RESENDS_PER_WINDOW - usedResends),
  };
}

export async function createAgreementOtpChallenge(params: {
  dealRoomId: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  role: string;
  email: string;
  agreementVersion: number;
  agreementDocumentId: Types.ObjectId | string;
  agreementDocumentVersion: number;
  agreementDocumentHash: string;
  prerequisiteRevision: string;
  requestIp?: string;
  now?: Date;
}): Promise<
  | {
      ok: true;
      challenge: IAgreementOtpChallenge;
      otpCode: string;
      maskedEmail: string;
      resendsRemaining: number;
    }
  | {
      ok: false;
      statusCode: number;
      code: string;
      message: string;
      retryAfterSeconds?: number;
    }
> {
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const normalizedEmail = String(params.email || '').trim().toLowerCase();
  const maskedEmail = maskEmailAddress(normalizedEmail);

  // Validate OTP secret is configured in production before issuing
  getAgreementOtpSecret();

  // Check latest challenge for cooldown & resend window
  const latest = await AgreementOtpChallenge.findOne({
    dealRoom: params.dealRoomId,
    userId: params.userId,
  })
    .sort({ createdAt: -1 })
    .lean();

  let windowStartedAt = now;
  let resendsInWindow = 0;

  if (latest) {
    const latestResendAt = new Date(latest.resendAvailableAt).getTime();
    if (latest.status === 'pending' && latestResendAt > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((latestResendAt - nowMs) / 1000));
      return {
        ok: false,
        statusCode: 429,
        code: 'OTP_RESEND_COOLDOWN',
        message: `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
        retryAfterSeconds,
      };
    }

    const latestWindowStart = new Date(latest.windowStartedAt).getTime();
    if (nowMs - latestWindowStart < AGREEMENT_OTP_RESEND_WINDOW_MS) {
      windowStartedAt = new Date(latestWindowStart);
      resendsInWindow = Number(latest.resendsInWindow || 0) + 1;
      if (resendsInWindow > AGREEMENT_OTP_MAX_RESENDS_PER_WINDOW) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((latestWindowStart + AGREEMENT_OTP_RESEND_WINDOW_MS - nowMs) / 1000)
        );
        return {
          ok: false,
          statusCode: 429,
          code: 'OTP_RESEND_LIMIT_EXCEEDED',
          message: `Maximum verification code resend limit (${AGREEMENT_OTP_MAX_RESENDS_PER_WINDOW}) reached. Please try again later.`,
          retryAfterSeconds,
        };
      }
    }
  }

  // Invalidate any prior active challenges for this participant in this room
  await AgreementOtpChallenge.updateMany(
    {
      dealRoom: params.dealRoomId,
      userId: params.userId,
      status: { $in: ['pending', 'verifying'] },
    },
    {
      $set: {
        status: 'invalidated',
        invalidatedAt: now,
        invalidatedReason: 'Superseded by a newly requested verification code.',
      },
    }
  );

  const challengeId = new Types.ObjectId();
  const otpCode = generateSixDigitOtp();
  const otpHash = hashAgreementOtp(challengeId.toString(), otpCode);

  const challenge = await AgreementOtpChallenge.create({
    _id: challengeId,
    dealRoom: params.dealRoomId,
    userId: params.userId,
    role: params.role,
    email: normalizedEmail,
    maskedEmail,
    otpHash,
    agreementVersion: params.agreementVersion,
    agreementDocumentId: params.agreementDocumentId,
    agreementDocumentVersion: params.agreementDocumentVersion,
    agreementDocumentHash: params.agreementDocumentHash,
    prerequisiteRevision: params.prerequisiteRevision,
    status: 'pending',
    attempts: 0,
    maxAttempts: AGREEMENT_OTP_MAX_ATTEMPTS,
    expiresAt: new Date(nowMs + AGREEMENT_OTP_EXPIRY_MS),
    resendAvailableAt: new Date(nowMs + AGREEMENT_OTP_RESEND_COOLDOWN_MS),
    windowStartedAt,
    resendsInWindow,
    requestIp: params.requestIp,
  });

  return {
    ok: true,
    challenge,
    otpCode,
    maskedEmail,
    resendsRemaining: Math.max(0, AGREEMENT_OTP_MAX_RESENDS_PER_WINDOW - resendsInWindow),
  };
}

export async function verifyAndClaimAgreementOtp(params: {
  dealRoomId: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  email: string;
  otpCode: string;
  agreementVersion: number;
  agreementDocumentId: string;
  agreementDocumentVersion: number;
  agreementDocumentHash: string;
  prerequisiteRevision: string;
  verifyIp?: string;
  now?: Date;
}): Promise<
  | { ok: true; challengeId: Types.ObjectId }
  | { ok: false; statusCode: number; code: string; message: string; attemptsRemaining?: number }
> {
  const now = params.now || new Date();
  const cleanCode = String(params.otpCode || '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_OTP_FORMAT',
      message: 'A valid 6-digit email verification code is required.',
    };
  }

  const normalizedEmail = String(params.email || '').trim().toLowerCase();
  const candidate = await AgreementOtpChallenge.findOne({
    dealRoom: params.dealRoomId,
    userId: params.userId,
    status: 'pending',
  })
    .sort({ createdAt: -1 })
    .select('+otpHash');

  if (!candidate) {
    // Check if there was a recently consumed/invalidated/locked challenge for better UX
    const latestAny = await AgreementOtpChallenge.findOne({
      dealRoom: params.dealRoomId,
      userId: params.userId,
    })
      .sort({ createdAt: -1 })
      .select('status invalidatedReason')
      .lean();

    if (latestAny?.status === 'consumed') {
      return {
        ok: false,
        statusCode: 409,
        code: 'OTP_ALREADY_USED',
        message: 'This verification code has already been used. Request a new code if needed.',
      };
    }
    if (latestAny?.status === 'locked') {
      return {
        ok: false,
        statusCode: 429,
        code: 'OTP_MAX_ATTEMPTS_EXCEEDED',
        message: 'Maximum OTP verification attempts exceeded. Please request a new verification code.',
        attemptsRemaining: 0,
      };
    }
    if (latestAny?.status === 'invalidated') {
      return {
        ok: false,
        statusCode: 422,
        code: 'OTP_INVALIDATED',
        message:
          latestAny.invalidatedReason ||
          'Your previous verification code was invalidated due to agreement or prerequisite changes. Please request a new code.',
      };
    }

    return {
      ok: false,
      statusCode: 422,
      code: 'OTP_NOT_REQUESTED',
      message: 'Please request an email verification code before confirming the agreement.',
    };
  }

  if (candidate.expiresAt.getTime() <= now.getTime()) {
    await AgreementOtpChallenge.updateOne(
      { _id: candidate._id, status: 'pending' },
      { $set: { status: 'expired' } }
    );
    return {
      ok: false,
      statusCode: 422,
      code: 'OTP_EXPIRED',
      message: 'Your verification code has expired. Please request a new 6-digit code.',
    };
  }

  if (
    candidate.email !== normalizedEmail ||
    Number(candidate.agreementVersion) !== Number(params.agreementVersion) ||
    candidate.agreementDocumentId.toString() !== params.agreementDocumentId ||
    Number(candidate.agreementDocumentVersion) !== Number(params.agreementDocumentVersion) ||
    String(candidate.agreementDocumentHash).toLowerCase() !== String(params.agreementDocumentHash).toLowerCase() ||
    candidate.prerequisiteRevision !== params.prerequisiteRevision
  ) {
    await AgreementOtpChallenge.updateOne(
      { _id: candidate._id, status: 'pending' },
      {
        $set: {
          status: 'invalidated',
          invalidatedAt: now,
          invalidatedReason: 'Agreement draft, email, or prerequisite state changed since OTP was issued.',
        },
      }
    );
    return {
      ok: false,
      statusCode: 422,
      code: 'OTP_PREREQUISITES_CHANGED',
      message:
        'Agreement draft, email, or due diligence prerequisites changed since this OTP was issued. Please request a new verification code.',
    };
  }

  if (candidate.attempts >= candidate.maxAttempts) {
    await AgreementOtpChallenge.updateOne(
      { _id: candidate._id, status: 'pending' },
      { $set: { status: 'locked' } }
    );
    return {
      ok: false,
      statusCode: 429,
      code: 'OTP_MAX_ATTEMPTS_EXCEEDED',
      message: 'Maximum OTP verification attempts exceeded. Please request a new verification code.',
      attemptsRemaining: 0,
    };
  }

  const hashMatches = verifyAgreementOtpHash(
    candidate._id.toString(),
    cleanCode,
    candidate.otpHash
  );

  if (!hashMatches) {
    const updated = await AgreementOtpChallenge.findOneAndUpdate(
      { _id: candidate._id, status: 'pending' },
      { $inc: { attempts: 1 } },
      { new: true }
    );
    const nextAttempts = updated?.attempts || candidate.attempts + 1;
    const remaining = Math.max(0, candidate.maxAttempts - nextAttempts);
    if (remaining === 0) {
      await AgreementOtpChallenge.updateOne(
        { _id: candidate._id, status: 'pending' },
        { $set: { status: 'locked' } }
      );
      return {
        ok: false,
        statusCode: 429,
        code: 'OTP_MAX_ATTEMPTS_EXCEEDED',
        message: 'Incorrect verification code. Maximum attempts exceeded — please request a new code.',
        attemptsRemaining: 0,
      };
    }
    return {
      ok: false,
      statusCode: 422,
      code: 'OTP_INVALID',
      message: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      attemptsRemaining: remaining,
    };
  }

  // Atomic single-use claim: only one concurrent request can transition pending -> verifying
  const claimed = await AgreementOtpChallenge.findOneAndUpdate(
    {
      _id: candidate._id,
      status: 'pending',
      expiresAt: { $gt: now },
      attempts: { $lt: candidate.maxAttempts },
      prerequisiteRevision: params.prerequisiteRevision,
    },
    {
      $set: {
        status: 'verifying',
        verifyIp: params.verifyIp,
      },
    },
    { new: true }
  );

  if (!claimed) {
    return {
      ok: false,
      statusCode: 409,
      code: 'OTP_ALREADY_USED',
      message: 'This verification code has already been used or invalidated.',
    };
  }

  return { ok: true, challengeId: claimed._id };
}

export async function markAgreementOtpConsumed(
  challengeId: Types.ObjectId | string
): Promise<void> {
  await AgreementOtpChallenge.updateOne(
    { _id: challengeId, status: 'verifying' },
    { $set: { status: 'consumed', consumedAt: new Date() } }
  );
}

export async function releaseVerifyingAgreementOtp(
  challengeId: Types.ObjectId | string,
  invalidateReason?: string
): Promise<void> {
  if (invalidateReason) {
    await AgreementOtpChallenge.updateOne(
      { _id: challengeId, status: 'verifying' },
      {
        $set: {
          status: 'invalidated',
          invalidatedAt: new Date(),
          invalidatedReason: invalidateReason,
        },
      }
    );
  } else {
    await AgreementOtpChallenge.updateOne(
      { _id: challengeId, status: 'verifying' },
      { $set: { status: 'pending' } }
    );
  }
}
