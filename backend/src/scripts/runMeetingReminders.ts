import mongoose from 'mongoose';
import { connectDB } from '../config/db';
import { env } from '../config/env';
import { runMeetingReminderSweep } from '../services/meetingReminderService';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (!env.MEETING_REMINDERS_ENABLED && !dryRun) {
    console.log(JSON.stringify({ success: true, featureEnabled: false, skippedReason: 'FEATURE_DISABLED' }));
    process.exit(0);
  }

  await connectDB({ exitOnFailure: true });
  try {
    const summary = await runMeetingReminderSweep({
      now: new Date(),
      dryRun,
      ignoreFeatureFlag: dryRun,
    });
    console.log(JSON.stringify({ success: true, data: summary }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[MeetingReminderCLI] Fatal error:', err?.message || err);
  process.exit(1);
});
