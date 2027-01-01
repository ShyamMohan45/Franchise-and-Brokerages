import { it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createHmac, randomUUID } from 'node:crypto';
import { app } from '../app';
import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { NotificationPreference } from '../models/NotificationPreference';
import { generateToken } from '../utils/jwt';
import { sweepWhatsApp, startWhatsApp } from '../services/whatsApp';

const base = '/api/v1/notifications/whatsapp',
  phone = '919000000001',
  secret = randomUUID(),
  verify = randomUUID();
const userId = new mongoose.Types.ObjectId();
const fetchMock = vi.fn();
let auth = '',
  admin = '';
let connected = false;
const jobs = () => mongoose.connection.db!.collection('whatsappdeliveries');
const subs = () => mongoose.connection.db!.collection('whatsappconsents');
beforeAll(async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/whatsapp_test';
  if (
    !/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[^?]*test(\?|$)/i.test(uri) ||
    mongoose.connection.readyState !== 0
  )
    throw Error('Requires a disposable local test database');
  vi.stubGlobal('fetch', fetchMock);
  await mongoose.connect(uri, { dbName: 'whatsapp_test_' + userId });
  connected = true;
  for (const role of ['investor', 'admin'] as const) {
    const u = await User.create({
      _id: role === 'investor' ? userId : new mongoose.Types.ObjectId(),
      fullName: 'Local QA',
      email: role + '@example.org',
      phone: role === 'investor' ? phone.slice(2) : undefined,
      role,
      status: 'active',
      emailVerified: true,
      passwordHash: randomUUID(),
    });
    const token = 'Bearer ' + generateToken({ userId: String(u._id), role, tokenVersion: 0 });
    if (role === 'investor') auth = token;
    else admin = token;
  }
});
beforeEach(async () => {
  for (const [k, v] of Object.entries({
    APP_ENV: 'test',
    WHATSAPP_MODE: 'test',
    WHATSAPP_PHONE_NUMBER_ID: '123456789',
    WHATSAPP_DISPLAY_NUMBER: '919000000000',
    WHATSAPP_TEST_RECIPIENT: phone,
    WHATSAPP_VERIFY_TOKEN: verify,
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_ACCESS_TOKEN: randomUUID(),
    WHATSAPP_GRAPH_VERSION: 'v23.0',
    WHATSAPP_TEMPLATE: 'dealbranzo_update',
    WHATSAPP_TEMPLATE_LANG: 'en_US',
  }))
    vi.stubEnv(k, v);
  fetchMock.mockReset().mockImplementation(async () => Response.json({ messages: [{ id: 'wamid.001' }] }));
  await Promise.all([
    jobs().deleteMany({}),
    subs().deleteMany({}),
    Notification.deleteMany({}),
    NotificationPreference.deleteMany({}),
  ]);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (connected) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
function webhook(value: object, valid = true) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      { changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123456789' }, ...value } }] },
    ],
  });
  return request(app)
    .post(base + '/webhook')
    .type('json')
    .set(
      'x-hub-signature-256',
      'sha256=' +
        createHmac('sha256', valid ? secret : 'invalid')
          .update(body)
          .digest('hex'),
    )
    .send(body);
}
const inbound = (body: string, from = phone) =>
  webhook({
    messages: [{ from, type: 'text', text: { body }, timestamp: String(Math.floor(Date.now() / 1000)) }],
  });
const status = async () => (await request(app).get(base).set('Authorization', auth).expect(200)).body.data;
const start = async () => {
  const resp = await request(app)
    .post(base + '/connect')
    .set('Authorization', auth)
    .send({ consent: true })
    .expect(200);
  return new URL(resp.body.data.url).searchParams.get('text')!;
};
async function connect() {
  const text = await start();
  await inbound(text).expect(200);
  expect((await status()).enabled).toBe(true);
  await new Promise((r) => setTimeout(r, 5));
}
const event = (type = 'meeting_invite') =>
  Notification.create({
    type,
    recipient: userId,
    title: 'private name',
    message: 'do not send private message',
    metadata: { otp: 'secret' },
  });
