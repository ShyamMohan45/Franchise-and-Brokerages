import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { User } from '../models/User';
import { BusinessProfile } from '../models/BusinessProfile';
import { InvestorProfile } from '../models/InvestorProfile';
import { hashPassword, comparePassword } from '../utils/password';
import { generateToken, generateRefreshToken, verifyRefreshToken, verifyToken } from '../utils/jwt';
import { sendSuccess, sendError } from '../utils/response';
import { AuditLog } from '../models/AuditLog';
import { env } from '../config/env';
import { EmailService } from '../services/emailService';
import { Logger } from '../utils/logger';

const ALLOWED_PUBLIC_REGISTRATION_ROLES = new Set(['business_owner', 'investor']);

export async function register(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    const { email, password, fullName, phone, role } = req.body;
    const requestedRole = typeof role === 'string' && role.trim() ? role.trim() : 'business_owner';

    if (!ALLOWED_PUBLIC_REGISTRATION_ROLES.has(requestedRole)) {
      await AuditLog.create({
        actorRole: 'anonymous',
        actorEmail: typeof email === 'string' ? email.trim().toLowerCase() : 'unknown',
        action: 'PUBLIC_PRIVILEGED_REGISTRATION_BLOCKED',
        entityType: 'User',
        entityId: 'public_register',
        ipAddress: req.ip,
        details: { attemptedRole: requestedRole },
      });
      return sendError(
        res,
        'Public registration only supports Investor and Business Owner accounts. Privileged roles must be provisioned through internal Super Admin workflows.',
        403
      );
    }

  const existing = await User.findOne({ email });
  if (existing) {
    return sendError(res, 'An account with this email already exists', 409);
  }

  const passwordHash = await hashPassword(password);
  const emailVerificationToken = crypto.randomBytes(32).toString('hex');
  const verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  const user = await User.create({
    email,
    passwordHash,
    fullName,
    phone,
    role: requestedRole as 'business_owner' | 'investor',
    status: 'active',
    emailVerified: false,
    emailVerificationToken,
    verificationTokenExpires,
  });

  const token = generateToken({
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
  });
  const refreshToken = generateRefreshToken({
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
  });
  user.refreshTokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
  await user.save();

  // Set secure cookie
  res.cookie('fb_token', token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 24 * 60 * 60 * 1000,
  });

  // Send verification email
  const verifyUrl = `${env.CLIENT_URL}/verify-email?token=${emailVerificationToken}`;
  await EmailService.sendVerificationEmail(user.email, verifyUrl);

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'USER_REGISTERED',
    entityType: 'User',
    entityId: user._id.toString(),
    ipAddress: req.ip,
  });

  return sendSuccess(
    res,
    {
      user: {
        id: user._id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        status: user.status,
        emailVerified: user.emailVerified,
      },
      token,
      refreshToken,
    },
      'Registration successful. Please verify your email.',
      201
    );
  } catch (err) {
    return next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    const { email, password } = req.body;

  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user) {
    return sendError(res, 'Invalid email or password', 401);
  }

  if (user.status === 'suspended') {
    return sendError(res, 'Account is suspended. Contact support.', 403);
  }

  const isMatch = await comparePassword(password, user.passwordHash);
  if (!isMatch) {
    return sendError(res, 'Invalid email or password', 401);
  }

  user.lastLoginAt = new Date();
  await user.save();

  const token = generateToken({
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
  });
  const refreshToken = generateRefreshToken({
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
  });
  user.refreshTokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
  await user.save();

  res.cookie('fb_token', token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 24 * 60 * 60 * 1000,
  });

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'USER_LOGGED_IN',
    entityType: 'User',
    entityId: user._id.toString(),
    ipAddress: req.ip,
  });

  return sendSuccess(
    res,
    {
      user: {
        id: user._id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        status: user.status,
        emailVerified: user.emailVerified,
      },
      token,
      refreshToken,
    },
      'Login successful'
    );
  } catch (err) {
    return next(err);
  }
}

