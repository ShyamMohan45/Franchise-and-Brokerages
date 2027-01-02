import Redis from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { createHash } from 'node:crypto';
import { env } from '../config/env';

export const scope = 'dealbranzo-' + (env.APP_ENV || env.NODE_ENV);
let cache: Redis | undefined;

export function connectLiveRedis(url = process.env.REDIS_URL) {
  if (!url) return;
  if (!/^rediss?:\/\//.test(url)) throw new Error('Expected redis:// or rediss:// REDIS_URL');
  const client = new Redis(url, {
    enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 500,
    connectTimeout: 3000, retryStrategy: n => Math.min(500 * n, 15000)
  });
  client.on('error', () => {});
  client.on('close', () => console.warn('[Redis] offline, using local fallbacks'));
  cache = client;
  return client;
}

// Cache only public pagination counts. Listing documents and visibility always come from Mongo.
export async function marketCount(filter: object, load: () => Promise<number>) {
  const client = cache;
  if (client?.status !== 'ready') return load();
  const key = scope + ':count:' + createHash('sha256').update(JSON.stringify(filter)).digest('hex');
  const hit = await client.get(key).catch(() => null);
  if (hit !== null && /^\d+$/.test(hit)) return Number(hit);
  const count = await load();
  void client.set(key, String(count), 'EX', 15).catch(() => {});
  return count;
}

export function reminderDispatch(client: Redis | undefined, sweep: () => Promise<unknown>) {
  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    try { await sweep(); } finally { busy = false; }
  }
  if (!client || process.env.REDIS_REMINDERS_ENABLED !== 'true') {
    return { tick: run, close: async () => {} };
  }
  const workerClient = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
  workerClient.on('error', () => {});
  const name = scope + '-meeting-sweep';
  const producer = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1, commandTimeout: 2000 });
  producer.on('error', () => {});
  const queue = new Queue(name, { connection: producer });
  const worker = new Worker(name, run, { connection: workerClient, concurrency: 1 });
  const warn = () => console.warn('[Reminders] queue unavailable or job failed');
  queue.on('error', warn);
  worker.on('error', warn);
  worker.on('failed', warn);
  return {
    async tick() {
      if (client.status !== 'ready' || workerClient.status !== 'ready' || producer.status !== 'ready') return run();
      try {
        await queue.add('sweep', {}, {
          jobId: 'slot-' + String(Math.floor(Date.now() / env.REMINDER_POLL_INTERVAL_MS)),
          attempts: 3, backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: 50, removeOnFail: 50
        });
      } catch { await run(); } // Existing Mongo delivery leases guard against duplicate sends.
    },
    async close() {
      try { await Promise.all([worker.close(), queue.close()]); }
      finally { workerClient.disconnect(); producer.disconnect(); }
    }
  };
}
