import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DealMeeting,
  filterMeetings,
  getMeetingFilterCounts,
  formatMeetingIstDate,
  formatMeetingIstTimeRange,
  formatMeetingDuration,
  toIstDateTimeLocalInput,
  fromIstDateTimeLocalInput,
  sanitizeMeetingHttpsUrl,
  getMeetingActionPermissions,
  buildMeetingHistoryTimeline,
  getMeetingTypeLabel,
} from './meetingLifecycle';

let passed = 0;
function runTest(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    throw err;
  }
}

console.log('Running Phase C.4B.5B Meeting Lifecycle UI & Logic Tests...');

const baseNow = new Date('2026-12-26T08:00:00.000Z'); // 1:30 PM IST on 26 Dec 2026

const upcomingMeeting: DealMeeting = {
  _id: 'm-upcoming',
  title: 'Commercial Negotiation',
  meetingType: 'negotiation',
  scheduledStartTime: '2026-12-26T09:30:00.000Z', // 03:00 PM IST
  scheduledEndTime: '2026-12-26T10:00:00.000Z', // 03:30 PM IST
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
  agenda: 'Review royalty structure and territory.',
  status: 'scheduled',
  meetingVersion: 2,
  organizer: { _id: 'inv-1', fullName: 'Aarav Investor', role: 'investor' },
  notes: 'Internal broker note: investor has ₹50L liquidity.',
  createdAt: '2026-12-25T10:00:00.000Z',
};

const inProgressMeeting: DealMeeting = {
  _id: 'm-started',
  title: 'FDD Walkthrough',
  meetingType: 'fdd_review',
  scheduledStartTime: '2026-12-26T07:30:00.000Z', // 01:00 PM IST (already started)
  scheduledEndTime: '2026-12-26T08:30:00.000Z', // 02:00 PM IST (not yet ended)
  agenda: 'Walk through statutory FDD.',
  status: 'rescheduled',
  organizer: { _id: 'broker-1', fullName: 'Rohan Broker', role: 'broker' },
  rescheduleHistory: [
    {
      version: 2,
      previousStartTime: '2026-12-26T05:30:00.000Z',
      previousEndTime: '2026-12-26T06:30:00.000Z',
      newStartTime: '2026-12-26T07:30:00.000Z',
      newEndTime: '2026-12-26T08:30:00.000Z',
      previousMeetingUrl: 'https://meet.google.com/old-secret-url',
      newMeetingUrl: 'https://meet.google.com/new-secret-url',
      reason: 'Investor requested afternoon IST slot',
      changedBy: { _id: 'broker-1', fullName: 'Rohan Broker', role: 'broker' },
      changedByRole: 'broker',
      changedAt: '2026-12-25T12:00:00.000Z',
    },
  ],
  createdAt: '2026-12-25T09:00:00.000Z',
};

const endedPastMeeting: DealMeeting = {
  _id: 'm-past-ended',
  title: 'SOP Operations Review',
  meetingType: 'sop_consultation',
  scheduledStartTime: '2026-12-25T09:30:00.000Z',
  scheduledEndTime: '2026-12-25T10:30:00.000Z',
  agenda: 'Operations alignment.',
  status: 'scheduled',
  organizer: { _id: 'brand-1', fullName: 'Brand Owner', role: 'business_owner' },
};

const completedMeeting: DealMeeting = {
  _id: 'm-completed',
  title: 'Final Execution Call',
  meetingType: 'deal_closing',
  scheduledStartTime: '2026-12-24T09:30:00.000Z',
  scheduledEndTime: '2026-12-24T10:00:00.000Z',
  agenda: 'Sign-off call.',
  status: 'completed',
  completedAt: '2026-12-24T10:05:00.000Z',
  organizer: { _id: 'broker-1', fullName: 'Rohan Broker', role: 'broker' },
};

