import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../app';
import { env } from '../config/env';

describe('FranchiseBridge Production CORS & Preflight Security Suite', () => {
  const originalClientUrl = env.CLIENT_URL;

  beforeEach(() => {
    (env as any).CLIENT_URL = originalClientUrl;
  });

  afterEach(() => {
    (env as any).CLIENT_URL = originalClientUrl;
  });

  it('normalizes trailing slashes and newlines in getAllowedOrigins()', () => {
    const origins = env.getAllowedOrigins();
    expect(origins).toContain('https://franchise-and-brokerages-sw65.vercel.app');
    for (const origin of origins) {
      expect(origin).not.toMatch(/[\r\n]/);
      expect(origin).not.toMatch(/\/$/);
    }
  });

  it('returns explicit Access-Control-Allow-Origin and credentials=true on OPTIONS /api/auth/register for approved origin', async () => {
    const res = await request(app)
      .options('/api/auth/register')
      .set('Origin', 'https://franchise-and-brokerages-sw65.vercel.app')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(
      'https://franchise-and-brokerages-sw65.vercel.app'
    );
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-headers']).toContain('Authorization');
    expect(res.headers['access-control-allow-headers']).toContain('Content-Type');
  });

  it('returns CORS headers even on 401 GET /api/auth/me and 401 GET /api/v1/auth/me', async () => {
    const resLegacy = await request(app)
      .get('/api/auth/me')
      .set('Origin', 'https://franchise-and-brokerages-sw65.vercel.app');

    expect(resLegacy.status).toBe(401);
    expect(resLegacy.headers['access-control-allow-origin']).toBe(
      'https://franchise-and-brokerages-sw65.vercel.app'
    );
    expect(resLegacy.headers['access-control-allow-credentials']).toBe('true');

    const resV1 = await request(app)
      .get('/api/v1/auth/me')
      .set('Origin', 'https://franchise-and-brokerages-sw65.vercel.app');

    expect(resV1.status).toBe(401);
    expect(resV1.headers['access-control-allow-origin']).toBe(
      'https://franchise-and-brokerages-sw65.vercel.app'
    );
    expect(resV1.headers['access-control-allow-credentials']).toBe('true');
  });

  it('omits Access-Control-Allow-Origin for unapproved origins without triggering 500 errors', async () => {
    const origNodeEnv = env.isProduction;
    (env as any).isProduction = true;
    try {
      const res = await request(app)
        .options('/api/auth/register')
        .set('Origin', 'https://untrusted.example.com')
        .set('Access-Control-Request-Method', 'POST');

      expect([200, 204, 403]).toContain(res.status);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    } finally {
      (env as any).isProduction = origNodeEnv;
    }
  });
});
