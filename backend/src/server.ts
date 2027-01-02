import { startLive } from './services/live';
import { connectLiveRedis, reminderDispatch } from './services/liveRedis';
import { startWhatsApp } from './services/whatsApp';
import { BrokerCompensationService } from './services/brokerCompensationService';
import { app } from './app';
import { env } from './config/env';
import { connectDB } from './config/db';
import { runMeetingReminderSweep } from './services/meetingReminderService';
import { PaymentService } from './services/paymentService';
import { InvoiceService } from './services/invoiceService';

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

    const redis = process.env.LIVE_REDIS_ENABLED === 'true' ? connectLiveRedis() : undefined;
    const closeLive = process.env.REALTIME_ENABLED === 'true' ? startLive(server, redis) : undefined;
    void connectWithRetry();

    let recovering = false;
    const postingTimer = setInterval(async () => {
      if (recovering) return;
      recovering = true;
      try { await BrokerCompensationService.recoverPostings(); }
      catch { console.error('[BrokerCompensation] Retry sweep unavailable'); }
      finally { recovering = false; }
    }, 60000);
    postingTimer.unref();
    const whatsappTimer = startWhatsApp();

    let jobs: ReturnType<typeof reminderDispatch> | undefined;
    let reminderTimer: NodeJS.Timeout | null = null;
    if (env.MEETING_REMINDERS_ENABLED && env.ENABLE_REMINDER_POLL) {
      jobs = reminderDispatch(redis, () => runMeetingReminderSweep({ now: new Date() }));
      reminderTimer = setInterval(() => {
        void jobs?.tick().catch((err) => {
          console.error('[MeetingReminderPoll] Sweep error:', err?.message || err);
        });
      }, env.REMINDER_POLL_INTERVAL_MS);
      reminderTimer.unref();
    }

    let reconciliationTimer: NodeJS.Timeout | null = null;
    let reconciliationInFlight = false;
    if (env.FINANCIAL_RECONCILIATION_ENABLED) {
      reconciliationTimer = setInterval(() => {
        if (reconciliationInFlight) return;
        reconciliationInFlight = true;
        void PaymentService.reconcileStalePendingOrders({ maxAgeMinutes: 15 })
          .catch((err) => {
            console.error('[FinancialReconciliationPoll] Sweep error:', err?.message || err);
          })
          .finally(() => {
            reconciliationInFlight = false;
          });
      }, env.FINANCIAL_RECONCILIATION_INTERVAL_MS);
      reconciliationTimer.unref();
    }

    let invoiceReminderTimer: NodeJS.Timeout | null = null;
    let invoiceReminderInFlight = false;
    if (env.INVOICE_REMINDERS_ENABLED) {
      invoiceReminderTimer = setInterval(() => {
        if (invoiceReminderInFlight) return;
        invoiceReminderInFlight = true;
        void InvoiceService.checkAndNotifyDueInvoices()
          .catch((err) => {
            console.error('[InvoiceReminderPoll] Sweep error:', err?.message || err);
          })
          .finally(() => {
            invoiceReminderInFlight = false;
          });
      }, env.INVOICE_REMINDERS_INTERVAL_MS);
      invoiceReminderTimer.unref();
    }

    const shutdown = async (signal: string) => {
      console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
      clearInterval(postingTimer);
      if (whatsappTimer) clearInterval(whatsappTimer);
      if (reminderTimer) {
        clearInterval(reminderTimer);
        reminderTimer = null;
      }
      if (reconciliationTimer) {
        clearInterval(reconciliationTimer);
        reconciliationTimer = null;
      }
      if (invoiceReminderTimer) {
        clearInterval(invoiceReminderTimer);
        invoiceReminderTimer = null;
      }
      await Promise.allSettled([closeLive?.(), jobs?.close()]);
      redis?.disconnect();
      if (!server.listening) return process.exit(0);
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