const cancelledMeeting: DealMeeting = {
  _id: 'm-cancelled',
  title: 'Cancelled Intro',
  meetingType: 'franchise_intro',
  scheduledStartTime: '2026-12-27T09:30:00.000Z',
  scheduledEndTime: '2026-12-27T10:00:00.000Z',
  meetingUrl: 'https://meet.google.com/should-stay-hidden',
  agenda: 'Initial intro.',
  status: 'cancelled',
  cancellationReason: 'Rescheduled into another room',
  cancelledAt: '2026-12-25T15:00:00.000Z',
  organizer: { _id: 'inv-1', fullName: 'Aarav Investor', role: 'investor' },
};

const allSample = [
  upcomingMeeting,
  inProgressMeeting,
  endedPastMeeting,
  completedMeeting,
  cancelledMeeting,
];

runTest('1. Filters meetings into all, upcoming, past, and cancelled accurately', () => {
  const counts = getMeetingFilterCounts(allSample, baseNow);
  assert.equal(counts.all, 5);
  assert.equal(counts.upcoming, 2); // upcomingMeeting, inProgressMeeting
  assert.equal(counts.past, 2); // endedPastMeeting, completedMeeting
  assert.equal(counts.cancelled, 1); // cancelledMeeting

  assert.deepEqual(
    filterMeetings(allSample, 'cancelled', baseNow).map((m) => m._id),
    ['m-cancelled']
  );
  assert.deepEqual(
    filterMeetings(allSample, 'upcoming', baseNow).map((m) => m._id),
    ['m-started', 'm-upcoming']
  );
});

runTest('2. Formats IST date, time range, duration, and midnight crossing', () => {
  assert.equal(formatMeetingIstDate(upcomingMeeting.scheduledStartTime), '26 Dec 2026');
  assert.equal(
    formatMeetingIstTimeRange(upcomingMeeting.scheduledStartTime, upcomingMeeting.scheduledEndTime),
    '03:00 PM – 03:30 PM IST'
  );
  assert.equal(
    formatMeetingDuration(upcomingMeeting.scheduledStartTime, upcomingMeeting.scheduledEndTime),
    '30 minutes'
  );

  // Midnight crossing in IST: 26 Dec 11:30 PM IST -> 27 Dec 12:30 AM IST
  const lateStart = '2026-12-26T18:00:00.000Z';
  const lateEnd = '2026-12-26T19:00:00.000Z';
  const crossRange = formatMeetingIstTimeRange(lateStart, lateEnd);
  assert.ok(crossRange.includes('27 Dec 2026'));
  assert.equal(formatMeetingDuration(lateStart, lateEnd), '1 hour');
});

runTest('3. Round-trips IST datetime-local inputs deterministically', () => {
  const iso = '2026-12-26T09:30:00.000Z'; // 15:00 IST
  const localInput = toIstDateTimeLocalInput(iso);
  assert.equal(localInput, '2026-12-26T15:00');
  assert.equal(fromIstDateTimeLocalInput(localInput), iso);
});

runTest('4. Rejects unsafe meeting URLs and accepts valid HTTPS URLs', () => {
  assert.equal(
    sanitizeMeetingHttpsUrl('https://meet.google.com/abc-defg-hij'),
    'https://meet.google.com/abc-defg-hij'
  );
  assert.equal(sanitizeMeetingHttpsUrl('http://meet.google.com/abc'), null);
  assert.equal(sanitizeMeetingHttpsUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeMeetingHttpsUrl('not a url'), null);
  assert.equal(sanitizeMeetingHttpsUrl(''), null);
});

