import { Request, Response } from 'express';
import { ContactEnquiry } from '../models/ContactEnquiry';
import { BlogPost } from '../models/BlogPost';
import { FranchiseListing } from '../models/FranchiseListing';
import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { verifyToken } from '../utils/jwt';
import { EmailService } from '../services/emailService';
import { Logger } from '../utils/logger';
import { sendSuccess, sendError } from '../utils/response';
import { env } from '../config/env';

const ALLOWED_INTERESTS = new Set([
  'expand_business',
  'invest_in_franchise',
  'brokerage_partnership',
  'general',
  'complaint',
  'support_request',
]);

const ALLOWED_SENDER_ROLES = new Set([
  'visitor',
  'investor',
  'business_owner',
  'brand_owner',
  'broker',
  'admin',
  'super_admin',
  'guest',
]);

export async function submitContactEnquiry(req: Request, res: Response): Promise<any> {
  try {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    const rawInterest = String(req.body?.interestType || 'general').trim();
    const interestType = ALLOWED_INTERESTS.has(rawInterest) ? rawInterest : 'general';

    if (!fullName || !email || !subject || !message) {
      return sendError(res, 'Full name, email, subject, and message are required.', 400);
    }

    // Optionally attach authenticated user metadata without blocking public visitors
    let submittedBy: any = undefined;
    let senderRole = ALLOWED_SENDER_ROLES.has(String(req.body?.senderRole || ''))
      ? String(req.body.senderRole)
      : 'visitor';

    try {
      const authHeader = req.headers.authorization;
      const token =
        authHeader && authHeader.startsWith('Bearer ')
          ? authHeader.split(' ')[1]
          : req.cookies?.fb_token;
      if (token) {
        const payload = verifyToken(token);
        const authUser = await User.findById(payload.userId).select('_id role');
        if (authUser) {
          submittedBy = authUser._id;
          if (ALLOWED_SENDER_ROLES.has(authUser.role)) {
            senderRole = authUser.role;
          }
        }
      }
    } catch {
      // Ignore expired/invalid optional token on public contact endpoint
    }

    const enquiry = await ContactEnquiry.create({
      fullName,
      email,
      phone,
      subject,
      message,
      interestType: interestType as import('../models/ContactEnquiry').IContactEnquiry['interestType'],
      senderRole: senderRole as import('../models/ContactEnquiry').IContactEnquiry['senderRole'],
      submittedBy,
    });

    // Notify all active admins inside the platform dashboard
    const roleLabel =
      senderRole === 'business_owner' || senderRole === 'brand_owner'
        ? 'Franchisor'
        : senderRole === 'investor'
          ? 'Investor'
          : senderRole === 'broker'
            ? 'Broker'
            : 'Website Visitor';

    try {
      const admins = await User.find({
        role: { $in: ['admin', 'super_admin'] },
        status: 'active',
      }).select('_id email');

      if (admins.length > 0) {
        await Notification.insertMany(
          admins.map((admin) => ({
            recipient: admin._id,
            type: 'new_enquiry',
            priority: 'high',
            title: `New Contact Query (${roleLabel}): ${subject}`,
            message: `${fullName} (${email}) submitted a contact enquiry: ${message.slice(0, 140)}`,
            actionUrl: '/dashboard/admin?tab=enquiries',
            metadata: {
              enquiryId: enquiry._id.toString(),
              senderRole,
              interestType,
            },
          }))
        );
      }

      // Non-blocking email alert to owner/admin inbox
      const ownerAlertEmail = env.ADMIN_ALERT_EMAIL || env.FROM_EMAIL || 'support@franchisebridge.com';
      const escapeHtml = (value: string) =>
        value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      EmailService.sendEmail({
        to: ownerAlertEmail,
        subject: `FranchiseBridge Contact Query [${roleLabel}]: ${subject}`,
        text: `New query on FranchiseBridge Contact Us\n\nFrom: ${fullName} (${roleLabel})\nEmail: ${email}\nPhone: ${phone || 'Not provided'}\nInterest: ${interestType}\nSubject: ${subject}\n\nMessage:\n${message}`,
        html: `
          <div style="font-family: Arial, sans-serif; color: #0F172A; line-height: 1.6;">
            <h2 style="color: #14243A;">New FranchiseBridge Contact Query</h2>
            <p><strong>Submitted By:</strong> ${escapeHtml(fullName)} (${escapeHtml(roleLabel)})</p>
            <p><strong>Email:</strong> ${escapeHtml(email)}</p>
            <p><strong>Phone:</strong> ${escapeHtml(phone || 'Not provided')}</p>
            <p><strong>Primary Interest:</strong> ${escapeHtml(interestType)}</p>
            <p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
            <div style="margin-top: 12px; padding: 12px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px;">
              <strong>Message:</strong><br/>${escapeHtml(message).replace(/\n/g, '<br/>')}
            </div>
          </div>
        `,
      }).catch((err: any) =>
        Logger.warn('[ContactEnquiry] Optional admin email alert skipped', {
          error: err?.message || String(err),
        })
      );
    } catch (notifyErr: any) {
      Logger.warn('[ContactEnquiry] Admin notification creation failed', {
        error: notifyErr?.message || String(notifyErr),
      });
    }

    return sendSuccess(
      res,
      enquiry,
      'Thank you! Your query has been received and forwarded to our admin team.',
      201
    );
  } catch (err: any) {
    Logger.error('[ContactEnquiry] Submission failed:', err);
    return sendError(res, err?.message || 'Unable to submit your enquiry right now.', 500);
  }
}

export async function getBlogPosts(req: Request, res: Response): Promise<any> {
  const category = req.query.category as string;
  const filter: any = { isPublished: true };
  if (category && category !== 'All') filter.category = category;

  const posts = await BlogPost.find(filter).sort({ publishedAt: -1 });
  return sendSuccess(res, posts);
}

export async function getBlogPostBySlug(req: Request, res: Response): Promise<any> {
  const { slug } = req.params;
  const post = await BlogPost.findOne({ slug, isPublished: true });
  if (!post) {
    return sendError(res, 'Article not found', 404);
  }
  return sendSuccess(res, post);
}

export async function getPublicStats(req: Request, res: Response): Promise<any> {
  const [totalListings, categoriesCount] = await Promise.all([
    FranchiseListing.countDocuments({ status: 'published' }),
    FranchiseListing.distinct('industry', { status: 'published' }),
  ]);

  return sendSuccess(res, {
    totalFranchises: totalListings,
    totalIndustries: categoriesCount.length,
    activeExpansionCities: 45,
    averageDealSuccessRate: '92%',
  });
}
