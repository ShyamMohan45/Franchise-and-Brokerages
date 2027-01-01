import { expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../app';
import { FranchiseListing } from '../models/FranchiseListing';
import { advise } from '../services/franchiseAdvisor';

const post = (body: object) => request(app).post('/api/v1/ai/chat').send(body);

it.each([
  ['Forgot password', 'en', '/forgot-password'],
  ['पासवर्ड भूल गया', 'hi', '/forgot-password'],
  ['Register kaise karu?', 'mix', '/register'],
])('retrieves a public answer for %s', async (message, language, link) => {
  const res = await post({ message, role: 'super_admin' }).expect(200);
  expect(res.body).toMatchObject({ kind: 'faq', language, link });
  expect(res.headers['cache-control']).toContain('no-store');
});

it.each([
  ['१५ लाख', 1500000],
  ['1.5 crore', 15000000],
  ['₹15,00,000', 1500000],
  ['250k', 250000],
])('reads %s and asks for city', async (message, budget) => {
  expect(await advise({ message: String(message) })).toMatchObject({ kind: 'search', filters: { budget } });
});
it('keeps a city for the next turn', async () => {
  expect(await advise({ message: 'जयपुर में कैफे' })).toMatchObject({
    kind: 'search',
    filters: { city: 'Jaipur', sector: 'food' },
  });
});
it.each([
  [50000, '60%', '20 months'],
  [0, '0%', 'No payback'],
  [-10000, '-12%', 'No payback'],
])('calculates ROI for %s net per month', async (profit, rate, payback) => {
  const result = await advise({
    message: 'ROI',
    estimate: { investment: 1000000, profit: Number(profit) },
  });
  expect(result.reply).toContain(rate);
  expect(result.reply).toContain(payback);
});
it('does not echo an OTP', async () => {
  const res = await post({ message: 'OTP 987654' }).expect(200);
  expect(res.text).not.toContain('987654');
});
it.each([
  { message: ' ' },
  { message: 'x'.repeat(501) },
  { message: 'roi', estimate: { investment: 0, profit: 10 } },
  { message: 'find', filters: { city: '.*' } },
  { message: 'find', filters: { status: 'DRAFT' } },
])('rejects malformed input %#', async (body) => {
  await post(body).expect(400);
});
it('does not turn a database error into a recommendation', async () => {
  const spy = vi.spyOn(FranchiseListing, 'find').mockImplementationOnce(() => {
    throw new Error('private details');
  });
  try {
    const res = await post({ message: 'Jaipur mein 15 lakh tak cafe' }).expect(503);
    expect(res.text).not.toContain('private details');
  } finally {
    spy.mockRestore();
  }
});
