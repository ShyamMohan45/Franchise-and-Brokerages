import { Resend } from 'resend';
import { env } from '../config/env';
import { Logger } from '../utils/logger';

export interface MeetingInvitationEmailParams {
  to: string;
  recipientName: string;
  organizerName: string;
  brandOrRoomName: string;
  title: string;
  meetingType: string;
  scheduledStartTime: Date | string;
  scheduledEndTime: Date | string;
  meetingUrl?: string;
  agenda: string;
  dealRoomUrl?: string;
  idempotencyKey?: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHttpsUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeAppLinkUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatIstDateRange(
  startInput: Date | string,
  endInput: Date | string
): { dateLabel: string; startTimeLabel: string; endTimeLabel: string } {
  const start = new Date(startInput);
  const end = new Date(endInput);
  const dateFmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeFmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return {
    dateLabel: dateFmt.format(start),
    startTimeLabel: `${timeFmt.format(start)} IST`,
    endTimeLabel: `${timeFmt.format(end)} IST`,
  };
}

function formatMeetingTypeLabel(meetingType: string): string {
  return String(meetingType || 'negotiation')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  idempotencyKey?: string;
}

export class EmailService {
  private static resendClient: Resend | null = null;

  public static getResendClient(): Resend | null {
    if (!this.resendClient && env.RESEND_API_KEY) {
      this.resendClient = new Resend(env.RESEND_API_KEY);
    }
    return this.resendClient;
  }

  public static isConfigured(): boolean {
    return Boolean(env.RESEND_API_KEY);
  }

  public static async verifyConnection(): Promise<boolean> {
    if (!this.isConfigured()) {
      Logger.info('[EmailService] Resend API key not configured; operating in local dev/test mock mode.');
      return false;
    }
    Logger.info('[EmailService] Resend API provider initialized with configured API key.');
    return true;
  }

  public static async sendEmailDetailed(options: EmailOptions): Promise<{
    accepted: boolean;
    failureClass?: 'transient' | 'permanent' | 'timeout';
    errorMessage?: string;
  }> {
    const rawFrom = env.FROM_EMAIL || 'onboarding@resend.dev';
    const fromAddress = rawFrom.includes('<') ? rawFrom : `FranchiseBridge <${rawFrom}>`;

    if (env.RESEND_API_KEY) {
      try {
        const resend = this.getResendClient();
        if (!resend) {
          Logger.error('[EmailService] Resend client initialization failed.');
          return { accepted: false, failureClass: 'transient', errorMessage: 'Resend client initialization failed' };
        }

        const timeoutMs = 10000;
        let timeoutId: NodeJS.Timeout;

        const sendPromise = resend.emails.send(
          {
            from: fromAddress,
            to: options.to,
            subject: options.subject,
            html: options.html,
            text: options.text || options.html.replace(/<[^>]+>/g, ''),
          },
          options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined
        );

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            reject(new Error('Resend email dispatch timed out after 10 seconds'));
          }, timeoutMs);
        });

