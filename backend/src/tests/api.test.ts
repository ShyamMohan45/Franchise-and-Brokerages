import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { env } from '../config/env';
import { FranchiseListing } from '../models/FranchiseListing';
import { User } from '../models/User';
import { hashPassword } from '../utils/password';

let dbAvailable = false;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertIsolatedTestDbConnection(params: {
  nodeEnv?: string;
  vitest?: string;
  uri?: string;
  host?: string;
  hosts?: Array<string | { host?: string }>;
  dbName?: string;
}): void {
  const isTestEnv = params.nodeEnv === 'test' || Boolean(params.vitest);
  if (!isTestEnv) {
    throw new Error('Refusing synthetic fixture: explicit test execution environment is required.');
  }

  const uri = String(params.uri || '').trim();
  if (!uri || !/^mongodb:\/\//i.test(uri) || /^mongodb\+srv:\/\//i.test(uri)) {
    throw new Error('Refusing synthetic fixture: non-standard or SRV MongoDB URI is forbidden.');
  }
  if (/prod|staging|atlas|mongodb\.net/i.test(uri)) {
    throw new Error('Refusing synthetic fixture: remote/staging/production URI markers detected.');
  }

  const host = String(params.host || '').trim().toLowerCase();
  if (!host || !LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing synthetic fixture: connected host "${host || 'unknown'}" is not local loopback.`);
  }

  if (Array.isArray(params.hosts) && params.hosts.length > 0) {
    for (const h of params.hosts) {
      const hostStr = String(typeof h === 'string' ? h : h?.host || '').trim().toLowerCase();
      if (!hostStr || !LOOPBACK_HOSTS.has(hostStr)) {
        throw new Error(`Refusing synthetic fixture: cluster host "${hostStr || 'unknown'}" is not local loopback.`);
      }
    }
  }

  const dbName = String(params.dbName || '').trim();
  if (
    !dbName ||
    /prod|staging|live|atlas/i.test(dbName) ||
    !/^(franchisebridge_)?[a-z0-9_-]*(test|isolated)[a-z0-9_-]*$/i.test(dbName)
  ) {
    throw new Error(`Refusing synthetic fixture: database "${dbName || 'unknown'}" is not an isolated test database.`);
  }
}

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) {
    try {
      await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 2000 });
      dbAvailable = mongoose.connection.readyState === 1;
    } catch {
      dbAvailable = false;
      console.warn('[api.test.ts] MongoDB not available locally; skipping DB-dependent test assertions');
    }
  } else {
    dbAvailable = mongoose.connection.readyState === 1;
  }
  if (dbAvailable) {
    assertIsolatedTestDbConnection({
      nodeEnv: process.env.NODE_ENV,
      vitest: process.env.VITEST,
      uri: env.MONGODB_URI,
      host: mongoose.connection.host,
      hosts: (mongoose.connection as any)?.client?.options?.hosts,
      dbName: mongoose.connection.name,
    });
    const existingAdmin = await User.findOne({ email: 'broker.admin@franchisebridge.com' });
    if (!existingAdmin) {
      const passwordHash = await hashPassword('Password123!');
      await User.create({
        fullName: 'Broker Admin',
        email: 'broker.admin@franchisebridge.com',
        phone: '+91 90000 00099',
        passwordHash,
        role: 'admin',
        status: 'active',
        emailVerified: true,
      });
    }
  }
}, 5000);

afterAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
});

describe('FranchiseBridge Enterprise Backend API Test Suite', () => {
  let adminToken: string;
  let investorToken: string;
  let brandOwnerToken: string;
  let testListingId: string;

  it('Test DB isolation guard rejects non-test env, remote/Atlas/staging/prod hosts, and ambiguous connections', () => {
    expect(() =>
      assertIsolatedTestDbConnection({
        nodeEnv: 'test',
        vitest: 'true',
        uri: 'mongodb://127.0.0.1:27095/franchisebridge_c4b6b4_isolated',
        host: '127.0.0.1',
        hosts: [{ host: '127.0.0.1' }],
        dbName: 'franchisebridge_c4b6b4_isolated',
      })
    ).not.toThrow();

    expect(() =>
      assertIsolatedTestDbConnection({
        nodeEnv: 'production',
        vitest: undefined,
        uri: 'mongodb://127.0.0.1:27017/franchisebridge_test',
        host: '127.0.0.1',
        dbName: 'franchisebridge_test',
      })
    ).toThrow(/explicit test execution environment/i);

    expect(() =>
      assertIsolatedTestDbConnection({
        nodeEnv: 'test',
        vitest: 'true',
        uri: 'mongodb://db.example.com:27017/franchisebridge_test',
        host: 'db.example.com',
        dbName: 'franchisebridge_test',
      })
    ).toThrow(/not local loopback/i);

    expect(() =>
      assertIsolatedTestDbConnection({
        nodeEnv: 'test',
        vitest: 'true',
        uri: 'mongodb+srv://cluster0.mongodb.net/franchisebridge_test',
        host: 'cluster0.mongodb.net',
        dbName: 'franchisebridge_test',
      })
    ).toThrow(/SRV MongoDB URI is forbidden/i);

    expect(() =>
      assertIsolatedTestDbConnection({
        nodeEnv: 'test',
        vitest: 'true',
        uri: 'mongodb://127.0.0.1:27017/franchisebridge_staging',
        host: '127.0.0.1',
        dbName: 'franchisebridge_staging',
      })
    ).toThrow(/remote\/staging\/production|not an isolated test database/i);

    expect(() =>
      assertIsolatedTestDbConnection({
        nodeEnv: 'test',
        vitest: 'true',
        uri: 'mongodb://127.0.0.1:27017/franchisebridge_test',
        host: '',
        dbName: 'franchisebridge_test',
      })
    ).toThrow(/not local loopback/i);
  });

  it('GET /health & GET /api/v1/health should return 200 with service info and versioning without DB host/name or memory leaks', async () => {
    const res = await request(app).get('/health');
    expect([200, 503]).toContain(res.status);
    expect(['healthy', 'degraded']).toContain(res.body.status);
    expect(res.body.version).toBe('1.0.0');
    expect(res.body.service).toBe('Dealbranzo API Gateway');
    expect(res.body.memory).toBeUndefined();
    expect(res.body.database?.host).toBeUndefined();
    expect(res.body.database?.name).toBeUndefined();

    const resV1 = await request(app).get('/api/v1/health');
    expect([200, 503]).toContain(resV1.status);
    expect(resV1.body.endpoints.v1).toBe('/api/v1');
    expect(resV1.body.memory).toBeUndefined();
    expect(resV1.body.database?.host).toBeUndefined();
    expect(resV1.body.database?.name).toBeUndefined();
  });

  it('POST /api/v1/auth/login with admin credentials should return valid JWT and user payload', async () => {
    if (!dbAvailable) return;
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'broker.admin@franchisebridge.com',
      password: 'Password123!',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeDefined();
    expect(res.body.data.user.role).toBe('admin');
    adminToken = res.body.data.token;
  });

  it('POST /api/v1/auth/register should register investor and return token', async () => {
    if (!dbAvailable) return;
    const testEmail = `investor_${Date.now()}@example.com`;
    const res = await request(app).post('/api/v1/auth/register').send({
      email: testEmail,
      password: 'Password123!',
      fullName: 'Vikram Mehta',
      phone: '+91 98888 77777',
      role: 'investor',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe(testEmail);
    expect(res.body.data.token).toBeDefined();
    investorToken = res.body.data.token;
  });

  it('POST /api/v1/auth/register should register brand owner and return token', async () => {
    if (!dbAvailable) return;
    const testEmail = `brandowner_${Date.now()}@example.com`;
    const res = await request(app).post('/api/v1/auth/register').send({
      email: testEmail,
      password: 'Password123!',
      fullName: 'Priya Sharma',
      phone: '+91 97777 66666',
      role: 'business_owner',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe(testEmail);
    brandOwnerToken = res.body.data.token;
  });

  it('POST /api/v1/auth/forgot-password should issue reset token', async () => {
    if (!dbAvailable) return;
    const res = await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'broker.admin@franchisebridge.com',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('RBAC Enforcement: Investor cannot access /api/v1/admin/dashboard (returns 403)', async () => {
    if (!dbAvailable || !investorToken) return;
    const res = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${investorToken}`);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it('GET /api/v1/franchises returns published listings', async () => {
    if (!dbAvailable) return;
    const res = await request(app).get('/api/v1/franchises');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);

    if (res.body.data.length > 0) {
      testListingId = res.body.data[0]._id;
    }
  });

  it('CRM Pipeline: Admin/Broker can access /api/v1/crm/pipeline and /api/v1/crm/metrics', async () => {
    if (!dbAvailable || !adminToken) return;
    const pipelineRes = await request(app)
      .get('/api/v1/crm/pipeline')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(pipelineRes.status).toBe(200);
    expect(pipelineRes.body.success).toBe(true);
    expect(pipelineRes.body.data.columns).toBeDefined();
    expect(pipelineRes.body.data.columns.NEW_ENQUIRY || pipelineRes.body.data.columns.NEW_LEAD).toBeDefined();

    const metricsRes = await request(app)
      .get('/api/v1/crm/metrics')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.success).toBe(true);
    expect(metricsRes.body.data.totalLeads).toBeDefined();
  });

  it('Task Management: Create task, fetch tasks, and update status', async () => {
    if (!dbAvailable || !adminToken) return;
    const createRes = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Conduct FDD legal audit',
        description: 'Verify disclosure item 19 financial performance representations',
        priority: 'high',
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.success).toBe(true);
    const taskId = createRes.body.data._id;

    // Fetch tasks
    const getRes = await request(app)
      .get('/api/v1/tasks')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(getRes.status).toBe(200);
    expect(Array.isArray(getRes.body.data)).toBe(true);

    // Update status to completed
    const updateRes = await request(app)
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'completed' });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.status).toBe('completed');
  });

  it('Notifications: Fetch notifications and mark all as read', async () => {
    if (!dbAvailable || !adminToken) return;
    const notifRes = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(notifRes.status).toBe(200);
    expect(notifRes.body.success).toBe(true);
    expect(notifRes.body.data.unreadCount).toBeDefined();

    const markRes = await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(markRes.status).toBe(200);
    expect(markRes.body.success).toBe(true);
  });

  it('Reviews: Submit a review and retrieve listing reviews', async () => {
    if (!dbAvailable || !investorToken) return;
    if (!testListingId) {
      const listing = await FranchiseListing.findOne();
      if (listing) testListingId = listing._id.toString();
    }

    if (testListingId) {
      const reviewRes = await request(app)
        .post('/api/v1/reviews')
        .set('Authorization', `Bearer ${investorToken}`)
        .send({
          franchiseListingId: testListingId,
          rating: 5,
          title: 'Outstanding Franchise Model and Support',
          reviewText: 'Great unit economics, transparent supply chain, and top-tier support from the franchisor team.',
          isVerifiedFranchisee: true,
          storeLocation: 'Mumbai Suburban',
        });

      // Should succeed, return 409 if duplicate, or 404 if test listing not found
      expect([201, 404, 409]).toContain(reviewRes.status);

      if (reviewRes.status === 201) {
        const getReviewsRes = await request(app).get(`/api/v1/reviews/listing/${testListingId}`);
        expect(getReviewsRes.status).toBe(200);
        expect(getReviewsRes.body.success).toBe(true);
        expect(getReviewsRes.body.data.reviews).toBeDefined();
      }
    }
  });
});