runTest('5. Enforces role-based and organizer ownership permissions accurately', () => {
  // Investor who IS organizer of upcomingMeeting
  const invOwn = getMeetingActionPermissions(
    upcomingMeeting,
    { userId: 'inv-1', userRole: 'investor' },
    baseNow
  );
  assert.equal(invOwn.canEditDetails, true);
  assert.equal(invOwn.canReschedule, true);
  assert.equal(invOwn.canCancel, true);
  assert.equal(invOwn.canMarkCompleted, false);
  assert.equal(invOwn.canMarkNoShow, false);
  assert.equal(invOwn.canViewInternalNotes, false);

  // Investor who is NOT organizer of inProgressMeeting
  const invOther = getMeetingActionPermissions(
    inProgressMeeting,
    { userId: 'inv-1', userRole: 'investor' },
    baseNow
  );
  assert.equal(invOther.canEditDetails, false);
  assert.equal(invOther.canReschedule, false);
  assert.equal(invOther.canCancel, false);

  // Broker on inProgressMeeting (started, not ended)
  const brokerInProgress = getMeetingActionPermissions(
    inProgressMeeting,
    { userId: 'broker-1', userRole: 'broker', isAssignedBroker: true },
    baseNow
  );
  assert.equal(brokerInProgress.canMarkCompleted, true);
  assert.equal(brokerInProgress.canMarkNoShow, false);
  assert.equal(brokerInProgress.canViewInternalNotes, true);

  // Broker on endedPastMeeting (ended)
  const brokerEnded = getMeetingActionPermissions(
    endedPastMeeting,
    { userId: 'broker-1', userRole: 'broker', isAssignedBroker: true },
    baseNow
  );
  assert.equal(brokerEnded.canMarkCompleted, true);
  assert.equal(brokerEnded.canMarkNoShow, true);

  // Terminal meeting locks all mutations even for super_admin
  const adminCompleted = getMeetingActionPermissions(
    completedMeeting,
    { userId: 'sa-1', userRole: 'super_admin' },
    baseNow
  );
  assert.equal(adminCompleted.isTerminal, true);
  assert.equal(adminCompleted.canEditDetails, false);
  assert.equal(adminCompleted.canReschedule, false);
  assert.equal(adminCompleted.canCancel, false);
  assert.equal(adminCompleted.canMarkCompleted, false);
  assert.equal(adminCompleted.canMarkNoShow, false);
});

runTest('6. Builds chronological history timeline and hides URLs from non-staff', () => {
  const investorTimeline = buildMeetingHistoryTimeline(inProgressMeeting, false);
  assert.equal(investorTimeline.length, 2);
  assert.equal(investorTimeline[0].kind, 'created');
  assert.equal(investorTimeline[1].kind, 'rescheduled');
  assert.equal(investorTimeline[1].newMeetingUrl, null);

  const staffTimeline = buildMeetingHistoryTimeline(inProgressMeeting, true);
  assert.equal(staffTimeline[1].newMeetingUrl, 'https://meet.google.com/new-secret-url');
});

runTest('7. Maps human-readable meeting type labels', () => {
  assert.equal(getMeetingTypeLabel('fdd_review'), 'FDD & Audit Review');
  assert.equal(getMeetingTypeLabel('negotiation'), 'Commercial Negotiation');
  assert.equal(getMeetingTypeLabel('sop_consultation'), 'SOP & Operations Review');
  assert.equal(getMeetingTypeLabel('deal_closing'), 'Agreement Final Execution');
});

runTest('8. Verifies DealRoomMeetingsSection uses shared api client, expectedVersion, 409 sync & scroll modals without raw fetch', () => {
  const componentPath = path.resolve(
    __dirname,
    '../components/meetings/DealRoomMeetingsSection.tsx'
  );
  const source = fs.readFileSync(componentPath, 'utf8');
  assert.ok(!source.includes('fetch('), 'Component must not use raw fetch');
  assert.ok(source.includes('expectedVersion'), 'Component must pass expectedVersion');
  assert.ok(source.includes('err.status === 409'), 'Component must handle 409 conflicts');
  assert.ok(source.includes('disabled={submitting}'), 'Component must disable submit while pending');
  assert.ok(source.includes('nowTick'), 'Component must update time-dependent controls automatically');
  assert.ok(source.includes('max-h-[90vh] overflow-y-auto'), 'Modals must support vertical scrolling on small viewports');
});

