import mongoose, { ClientSession } from 'mongoose';
import { env } from '../config/env';
import { hashPassword } from '../utils/password';
import { User } from '../models/User';
import { AuditLog } from '../models/AuditLog';

// Known weak or demo passwords that must be strictly rejected
const INSECURE_DEFAULT_PASSWORDS = [
  'password123!',
  'password123',
  'admin123',
  'admin123!',
  'superadmin123',
  'superadmin123!',
  'changeme',
  'franchisebridge',
  'franchisebridge123',
  'welcome123',
  '1234567890123456',
];

/**
 * Sanitizes error messages to prevent leakage of credentials, passwords, tokens,
 * and database connection URIs in console output or logs.
 */
function sanitizeErrorMessage(err: unknown): string {
  if (!err) return 'Unknown error';
  const raw = typeof err === 'string' ? err : (err as Error).message || String(err);

  // Redact MongoDB connection strings with credentials: mongodb(+srv)://user:password@host
  let sanitized = raw.replace(
    /mongodb(\+srv)?:\/\/[^:]+:[^@]+@/gi,
    'mongodb$1://[REDACTED_CREDENTIALS]@'
  );

  // Redact potential password/secret key-value pairs
  sanitized = sanitized.replace(
    /(password|secret|token|key)[:=]\s*([^\s,;]+)/gi,
    '$1=[REDACTED]'
  );

  return sanitized;
}

