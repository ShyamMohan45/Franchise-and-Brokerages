import type { Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server, Socket } from 'socket.io';
import type Redis from 'ioredis';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import { env } from '../config/env';
import { User } from '../models/User';
import { DealRoom } from '../models/DealRoom';
import { DealMessage } from '../models/DealMessage';
import { checkDealRoomAccess } from '../controllers/dealRoomController';
import { scope } from './liveRedis';

const idPattern = /^[0-9a-f]{24}$/;
const audience = scope + '-live';
const key = () => 'socket-ticket:' + env.JWT_SECRET;

// The browser talks to the API via a same-origin rewrite. Never expose its HTTP-only cookie.
export const ticket: RequestHandler = (req, res) => {
  if (process.env.REALTIME_ENABLED !== 'true') {
    res.status(404).json({ success: false });
    return;
  }
  const user = req.user!;
  const exp = (req.tokenPayload as jwt.JwtPayload)?.exp;
  const token = jwt.sign({ sub: String(user._id), version: user.tokenVersion ?? 0, until: exp },
    key(), { expiresIn: 30, audience, jwtid: randomUUID(), algorithm: 'HS256' });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { token } });
};

async function identity(socket: Socket) {
  const { sub, version, until } = socket.data;
  if (!idPattern.test(sub) || !Number.isFinite(until) || Date.now() >= until * 1000) return;
  const user = await User.findById(sub).select('role tokenVersion status').lean();
  if (user && user.status !== 'suspended' && (user.tokenVersion ?? 0) === version) return user;
}

