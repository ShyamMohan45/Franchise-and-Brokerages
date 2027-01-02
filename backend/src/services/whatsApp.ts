import { Router, Request, Response } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import mongoose, { Types } from 'mongoose';
import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { NotificationPreference } from '../models/NotificationPreference';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { sendError, sendSuccess } from '../utils/response';

// Only fixed labels can leave the application. Never forward titles, documents, account details or OTPs.
const groups = {
  leadAlerts: [
    'application_received',
    'application_status',
    'application',
    'application_shortlisted',
    'application_rejected',
    'broker_assigned',
    'new_enquiry',
    'lead_assigned',
    'introduction_request',
    'introduction_accepted',
    'introduction_mutually_accepted',
    'introduction_rejected',
  ],
  meetingReminders: ['meeting_invite', 'meeting', 'upcoming_meeting'],
  documentAlerts: ['document_approved', 'document_review_requested', 'document_submission', 'document'],
  diligenceAlerts: ['due_diligence_update'],
  dealAlerts: ['deal', 'deal_stage_changed', 'deal_room_created'],
  commissionAlerts: [
    'commission_due',
    'commission_payment_received',
    'invoice_issued',
    'payment_successful',
    'payment_failed',
    'payment_verified',
    'refund_processed',
    'payment_due_upcoming',
    'payment_overdue',
    'broker_earning_credited',
    'payout_approved',
    'payout_rejected',
    'payout_settled',
    'broker_refund_adjustment',
  ],
};
const categories = new Map<string, keyof typeof groups>();
for (const key of Object.keys(groups) as (keyof typeof groups)[])
  for (const type of groups[key]) categories.set(type, key);
type Id = Types.ObjectId;
type Consent = {
  _id: Id;
  phone: string;
  code?: string;
  expires?: Date;
  since?: Date;
  off?: Date;
  source?: string;
  revision?: string;
};
type Delivery = {
  _id: Id;
  user: Id;
  revision: string;
  type: string;
  state: string;
  attempts: number;
  created: Date;
  next: Date;
  providerId?: string;
};
const db = () => mongoose.connection.db!;
const consents = () => db().collection<Consent>('whatsappconsents');
const deliveries = () => db().collection<Delivery>('whatsappdeliveries');
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const eq = (a: string, b: string) => !!b && timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
function numberOf(raw?: string) {
  const n = raw?.replace(/\D/g, '') || '';
  return /^[6-9]\d{9}$/.test(n) ? '91' + n : /^[1-9]\d{10,14}$/.test(n) ? n : '';
}
function config() {
  const e = process.env;
  const mode = e.WHATSAPP_MODE;
  const production = e.NODE_ENV === 'production' && e.APP_ENV === 'production';
  if (mode !== 'test' && mode !== 'live') return;
  if (
    mode === 'live'
      ? !production
      : production || !['test', 'staging', 'development'].includes(e.APP_ENV || e.NODE_ENV || '')
  )
    return;
  const phoneId = e.WHATSAPP_PHONE_NUMBER_ID || '',
    from = e.WHATSAPP_DISPLAY_NUMBER || '';
  const token = e.WHATSAPP_ACCESS_TOKEN,
    secret = e.WHATSAPP_APP_SECRET,
    verify = e.WHATSAPP_VERIFY_TOKEN;
  const version = e.WHATSAPP_GRAPH_VERSION || '',
    template = e.WHATSAPP_TEMPLATE || '',
    language = e.WHATSAPP_TEMPLATE_LANG || 'en_US';
  const testNumber = e.WHATSAPP_TEST_RECIPIENT || '';
  if (
    !/^\d{6,25}$/.test(phoneId) ||
    !/^\d{10,15}$/.test(from) ||
    !token ||
    !secret ||
    !verify ||
    verify.length < 20 ||
    !/^v\d{2}\.0$/.test(version) ||
    !/^\w{1,100}$/.test(template) ||
    !/^en(_US|_GB)?$/.test(language) ||
    (mode === 'test' && !/^[1-9]\d{10,14}$/.test(testNumber))
  )
    return;
  return {
    phoneId,
    from,
    token,
    secret,
    verify,
    version,
    template,
    language,
    allowed: (n: string) => mode === 'live' || n === testNumber,
  };
}