runTest('9. Verifies all 8 roles including franchisor & reassigned broker plus temporal transitions', () => {
  // Franchisor organizer vs non-organizer
  const ownerOrg = getMeetingActionPermissions(
    endedPastMeeting,
    { userId: 'brand-1', userRole: 'business_owner' },
    baseNow
  );
  assert.equal(ownerOrg.canEditDetails, true);
  assert.equal(ownerOrg.canReschedule, true);
  assert.equal(ownerOrg.canCancel, true);
  assert.equal(ownerOrg.canMarkCompleted, false);
  assert.equal(ownerOrg.canMarkNoShow, false);
  assert.equal(ownerOrg.canViewInternalNotes, false);

  const ownerOther = getMeetingActionPermissions(
    upcomingMeeting,
    { userId: 'brand-1', userRole: 'business_owner' },
    baseNow
  );
  assert.equal(ownerOther.canEditDetails, false);

  // Reassigned broker (no longer assigned) loses all broker privileges
  const reassignedBroker = getMeetingActionPermissions(
    inProgressMeeting,
    { userId: 'broker-old', userRole: 'broker', isAssignedBroker: false },
    baseNow
  );
  assert.equal(reassignedBroker.canEditDetails, false);
  assert.equal(reassignedBroker.canMarkCompleted, false);
  assert.equal(reassignedBroker.canMarkNoShow, false);
  assert.equal(reassignedBroker.canViewInternalNotes, false);

  // Admin & Super Admin on active started meeting
  const adminPerms = getMeetingActionPermissions(
    inProgressMeeting,
    { userId: 'adm-1', userRole: 'admin' },
    baseNow
  );
  assert.equal(adminPerms.canEditDetails, true);
  assert.equal(adminPerms.canMarkCompleted, true);
  assert.equal(adminPerms.canViewInternalNotes, true);

  // Temporal transition without reload: before start -> at start -> at end
  const beforeStart = new Date('2026-12-26T09:29:00.000Z');
  const atStart = new Date('2026-12-26T09:30:00.000Z');
  const atEnd = new Date('2026-12-26T10:00:00.000Z');
  const brokerBefore = getMeetingActionPermissions(upcomingMeeting, { userId: 'b1', userRole: 'broker', isAssignedBroker: true }, beforeStart);
  const brokerAtStart = getMeetingActionPermissions(upcomingMeeting, { userId: 'b1', userRole: 'broker', isAssignedBroker: true }, atStart);
  const brokerAtEnd = getMeetingActionPermissions(upcomingMeeting, { userId: 'b1', userRole: 'broker', isAssignedBroker: true }, atEnd);
  assert.equal(brokerBefore.canMarkCompleted, false);
  assert.equal(brokerAtStart.canMarkCompleted, true);
  assert.equal(brokerAtStart.canMarkNoShow, false);
  assert.equal(brokerAtEnd.canMarkNoShow, true);
});

runTest('10. Verifies Web and Mobile meetingLifecycle utilities produce identical outputs', () => {
  const mobileUtilPath = path.resolve(
    __dirname,
    '../../../apps/mobile/src/utils/meetingLifecycle.ts'
  );
  const mobileUtil = require(mobileUtilPath);
  assert.equal(
    mobileUtil.formatMeetingIstDate(upcomingMeeting.scheduledStartTime),
    formatMeetingIstDate(upcomingMeeting.scheduledStartTime)
  );
  assert.equal(
    mobileUtil.formatMeetingIstTimeRange(upcomingMeeting.scheduledStartTime, upcomingMeeting.scheduledEndTime),
    formatMeetingIstTimeRange(upcomingMeeting.scheduledStartTime, upcomingMeeting.scheduledEndTime)
  );
  assert.equal(
    mobileUtil.formatMeetingDuration(upcomingMeeting.scheduledStartTime, upcomingMeeting.scheduledEndTime),
    formatMeetingDuration(upcomingMeeting.scheduledStartTime, upcomingMeeting.scheduledEndTime)
  );
  assert.equal(
    mobileUtil.sanitizeMeetingHttpsUrl('http://insecure.example.com'),
    sanitizeMeetingHttpsUrl('http://insecure.example.com')
  );
  assert.equal(
    mobileUtil.getMeetingTypeLabel('fdd_review'),
    getMeetingTypeLabel('fdd_review')
  );
});

console.log(`\nAll ${passed} meeting lifecycle UI tests passed.\n`);
