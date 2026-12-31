import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import zlib from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { app } from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { renderFinancialPdfBuffer } from '../services/invoiceService';
import { generateToken } from '../utils/jwt';

function decodePdfHexStrings(streamText: string): string {
  return streamText.replace(/<([0-9A-Fa-f]+)>/g, (_, hex: string) => Buffer.from(hex, 'hex').toString('latin1'));
}

function extractPdfContentText(buf: Buffer): Promise<string> {
  return PDFDocument.load(buf).then((doc) => {
    const chunks: string[] = [];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        const filter = obj.dict.get(PDFName.of('Filter'));
        const raw = Buffer.from(obj.contents);
        if (filter && filter.toString().includes('FlateDecode')) {
          try {
            chunks.push(decodePdfHexStrings(zlib.inflateSync(raw).toString('latin1')));
          } catch {
            chunks.push(decodePdfHexStrings(raw.toString('latin1')));
          }
        } else {
          chunks.push(decodePdfHexStrings(raw.toString('latin1')));
        }
      }
    }
    return chunks.join('\n');
  });
}

describe('Phase D.8 — Production Readiness, Watermark, Env & RBAC Suite', () => {
  it('renders DEALBRANZO branding and TEST / STAGING - SIMULATED DOCUMENT watermark on PDFs when in staging or Razorpay test mode, and omits watermark in live production', async () => {
    const sampleParams = {
      title: 'Tax Invoice',
      documentNumber: 'FB-INV-2026-0001',
      statusLabel: 'PAID',
      issuedDate: new Date('2026-12-30T10:00:00Z'),
      seller: {
        legalName: 'Dealbranzo Advisory Desk',
        billingAddress: 'Mumbai, Maharashtra, India',
        state: 'Maharashtra',
      },
      buyer: {
        fullName: 'Synthetic Buyer',
        email: 'buyer@example.com',
      },
      references: [{ label: 'Agreement', value: 'CA-165656-350' }],
      items: [{ description: 'Brokerage Commission', quantity: 1, unitPrice: 15000, amount: 15000 }],
      subtotal: 15000,
      taxLabel: 'GST (18%)',
      taxRate: 18,
      taxAmount: 2700,
      totalAmount: 17700,
      amountReceived: 17700,
      outstandingBalance: 0,
    };

    const origIsProd = env.isProduction;
    const origMode = env.RAZORPAY_MODE;
    try {
      // Staging: NODE_ENV=production + RAZORPAY_MODE=test => MUST have watermark
      (env as any).isProduction = true;
      (env as any).RAZORPAY_MODE = 'test';
      const stagingPdf = await renderFinancialPdfBuffer(sampleParams);
      const stagingText = await extractPdfContentText(stagingPdf);
      expect(stagingText).toContain('DEALBRANZO');
      expect(stagingText).toContain('TEST / STAGING - SIMULATED DOCUMENT');

      // Live Production: NODE_ENV=production + RAZORPAY_MODE=live => MUST NOT have watermark
      (env as any).isProduction = true;
      (env as any).RAZORPAY_MODE = 'live';
      const livePdf = await renderFinancialPdfBuffer(sampleParams);
      const liveText = await extractPdfContentText(livePdf);
      expect(liveText).toContain('DEALBRANZO');
      expect(liveText).not.toContain('TEST / STAGING - SIMULATED DOCUMENT');
    } finally {
      (env as any).isProduction = origIsProd;
      (env as any).RAZORPAY_MODE = origMode;
    }
  });

  it('defaults optional background workers and presigned URLs to disabled for safe deployment', () => {
    expect(env.ALLOW_PRESIGNED_URLS).toBe(false);
    expect(env.MEETING_REMINDERS_ENABLED).toBe(false);
    expect(env.ENABLE_REMINDER_POLL).toBe(false);
    expect(env.FINANCIAL_RECONCILIATION_ENABLED).toBe(false);
    expect(env.INVOICE_REMINDERS_ENABLED).toBe(false);
    expect(env.EXPO_PUSH_ENABLED).toBe(false);
  });

  it('rejects unauthenticated requests across protected endpoints with 401', async () => {
    const endpoints = [
      '/api/v1/auth/me',
      '/api/v1/admin/users',
      '/api/v1/commissions/broker/earnings/summary',
      '/api/v1/deal-rooms',
    ];
    for (const ep of endpoints) {
      const res = await request(app).get(ep);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    }
  });

  it('enforces role-based access control across all 5 platform roles', async () => {
    const usersById: Record<string, any> = {
      '507f1f77bcf86cd799439011': { _id: '507f1f77bcf86cd799439011', email: 'inv@test.local', role: 'investor', status: 'active', tokenVersion: 0 },
      '507f1f77bcf86cd799439012': { _id: '507f1f77bcf86cd799439012', email: 'brand@test.local', role: 'business_owner', status: 'active', tokenVersion: 0 },
      '507f1f77bcf86cd799439013': { _id: '507f1f77bcf86cd799439013', email: 'broker@test.local', role: 'broker', status: 'active', tokenVersion: 0 },
      '507f1f77bcf86cd799439014': { _id: '507f1f77bcf86cd799439014', email: 'admin@test.local', role: 'admin', status: 'active', tokenVersion: 0 },
      '507f1f77bcf86cd799439015': { _id: '507f1f77bcf86cd799439015', email: 'super@test.local', role: 'super_admin', status: 'active', tokenVersion: 0 },
    };
    const findByIdSpy = vi.spyOn(User, 'findById').mockImplementation((id: any) => Promise.resolve(usersById[String(id)] || null) as any);

    try {
      const investorToken = generateToken({ userId: '507f1f77bcf86cd799439011', email: 'inv@test.local', role: 'investor' });
      const brandToken = generateToken({ userId: '507f1f77bcf86cd799439012', email: 'brand@test.local', role: 'business_owner' });
      const brokerToken = generateToken({ userId: '507f1f77bcf86cd799439013', email: 'broker@test.local', role: 'broker' });
      const adminToken = generateToken({ userId: '507f1f77bcf86cd799439014', email: 'admin@test.local', role: 'admin' });
      const superToken = generateToken({ userId: '507f1f77bcf86cd799439015', email: 'super@test.local', role: 'super_admin' });

      // Investor and Brand cannot access Admin users or Broker compensation
      for (const tok of [investorToken, brandToken]) {
        const adminRes = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${tok}`);
        expect(adminRes.status).toBe(403);
        const compRes = await request(app).get('/api/v1/commissions/broker/earnings/summary').set('Authorization', `Bearer ${tok}`);
        expect(compRes.status).toBe(403);
      }

      // Broker cannot access Admin users management
      const brokerAdminRes = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${brokerToken}`);
      expect(brokerAdminRes.status).toBe(403);

      // Regular Admin cannot mutate Super Admin-only broker compensation policies
      const adminPolicyRes = await request(app)
        .post('/api/v1/commissions/compensation/policies')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ scope: 'GLOBAL', calculationType: 'PERCENTAGE', ratePercent: 25 });
      expect(adminPolicyRes.status).toBe(403);

      // Super Admin passes RBAC gate on Super Admin-only endpoint (validation/body check, never 401/403)
      const superPolicyRes = await request(app)
        .post('/api/v1/commissions/compensation/policies')
        .set('Authorization', `Bearer ${superToken}`)
        .send({});
      expect([400, 422]).toContain(superPolicyRes.status);
    } finally {
      findByIdSpy.mockRestore();
    }
  });
});