export const whatsApp = Router();
whatsApp.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
whatsApp.get('/webhook', (req, res) => {
  const c = config(),
    q = req.query;
  if (
    !c ||
    q['hub.mode'] !== 'subscribe' ||
    typeof q['hub.verify_token'] !== 'string' ||
    !eq(q['hub.verify_token'], c.verify) ||
    typeof q['hub.challenge'] !== 'string'
  ) {
    res.sendStatus(403);
    return;
  }
  res.type('text/plain').send(q['hub.challenge']);
});
const disable = { $unset: { since: '', revision: '', code: '', expires: '' } } as const;
async function inbound(from: string, body: string, stamp: string) {
  if (!/^[1-9]\d{10,14}$/.test(from) || typeof body !== 'string') return;
  const text = body.trim();
  if (/^(stop|unsubscribe|cancel|opt out|बंद)$/i.test(text)) {
    const ts = Number(stamp) * 1000;
    const at = Number.isFinite(ts) && ts > 0 ? new Date(ts + 999) : new Date();
    await consents().updateMany(
      { phone: digest(from), $or: [{ since: { $lte: at } }, { since: { $exists: false } }] },
      { ...disable, $set: { off: new Date(), source: 'stop' } },
    );
    return;
  }
  const code = /^START ([a-f0-9]{32})$/i.exec(text)?.[1];
  if (!code) return;
  const pending = { phone: digest(from), code: digest(code.toLowerCase()), expires: { $gt: new Date() } };
  const sub = await consents().findOne(pending);
  if (!sub) return;
  const user = await User.findById(sub._id).lean();
  if (!user || user.status !== 'active' || !user.emailVerified || numberOf(user.phone) !== from) return;
  await consents().updateOne(
    { ...pending, _id: sub._id },
    {
      $set: { since: new Date(), source: 'whatsapp-start-v1', revision: randomBytes(16).toString('hex') },
      $unset: { code: '', expires: '', off: '' },
    },
  );
}
const previous: Record<string, string[]> = {
  sent: ['accepted', 'unknown', 'sending'],
  delivered: ['accepted', 'sent', 'unknown', 'sending', 'failed'],
  read: ['accepted', 'sent', 'delivered', 'unknown', 'sending', 'failed'],
  failed: ['accepted', 'sent', 'unknown', 'sending'],
};
whatsApp.post('/webhook', async (req: Request & { rawBody?: string }, res: Response) => {
  const c = config();
  if (
    !c ||
    !req.rawBody ||
    !eq(
      req.get('x-hub-signature-256') || '',
      'sha256=' + createHmac('sha256', c.secret).update(req.rawBody).digest('hex'),
    )
  ) {
    res.sendStatus(403);
    return;
  }
  if (req.body?.object !== 'whatsapp_business_account' || !Array.isArray(req.body.entry)) {
    res.sendStatus(400);
    return;
  }
  try {
    for (const item of req.body.entry)
      for (const change of item.changes || []) {
        const value = change.value;
        if (change.field !== 'messages' || value?.metadata?.phone_number_id !== c.phoneId) continue;
        for (const m of value.messages || [])
          if (m.type === 'text' && typeof m.from === 'string')
            await inbound(m.from, m.text?.body, m.timestamp);
        for (const s of value.statuses || []) {
          if (
            typeof s.status !== 'string' ||
            typeof s.id !== 'string' ||
            !s.id ||
            !Object.hasOwn(previous, s.status)
          )
            continue;
          const callback =
            typeof s.biz_opaque_callback_data === 'string' &&
            /^[0-9a-f]{24}$/.test(s.biz_opaque_callback_data)
              ? new Types.ObjectId(s.biz_opaque_callback_data)
              : null;
          await deliveries().updateOne(
            {
              state: { $in: previous[s.status] },
              $or: [
                { providerId: s.id },
                ...(callback ? [{ _id: callback, providerId: { $exists: false } }] : []),
              ],
            },
            { $set: { providerId: s.id, state: s.status } },
          );
        }
      }
    res.sendStatus(200);
  } catch {
    res.sendStatus(503);
  }
});
whatsApp.use(rateLimit({ windowMs: 60000, max: 60 }), requireAuth);
function safe(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response) => {
    void handler(req, res).catch(() => {
      if (!res.headersSent) sendError(res, 'WhatsApp settings unavailable.', 503);
    });
  };
}
whatsApp.get(
  '/',
  safe(async (req, res) => {
    const user = req.user!,
      phone = numberOf(user.phone),
      c = config();
    const row = await consents().findOne({ _id: user._id });
    sendSuccess(res, {
      ready: !!c && (!phone || c.allowed(phone)),
      enabled: !!row?.since && row.phone === digest(phone),
      pending: !!row?.expires && row.expires > new Date(),
      verified: user.emailVerified,
      phone: phone ? '••••' + phone.slice(-4) : null,
    });
  }),
);
whatsApp.post(
  '/connect',
  rateLimit({ windowMs: 600000, max: 10 }),
  safe(async (req, res) => {
    const user = req.user!,
      phone = numberOf(user.phone),
      c = config();
    if (!c || !c.allowed(phone))
      return void sendError(res, 'WhatsApp is not configured for this account.', 503);
    if (!phone || !user.emailVerified || user.status !== 'active' || req.body?.consent !== true)
      return void sendError(res, 'Verify your email, profile phone and consent.', 400);
    const code = randomBytes(16).toString('hex'),
      expires = new Date(Date.now() + 600000);
    await consents().updateOne(
      { _id: user._id },
      { $set: { phone: digest(phone), code: digest(code), expires }, $unset: { since: '', revision: '' } },
      { upsert: true },
    );
    sendSuccess(res, {
      url: 'https://wa.me/' + c.from + '?text=' + encodeURIComponent('START ' + code),
      expires,
    });
  }),
);
whatsApp.post(
  '/disconnect',
  safe(async (req, res) => {
    await consents().updateOne(
      { _id: req.user!._id },
      { ...disable, $set: { off: new Date(), source: 'web' } },
    );
    sendSuccess(res, { enabled: false });
  }),
);
whatsApp.get(
  '/deliveries',
  requireRole('admin', 'super_admin'),
  safe(async (_req, res) => {
    sendSuccess(
      res,
      await deliveries()
        .find({}, { projection: { _id: 0, state: 1, type: 1, created: 1, attempts: 1 } })
        .sort({ _id: -1 })
        .limit(30)
        .toArray(),
    );
  }),
);

