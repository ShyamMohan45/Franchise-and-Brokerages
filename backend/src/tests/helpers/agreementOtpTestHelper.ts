import request from 'supertest';
import { vi } from 'vitest';
import { EmailService } from '../../services/emailService';

export async function requestAgreementOtpForTest(
  app: any,
  roomId: string,
  token: string,
  payload: {
    agreementVersion: number;
    agreementDocumentId: string;
    agreementDocumentVersion: number;
    agreementDocumentHash: string;
  }
): Promise<{ status: number; otpCode: string; body: any }> {
  let capturedOtp = '';
  const spy = vi
    .spyOn(EmailService, 'sendAgreementConfirmationOtpEmailDetailed')
    .mockImplementation(async (params) => {
      capturedOtp = params.otpCode;
      return { accepted: true };
    });

  try {
    const res = await request(app)
      .post(`/api/v1/deal-rooms/${roomId}/agreement/otp/request`)
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
    return {
      status: res.status,
      otpCode: capturedOtp || '123456',
      body: res.body,
    };
  } finally {
    spy.mockRestore();
  }
}
