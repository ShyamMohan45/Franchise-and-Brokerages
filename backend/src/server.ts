import { app } from './app';
import { env } from './config/env';
import { connectDB } from './config/db';
import { runMeetingReminderSweep } from './services/meetingReminderService';

async function startServer() {
  try {
    // Bind HTTP port immediately on 0.0.0.0 so cloud routers (e.g. Render) never time out waiting on DB handshake
    const server = app.listen(env.PORT, '0.0.0.0', () => {
      console.log(`===============================================`);
      console.log(` FranchiseBridge Backend API Server Running    `);
      console.log(` Environment : ${env.NODE_ENV}`);
      console.log(` Bind Host   : 0.0.0.0`);
      console.log(` Port        : ${env.PORT}`);
      console.log(` Health URL  : http://0.0.0.0:${env.PORT}/health`);
      console.log(` API Base    : http://0.0.0.0:${env.PORT}/api`);
      console.log(`===============================================`);
    });

    const connectWithRetry = async (attempt = 1): Promise<void> => {
      const conn = await connectDB({ exitOnFailure: false });
      if (!conn && attempt < 5) {
        const delayMs = attempt * 5000;
        console.warn(`[Database] Retrying MongoDB connection in ${delayMs / 1000}s (attempt ${attempt + 1}/5)...`);
        setTimeout(() => {
          void connectWithRetry(attempt + 1);
        }, delayMs);
      }
    };

    void connectWithRetry();

    let reminderTimer: NodeJS.Timeout | null = null;
    if (env.MEETING_REMINDERS_ENABLED && env.ENABLE_REMINDER_POLL) {
      reminderTimer = setInterval(() => {
        void runMeetingReminderSweep({ now: new Date() }).catch((err) => {
          console.error('[MeetingReminderPoll] Sweep error:', err?.message || err);
        });
      }, env.REMINDER_POLL_INTERVAL_MS);
      reminderTimer.unref();
    }

    const shutdown = async (signal: string) => {
      console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
      if (reminderTimer) {
        clearInterval(reminderTimer);
        reminderTimer = null;
      }
      server.close(() => {
        console.log('[Server] HTTP server closed.');
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (err) {
    console.error('[Server] Fatal startup error:', err);
    process.exit(1);
  }
}

startServer();