        try {
          const response: any = await Promise.race([sendPromise, timeoutPromise]);
          clearTimeout(timeoutId!);

          if (response?.error) {
            const errName = String(response.error?.name || '').toLowerCase();
            const errMsg = String(response.error?.message || 'Resend rejected dispatch');
            const statusCode = Number(response.error?.statusCode || 0);
            const isPermanent =
              errName.includes('validation') ||
              errName.includes('invalid') ||
              errName.includes('missing') ||
              (statusCode >= 400 && statusCode < 500 && statusCode !== 429);

            Logger.error('[EmailService] Resend API rejected email dispatch:', {
              name: response.error?.name,
              message: errMsg,
            });
            return {
              accepted: false,
              failureClass: isPermanent ? 'permanent' : 'transient',
              errorMessage: errMsg,
            };
          }

          if (response?.data?.id) {
            Logger.info(`[EmailService] Live email accepted by Resend API: ${response.data.id}`);
            return { accepted: true };
          }

          Logger.error('[EmailService] Resend API returned unexpected response without message ID.');
          return {
            accepted: false,
            failureClass: 'transient',
            errorMessage: 'Missing Resend message ID',
          };
        } catch (raceErr) {
          clearTimeout(timeoutId!);
          throw raceErr;
        }
      } catch (err: any) {
        const msg = String(err?.message || 'Resend dispatch exception');
        const isTimeout = msg.toLowerCase().includes('timed out');
        Logger.error('[EmailService] Resend dispatch exception:', {
          name: err?.name,
          message: msg,
        });
        return {
          accepted: false,
          failureClass: isTimeout ? 'timeout' : 'transient',
          errorMessage: msg,
        };
      }
    }

    if (env.isProduction) {
      Logger.error('[EmailService] Outbound email skipped: RESEND_API_KEY is not configured in production.');
      return {
        accepted: false,
        failureClass: 'permanent',
        errorMessage: 'RESEND_API_KEY not configured in production',
      };
    }

    Logger.info(`[EmailService - DEV/TEST MOCK] Email simulated to: ${options.to} | Subject: ${options.subject}`);
    return { accepted: true };
  }

  public static async sendEmail(options: EmailOptions): Promise<boolean> {
    const result = await this.sendEmailDetailed(options);
    return result.accepted;
  }

  public static async sendPasswordResetEmail(to: string, resetUrl: string): Promise<boolean> {
    return this.sendEmail({
      to,
      subject: 'FranchiseBridge - Password Reset Request',
      text: `FranchiseBridge Password Recovery Request\n\nWe received a request to reset the password for your FranchiseBridge account. Use the link below within 1 hour to create a new password:\n\n${resetUrl}\n\nThis link is single-use and expires in 1 hour. If you did not request this, please ignore this email. Your account remains secure.`,
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Reset Your Password - FranchiseBridge</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 40px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
            <div style="background-color: #14243A; padding: 24px 32px; text-align: left;">
              <span style="font-size: 22px; font-weight: 700; color: #FFFFFF; letter-spacing: -0.5px;">
                Franchise<span style="color: #3563FF;">Bridge</span>
              </span>
              <span style="display: block; font-size: 11px; color: #94A3B8; text-transform: uppercase; letter-spacing: 1px; margin-top: 4px; font-weight: 600;">
                Enterprise Brokerage Platform
              </span>
            </div>
            <div style="padding: 32px;">
              <h1 style="color: #0F172A; font-size: 20px; font-weight: 700; margin: 0 0 16px 0;">
                Password Recovery Request
              </h1>
              <p style="color: #475569; font-size: 14px; line-height: 24px; margin: 0 0 20px 0;">
                We received a request to reset the password for your FranchiseBridge account. Click the button below to establish a new password:
              </p>
              <div style="margin: 28px 0; text-align: center;">
                <a href="${resetUrl}" style="background-color: #3563FF; color: #FFFFFF; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block; box-shadow: 0 2px 4px rgba(53, 99, 255, 0.2);">
                  Reset My Password
                </a>
              </div>
              <div style="background-color: #F1F5F9; border-left: 4px solid #3563FF; padding: 12px 16px; border-radius: 4px; margin: 24px 0;">
                <p style="color: #334155; font-size: 13px; line-height: 20px; margin: 0; font-weight: 500;">
                  <strong>Security Notice:</strong> This password reset link is valid for <strong>1 hour</strong> and can only be used once.
                </p>
              </div>
              <p style="color: #64748B; font-size: 13px; line-height: 20px; margin: 20px 0 0 0;">
                If you did not request a password reset, you can safely ignore this email. Your password will not change and your account remains protected.
              </p>
              <div style="margin-top: 28px; padding-top: 20px; border-top: 1px solid #E2E8F0;">
                <p style="color: #94A3B8; font-size: 11px; line-height: 18px; margin: 0;">
                  If the button above does not work, copy and paste this link into your browser:<br>
                  <a href="${resetUrl}" style="color: #3563FF; word-break: break-all;">${resetUrl}</a>
                </p>
              </div>
            </div>
            <div style="background-color: #F8FAFC; padding: 16px 32px; border-top: 1px solid #E2E8F0; text-align: center;">
              <p style="color: #94A3B8; font-size: 11px; margin: 0;">
                &copy; FranchiseBridge Enterprise Platform. Confidential &amp; Proprietary.
              </p>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendVerificationEmail(to: string, verifyUrl: string): Promise<boolean> {
    return this.sendEmail({
      to,
      subject: 'FranchiseBridge - Verify Your Account',
      text: `Please verify your FranchiseBridge account by visiting: ${verifyUrl}`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: auto; padding: 32px 24px; border: 1px solid #E2E8F0; border-radius: 12px; background-color: #FFFFFF;">
          <div style="margin-bottom: 24px;">
            <span style="font-size: 20px; font-weight: bold; color: #1E293B;">Franchise<span style="color: #2563EB;">Bridge</span></span>
          </div>
          <h2 style="color: #0F172A; font-size: 22px; margin-bottom: 16px;">Verify Your Email Address</h2>
          <p style="color: #475569; font-size: 15px; line-height: 24px;">Welcome to FranchiseBridge. To activate your full brokerage and deal room capabilities, please verify your email address.</p>
          <div style="margin: 28px 0;">
            <a href="${verifyUrl}" style="background-color: #2563EB; color: #FFFFFF; padding: 12px 28px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 15px; display: inline-block;">Verify Email</a>
          </div>
        </div>
      `,
    });
  }

  public static async sendBrokerInvitationEmail(
    to: string,
    fullName: string,
    setupUrl: string
  ): Promise<boolean> {
    const safeName = escapeHtml(fullName);
    const safeSetupUrl = sanitizeAppLinkUrl(setupUrl) || '';
    return this.sendEmail({
      to,
      subject: 'FranchiseBridge - Broker Account Invitation & Password Setup',
      text: `Hello ${fullName},\n\nA FranchiseBridge Super Administrator has provisioned your Broker account.\nSet up your password within 24 hours using this link:\n\n${setupUrl}\n\nThis link is single-use. If you did not expect this invitation, please contact platform administration.`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 600px; margin: 24px auto; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
          <div style="background-color: #14243A; padding: 20px 28px; color: #FFFFFF;">
            <strong style="font-size: 20px;">Franchise<span style="color: #3563FF;">Bridge</span></strong>
            <div style="font-size: 11px; color: #94A3B8; text-transform: uppercase; margin-top: 4px;">Brokerage Operations Desk</div>
          </div>
          <div style="padding: 28px; background-color: #FFFFFF;">
            <h2 style="margin: 0 0 12px 0; color: #0F172A; font-size: 18px;">Welcome to FranchiseBridge, ${safeName}</h2>
            <p style="color: #475569; font-size: 14px; line-height: 22px;">
              A Super Administrator has provisioned your <strong>Broker</strong> account. Click below to set your password and activate access:
            </p>
            ${safeSetupUrl ? `<div style="margin: 24px 0; text-align: center;">
              <a href="${escapeHtml(safeSetupUrl)}" style="background-color: #3563FF; color: #FFFFFF; padding: 12px 28px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">
                Set Up Broker Password
              </a>
            </div>` : ''}
            <p style="color: #64748B; font-size: 12px;">This single-use setup link expires in 24 hours.</p>
          </div>
        </div>
      `,
    });
  }

  public static async sendEnquiryNotification(
    to: string,
    investorName: string,
    brandName: string,
    city: string,
    budget: string
  ): Promise<boolean> {
    return this.sendEmail({
      to,
      subject: `New Franchise Inquiry for ${brandName} from ${investorName}`,
      text: `A new verified investor application has been submitted by ${investorName} for territory: ${city} with capital: ${budget}.`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: auto; padding: 32px 24px; border: 1px solid #E2E8F0; border-radius: 12px; background-color: #FFFFFF;">
          <h2 style="color: #0F172A; font-size: 20px; margin-bottom: 12px;">New Franchise Inquiry</h2>
          <p style="color: #475569; font-size: 15px; line-height: 24px;">A new prospective franchisee inquiry has been submitted for <strong>${escapeHtml(brandName)}</strong>.</p>
          <div style="background-color: #F8FAFC; border-radius: 8px; padding: 16px; margin: 20px 0;">
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Candidate:</strong> ${escapeHtml(investorName)}</p>
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Target City:</strong> ${escapeHtml(city)}</p>
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Investment Budget:</strong> ${escapeHtml(budget)}</p>
          </div>
          <p style="color: #64748B; font-size: 13px;">Manage this candidate via your assigned FranchiseBridge CRM deal pipeline.</p>
        </div>
      `,
    });
  }

  public static async sendListingApprovedNotification(to: string, brandName: string): Promise<boolean> {
    return this.sendEmail({
      to,
      subject: `Franchise Opportunity Approved: ${brandName}`,
      text: `Congratulations! Your franchise opportunity for ${brandName} has been verified and published to the marketplace.`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: auto; padding: 32px 24px; border: 1px solid #E2E8F0; border-radius: 12px; background-color: #FFFFFF;">
          <h2 style="color: #059669; font-size: 20px; margin-bottom: 12px;">Franchise Opportunity Approved</h2>
          <p style="color: #475569; font-size: 15px; line-height: 24px;">Your listing for <strong>${escapeHtml(brandName)}</strong> has been approved by the brokerage compliance team and is now actively published on the marketplace.</p>
        </div>
      `,
    });
  }

  public static async sendCommissionNotification(
    to: string,
    agreementNumber: string,
    milestoneName: string,
    amountFormatted: string,
    dueDateFormatted: string
  ): Promise<boolean> {
    return this.sendEmail({
      to,
      subject: `Brokerage Commission Invoice Due: ${agreementNumber}`,
      text: `Commission milestone "${milestoneName}" of ${amountFormatted} under agreement ${agreementNumber} is scheduled for payment on ${dueDateFormatted}.`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: auto; padding: 32px 24px; border: 1px solid #E2E8F0; border-radius: 12px; background-color: #FFFFFF;">
          <h2 style="color: #0F172A; font-size: 20px; margin-bottom: 12px;">Commission Milestone Notice</h2>
          <p style="color: #475569; font-size: 15px; line-height: 24px;">This is a scheduled reminder for an upcoming or pending commission payment milestone.</p>
          <div style="background-color: #F8FAFC; border-radius: 8px; padding: 16px; margin: 20px 0;">
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Agreement:</strong> ${escapeHtml(agreementNumber)}</p>
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Milestone:</strong> ${escapeHtml(milestoneName)}</p>
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Amount Due:</strong> ${escapeHtml(amountFormatted)}</p>
            <p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>Due Date:</strong> ${escapeHtml(dueDateFormatted)}</p>
          </div>
        </div>
      `,
    });
  }

  public static async sendMeetingInvitationEmail(
    params: MeetingInvitationEmailParams
  ): Promise<boolean> {
    const safeMeetingUrl = sanitizeHttpsUrl(params.meetingUrl);
    const safeDealRoomUrl =
      sanitizeAppLinkUrl(params.dealRoomUrl) ||
      `${String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '')}/dashboard`;

    const { dateLabel, startTimeLabel, endTimeLabel } = formatIstDateRange(
      params.scheduledStartTime,
      params.scheduledEndTime
    );
    const typeLabel = formatMeetingTypeLabel(params.meetingType);

    const safeRecipient = escapeHtml(params.recipientName || 'Partner');
    const safeOrganizer = escapeHtml(params.organizerName || 'FranchiseBridge Advisory');
    const safeContext = escapeHtml(params.brandOrRoomName || 'FranchiseBridge Deal Room');
    const safeTitle = escapeHtml(params.title);
    const safeType = escapeHtml(typeLabel);
    const safeAgenda = escapeHtml(params.agenda).replace(/\r?\n/g, '<br/>');

    const textLines = [
      `Hello ${params.recipientName || 'Partner'},`,
      '',
      `${params.organizerName || 'FranchiseBridge Advisory'} has scheduled a meeting for ${params.brandOrRoomName || 'FranchiseBridge Deal Room'}.`,
      '',
      `Title: ${params.title}`,
      `Type: ${typeLabel}`,
      `Date: ${dateLabel}`,
      `Time: ${startTimeLabel} - ${endTimeLabel}`,
      `Agenda: ${params.agenda}`,
      '',
      safeMeetingUrl
        ? `Join Meeting: ${safeMeetingUrl}`
        : 'Meeting join details will be shared separately.',
      `View Deal Room: ${safeDealRoomUrl}`,
    ];

    const joinBlockHtml = safeMeetingUrl
      ? `<a href="${escapeHtml(safeMeetingUrl)}" style="background-color: #3563FF; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block; margin-right: 10px;">Join Meeting</a>`
      : `<p style="color: #475569; font-size: 13px; background-color: #F1F5F9; padding: 10px 14px; border-radius: 6px; margin: 0 0 16px 0;">Meeting join details will be shared separately.</p>`;

    return this.sendEmail({
      to: params.to,
      subject: `FranchiseBridge Meeting Invitation: ${params.title} (${dateLabel})`,
      text: textLines.join('\n'),
      idempotencyKey: params.idempotencyKey,
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 32px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #14243A; padding: 20px 28px;">
              <span style="font-size: 20px; font-weight: 700; color: #FFFFFF;">Franchise<span style="color: #3563FF;">Bridge</span></span>
              <span style="display: block; font-size: 11px; color: #94A3B8; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px;">Deal Room Meeting Invitation</span>
            </div>
            <div style="padding: 28px;">
              <p style="color: #334155; font-size: 14px; margin: 0 0 12px 0;">Hello <strong>${safeRecipient}</strong>,</p>
              <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 20px 0;">
                <strong>${safeOrganizer}</strong> has scheduled a <strong>${safeType}</strong> session for <strong>${safeContext}</strong>.
              </p>
              <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 16px 20px; margin-bottom: 20px;">
                <div style="font-size: 16px; font-weight: 700; color: #0F172A; margin-bottom: 10px;">${safeTitle}</div>
                <div style="font-size: 13px; color: #334155; line-height: 22px;">
                  <div><strong>Date:</strong> ${escapeHtml(dateLabel)}</div>
                  <div><strong>Time:</strong> ${escapeHtml(startTimeLabel)} – ${escapeHtml(endTimeLabel)}</div>
                  <div><strong>Type:</strong> ${safeType}</div>
                </div>
                <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid #E2E8F0; font-size: 13px; color: #475569;">
                  <strong>Agenda:</strong><br/>${safeAgenda}
                </div>
              </div>
              <div style="margin: 22px 0;">
                ${joinBlockHtml}
                <a href="${escapeHtml(safeDealRoomUrl)}" style="background-color: #0F172A; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">View Deal Room</a>
              </div>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendMeetingUpdatedEmail(
    params: MeetingInvitationEmailParams
  ): Promise<boolean> {
    const safeMeetingUrl = sanitizeHttpsUrl(params.meetingUrl);
    const safeDealRoomUrl =
      sanitizeAppLinkUrl(params.dealRoomUrl) ||
      `${String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '')}/dashboard`;

    const { dateLabel, startTimeLabel, endTimeLabel } = formatIstDateRange(
      params.scheduledStartTime,
      params.scheduledEndTime
    );
    const typeLabel = formatMeetingTypeLabel(params.meetingType);

    const safeRecipient = escapeHtml(params.recipientName || 'Partner');
    const safeOrganizer = escapeHtml(params.organizerName || 'FranchiseBridge Advisory');
    const safeContext = escapeHtml(params.brandOrRoomName || 'FranchiseBridge Deal Room');
    const safeTitle = escapeHtml(params.title);
    const safeAgenda = escapeHtml(params.agenda).replace(/\r?\n/g, '<br/>');

    const joinBlockHtml = safeMeetingUrl
      ? `<a href="${escapeHtml(safeMeetingUrl)}" style="background-color: #3563FF; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block; margin-right: 10px;">Join Meeting</a>`
      : `<p style="color: #475569; font-size: 13px; background-color: #F1F5F9; padding: 10px 14px; border-radius: 6px; margin: 0 0 16px 0;">Meeting join details will be shared separately.</p>`;

    return this.sendEmail({
      to: params.to,
      subject: `FranchiseBridge Meeting Updated: ${params.title} (${dateLabel})`,
      idempotencyKey: params.idempotencyKey,
      text: [
        `Hello ${params.recipientName || 'Partner'},`,
        '',
        `${params.organizerName || 'FranchiseBridge Advisory'} updated the details for "${params.title}" (${params.brandOrRoomName || 'FranchiseBridge Deal Room'}).`,
        `Date: ${dateLabel}`,
        `Time: ${startTimeLabel} - ${endTimeLabel}`,
        `Type: ${typeLabel}`,
        `Agenda: ${params.agenda}`,
        safeMeetingUrl
          ? `Join Meeting: ${safeMeetingUrl}`
          : 'Meeting join details will be shared separately.',
        `View Deal Room: ${safeDealRoomUrl}`,
      ].join('\n'),
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 32px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #14243A; padding: 20px 28px;">
              <span style="font-size: 20px; font-weight: 700; color: #FFFFFF;">Franchise<span style="color: #3563FF;">Bridge</span></span>
              <span style="display: block; font-size: 11px; color: #94A3B8; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px;">Meeting Details Updated</span>
            </div>
            <div style="padding: 28px;">
              <p style="color: #334155; font-size: 14px; margin: 0 0 12px 0;">Hello <strong>${safeRecipient}</strong>,</p>
              <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 20px 0;">
                <strong>${safeOrganizer}</strong> updated the meeting details for <strong>${safeContext}</strong>.
              </p>
              <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 16px 20px; margin-bottom: 20px;">
                <div style="font-size: 16px; font-weight: 700; color: #0F172A; margin-bottom: 10px;">${safeTitle}</div>
                <div style="font-size: 13px; color: #334155; line-height: 22px;">
                  <div><strong>Date:</strong> ${escapeHtml(dateLabel)}</div>
                  <div><strong>Time:</strong> ${escapeHtml(startTimeLabel)} – ${escapeHtml(endTimeLabel)}</div>
                  <div><strong>Type:</strong> ${escapeHtml(typeLabel)}</div>
                </div>
                <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid #E2E8F0; font-size: 13px; color: #475569;">
                  <strong>Updated Agenda:</strong><br/>${safeAgenda}
                </div>
              </div>
              <div style="margin: 22px 0;">
                ${joinBlockHtml}
                <a href="${escapeHtml(safeDealRoomUrl)}" style="background-color: #0F172A; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">View Deal Room</a>
              </div>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendMeetingRescheduledEmail(
    params: MeetingInvitationEmailParams & {
      previousStartTime: Date | string;
      previousEndTime: Date | string;
      reason: string;
    }
  ): Promise<boolean> {
    const safeMeetingUrl = sanitizeHttpsUrl(params.meetingUrl);
    const safeDealRoomUrl =
      sanitizeAppLinkUrl(params.dealRoomUrl) ||
      `${String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '')}/dashboard`;

    const prevIst = formatIstDateRange(params.previousStartTime, params.previousEndTime);
    const nextIst = formatIstDateRange(params.scheduledStartTime, params.scheduledEndTime);
    const typeLabel = formatMeetingTypeLabel(params.meetingType);

    const safeRecipient = escapeHtml(params.recipientName || 'Partner');
    const safeOrganizer = escapeHtml(params.organizerName || 'FranchiseBridge Advisory');
    const safeContext = escapeHtml(params.brandOrRoomName || 'FranchiseBridge Deal Room');
    const safeTitle = escapeHtml(params.title);
    const safeReason = escapeHtml(params.reason).replace(/\r?\n/g, '<br/>');
    const safeAgenda = escapeHtml(params.agenda).replace(/\r?\n/g, '<br/>');

    const joinBlockHtml = safeMeetingUrl
      ? `<a href="${escapeHtml(safeMeetingUrl)}" style="background-color: #3563FF; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block; margin-right: 10px;">Join Meeting</a>`
      : `<p style="color: #475569; font-size: 13px; background-color: #F1F5F9; padding: 10px 14px; border-radius: 6px; margin: 0 0 16px 0;">Meeting join details will be shared separately.</p>`;

    return this.sendEmail({
      to: params.to,
      subject: `FranchiseBridge Meeting Rescheduled: ${params.title} (${nextIst.dateLabel})`,
      idempotencyKey: params.idempotencyKey,
      text: [
        `Hello ${params.recipientName || 'Partner'},`,
        '',
        `${params.organizerName || 'FranchiseBridge Advisory'} has rescheduled "${params.title}" (${params.brandOrRoomName || 'FranchiseBridge Deal Room'}).`,
        '',
        `Previous Time: ${prevIst.dateLabel}, ${prevIst.startTimeLabel} - ${prevIst.endTimeLabel}`,
        `New Time: ${nextIst.dateLabel}, ${nextIst.startTimeLabel} - ${nextIst.endTimeLabel}`,
        `Type: ${typeLabel}`,
        `Reason: ${params.reason}`,
        `Agenda: ${params.agenda}`,
        '',
        safeMeetingUrl
          ? `Join Meeting: ${safeMeetingUrl}`
          : 'Meeting join details will be shared separately.',
        `View Deal Room: ${safeDealRoomUrl}`,
      ].join('\n'),
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 32px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #14243A; padding: 20px 28px;">
              <span style="font-size: 20px; font-weight: 700; color: #FFFFFF;">Franchise<span style="color: #3563FF;">Bridge</span></span>
              <span style="display: block; font-size: 11px; color: #FBBF24; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px;">Meeting Rescheduled</span>
            </div>
            <div style="padding: 28px;">
              <p style="color: #334155; font-size: 14px; margin: 0 0 12px 0;">Hello <strong>${safeRecipient}</strong>,</p>
              <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 20px 0;">
                <strong>${safeOrganizer}</strong> has rescheduled your session for <strong>${safeContext}</strong>.
              </p>
              <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 16px 20px; margin-bottom: 20px;">
                <div style="font-size: 16px; font-weight: 700; color: #0F172A; margin-bottom: 10px;">${safeTitle}</div>
                <div style="font-size: 13px; color: #64748B; text-decoration: line-through; margin-bottom: 6px;">
                  <strong>Previous:</strong> ${escapeHtml(prevIst.dateLabel)}, ${escapeHtml(prevIst.startTimeLabel)} – ${escapeHtml(prevIst.endTimeLabel)}
                </div>
                <div style="font-size: 13px; color: #0F172A; font-weight: 600; margin-bottom: 8px;">
                  <strong>New Time:</strong> ${escapeHtml(nextIst.dateLabel)}, ${escapeHtml(nextIst.startTimeLabel)} – ${escapeHtml(nextIst.endTimeLabel)}
                </div>
                <div style="font-size: 13px; color: #334155;"><strong>Type:</strong> ${escapeHtml(typeLabel)}</div>
                <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #E2E8F0; font-size: 13px; color: #334155;">
                  <strong>Reason:</strong> ${safeReason}
                </div>
                <div style="margin-top: 10px; font-size: 13px; color: #475569;">
                  <strong>Agenda:</strong><br/>${safeAgenda}
                </div>
              </div>
              <div style="margin: 22px 0;">
                ${joinBlockHtml}
                <a href="${escapeHtml(safeDealRoomUrl)}" style="background-color: #0F172A; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">View Deal Room</a>
              </div>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendMeetingCancelledEmail(
    params: Omit<MeetingInvitationEmailParams, 'meetingUrl'> & { reason: string }
  ): Promise<boolean> {
    const safeDealRoomUrl =
      sanitizeAppLinkUrl(params.dealRoomUrl) ||
      `${String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '')}/dashboard`;

    const { dateLabel, startTimeLabel, endTimeLabel } = formatIstDateRange(
      params.scheduledStartTime,
      params.scheduledEndTime
    );

    const safeRecipient = escapeHtml(params.recipientName || 'Partner');
    const safeOrganizer = escapeHtml(params.organizerName || 'FranchiseBridge Advisory');
    const safeContext = escapeHtml(params.brandOrRoomName || 'FranchiseBridge Deal Room');
    const safeTitle = escapeHtml(params.title);
    const safeReason = escapeHtml(params.reason).replace(/\r?\n/g, '<br/>');

    return this.sendEmail({
      to: params.to,
      subject: `FranchiseBridge Meeting Cancelled: ${params.title} (${dateLabel})`,
      idempotencyKey: params.idempotencyKey,
      text: [
        `Hello ${params.recipientName || 'Partner'},`,
        '',
        `STATUS: CANCELLED`,
        `${params.organizerName || 'FranchiseBridge Advisory'} has cancelled "${params.title}" for ${params.brandOrRoomName || 'FranchiseBridge Deal Room'}.`,
        `Scheduled Time: ${dateLabel}, ${startTimeLabel} - ${endTimeLabel}`,
        `Cancellation Reason: ${params.reason}`,
        '',
        `View Deal Room: ${safeDealRoomUrl}`,
      ].join('\n'),
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 32px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #14243A; padding: 20px 28px;">
              <span style="font-size: 20px; font-weight: 700; color: #FFFFFF;">Franchise<span style="color: #3563FF;">Bridge</span></span>
              <span style="display: block; font-size: 11px; color: #FDA4AF; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px;">Meeting Cancelled</span>
            </div>
            <div style="padding: 28px;">
              <p style="color: #334155; font-size: 14px; margin: 0 0 12px 0;">Hello <strong>${safeRecipient}</strong>,</p>
              <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 20px 0;">
                <strong>${safeOrganizer}</strong> has cancelled the scheduled meeting for <strong>${safeContext}</strong>.
              </p>
              <div style="background-color: #FFF1F2; border: 1px solid #FECDD3; border-radius: 10px; padding: 16px 20px; margin-bottom: 20px;">
                <div style="font-size: 11px; font-weight: 700; color: #BE123C; text-transform: uppercase; margin-bottom: 6px;">Status: Cancelled</div>
                <div style="font-size: 16px; font-weight: 700; color: #0F172A; margin-bottom: 8px;">${safeTitle}</div>
                <div style="font-size: 13px; color: #334155; margin-bottom: 8px;">
                  <strong>Original Time:</strong> ${escapeHtml(dateLabel)}, ${escapeHtml(startTimeLabel)} – ${escapeHtml(endTimeLabel)}
                </div>
                <div style="font-size: 13px; color: #881337;">
                  <strong>Cancellation Reason:</strong> ${safeReason}
                </div>
              </div>
              <div style="margin: 22px 0;">
                <a href="${escapeHtml(safeDealRoomUrl)}" style="background-color: #0F172A; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">View Deal Room</a>
              </div>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendFinancialEventEmail(params: {
    to: string;
    subject: string;
    headline: string;
    summary: string;
    details?: Array<{ label: string; value: string }>;
    ctaUrl?: string;
    ctaLabel?: string;
  }): Promise<boolean> {
    if (!params.to) return false;
    const rows = (params.details || [])
      .map(
        (d) =>
          `<p style="margin: 6px 0; color: #1E293B; font-size: 14px;"><strong>${escapeHtml(d.label)}:</strong> ${escapeHtml(d.value)}</p>`
      )
      .join('');
    const safeCtaUrl = sanitizeAppLinkUrl(params.ctaUrl) || '';
    const ctaHtml =
      safeCtaUrl && params.ctaLabel
        ? `<div style="margin: 24px 0;"><a href="${escapeHtml(safeCtaUrl)}" style="background-color: #3563FF; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">${escapeHtml(params.ctaLabel)}</a></div>`
        : '';
    return this.sendEmail({
      to: params.to,
      subject: params.subject,
      text: `${params.headline}\n\n${params.summary}\n${(params.details || []).map((d) => `${d.label}: ${d.value}`).join('\n')}`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: auto; padding: 32px 24px; border: 1px solid #E2E8F0; border-radius: 12px; background-color: #FFFFFF;">
          <div style="border-bottom: 1px solid #E2E8F0; padding-bottom: 12px; margin-bottom: 16px;">
            <span style="font-size: 18px; font-weight: 700; color: #14243A;">Franchise<span style="color: #3563FF;">Bridge</span></span>
          </div>
          <h2 style="color: #0F172A; font-size: 20px; margin: 0 0 12px 0;">${escapeHtml(params.headline)}</h2>
          <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 16px 0;">${escapeHtml(params.summary)}</p>
          ${rows ? `<div style="background-color: #F8FAFC; border-radius: 8px; padding: 16px; margin: 16px 0;">${rows}</div>` : ''}
          ${ctaHtml}
        </div>
      `,
    });
  }

  public static async sendMeetingReminderEmailDetailed(params: {
    to: string;
    recipientName: string;
    organizerName: string;
    brandOrRoomName: string;
    title: string;
    meetingType: string;
    scheduledStartTime: Date | string;
    scheduledEndTime: Date | string;
    reminderType: '24h' | '1h';
    meetingUrl?: string;
    agenda: string;
    dealRoomUrl: string;
    idempotencyKey?: string;
  }): Promise<{
    accepted: boolean;
    failureClass?: 'transient' | 'permanent' | 'timeout';
    errorMessage?: string;
  }> {
    const safeMeetingUrl = sanitizeHttpsUrl(params.meetingUrl);
    const safeDealRoomUrl =
      sanitizeAppLinkUrl(params.dealRoomUrl) ||
      `${String(env.CLIENT_URL || 'https://franchisebridge.cv').replace(/\/+$/, '')}/dashboard`;

    const { dateLabel, startTimeLabel, endTimeLabel } = formatIstDateRange(
      params.scheduledStartTime,
      params.scheduledEndTime
    );
    const startMs = new Date(params.scheduledStartTime).getTime();
    const endMs = new Date(params.scheduledEndTime).getTime();
    const diffMins = !Number.isNaN(startMs) && !Number.isNaN(endMs) ? Math.max(0, Math.round((endMs - startMs) / 60000)) : 0;
    const durationLabel =
      diffMins >= 60
        ? `${Math.floor(diffMins / 60)} hr${Math.floor(diffMins / 60) > 1 ? 's' : ''}${diffMins % 60 ? ` ${diffMins % 60} min` : ''}`
        : `${diffMins} minutes`;
    const typeLabel = formatMeetingTypeLabel(params.meetingType);

    const headingLabel =
      params.reminderType === '1h'
        ? 'Meeting Starting in 1 Hour'
        : 'Upcoming Meeting Tomorrow (24-Hour Reminder)';
    const subjectPrefix =
      params.reminderType === '1h' ? 'Reminder (Starts in 1 Hour)' : 'Reminder (Tomorrow)';

    const safeRecipient = escapeHtml(params.recipientName || 'Partner');
    const safeOrganizer = escapeHtml(params.organizerName || 'FranchiseBridge Advisory');
    const safeContext = escapeHtml(params.brandOrRoomName || 'FranchiseBridge Deal Room');
    const safeTitle = escapeHtml(params.title);
    const safeType = escapeHtml(typeLabel);
    const safeAgenda = escapeHtml(params.agenda).replace(/\r?\n/g, '<br/>');

    const textLines = [
      `Hello ${params.recipientName || 'Partner'},`,
      '',
      `${headingLabel}: "${params.title}" for ${params.brandOrRoomName || 'FranchiseBridge Deal Room'}.`,
      '',
      `Organizer: ${params.organizerName || 'FranchiseBridge Advisory'}`,
      `Type: ${typeLabel}`,
      `Date: ${dateLabel}`,
      `Time: ${startTimeLabel} - ${endTimeLabel} (Asia/Kolkata IST)`,
      `Duration: ${durationLabel}`,
      `Agenda: ${params.agenda}`,
      '',
      safeMeetingUrl
        ? `Join Meeting: ${safeMeetingUrl}`
        : 'Meeting join details will be shared separately.',
      `View Deal Room: ${safeDealRoomUrl}`,
    ];

    const joinBlockHtml = safeMeetingUrl
      ? `<a href="${escapeHtml(safeMeetingUrl)}" style="background-color: #3563FF; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block; margin-right: 10px;">Join Meeting</a>`
      : `<p style="color: #475569; font-size: 13px; background-color: #F1F5F9; padding: 10px 14px; border-radius: 6px; margin: 0 0 16px 0;">Meeting join details will be shared separately.</p>`;

    return this.sendEmailDetailed({
      to: params.to,
      subject: `FranchiseBridge ${subjectPrefix}: ${params.title} (${dateLabel})`,
      text: textLines.join('\n'),
      idempotencyKey: params.idempotencyKey,
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 32px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #14243A; padding: 20px 28px;">
              <span style="font-size: 20px; font-weight: 700; color: #FFFFFF;">Franchise<span style="color: #3563FF;">Bridge</span></span>
              <span style="display: block; font-size: 11px; color: #94A3B8; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px;">${escapeHtml(headingLabel)}</span>
            </div>
            <div style="padding: 28px;">
              <p style="color: #334155; font-size: 14px; margin: 0 0 12px 0;">Hello <strong>${safeRecipient}</strong>,</p>
              <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 20px 0;">
                This is a reminder for your upcoming <strong>${safeType}</strong> session for <strong>${safeContext}</strong> organized by <strong>${safeOrganizer}</strong>.
              </p>
              <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 16px 20px; margin-bottom: 20px;">
                <div style="font-size: 16px; font-weight: 700; color: #0F172A; margin-bottom: 10px;">${safeTitle}</div>
                <div style="font-size: 13px; color: #334155; line-height: 22px;">
                  <div><strong>Date:</strong> ${escapeHtml(dateLabel)}</div>
                  <div><strong>Time:</strong> ${escapeHtml(startTimeLabel)} – ${escapeHtml(endTimeLabel)}</div>
                  <div><strong>Duration:</strong> ${escapeHtml(durationLabel)}</div>
                  <div><strong>Type:</strong> ${safeType}</div>
                </div>
                <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid #E2E8F0; font-size: 13px; color: #475569;">
                  <strong>Agenda:</strong><br/>${safeAgenda}
                </div>
              </div>
              <div style="margin: 22px 0;">
                ${joinBlockHtml}
                <a href="${escapeHtml(safeDealRoomUrl)}" style="background-color: #0F172A; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">View Deal Room</a>
              </div>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendMeetingReminderEmail(params: {
    to: string;
    recipientName: string;
    organizerName: string;
    brandOrRoomName: string;
    title: string;
    meetingType: string;
    scheduledStartTime: Date | string;
    scheduledEndTime: Date | string;
    reminderType: '24h' | '1h';
    meetingUrl?: string;
    agenda: string;
    dealRoomUrl: string;
    idempotencyKey?: string;
  }): Promise<boolean> {
    const res = await this.sendMeetingReminderEmailDetailed(params);
    return res.accepted;
  }

  public static async sendAgreementConfirmationOtpEmailDetailed(params: {
    to: string;
    recipientName: string;
    roomName: string;
    agreementTitle: string;
    agreementVersion: number;
    documentVersion: number;
    otpCode: string;
    expiresInMinutes?: number;
    dealRoomUrl?: string;
    idempotencyKey?: string;
  }): Promise<{
    accepted: boolean;
    failureClass?: 'transient' | 'permanent' | 'timeout';
    errorMessage?: string;
  }> {
    const expiresMins = params.expiresInMinutes ?? 10;
    const safeRecipient = escapeHtml(params.recipientName || 'Participant');
    const safeRoom = escapeHtml(params.roomName || 'Deal Room');
    const safeTitle = escapeHtml(params.agreementTitle || 'Franchise Agreement Draft');
    const safeOtp = escapeHtml(params.otpCode);
    const safeUrl = sanitizeAppLinkUrl(params.dealRoomUrl) || sanitizeAppLinkUrl(env.CLIENT_URL) || 'https://franchisebridge.com';

    const text = [
      `Hello ${params.recipientName || 'Participant'},`,
      '',
      `Use the 6-digit verification code below to confirm your commercial acknowledgment for "${params.agreementTitle}" (Agreement v${params.agreementVersion}, Draft v${params.documentVersion}) in ${params.roomName}:`,
      '',
      `Verification Code: ${params.otpCode}`,
      `Expires in: ${expiresMins} minutes`,
      '',
      'IMPORTANT: This verification code is strictly for internal FranchiseBridge commercial acknowledgment verification and does NOT constitute a certified statutory electronic signature.',
      '',
      `Open Deal Room: ${safeUrl}`,
      '',
      'If you did not request this code, ignore this email and contact your FranchiseBridge advisor immediately.',
    ].join('\n');

    return this.sendEmailDetailed({
      to: params.to,
      subject: `FranchiseBridge Verification Code: Commercial Acknowledgment (v${params.agreementVersion})`,
      text,
      idempotencyKey: params.idempotencyKey,
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
          <div style="max-width: 600px; margin: 32px auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #14243A; padding: 20px 28px;">
              <span style="font-size: 20px; font-weight: 700; color: #FFFFFF;">Franchise<span style="color: #3563FF;">Bridge</span></span>
              <span style="display: block; font-size: 11px; color: #94A3B8; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px;">Commercial Acknowledgment OTP</span>
            </div>
            <div style="padding: 28px;">
              <p style="color: #334155; font-size: 14px; margin: 0 0 12px 0;">Hello <strong>${safeRecipient}</strong>,</p>
              <p style="color: #475569; font-size: 14px; line-height: 22px; margin: 0 0 18px 0;">
                Enter the 6-digit verification code below to record your commercial acknowledgment for <strong>${safeTitle}</strong> (Agreement v${params.agreementVersion}, Draft v${params.documentVersion}) in <strong>${safeRoom}</strong>.
              </p>
              <div style="background-color: #EFF4FF; border: 1px solid #BFD3FE; border-radius: 10px; padding: 18px; text-align: center; margin-bottom: 20px;">
                <div style="font-size: 11px; color: #475569; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 6px;">One-Time Verification Code</div>
                <div style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #14243A; font-family: monospace;">${safeOtp}</div>
                <div style="font-size: 12px; color: #64748B; margin-top: 8px;">Valid for <strong>${expiresMins} minutes</strong> • Single use only</div>
              </div>
              <div style="background-color: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; padding: 12px 14px; font-size: 12px; color: #92400E; line-height: 18px; margin-bottom: 20px;">
                <strong>Internal Commercial Acknowledgment Notice:</strong> This email OTP verifies your platform commercial acknowledgment only and does not constitute a certified statutory electronic signature.
              </div>
              <a href="${escapeHtml(safeUrl)}" style="background-color: #14243A; color: #FFFFFF; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">Open Deal Room</a>
            </div>
          </div>
        </body>
        </html>
      `,
    });
  }

  public static async sendAgreementConfirmationOtpEmail(params: {
    to: string;
    recipientName: string;
    roomName: string;
    agreementTitle: string;
    agreementVersion: number;
    documentVersion: number;
    otpCode: string;
    expiresInMinutes?: number;
    dealRoomUrl?: string;
    idempotencyKey?: string;
  }): Promise<boolean> {
    const res = await this.sendAgreementConfirmationOtpEmailDetailed(params);
    return res.accepted;
  }
}
