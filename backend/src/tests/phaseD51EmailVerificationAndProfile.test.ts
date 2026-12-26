import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { app } from '../app';
import { User } from '../models/User';
import { RateLimitBucket } from '../models/RateLimitBucket';
import { EmailService } from '../services/emailService';
import { generateToken } from '../utils/jwt';
import { hashPassword } from '../utils/password';

const TEST_MONGO_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/franchisebridge_d51_test';

describe('Phase D.5.1 — Email Verification Recovery & All-Role Account Settings', () => {
  let dbReady = false;
  const capturedVerifyUrls: Array<{ email: string; url: string }> = [];

  beforeAll(async () => {
    try {
      if (mongoose.connection.readyState === 0) {
        await mongoose.connect(TEST_MONGO_URI, { serverSelectionTimeoutMS: 5000 });
      }
      dbReady = mongoose.connection.readyState === 1;
    } catch {
      dbReady = false;
    }

    vi.spyOn(EmailService, 'sendVerificationEmail').mockImplementation(
      async (email: string, verifyUrl: string) => {
        capturedVerifyUrls.push({ email, url: verifyUrl });
        return true;
      }
    );
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (dbReady && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  });

  it('supports profile update, verification resend cooldown, single-use token verification, and escalation blocking across all 5 roles', async () => {
    if (!dbReady) return;

    const roles: Array<'investor' | 'business_owner' | 'broker' | 'admin' | 'super_admin'> = [
      'investor',
      'business_owner',
      'broker',
      'admin',
      'super_admin',
    ];

    const ts = Date.now();
    const passHash = await hashPassword('StrongPhaseD51Pass!2026');

    for (let i = 0; i < roles.length; i++) {
      const role = roles[i];
      if (role === 'super_admin') {
        await User.deleteMany({ role: 'super_admin' });
      }

      const email = `d51.${role}.${ts}@test.local`;
      const created = await User.create({
        fullName: `Initial ${role}`,
        email,
        passwordHash: passHash,
        role,
        status: 'active',
        emailVerified: false,
        phone: `+91990000010${i}`,
      });

      const token = generateToken({
        userId: created._id.toString(),
        email,
        role,
        tokenVersion: 0,
      });

      // 1. GET /auth/me shows emailVerified: false
      const meBefore = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meBefore.status).toBe(200);
      expect(meBefore.body.data.user.emailVerified).toBe(false);
      expect(meBefore.body.data.user.role).toBe(role);

      // 2. PATCH /auth/profile rejects role / emailVerified escalation (.strict())
      const escalate = await request(app)
        .patch('/api/v1/auth/profile')
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'super_admin', emailVerified: true });
      expect(escalate.status).toBe(422);

      // 3. PATCH /auth/profile updates permitted personal details (fullName, phone)
      const updateRes = await request(app)
        .patch('/api/v1/auth/profile')
        .set('Authorization', `Bearer ${token}`)
        .send({ fullName: `Updated ${role}`, phone: `+91991100020${i}` });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.user.fullName).toBe(`Updated ${role}`);
      expect(updateRes.body.data.user.role).toBe(role);
      expect(updateRes.body.data.user.emailVerified).toBe(false);

      // 4. POST /auth/resend-verification sends staging CLIENT_URL link with returnTo
      const resend1 = await request(app)
        .post('/api/v1/auth/resend-verification')
        .set('Authorization', `Bearer ${token}`)
        .send({ returnTo: '/deal-room/demo-room?tab=esign' });
      expect(resend1.status).toBe(200);
      expect(resend1.body.data.cooldownSeconds).toBe(60);

      const sentEntry = [...capturedVerifyUrls].reverse().find((x) => x.email === email);
      expect(sentEntry).toBeDefined();
      const parsedUrl = new URL(sentEntry!.url);
      const rawToken = parsedUrl.searchParams.get('token') || '';
      expect(rawToken.length).toBeGreaterThanOrEqual(32);
      expect(parsedUrl.searchParams.get('returnTo')).toBe('/deal-room/demo-room?tab=esign');

      // 5. Immediate second resend blocked by persistent RateLimitBucket cooldown (429)
      const resend2 = await request(app)
        .post('/api/v1/auth/resend-verification')
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(resend2.status).toBe(429);
      expect(resend2.body.code).toBe('VERIFICATION_RESEND_COOLDOWN');

      // 6. Token stored hashed with sha256: prefix in DB, and submitting stored hash fails
      const dbUser = await User.findById(created._id).select('+emailVerificationToken').lean();
      const expectedHash = `sha256:${crypto.createHash('sha256').update(rawToken).digest('hex')}`;
      expect(dbUser?.emailVerificationToken).toBe(expectedHash);

      const submitHashRes = await request(app).get(
        `/api/v1/auth/verify-email?token=${encodeURIComponent(expectedHash)}`
      );
      expect(submitHashRes.status).toBe(400);
      expect(submitHashRes.body.code).toBe('VERIFICATION_TOKEN_INVALID');

      const submitHexOnlyRes = await request(app).get(
        `/api/v1/auth/verify-email?token=${encodeURIComponent(expectedHash.replace('sha256:', ''))}`
      );
      expect(submitHexOnlyRes.status).toBe(400);
      expect(submitHexOnlyRes.body.code).toBe('VERIFICATION_TOKEN_INVALID');

      // 7. GET /auth/verify-email verifies user & clears token (single-use)
      const verifyOk = await request(app).get(
        `/api/v1/auth/verify-email?token=${encodeURIComponent(rawToken)}`
      );
      expect(verifyOk.status).toBe(200);
      expect(verifyOk.body.data.emailVerified).toBe(true);

      // Reusing same token fails cleanly
      const verifyReuse = await request(app).get(
        `/api/v1/auth/verify-email?token=${encodeURIComponent(rawToken)}`
      );
      expect(verifyReuse.status).toBe(400);
      expect(verifyReuse.body.code).toBe('VERIFICATION_TOKEN_INVALID');

      // 8. GET /auth/me reflects refreshed emailVerified: true
      const meAfter = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(meAfter.status).toBe(200);
      expect(meAfter.body.data.user.emailVerified).toBe(true);

      // 9. Already-verified resend returns alreadyVerified: true without cooldown error
      await RateLimitBucket.deleteMany({ key: `verify_resend_cd:${created._id.toString()}` });
      const resendAlready = await request(app)
        .post('/api/v1/auth/resend-verification')
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(resendAlready.status).toBe(200);
      expect(resendAlready.body.data.alreadyVerified).toBe(true);

      // 10. Change password increments tokenVersion and invalidates old token
      const cpRes = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: 'StrongPhaseD51Pass!2026',
          newPassword: 'EvenStrongerPhaseD51Pass!2026',
        });
      expect(cpRes.status).toBe(200);

      const staleMe = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(staleMe.status).toBe(401);
    }
  });

  it('rejects expired verification tokens cleanly and supports newly registered unverified users', async () => {
    if (!dbReady) return;

    const ts = Date.now();
    const regRes = await request(app).post('/api/v1/auth/register').send({
      fullName: 'New D51 Investor',
      email: `d51.newinv.${ts}@test.local`,
      password: 'NewInvestorPass!2026',
      role: 'investor',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.user.emailVerified).toBe(false);

    // Expire the token manually in DB and verify error code
    const userId = regRes.body.data.user.id;
    const rawExpired = crypto.randomBytes(24).toString('hex');
    const hashedExpired = `sha256:${crypto.createHash('sha256').update(rawExpired).digest('hex')}`;
    await User.findByIdAndUpdate(userId, {
      emailVerificationToken: hashedExpired,
      verificationTokenExpires: new Date(Date.now() - 60_000),
    });

    const expRes = await request(app).get(
      `/api/v1/auth/verify-email?token=${encodeURIComponent(rawExpired)}`
    );
    expect(expRes.status).toBe(400);
    expect(expRes.body.code).toBe('VERIFICATION_TOKEN_EXPIRED');

    // External returnTo is stripped, and resending invalidates previous verification link
    const token = regRes.body.data.token;
    const resendExt = await request(app)
      .post('/api/v1/auth/resend-verification')
      .set('Authorization', `Bearer ${token}`)
      .send({ returnTo: 'https://evil.example/phish' });
    expect(resendExt.status).toBe(200);
    const latestSent = capturedVerifyUrls[capturedVerifyUrls.length - 1];
    const parsedLatest = new URL(latestSent.url);
    expect(parsedLatest.searchParams.get('returnTo')).toBeNull();
    const firstResendToken = parsedLatest.searchParams.get('token') || '';

    // Simulate email delivery failure -> returns 503 without locking cooldown
    await RateLimitBucket.deleteMany({ key: `verify_resend_cd:${userId}` });
    vi.mocked(EmailService.sendVerificationEmail).mockResolvedValueOnce(false);
    const failResend = await request(app)
      .post('/api/v1/auth/resend-verification')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(failResend.status).toBe(503);
    expect(failResend.body.code).toBe('EMAIL_DELIVERY_UNAVAILABLE');

    // Immediate retry succeeds and invalidates firstResendToken
    const retryResend = await request(app)
      .post('/api/v1/auth/resend-verification')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(retryResend.status).toBe(200);

    const oldLinkRes = await request(app).get(
      `/api/v1/auth/verify-email?token=${encodeURIComponent(firstResendToken)}`
    );
    expect(oldLinkRes.status).toBe(400);
    expect(oldLinkRes.body.code).toBe('VERIFICATION_TOKEN_INVALID');

    // Refresh token rotation
    const refresh1 = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: regRes.body.data.refreshToken });
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.data.token).toBeTruthy();
    expect(refresh1.body.data.refreshToken).toBeTruthy();
  });
});
