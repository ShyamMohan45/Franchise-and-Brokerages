import { whatsApp } from './services/whatsApp';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import mongoose from 'mongoose';
import { randomUUID } from 'crypto';
import { env } from './config/env';
import { getDatabaseStatus } from './config/db';
import routes from './routes';
import { errorHandler } from './middleware/errorHandler';
import { Logger } from './utils/logger';
import { DealDocument } from './models/DealDocument';
import { LegalDocument } from './models/LegalDocument';
import { SOPDocument } from './models/SOPDocument';

export const app = express();

// Trust upstream reverse proxies (Render / Cloudflare) for accurate IPs and rate limiting
app.set('trust proxy', 1);

// Ensure uploads folder exists and serve statically
const uploadsDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
const PUBLIC_UPLOAD_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
app.use('/uploads', async (req, res, next) => {
  const ext = path.extname(req.path || '').toLowerCase();
  if (!PUBLIC_UPLOAD_IMAGE_EXTS.has(ext)) {
    res.status(403).json({
      success: false,
      code: 'PRIVATE_DOCUMENT_ACCESS_DENIED',
      message: 'Confidential documents must be accessed via authenticated API download routes.',
    });
    return;
  }

  // Block historical confidential images (DealDocument, LegalDocument, SOPDocument) from public /uploads
  if (mongoose.connection.readyState === 1) {
    try {
      const baseName = path.basename(req.path || '');
      if (baseName) {
        const legacyUrl = `/uploads/${baseName}`;
        const [isDealDoc, isLegalDoc, isSopDoc] = await Promise.all([
          DealDocument.exists({ $or: [{ storageKey: baseName }, { storageKey: legacyUrl }] }),
          LegalDocument.exists({ $or: [{ storageKey: baseName }, { fileUrl: legacyUrl }, { fileUrl: `/api/v1/documents/${baseName}/download` }] }),
          SOPDocument.exists({ $or: [{ storageKey: baseName }, { fileUrl: legacyUrl }, { fileUrl: `/api/v1/documents/${baseName}/download` }] }),
        ]);
        if (isDealDoc || isLegalDoc || isSopDoc) {
          res.status(403).json({
            success: false,
            code: 'PRIVATE_DOCUMENT_ACCESS_DENIED',
            message: 'Confidential documents must be accessed via authenticated API download routes.',
          });
          return;
        }
      }
    } catch {
      // Fail closed if DB lookup errors while connected
      res.status(403).json({
        success: false,
        code: 'PRIVATE_DOCUMENT_ACCESS_DENIED',
        message: 'Confidential documents must be accessed via authenticated API download routes.',
      });
      return;
    }
  }

  next();
});
app.use(
  '/uploads',
  express.static(uploadsDir, {
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
    },
  })
);

// Request correlation ID middleware
app.use((req, res, next) => {
  const incomingId = req.headers['x-request-id'] as string;
  const requestId = incomingId || randomUUID();
  (req as any).id = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
});

// Security Headers (CSP, HSTS in production)
app.use(
  helmet({
    contentSecurityPolicy: env.isProduction
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
            frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            connectSrc: [
              "'self'",
              ...env.getAllowedOrigins(),
              'https://api.razorpay.com',
              'https://lumberjack.razorpay.com',
            ],
            fontSrc: ["'self'", 'https:'],
            objectSrc: ["'none'"],
            upgradeInsecureRequests: [],
          },
        }
      : false,
    crossOriginEmbedderPolicy: false,
    hsts: env.isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
  })
);

// CORS configuration for cookies and auth headers (must run before rate limiters, auth, and API routes)
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps, curl, server-to-server)
    if (!origin) return callback(null, true);

    const normalizedOrigin = origin.replace(/[\r\n]/g, '').trim().replace(/\/+$/, '');
    const allowedOrigins = env.getAllowedOrigins();

    if (env.isProduction || env.APP_ENV === 'staging') {
      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }
      Logger.warn(`Blocked CORS request from unauthorized origin: ${normalizedOrigin}`);
      const corsError: any = new Error('Blocked by CORS policy: Origin not allowed');
      corsError.statusCode = 403;
      return callback(corsError, false);
    }

    if (
      normalizedOrigin.startsWith('http://localhost:') ||
      normalizedOrigin.startsWith('http://127.0.0.1:') ||
      allowedOrigins.includes(normalizedOrigin)
    ) {
      return callback(null, true);
    }

    Logger.warn(`Blocked CORS request from unauthorized origin in dev/test: ${normalizedOrigin}`);
    const corsError: any = new Error('Blocked by CORS policy: Origin not allowed');
    corsError.statusCode = 403;
    return callback(corsError, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Request-Id'],
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Body parsers & cookies (preserving rawBody for cryptographic webhook verification)
app.use(
  express.json({
    limit: '10mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser(env.COOKIE_SECRET));
app.use('/api/v1/notifications/whatsapp', whatsApp);
app.use('/api/notifications/whatsapp', whatsApp);

if (env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// Global API rate limiter (1000 requests per 15 minutes)
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  message: { success: false, message: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', globalLimiter);
app.use('/api/v1', globalLimiter);

// Dedicated strict rate limiter for authentication routes (prevent brute force)
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30, // 30 login/register attempts per 15 minutes per IP
  message: {
    success: false,
    message: 'Too many authentication attempts. Please try again after 15 minutes.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(['/api/v1/auth/login', '/api/auth/login'], authRateLimiter);
app.use(['/api/v1/auth/register', '/api/auth/register'], authRateLimiter);

// Strict rate limiter for password recovery endpoints (prevent email enumeration and spam)
export const passwordResetRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10, // 10 password reset requests per 15 minutes per IP
  message: {
    success: false,
    message: 'Too many password reset requests. Please try again after 15 minutes.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(['/api/v1/auth/forgot-password', '/api/auth/forgot-password'], passwordResetRateLimiter);
app.use(['/api/v1/auth/reset-password', '/api/auth/reset-password'], passwordResetRateLimiter);

// Comprehensive Health check endpoint (redacts DB host/name and memory telemetry)
export const healthHandler = (req: express.Request, res: express.Response) => {
  const dbStatus = getDatabaseStatus();
  const isHealthy = dbStatus.state === 'connected';

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    service: 'Dealbranzo API Gateway',
    database: {
      status: isHealthy ? 'connected' : 'unavailable',
    },
    endpoints: {
      v1: '/api/v1',
      legacy: '/api',
    },
  });
};

app.get('/health', healthHandler);
app.get('/api/v1/health', healthHandler);

// Mount API routes (versioned v1 and legacy compatibility alias)
app.use('/api/v1', routes);
app.use('/api', routes);

// Centralized error handler
app.use(errorHandler);