it('requires credentials, explicit mode and environment isolation', async () => {
  for (const mode of ['off', 'live', '']) {
    vi.stubEnv('WHATSAPP_MODE', mode);
    expect(startWhatsApp()).toBeUndefined();
    expect((await status()).ready).toBe(false);
  }
  vi.stubEnv('WHATSAPP_MODE', 'test');
  vi.stubEnv('WHATSAPP_TEST_RECIPIENT', '919000000008');
  await request(app)
    .post(base + '/connect')
    .set('Authorization', auth)
    .send({ consent: true })
    .expect(503);
  expect(fetchMock).not.toHaveBeenCalled();
});
it('checks the Meta verification challenge and signed bytes', async () => {
  const q = { 'hub.mode': 'subscribe', 'hub.challenge': '1342', 'hub.verify_token': verify };
  await request(app)
    .get(base + '/webhook')
    .query(q)
    .expect(200, '1342');
  await request(app)
    .get(base + '/webhook')
    .query({ ...q, 'hub.verify_token': 'abc' })
    .expect(403);
  await webhook({}, false).expect(403);
});
it('requires a logged in user, affirmative consent and matching inbound number', async () => {
  await request(app)
    .post(base + '/connect')
    .expect(401);
  await request(app)
    .post(base + '/connect')
    .set('Authorization', auth)
    .send({ consent: false })
    .expect(400);
  const text = await start();
  await inbound(text, '919000000007').expect(200);
  expect(await status()).toMatchObject({ enabled: false, pending: true, phone: '••••0001' });
  await event();
  await sweepWhatsApp();
  expect(fetchMock).not.toHaveBeenCalled();
  await subs().updateOne({ _id: userId }, { $set: { expires: new Date(0) } });
  await inbound(text).expect(200);
  expect((await status()).enabled).toBe(false);
});
it('blocks old events, duplicate workers, sensitive content and ineligible notification types', async () => {
  await event('payment_successful');
  await connect();
  await event('system');
  await event('payout_settled');
  await Promise.all([sweepWhatsApp(), sweepWhatsApp()]);
  await sweepWhatsApp();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, args] = fetchMock.mock.calls[0];
  expect(url).toBe('https://graph.facebook.com/v23.0/123456789/messages');
  expect(JSON.parse(args.body)).toMatchObject({
    to: phone,
    type: 'template',
    template: {
      name: 'dealbranzo_update',
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'payout settled' }] }],
    },
  });
  expect(args.body).not.toMatch(/private|secret|otp/i);
  expect((await jobs().findOne())?.state).toBe('accepted');
});
it('honors category preferences and phone changes', async () => {
  await connect();
  await NotificationPreference.create({ user: userId, meetingReminders: false });
  await event();
  await sweepWhatsApp();
  expect(fetchMock).not.toHaveBeenCalled();
  await User.updateOne({ _id: userId }, { $set: { phone: '9000000002' } });
  await event('deal');
  await sweepWhatsApp();
  expect(fetchMock).not.toHaveBeenCalled();
  await User.updateOne({ _id: userId }, { $set: { phone: phone.slice(2) } });
});
it('blocks late callbacks from regressing delivery and restricts admin history', async () => {
  await connect();
  await event();
  await sweepWhatsApp();
  for (const s of ['sent', 'delivered', 'read', 'sent', 'failed'])
    await webhook({ statuses: [{ id: 'wamid.001', status: s }] }).expect(200);
  await request(app)
    .get(base + '/deliveries')
    .set('Authorization', auth)
    .expect(403);
  const res = await request(app)
    .get(base + '/deliveries')
    .set('Authorization', admin)
    .expect(200);
  expect(res.body.data[0].state).toBe('read');
  expect(res.text).not.toContain(phone);
  expect(res.text).not.toContain('wamid');
});
it('handles STOP, replay and website disconnect', async () => {
  const text = await start();
  await inbound(text);
  await inbound('STOP');
  await inbound(text);
  expect((await status()).enabled).toBe(false);
  await connect();
  await request(app)
    .post(base + '/disconnect')
    .set('Authorization', auth)
    .expect(200);
  await event();
  await sweepWhatsApp();
  expect(fetchMock).not.toHaveBeenCalled();
});
it('retries explicit throttling and never blindly retries a timeout', async () => {
  await connect();
  await event();
  fetchMock.mockResolvedValueOnce(Response.json({ error: {} }, { status: 429 }));
  await sweepWhatsApp();
  await sweepWhatsApp();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await jobs().updateMany({}, { $set: { next: new Date(0) } });
  await sweepWhatsApp();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fetchMock.mockRejectedValueOnce(new Error('timeout'));
  await event('lead_assigned');
  await sweepWhatsApp();
  await sweepWhatsApp();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(await jobs().countDocuments({ state: 'unknown' })).toBe(1);
});
it('revokes a queued retry on STOP', async () => {
  await connect();
  await event();
  fetchMock.mockResolvedValueOnce(Response.json({ error: {} }, { status: 429 }));
  await sweepWhatsApp();
  await inbound('stop');
  await jobs().updateMany({}, { $set: { next: new Date(0) } });
  await sweepWhatsApp();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((await jobs().findOne())?.state).toBe('skipped');
});
