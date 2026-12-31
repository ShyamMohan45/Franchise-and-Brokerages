import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Request, Response } from 'express';
import { submitContactEnquiry } from '../controllers/publicController';
import { ContactEnquiry } from '../models/ContactEnquiry';
import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { EmailService } from '../services/emailService';
import { generateToken } from '../utils/jwt';

function createMockReqRes(options: {
  body?: any;
  headers?: any;
  cookies?: any;
}) {
  const req = {
    body: options.body || {},
    headers: options.headers || {},
    cookies: options.cookies || {},
  } as unknown as Request;

  let statusCode = 200;
  let responseData: any = null;

  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(data: any) {
      responseData = data;
      return this;
    },
  } as unknown as Response;

  return {
    req,
    res,
    getStatusCode: () => statusCode,
    getResponseData: () => responseData,
  };
}

describe('Contact Us Enquiry -> Admin Notification & Routing Flow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects empty required fields with HTTP 400 and does not persist anything', async () => {
    const createSpy = vi.spyOn(ContactEnquiry, 'create');
    const { req, res, getStatusCode, getResponseData } = createMockReqRes({
      body: { fullName: '', email: '', subject: '', message: '' },
    });

    await submitContactEnquiry(req, res);

    expect(getStatusCode()).toBe(400);
    expect(getResponseData().success).toBe(false);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('persists public/investor query without requiring phone, notifies active admins, and alerts dealbranzo@gmail.com', async () => {
    const createSpy = vi.spyOn(ContactEnquiry, 'create').mockResolvedValueOnce({
      _id: 'enq-123',
      fullName: 'Aarav Shah',
      email: 'aarav@example.com',
      phone: '',
      subject: 'QSR Franchise Expansion',
      message: 'Interested in opening a QSR franchise unit in Mumbai.',
      interestType: 'invest_in_franchise',
      senderRole: 'investor',
      status: 'new',
    } as any);

    const userFindSpy = vi.spyOn(User, 'find').mockReturnValueOnce({
      select: vi.fn().mockResolvedValueOnce([
        { _id: 'admin-1', email: 'broker.admin@franchisebridge.com' },
      ]),
    } as any);

    const insertNotificationsSpy = vi
      .spyOn(Notification, 'insertMany')
      .mockResolvedValueOnce([] as any);

    const emailSpy = vi.spyOn(EmailService, 'sendEmail').mockResolvedValueOnce({
      sent: false,
      reason: 'mocked',
    } as any);

    const { req, res, getStatusCode, getResponseData } = createMockReqRes({
      body: {
        fullName: 'Aarav Shah',
        email: 'Aarav@Example.com ',
        subject: 'QSR Franchise Expansion',
        message: 'Interested in opening a QSR franchise unit in Mumbai.',
        interestType: 'invest_in_franchise',
        senderRole: 'investor',
      },
    });

    await submitContactEnquiry(req, res);

    expect(getStatusCode()).toBe(201);
    expect(getResponseData().success).toBe(true);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        fullName: 'Aarav Shah',
        email: 'aarav@example.com',
        phone: '',
        senderRole: 'investor',
        interestType: 'invest_in_franchise',
      })
    );
    expect(userFindSpy).toHaveBeenCalledWith({
      role: { $in: ['admin', 'super_admin'] },
      status: 'active',
    });
    expect(insertNotificationsSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          recipient: 'admin-1',
          type: 'new_enquiry',
          actionUrl: '/dashboard/admin?tab=enquiries',
        }),
      ])
    );
    expect(emailSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: process.env.ADMIN_ALERT_EMAIL || process.env.FROM_EMAIL || 'notifications@franchisebridge.com',
        subject: expect.stringContaining('[Investor]'),
      })
    );
  });

  it('attaches authenticated user id and authoritative role when Bearer token is provided', async () => {
    const token = generateToken({ userId: 'user-brand-99', role: 'business_owner', email: 'brand@example.com' });

    vi.spyOn(User, 'findById').mockReturnValueOnce({
      select: vi.fn().mockResolvedValueOnce({
        _id: 'user-brand-99',
        role: 'business_owner',
      }),
    } as any);

    const createSpy = vi.spyOn(ContactEnquiry, 'create').mockResolvedValueOnce({
      _id: 'enq-456',
      fullName: 'Rohan Verma',
      email: 'brand@example.com',
      senderRole: 'business_owner',
      submittedBy: 'user-brand-99',
    } as any);

    vi.spyOn(User, 'find').mockReturnValueOnce({
      select: vi.fn().mockResolvedValueOnce([]),
    } as any);

    vi.spyOn(EmailService, 'sendEmail').mockResolvedValueOnce({ sent: false } as any);

    const { req, res, getStatusCode } = createMockReqRes({
      headers: { authorization: `Bearer ${token}` },
      body: {
        fullName: 'Rohan Verma',
        email: 'brand@example.com',
        subject: 'Brand Listing Review',
        message: 'Please review our franchise onboarding documents.',
        interestType: 'expand_business',
        senderRole: 'visitor',
      },
    });

    await submitContactEnquiry(req, res);

    expect(getStatusCode()).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        submittedBy: 'user-brand-99',
        senderRole: 'business_owner',
      })
    );
  });
});