async function deliver(job: Delivery, c: NonNullable<ReturnType<typeof config>>) {
  const [pref, user] = await Promise.all([
    NotificationPreference.findOne({ user: job.user }).lean(),
    User.findById(job.user).lean(),
  ]);
  const phone = numberOf(user?.phone),
    category = categories.get(job.type);
  const active = await consents().findOne({
    _id: job.user,
    revision: job.revision,
    phone: digest(phone),
    since: { $lte: job.created },
  });
  const filter = { _id: job._id, state: 'sending', attempts: job.attempts };
  const save = (changes: Partial<Delivery>) => deliveries().updateOne(filter, { $set: changes });
  if (
    !category ||
    pref?.[category] === false ||
    !active ||
    !user?.emailVerified ||
    user.status !== 'active' ||
    !phone ||
    !c.allowed(phone) ||
    Date.now() - job.created.getTime() > 3600000
  ) {
    await save({ state: 'skipped' });
    return;
  }
  try {
    const response = await fetch(
      'https://graph.facebook.com/' + c.version + '/' + c.phoneId + '/messages',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'template',
          biz_opaque_callback_data: String(job._id),
          template: {
            name: c.template,
            language: { code: c.language },
            components: [
              { type: 'body', parameters: [{ type: 'text', text: job.type.replaceAll('_', ' ') }] },
            ],
          },
        }),
      },
    );
    const result = (await response.json().catch(() => null)) as {
      messages?: { id?: string }[];
      error?: { is_transient?: boolean };
    } | null;
    const id = result?.messages?.[0]?.id;
    if (response.ok && typeof id === 'string' && id) {
      await save({ state: 'accepted', providerId: id });
      return;
    }
    if (
      !response.ok &&
      (response.status === 429 || result?.error?.is_transient === true) &&
      job.attempts < 3
    ) {
      await save({ state: 'retry', next: new Date(Date.now() + 60000 * job.attempts ** 2) });
      return;
    }
    await save({ state: response.ok || response.status >= 500 ? 'unknown' : 'failed' });
  } catch {
    // A timeout may follow a successful send. Wait for a signed status instead of double sending.
    await save({ state: 'unknown' });
  }
}

// Poll persisted notification events so direct inserts and transaction-backed writes are also covered.
// One native Mongo _id per source event provides atomic deduplication without a migration.
export async function sweepWhatsApp() {
  const c = config();
  if (!c || mongoose.connection.readyState !== 1) return;
  const since = new Date(Date.now() - 3600000);
  const out = deliveries();
  const recent = { $gte: Types.ObjectId.createFromTime(Math.floor(since.getTime() / 1000) - 3600) };
  await out.updateMany(
    { _id: recent, state: 'sending', next: { $lte: new Date() } },
    { $set: { state: 'unknown' } },
  );
  const events = Notification.aggregate<{
    _id: Id;
    recipient: Id;
    createdAt: Date;
    type: string;
    revision: string;
  }>([
    {
      $match: {
        _id: { $gte: Types.ObjectId.createFromTime(Math.floor(since.getTime() / 1000)) },
        createdAt: { $gte: since },
        type: { $in: [...categories.keys()] },
      },
    },
    { $lookup: { from: 'whatsappdeliveries', localField: '_id', foreignField: '_id', as: 'prior' } },
    { $match: { 'prior.0': { $exists: false } } },
    { $lookup: { from: 'whatsappconsents', localField: 'recipient', foreignField: '_id', as: 'sub' } },
    { $unwind: '$sub' },
    { $match: { 'sub.revision': { $exists: true }, $expr: { $lt: ['$sub.since', '$createdAt'] } } },
    { $project: { recipient: 1, type: 1, createdAt: 1, revision: '$sub.revision' } },
  ]).cursor();
  for await (const n of events) {
    await out.updateOne(
      { _id: n._id },
      {
        $setOnInsert: {
          user: n.recipient,
          type: n.type,
          created: n.createdAt,
          next: new Date(),
          revision: n.revision,
          attempts: 0,
          state: 'pending',
        },
      },
      { upsert: true },
    );
  }
  for (let i = 0; i < 20; i++) {
    const job = await out.findOneAndUpdate(
      { _id: recent, state: { $in: ['pending', 'retry'] }, next: { $lte: new Date() } },
      { $set: { state: 'sending', next: new Date(Date.now() + 60000) }, $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    if (!job) break;
    await deliver(job, c);
  }
}
export function startWhatsApp() {
  if (!config()) return;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await sweepWhatsApp();
    } catch {
      console.warn('[WhatsApp] Sweep deferred');
    } finally {
      busy = false;
    }
  }, 30000);
  timer.unref();
  return timer;
}