export async function logout(req: Request, res: Response): Promise<any> {
  try {
    let targetUserId: string | null = req.user?._id?.toString() || null;
    if (!targetUserId) {
      const bearer = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null;
      const cookieToken = req.cookies?.fb_token || bearer;
      if (cookieToken) {
        try {
          const decoded = verifyToken(cookieToken);
          targetUserId = decoded?.userId || null;
        } catch {
          // Ignore expired/invalid access token on logout
        }
      }
    }
    if (!targetUserId && typeof req.body?.refreshToken === 'string' && req.body.refreshToken.trim()) {
      try {
        const decodedRefresh = verifyRefreshToken(req.body.refreshToken.trim());
        targetUserId = decodedRefresh?.userId || null;
      } catch {
        // Ignore invalid refresh token
      }
    }
    if (targetUserId) {
      const updateOps: any = {
        $unset: { refreshTokenHash: 1 },
        $inc: { tokenVersion: 1 },
      };
      if (typeof req.body?.pushToken === 'string' && req.body.pushToken.trim()) {
        updateOps.$pull = { expoPushTokens: { token: req.body.pushToken.trim() } };
      }
      await User.findByIdAndUpdate(targetUserId, updateOps);
    }
  } catch {
    // Always clear cookie even if DB revocation lookup fails
  }

  res.clearCookie('fb_token', {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  });
  return sendSuccess(res, null, 'Logged out successfully');
}

export async function getMe(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    if (!req.user) {
      return sendError(res, 'Not authenticated', 401);
    }

  let businessProfile = null;
  let investorProfile = null;

  if (
    req.user.role === 'business_owner' ||
    req.user.role === 'brand_owner' ||
    req.user.role === 'admin' ||
    req.user.role === 'super_admin'
  ) {
    businessProfile = await BusinessProfile.findOne({ user: req.user._id });
  }

  if (req.user.role === 'investor') {
    investorProfile = await InvestorProfile.findOne({ user: req.user._id });
  }

    return sendSuccess(res, {
      user: {
        id: req.user._id,
        email: req.user.email,
        fullName: req.user.fullName,
        phone: req.user.phone,
        role: req.user.role,
        status: req.user.status,
        emailVerified: req.user.emailVerified,
        avatarUrl: req.user.avatarUrl,
        createdAt: req.user.createdAt,
      },
      businessProfile,
      investorProfile,
    });
  } catch (err) {
    return next(err);
  }
}

export async function refreshSession(req: Request, res: Response): Promise<any> {
  const { refreshToken } = req.body;
  if (!refreshToken) {
    return sendError(res, 'Refresh token required', 400);
  }

  try {
    const payload = verifyRefreshToken(refreshToken);
    const user = await User.findById(payload.userId).select('+refreshTokenHash');
    if (
      !user ||
      user.status === 'suspended' ||
      (payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)
    ) {
      return sendError(res, 'Invalid refresh token', 401);
    }

    const incomingHash = crypto.createHash('sha256').update(String(refreshToken)).digest('hex');
    if (
      !user.refreshTokenHash ||
      user.refreshTokenHash.length !== incomingHash.length ||
      !crypto.timingSafeEqual(Buffer.from(user.refreshTokenHash, 'hex'), Buffer.from(incomingHash, 'hex'))
    ) {
      return sendError(res, 'Refresh token has been revoked or rotated', 401);
    }

    const token = generateToken({
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion ?? 0,
    });
    const nextRefreshToken = generateRefreshToken({
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion ?? 0,
    });
    user.refreshTokenHash = crypto.createHash('sha256').update(nextRefreshToken).digest('hex');
    await user.save();

    res.cookie('fb_token', token, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 24 * 60 * 60 * 1000,
    });

    return sendSuccess(res, { token, refreshToken: nextRefreshToken }, 'Token refreshed successfully');
  } catch (err) {
    return sendError(res, 'Expired or invalid refresh token', 401);
  }
}