export async function provisionSuperAdmin(): Promise<{
  success: boolean;
  message: string;
  userId?: string;
}> {
  console.log('========================================================================');
  console.log(' FranchiseBridge - Secure Super Admin Provisioning Utility');
  console.log('========================================================================\n');

  // 1. Read and validate environment variables
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim();
  const phone = process.env.ADMIN_PHONE?.trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('[Error] Invalid or missing ADMIN_EMAIL. A valid email address is required.');
    return { success: false, message: 'Invalid or missing ADMIN_EMAIL.' };
  }

  if (!name || name.length < 2) {
    console.error('[Error] Invalid or missing ADMIN_NAME. Must be at least 2 characters.');
    return { success: false, message: 'Invalid or missing ADMIN_NAME.' };
  }

  // 2. Strict Password Strength Validation
  if (!password || password.length < 16) {
    console.error('[Error] ADMIN_PASSWORD must be at least 16 characters in length.');
    return { success: false, message: 'ADMIN_PASSWORD must be at least 16 characters long.' };
  }

  if (!/[A-Z]/.test(password)) {
    console.error('[Error] ADMIN_PASSWORD must contain at least one uppercase letter (A-Z).');
    return { success: false, message: 'ADMIN_PASSWORD requires at least one uppercase letter.' };
  }

  if (!/[a-z]/.test(password)) {
    console.error('[Error] ADMIN_PASSWORD must contain at least one lowercase letter (a-z).');
    return { success: false, message: 'ADMIN_PASSWORD requires at least one lowercase letter.' };
  }

  if (!/[0-9]/.test(password)) {
    console.error('[Error] ADMIN_PASSWORD must contain at least one digit (0-9).');
    return { success: false, message: 'ADMIN_PASSWORD requires at least one digit.' };
  }

  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(password)) {
    console.error('[Error] ADMIN_PASSWORD must contain at least one special character.');
    return { success: false, message: 'ADMIN_PASSWORD requires at least one special character.' };
  }

  const normalizedLowerPassword = password.toLowerCase();
  if (INSECURE_DEFAULT_PASSWORDS.includes(normalizedLowerPassword)) {
    console.error('[Error] Insecure/known default password detected. Please provide a unique, complex passphrase.');
    return { success: false, message: 'Insecure default password rejected.' };
  }

  const normalizedEmail = email.toLowerCase();
  const mongoUri = env.MONGODB_URI || process.env.MONGODB_URI;

  if (!mongoUri) {
    console.error('[Error] MongoDB connection URI is missing from configuration.');
    return { success: false, message: 'MONGODB_URI is required.' };
  }

  let isConnected = false;

  try {
    console.log('[ProvisionAdmin] Establishing database connection...');
    await mongoose.connect(mongoUri);
    isConnected = true;
    console.log('[ProvisionAdmin] Database connected successfully.');

    // 3. Concurrency Protection Check: Verify Database-Level Uniqueness Safeguard
    console.log('[ProvisionAdmin] Verifying database-level uniqueness index for super_admin role...');
    let existingIndexes: any[] = [];
    try {
      existingIndexes = await User.collection.indexes();
    } catch (idxErr) {
      console.error(
        '[ProvisionAdmin] ABORTED: Failed to inspect collection indexes on "users":',
        sanitizeErrorMessage(idxErr)
      );
      return {
        success: false,
        message: 'Unable to inspect collection indexes. Provisioning aborted for safety.',
      };
    }

    const hasValidUniqueIndex = existingIndexes.some((idx: any) => {
      // Must have exact key { role: 1 } and no additional keys
      const keyMatches =
        idx.key &&
        idx.key.role === 1 &&
        Object.keys(idx.key).length === 1;

      // Must be unique
      const isUnique = idx.unique === true;

      // Must have partialFilterExpression: { role: 'super_admin' }
      const filterMatches =
        idx.partialFilterExpression &&
        idx.partialFilterExpression.role === 'super_admin';

      return keyMatches && isUnique && filterMatches;
    });

    if (!hasValidUniqueIndex) {
      console.error(
        '[ProvisionAdmin] ABORTED: Required database-level partial unique index is missing or misconfigured.'
      );
      console.error(
        '[ProvisionAdmin] Expected Index Specification on "users" collection:\n' +
          '  - Key: { role: 1 }\n' +
          '  - unique: true\n' +
          '  - partialFilterExpression: { role: "super_admin" }'
      );
      console.error(
        '[ProvisionAdmin] To prevent concurrent race conditions from creating multiple Super Admins, deploy this index to MongoDB before provisioning.'
      );
      return {
        success: false,
        message:
          'Required partial unique index on { role: 1 } with partialFilterExpression { role: "super_admin" } is not present in the database. Provisioning aborted.',
      };
    }

    console.log(
      '[ProvisionAdmin] Database-level uniqueness safeguard verified (key: { role: 1 }, unique: true, partialFilterExpression: { role: "super_admin" }).'
    );

    // 4. Atomic Provisioning using MongoDB Transactions
    console.log('[ProvisionAdmin] Initiating MongoDB transaction session...');
    let session: ClientSession;
    try {
      session = await mongoose.startSession();
    } catch (sessionErr: any) {
      console.error(
        '[ProvisionAdmin] MongoDB transaction session could not be started:',
        sanitizeErrorMessage(sessionErr)
      );
      return {
        success: false,
        message:
          'MongoDB transactions are unavailable on this deployment. A replica set cluster is required for atomic provisioning.',
      };
    }

    try {
      session.startTransaction();

      // Safeguard 1: Check existing Super Admin within the transaction session
      const existingSuperAdmin = await User.findOne({ role: 'super_admin' })
        .session(session)
        .lean();
      if (existingSuperAdmin) {
        await session.abortTransaction();
        console.warn('[ProvisionAdmin] ABORTED: A Super Admin account already exists in this database.');
        console.warn('[ProvisionAdmin] Only one Super Admin can be bootstrapped via this utility.');
        return {
          success: false,
          message: 'A Super Admin already exists in this database. Aborting without modifications.',
        };
      }

      // Safeguard 2: Check existing email within the transaction session
      const existingUser = await User.findOne({ email: normalizedEmail })
        .session(session)
        .lean();
      if (existingUser) {
        await session.abortTransaction();
        console.warn(`[ProvisionAdmin] ABORTED: An account with email "${normalizedEmail}" already exists.`);
        console.warn('[ProvisionAdmin] Refusing to overwrite, elevate, or modify existing user accounts.');
        return {
          success: false,
          message: `User with email "${normalizedEmail}" already exists. Aborting without modifications.`,
        };
      }

      // Generate bcrypt hash using project utility
      console.log('[ProvisionAdmin] Generating secure bcrypt password hash...');
      const passwordHash = await hashPassword(password);

      // Create single Super Admin user within the transaction session
      console.log('[ProvisionAdmin] Creating Super Admin document in transaction...');
      const [newSuperAdmin] = await User.create(
        [
          {
            email: normalizedEmail,
            passwordHash,
            fullName: name,
            phone: phone || undefined,
            role: 'super_admin',
            status: 'active',
            emailVerified: true,
          },
        ],
        { session }
      );

      // Create AuditLog entry within the transaction session
      console.log('[ProvisionAdmin] Writing AuditLog entry in transaction...');
      await AuditLog.create(
        [
          {
            actor: newSuperAdmin._id,
            actorRole: 'super_admin',
            actorEmail: normalizedEmail,
            action: 'SUPER_ADMIN_PROVISIONED',
            entityType: 'User',
            entityId: newSuperAdmin._id.toString(),
            details: {
              method: 'CLI_PROVISION_UTILITY_TRANSACTIONAL',
              email: normalizedEmail,
              fullName: newSuperAdmin.fullName,
              role: 'super_admin',
              status: 'active',
              createdAt: new Date().toISOString(),
            },
          },
        ],
        { session }
      );

      // Commit transaction atomically
      console.log('[ProvisionAdmin] Committing transaction...');
      await session.commitTransaction();
      console.log('[ProvisionAdmin] Transaction committed successfully.');

      console.log('========================================================================');
      console.log(' Provisioning Completed Successfully');
      console.log(` Super Admin Email : ${normalizedEmail}`);
      console.log(` Role               : super_admin`);
      console.log(` Status             : active`);
      console.log('========================================================================\n');

      return {
        success: true,
        message: 'Super Admin provisioned successfully.',
        userId: newSuperAdmin._id.toString(),
      };
    } catch (txnError: any) {
      if (session && session.inTransaction()) {
        try {
          await session.abortTransaction();
          console.warn('[ProvisionAdmin] Transaction aborted safely. No database records committed.');
        } catch (abortErr) {
          // Ignore secondary abort failure
        }
      }

      // Handle MongoDB deployments that do not support transactions
      if (
        txnError.message &&
        /Transaction numbers are only allowed on a replica set member/i.test(txnError.message)
      ) {
        console.error(
          '[ProvisionAdmin] Aborted: This MongoDB deployment does not support transactions (replica set required).'
        );
        return {
          success: false,
          message:
            'MongoDB transactions are unsupported on this deployment. Aborted safely without creating partial records.',
        };
      }

      // Handle duplicate key error (concurrency or unique index violation)
      if (txnError.code === 11000) {
        console.error(
          '[ProvisionAdmin] Aborted: Duplicate key collision detected (concurrency safeguard triggered).'
        );
        return {
          success: false,
          message: 'Provisioning aborted due to a database uniqueness constraint violation.',
        };
      }

      console.error('[ProvisionAdmin] Execution failed with error:', sanitizeErrorMessage(txnError));
      return {
        success: false,
        message: `Provisioning failed: ${sanitizeErrorMessage(txnError)}`,
      };
    } finally {
      await session.endSession();
    }
  } catch (err: any) {
    console.error('[ProvisionAdmin] Fatal error:', sanitizeErrorMessage(err));
    return { success: false, message: `Provisioning failed: ${sanitizeErrorMessage(err)}` };
  } finally {
    if (isConnected) {
      console.log('[ProvisionAdmin] Disconnecting from database...');
      await mongoose.disconnect();
      console.log('[ProvisionAdmin] Database disconnected.');
    }
  }
}

if (require.main === module) {
  provisionSuperAdmin()
    .then((result) => {
      process.exit(result.success ? 0 : 1);
    })
    .catch((err) => {
      console.error('[ProvisionAdmin] Unhandled fatal error:', sanitizeErrorMessage(err));
      process.exit(1);
    });
}
