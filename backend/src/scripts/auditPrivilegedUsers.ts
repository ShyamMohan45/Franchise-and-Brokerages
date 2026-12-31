import mongoose from 'mongoose';
import { env } from '../config/env';
import { User } from '../models/User';
import { AuditLog } from '../models/AuditLog';

const PRIVILEGED_ROLES = ['admin', 'super_admin', 'broker'] as const;

export interface PrivilegedAccountFinding {
  id: string;
  email: string;
  fullName: string;
  role: string;
  status: string;
  emailVerified: boolean;
  hasLastLogin: boolean;
  createdAt?: Date;
  lastLoginAt?: Date;
  hasRegistrationAuditLog: boolean;
  hasInternalPromotionAuditLog: boolean;
  suspiciousReasons: string[];
}

/**
 * Strictly READ-ONLY security audit of existing privileged accounts
 * (`admin`, `super_admin`, `broker`). Never modifies or deletes accounts.
 */
export async function auditPrivilegedAccounts(options?: {
  disconnectOnFinish?: boolean;
}): Promise<{
  totalPrivileged: number;
  byRole: Record<string, number>;
  flaggedCount: number;
  accounts: PrivilegedAccountFinding[];
}> {
  let connectedHere = false;
  if (mongoose.connection.readyState === 0) {
    if (!env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not configured in environment.');
    }
    await mongoose.connect(env.MONGODB_URI);
    connectedHere = true;
  }

  try {
    const privilegedUsers = await User.find({
      role: { $in: [...PRIVILEGED_ROLES] },
    })
      .select('email fullName role status emailVerified createdAt lastLoginAt')
      .sort({ role: 1, createdAt: 1 });

    const userIds = privilegedUsers.map((u) => u._id.toString());
    const [regLogs, promoLogs] = await Promise.all([
      AuditLog.find({
        action: 'USER_REGISTERED',
        entityId: { $in: userIds },
      }).select('entityId actorRole details createdAt'),
      AuditLog.find({
        action: 'USER_ROLE_STATUS_UPDATED',
        entityId: { $in: userIds },
      }).select('entityId actorEmail details createdAt'),
    ]);

    const regLogByUser = new Map(regLogs.map((l) => [l.entityId, l]));
    const promoLogByUser = new Map(promoLogs.map((l) => [l.entityId, l]));

    const byRole: Record<string, number> = { super_admin: 0, admin: 0, broker: 0 };
    const findings: PrivilegedAccountFinding[] = privilegedUsers.map((u) => {
      byRole[u.role] = (byRole[u.role] || 0) + 1;
      const uid = u._id.toString();
      const regLog = regLogByUser.get(uid);
      const promoLog = promoLogByUser.get(uid);
      const suspiciousReasons: string[] = [];

      if (!u.emailVerified) {
        suspiciousReasons.push('Unverified email address on privileged account');
      }
      if (u.status !== 'active') {
        suspiciousReasons.push(`Non-active status: ${u.status}`);
      }
      if (u.role === 'admin' && regLog && regLog.actorRole === 'admin' && !promoLog) {
        suspiciousReasons.push('Self-registered as admin via legacy public registration flow without Super Admin promotion log');
      }
      if (u.role === 'super_admin' && byRole.super_admin > 1) {
        suspiciousReasons.push('Multiple super_admin accounts detected');
      }

      return {
        id: uid,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        status: u.status,
        emailVerified: Boolean(u.emailVerified),
        hasLastLogin: Boolean(u.lastLoginAt),
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt,
        hasRegistrationAuditLog: Boolean(regLog),
        hasInternalPromotionAuditLog: Boolean(promoLog),
        suspiciousReasons,
      };
    });

    const flaggedCount = findings.filter((f) => f.suspiciousReasons.length > 0).length;
    return {
      totalPrivileged: findings.length,
      byRole,
      flaggedCount,
      accounts: findings,
    };
  } finally {
    if (connectedHere && options?.disconnectOnFinish !== false) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  auditPrivilegedAccounts()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[AuditPrivilegedUsers] Failed:', err.message);
      process.exit(1);
    });
}