export async function forgotPassword(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
  if (!email) {
    return sendError(res, 'Email address is required', 400);
  }

  const user = await User.findOne({ email });
  if (!user) {
    // For security, do not disclose whether user exists
    return sendSuccess(res, null, 'If that email is registered, a password reset link has been sent.');
  }

  const resetToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');

  user.passwordResetToken = tokenHash;
  user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
  await user.save();

  const resetUrl = `${env.CLIENT_URL}/reset-password?token=${resetToken}`;
  const dispatched = await EmailService.sendPasswordResetEmail(user.email, resetUrl);
  if (!dispatched) {
    Logger.error('[AuthController] Failed to deliver password reset email to user address.');
  }

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'PASSWORD_RESET_REQUESTED',
    entityType: 'User',
    entityId: user._id.toString(),
    ipAddress: req.ip,
  });

    return sendSuccess(res, null, 'If that email is registered, a password reset link has been sent.');
  } catch (err) {
    return next(err);
  }
}

export async function resetPassword(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    const { token, newPassword } = req.body;
  if (!token || !newPassword) {
    return sendError(res, 'Token and new password are required', 400);
  }

  if (typeof newPassword !== 'string' || newPassword.length < 16) {
    return sendError(res, 'Password must be at least 16 characters long', 400);
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const user = await User.findOne({
    passwordResetToken: tokenHash,
    passwordResetExpires: { $gt: new Date() },
  });

  if (!user) {
    return sendError(res, 'Password reset token is invalid or has expired', 400);
  }

  if (user.status === 'suspended') {
    return sendError(res, 'Account is suspended. Contact support.', 403);
  }

  user.passwordHash = await hashPassword(newPassword);
  user.emailVerified = true;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  user.refreshTokenHash = undefined;
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  await user.save();

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'User',
    entityId: user._id.toString(),
    ipAddress: req.ip,
  });

    return sendSuccess(res, null, 'Password has been reset successfully. You may now log in.');
  } catch (err) {
    return next(err);
  }
}

export async function verifyEmail(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    const token = req.params.token || (req.query.token as string);
  if (!token) {
    return sendError(res, 'Verification token is required', 400);
  }

  const user = await User.findOne({
    emailVerificationToken: token,
    verificationTokenExpires: { $gt: new Date() },
  });

  if (!user) {
    return sendError(res, 'Verification token is invalid or has expired', 400);
  }

  user.emailVerified = true;
  user.emailVerificationToken = undefined;
  user.verificationTokenExpires = undefined;
  await user.save();

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'EMAIL_VERIFIED',
    entityType: 'User',
    entityId: user._id.toString(),
    ipAddress: req.ip,
  });

    return sendSuccess(res, null, 'Email verified successfully.');
  } catch (err) {
    return next(err);
  }
}

export async function changePassword(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    if (!req.user) {
      return sendError(res, 'Authentication required', 401);
    }

  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return sendError(res, 'Current and new password are required', 400);
  }

  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user) {
    return sendError(res, 'User not found', 404);
  }

  const isMatch = await comparePassword(currentPassword, user.passwordHash);
  if (!isMatch) {
    return sendError(res, 'Current password does not match', 400);
  }

  user.passwordHash = await hashPassword(newPassword);
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  user.refreshTokenHash = undefined;
  await user.save();

  res.clearCookie('fb_token', {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  });

  await AuditLog.create({
    actor: user._id,
    actorRole: user.role,
    actorEmail: user.email,
    action: 'PASSWORD_CHANGED',
    entityType: 'User',
    entityId: user._id.toString(),
    ipAddress: req.ip,
  });

    return sendSuccess(res, null, 'Password changed successfully');
  } catch (err) {
    return next(err);
  }
}
