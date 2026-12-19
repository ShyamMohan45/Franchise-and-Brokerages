import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../app';
import { env } from '../config/env';

const APPROVED_PRODUCTION_ORIGINS = [
  'https://franchisebridge.cv',
  'https://www.franchisebridge.cv',
  'https://franchise-and-brokerages-sw65.vercel.app',
];

describe('FranchiseBridge Production CORS & Preflight Security Suite', () => {
  it('includes all approved production domains (apex, www, vercel) without newlines or trailing slashes', () => {
    const origins = env.getAllowedOrigins();
    for (const expected of APPROVED_PRODUCTION_ORIGINS) {
      expect(origins).toContain(expected);
    }
    for (const origin of origins) {
      expect(origin).not.toMatch(/[\r\n]/);
      expect(origin).not.toMatch(/\/$/);
    }
  });

  it('supports both www and non-www custom domain variants cleanly', () => {
    const origins = env.getAllowedOrigins();
    expect(origins).toContain('https://franchisebridge.cv');
    expect(origins).toContain('https://www.franchisebridge.cv');
  });

  it.each(APPROVED_PRODUCTION_ORIGINS)(
    'allows OPTIONS preflight for %s with exact Access-Control-Allow-Origin and credentials=true',
    async (origin) => {
      const res = await request(app)
        .options('/api/auth/register')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type,authorization');

      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(res.headers['access-control-allow-origin']).not.toBe('*');
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['access-control-allow-headers']).toContain('Authorization');
      expect(res.headers['access-control-allow-headers']).toContain('Content-Type');
    }
  );

  it.each(APPROVED_PRODUCTION_ORIGINS)(
    'preserves CORS headers for %s on 401 GET /api/auth/me and /api/v1/auth/me',
    async (origin) => {
      const resLegacy = await request(app).get('/api/auth/me').set('Origin', origin);
      expect(resLegacy.status).toBe(401);
      expect(resLegacy.headers['access-control-allow-origin']).toBe(origin);
      expect(resLegacy.headers['access-control-allow-credentials']).toBe('true');

      const resV1 = await request(app).get('/api/v1/auth/me').set('Origin', origin);
      expect(resV1.status).toBe(401);
      expect(resV1.headers['access-control-allow-origin']).toBe(origin);
      expect(resV1.headers['access-control-allow-credentials']).toBe('true');
    }
  );

  it('rejects unapproved origins in production with HTTP 403 (never 500) and omits CORS headers', async () => {
    const origNodeEnv = env.isProduction;
    (env as any).isProduction = true;
    try {
      const optionsRes = await request(app)
        .options('/api/auth/register')
        .set('Origin', 'https://untrusted.example.com')
        .set('Access-Control-Request-Method', 'POST');

      expect(optionsRes.status).toBe(403);
      expect(optionsRes.body.success).toBe(false);
      expect(optionsRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(optionsRes.headers['access-control-allow-credentials']).toBeUndefined();

      const getRes = await request(app)
        .get('/api/auth/me')
        .set('Origin', 'https://untrusted.example.com');

      expect(getRes.status).toBe(403);
      expect(getRes.body.success).toBe(false);
      expect(getRes.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      (env as any).isProduction = origNodeEnv;
    }
  });
});