export function startLive(http: HttpServer, redis?: Redis) {
  const io = new Server(http, {
    transports: ['websocket'], maxHttpBufferSize: 4096, connectTimeout: 8000,
    allowRequest: (req, done) => done(null, env.getAllowedOrigins().includes(req.headers.origin || ''))
  });
  io.use(async (socket, next) => {
    try {
      const claim = jwt.verify(socket.handshake.auth.token, key(), { audience, algorithms: ['HS256'] }) as jwt.JwtPayload;
      socket.data = { sub: claim.sub, version: claim.version, until: claim.until };
      const user = await identity(socket);
      if (user) {
        socket.data.admin = ['admin','super_admin'].includes(user.role);
        return next();
      }
    } catch { /* reject invalid, stale and unavailable sessions */ }
    next(new Error('Session unavailable'));
  });

  const source = randomUUID();
  const channel = scope + ':signals';
  type Signal = { source: string; room: string; from: string; kind: 'online'|'typing'|'seen'; message?: string };
  const sub = redis?.duplicate({ enableOfflineQueue: true });
  sub?.on('error', () => {});
  if (sub) {
    sub.on('ready', () => void sub.subscribe(channel).catch(() => {}));
    sub.on('message', (_, raw) => {
      try {
        const signal: Signal = JSON.parse(raw);
        if (signal.source !== source && idPattern.test(signal.from) && idPattern.test(signal.room)
          && ['typing','online','seen'].includes(signal.kind)) void relay(signal).catch(() => {});
      } catch { /* ignore malformed signals */ }
    });
  }

  // Recheck current membership on both sides, including after broker reassignment.
  async function access(socket: Socket, room: string) {
    const user = await identity(socket);
    if (!user) { socket.disconnect(true); return; }
    const doc = await DealRoom.findById(room).select('assignedBroker broker investor franchisor businessOwner').lean();
    if (!doc) return;
    const rights = checkDealRoomAccess(user, doc);
    if (rights.allowed) return rights;
  }
  async function deliver(room: string, internal: boolean, signal?: Signal) {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.room !== room || socket.data.sub === signal?.from) continue;
      const rights = await access(socket, room);
      if (!rights || socket.data.room !== room || (internal && !rights.isInternalPrivileged)) continue;
      if (signal) socket.emit('activity', { room, kind: signal.kind, message: signal.message });
      else socket.emit('messages', room);
    }
  }
  async function relay(signal: Signal) {
    if (![...io.sockets.sockets.values()].some(s => s.data.room === signal.room)) return;
    const user = await User.findById(signal.from).select('role status').lean();
    const room = await DealRoom.findById(signal.room).select('assignedBroker broker investor franchisor businessOwner').lean();
    if (!room || !user || user.status === 'suspended' || !checkDealRoomAccess(user,room).allowed) return;
    await deliver(signal.room, false, signal);
  }
  io.on('connection', socket => {
    let windowStart = Date.now(), packets = 0;
    socket.use((_,next) => {
      if (Date.now() - windowStart >= 10000) { windowStart = Date.now(); packets = 0; }
      if (++packets > 60) { socket.disconnect(true); return; }
      next();
    });
    const last = new Map<string, number>();
    function limited(event: string, interval: number) {
      const now = Date.now();
      if (now - (last.get(event) || 0) < interval) return true;
      last.set(event, now);
      return false;
    }
    socket.on('watch', async (room, ack) => {
      socket.data.room = undefined;
      const revision = socket.data.revision = (socket.data.revision || 0) + 1;
      if (typeof room !== 'string' || !idPattern.test(room) || limited('watch', 300)) return;
      const rights = await access(socket, room).catch(() => undefined);
      if (!rights || revision !== socket.data.revision || !socket.connected) return;
      socket.data.room = room;
      if (typeof ack === 'function') ack(true);
    });
    socket.on('activity', async (kind, message) => {
      const room = socket.data.room;
      if (!room || !['online','typing','seen'].includes(kind) || limited(kind, kind === 'online' ? 8000 : 900)) return;
      try {
        if (!(await access(socket,room)) || socket.data.room !== room) return;
        const signal: Signal = { source, room, from: socket.data.sub, kind };
        if (kind === 'seen') {
          if (typeof message !== 'string' || !idPattern.test(message) ||
            !(await DealMessage.exists({ _id: message, dealRoom: room, isInternal: false, sender: { $ne: signal.from } }))) return;
          signal.message = message;
        }
        await deliver(room, false, signal);
        if (redis?.status === 'ready') await redis.publish(channel, JSON.stringify(signal));
      } catch { /* transient signals are intentionally not queued */ }
    });
  });

  // Each instance watches committed changes and notifies only its own clients.
  // No chat text, internal notes, payment amounts or credentials pass through Redis.
  let stopped = false;
  const watch = async () => {
    while (!stopped) {
      try {
        const db = mongoose.connection.db;
        if (!db) throw new Error('Waiting for Mongo');
        const stream = db.watch([
          { $match: { 'ns.coll': { $in: ['notifications','dealmessages','brokeragedeals','paymenttransactions','commissionpayments','brokerpayoutrequests','brokerearningledgers'] },
            operationType: { $in: ['insert','update','replace'] } } },
          { $project: { operationType: 1, 'ns.coll': 1, 'fullDocument.recipient': 1, 'fullDocument.dealRoom': 1,
            'fullDocument.isInternal': 1, 'fullDocument.broker': 1, 'fullDocument.assignedBroker': 1 } }
        ], { fullDocument: 'updateLookup', maxAwaitTimeMS: 1000 });
        closeStream = () => stream.close();
        for await (const event of stream) {
          if (stopped) break;
          if (!('fullDocument' in event) || !event.fullDocument) continue;
          const doc = event.fullDocument;
          if (event.ns.coll === 'dealmessages') {
            await deliver(String(doc.dealRoom), doc.isInternal !== false);
            continue;
          }
          for (const socket of io.sockets.sockets.values()) {
            if (event.ns.coll === 'notifications') {
              if (socket.data.sub === String(doc.recipient) && await identity(socket)) socket.emit('notifications');
            } else {
              const assigned = String(doc.assignedBroker || doc.broker) === socket.data.sub;
              if (!assigned && !socket.data.admin) continue;
              const user = await identity(socket);
              if (user && (['admin','super_admin'].includes(user.role) ||
                (user.role === 'broker' && assigned))) socket.emit('pipeline');
            }
          }
        }
      } catch { if (!stopped) console.warn('[Live] stream interrupted, retrying'); }
      finally { await closeStream?.().catch(() => {}); }
      if (!stopped) await new Promise(resolve => setTimeout(resolve, 3000).unref());
    }
  };
  let closeStream: (() => Promise<void>) | undefined;
  void watch();
  const timer = setInterval(() => {
    for (const socket of io.sockets.sockets.values()) {
      void identity(socket).then(user => { if (!user) socket.disconnect(true); }).catch(() => socket.disconnect(true));
    }
  }, 30000);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    sub?.disconnect();
    io.disconnectSockets(true);
    await closeStream?.().catch(() => {});
    await io.close();
  };
}
