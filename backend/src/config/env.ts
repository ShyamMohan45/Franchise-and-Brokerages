import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    APP_ENV: z.enum(['development', 'staging', 'production', 'test']).optional(),
    PORT: z.coerce.number().default(5000),
    MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/franchisebridge'),
    DB_MAX_POOL_SIZE: z.string().default('50').transform(Number),
    DB_MIN_POOL_SIZE: z.string().default('5').transform(Number),
    JWT_SECRET: z.string().default('franchisebridge_jwt_secret_super_secure_key_change_in_prod'),
    JWT_REFRESH_SECRET: z.string().default('franchisebridge_jwt_refresh_secret_key_change_in_prod'),
    JWT_EXPIRES_IN: z.string().default('1d'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    CLIENT_URL: z.string().default('http://localhost:3004'),
    STAGING_CLIENT_URL: z.string().optional(),
    VERCEL_PREVIEW_ORIGINS: z.string().optional(),
    ALLOWED_ORIGINS: z.string().optional(),
    COOKIE_SECRET: z.string().default('franchisebridge_cookie_signing_secret'),
    UPLOAD_DIR: z.string().default('./uploads'),
    
    // Cloud Object Storage config
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    AWS_S3_BUCKET: z.string().optional(),
    AWS_REGION: z.string().default('ap-south-1'),
    AWS_ACCESS_KEY_ID: z.string().optional(),
    AWS_SECRET_ACCESS_KEY: z.string().optional(),
    AWS_ENDPOINT: z.string().optional(),
    ALLOW_PRESIGNED_URLS: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),

    // Resend Email Provider config
    RESEND_API_KEY: z.string().optional(),
    AGREEMENT_OTP_SECRET: z.string().optional(),
    ADMIN_ALERT_EMAIL: z.string().optional(),
    FINAL_EXECUTION_ENABLED: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),

    // Razorpay Payment Gateway config (INR Indian payments - TEST MODE default)
    RAZORPAY_MODE: z.enum(['test', 'live']).default('test'),
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

    // Configurable Billing & Tax Branding (never hardcode unverified GSTIN/CIN)
    BILLING_LEGAL_NAME: z.string().default('FranchiseBridge Advisory Desk'),
    BILLING_ADDRESS: z.string().default('Mumbai, Maharashtra, India'),
    BILLING_STATE: z.string().default('Maharashtra'),
    BILLING_GSTIN: z.string().optional(),
    INVOICE_PREFIX: z.string().default('FB-INV'),
    RECEIPT_PREFIX: z.string().default('FB-RCP'),

    // Optional SMTP config
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.string().default('587').transform(Number),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_SECURE: z.string().default('false').transform((val) => val === 'true'),
    FROM_EMAIL: z.string().default('notifications@franchisebridge.com'),

    // Monitoring & Logging
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

    // Phase C.4B.5C Automated Meeting Reminders (disabled by default)
    MEETING_REMINDERS_ENABLED: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),
    ENABLE_REMINDER_POLL: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),
    REMINDER_POLL_INTERVAL_MS: z.coerce.number().min(10000).default(60000),
    INTERNAL_CRON_SECRET: z.string().optional(),
    FINANCIAL_RECONCILIATION_ENABLED: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),
    FINANCIAL_RECONCILIATION_INTERVAL_MS: z.coerce.number().min(60000).default(900000),
    INVOICE_REMINDERS_ENABLED: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),
    INVOICE_REMINDERS_INTERVAL_MS: z.coerce.number().min(60000).default(3600000),
    EXPO_PUSH_ENABLED: z
      .union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')])
      .default(false),
  })
  .superRefine((data, ctx) => {
    if (data.STORAGE_DRIVER === 's3' && !data.AWS_S3_BUCKET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'AWS_S3_BUCKET is required when STORAGE_DRIVER is set to "s3"',
        path: ['AWS_S3_BUCKET'],
      });
    }

    if (data.NODE_ENV === 'production') {
      const defaultSecret = 'franchisebridge_jwt_secret_super_secure_key_change_in_prod';
      const defaultRefresh = 'franchisebridge_jwt_refresh_secret_key_change_in_prod';
      const defaultCookie = 'franchisebridge_cookie_signing_secret';

      if (data.JWT_SECRET === defaultSecret || data.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Production requires a custom JWT_SECRET of at least 32 characters',
          path: ['JWT_SECRET'],
        });
      }
      if (data.JWT_REFRESH_SECRET === defaultRefresh || data.JWT_REFRESH_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Production requires a custom JWT_REFRESH_SECRET of at least 32 characters',
          path: ['JWT_REFRESH_SECRET'],
        });
      }
      if (data.COOKIE_SECRET === defaultCookie || data.COOKIE_SECRET.length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Production requires a custom secure COOKIE_SECRET of at least 16 characters',
          path: ['COOKIE_SECRET'],
        });
      }
      if (data.STORAGE_DRIVER !== 's3') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Production requires STORAGE_DRIVER to be set to "s3"',
          path: ['STORAGE_DRIVER'],
        });
      }
      if (!data.AWS_S3_BUCKET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Production requires AWS_S3_BUCKET to be configured',
          path: ['AWS_S3_BUCKET'],
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.format());
  throw new Error(`Invalid environment variables: ${JSON.stringify(parsed.error.format())}`);
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  isDevelopment: parsed.data.NODE_ENV === 'development',
  isTest: parsed.data.NODE_ENV === 'test',
  getAllowedOrigins(): string[] {
    const normalizeOrigin = (raw: string): string =>
      raw.replace(/[\r\n]/g, '').trim().replace(/\/+$/, '');

    const isExactOrigin = (origin: string): boolean => {
      if (!origin || origin.includes('*')) return false;
      try {
        const parsedUrl = new URL(origin);
        return (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') && parsedUrl.origin === origin;
      } catch {
        return false;
      }
    };

    const expandCustomWww = (origin: string): string[] => {
      try {
        const parsedUrl = new URL(origin);
        const host = parsedUrl.hostname.toLowerCase();
        const isManagedPlatform =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host.endsWith('.vercel.app') ||
          host.endsWith('.onrender.com');
        if (isManagedPlatform) return [origin];

        const altHost = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
        return [origin, `${parsedUrl.protocol}//${altHost}${parsedUrl.port ? `:${parsedUrl.port}` : ''}`];
      } catch {
        return [origin];
      }
    };

    const isStagingEnv = this.APP_ENV === 'staging';
    const isStrictProduction = this.isProduction && !isStagingEnv;

    const seeds: string[] = [
      normalizeOrigin(this.CLIENT_URL),
      'https://dealbranzo.cv',
      'https://www.dealbranzo.cv',
      'https://franchisebridge.cv',
      'https://www.franchisebridge.cv',
      'https://franchise-and-brokerages-sw65.vercel.app',
    ];

    if (!isStrictProduction && !isStagingEnv) {
      seeds.push(
        'http://localhost:3000',
        'http://localhost:3002',
        'http://localhost:3004',
        'http://localhost:3005'
      );
    }

    if (!isStrictProduction) {
      if (this.STAGING_CLIENT_URL) {
        seeds.push(normalizeOrigin(this.STAGING_CLIENT_URL));
      }
      if (this.VERCEL_PREVIEW_ORIGINS) {
        const previews = this.VERCEL_PREVIEW_ORIGINS.split(',')
          .map(normalizeOrigin)
          .filter(Boolean);
        seeds.push(...previews);
      }
    }

    if (this.ALLOWED_ORIGINS) {
      const additional = this.ALLOWED_ORIGINS.split(',')
        .map(normalizeOrigin)
        .filter(Boolean);
      seeds.push(...additional);
    }

    const expanded = seeds.filter(isExactOrigin).flatMap(expandCustomWww).filter(isExactOrigin);
    return Array.from(new Set(expanded));
  },
};
