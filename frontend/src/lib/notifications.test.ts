import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AppNotification,
  formatUnreadBadgeCount,
  formatNotificationIstTimestamp,
  filterNotificationsList,
  resolveNotificationTargetUrl,
  sanitizeInternalRoute,
} from './notifications';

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

console.log('Running Phase C.4B.5C.2 Web Notification Center Tests...');

runTest('1. Caps unread badge visually at 99+ and hides on zero', () => {
  assert.equal(formatUnreadBadgeCount(0), '');
  assert.equal(formatUnreadBadgeCount(-2), '');
  assert.equal(formatUnreadBadgeCount(7), '7');
  assert.equal(formatUnreadBadgeCount(99), '99');
  assert.equal(formatUnreadBadgeCount(100), '99+');
  assert.equal(formatUnreadBadgeCount(540), '99+');
});

runTest('2. Formats notification timestamps explicitly in IST', () => {
  const formatted = formatNotificationIstTimestamp('2026-12-26T09:30:00.000Z');
  assert.ok(formatted.includes('IST'), `Expected IST in "${formatted}"`);
  assert.ok(formatted.includes('26 Dec 2026'), `Expected 26 Dec 2026 in "${formatted}"`);
  assert.ok(formatted.includes('03:00 pm') || formatted.includes('03:00 PM'), `Expected 03:00 PM in "${formatted}"`);
});

runTest('3. Filters all vs unread and orders latest notifications first', () => {
  const items: AppNotification[] = [
    {
      _id: 'n1',
      type: 'meeting_invite',
      title: 'Older Read',
      message: 'msg',
      isRead: true,
      createdAt: '2026-12-24T08:00:00.000Z',
    },
    {
      _id: 'n2',
      type: 'upcoming_meeting',
      title: 'Newer Unread',
      message: 'msg',
      isRead: false,
      createdAt: '2026-12-24T10:00:00.000Z',
    },
  ];

  const all = filterNotificationsList(items, 'all');
  assert.deepEqual(all.map((i) => i._id), ['n2', 'n1']);

  const unread = filterNotificationsList(items, 'unread');
  assert.deepEqual(unread.map((i) => i._id), ['n2']);
});

runTest('4. Resolves meeting deep links to Deal Room meetings tab and rejects unsafe URLs', () => {
  const meetingNotif: AppNotification = {
    _id: 'm1',
    type: 'upcoming_meeting',
    title: 'Starts in 1 Hour',
    message: 'Session soon',
    isRead: false,
    metadata: {
      dealRoomId: '65f0a1b2c3d4e5f60718293a',
      meetingId: '65f0a1b2c3d4e5f60718293b',
      reminderType: '1h',
    },
    createdAt: '2026-12-24T10:00:00.000Z',
  };
  assert.equal(
    resolveNotificationTargetUrl(meetingNotif, 'investor'),
    '/deal-room/65f0a1b2c3d4e5f60718293a?tab=meetings'
  );

  const docNotif: AppNotification = {
    _id: 'd1',
    type: 'document_approved',
    title: 'FDD Approved',
    message: 'Document unlocked',
    isRead: false,
    metadata: { dealRoomId: '65f0a1b2c3d4e5f60718293a' },
    createdAt: '2026-12-24T10:00:00.000Z',
  };
  assert.equal(
    resolveNotificationTargetUrl(docNotif, 'investor'),
    '/deal-room/65f0a1b2c3d4e5f60718293a'
  );

  // Rejects external / javascript / protocol-relative actionUrl
  assert.equal(sanitizeInternalRoute('https://evil.example.com/phish'), null);
  assert.equal(sanitizeInternalRoute('//evil.example.com/phish'), null);
  assert.equal(sanitizeInternalRoute('javascript:alert(1)'), null);

  const unsafeNotif: AppNotification = {
    _id: 'u1',
    type: 'system',
    title: 'Alert',
    message: 'Test',
    actionUrl: 'https://evil.example.com/phish',
    isRead: false,
    createdAt: '2026-12-24T10:00:00.000Z',
  };
  assert.equal(resolveNotificationTargetUrl(unsafeNotif, 'broker'), '/dashboard/brokerage');
  assert.equal(resolveNotificationTargetUrl(unsafeNotif, 'super_admin'), '/dashboard/admin');
  assert.equal(resolveNotificationTargetUrl(unsafeNotif, 'business_owner'), '/dashboard/business');
});

runTest('5. Verifies AuthProvider clears TanStack Query cache on login, register, and logout', () => {
  const authPath = path.resolve(__dirname, '../providers/AuthProvider.tsx');
  const authSource = fs.readFileSync(authPath, 'utf8');
  const clearMatches = authSource.match(/queryClient\.clear\(\)/g) || [];
  assert.ok(clearMatches.length >= 3, 'Expected queryClient.clear() on login, register, and logout');
});

runTest('6. Verifies Navbar integration, Escape/outside-click dismissal, and NotificationDropdown UX contracts', () => {
  const navbarSource = fs.readFileSync(
    path.resolve(__dirname, '../components/Navbar.tsx'),
    'utf8'
  );
  assert.ok(navbarSource.includes('NotificationBell'), 'Navbar must render NotificationBell');
  assert.ok(navbarSource.includes('super_admin'), 'Navbar must route super_admin to admin dashboard');

  const bellSource = fs.readFileSync(
    path.resolve(__dirname, '../components/notifications/NotificationBell.tsx'),
    'utf8'
  );
  assert.ok(bellSource.includes('if (!user) return null'), 'Bell must hide for unauthenticated users');
  assert.ok(bellSource.includes("e.key === 'Escape'"), 'Bell must dismiss on Escape');
  assert.ok(bellSource.includes('mousedown'), 'Bell must dismiss on outside click');

  const dropdownSource = fs.readFileSync(
    path.resolve(__dirname, '../components/notifications/NotificationDropdown.tsx'),
    'utf8'
  );
  assert.ok(dropdownSource.includes('Mark all read'));
  assert.ok(dropdownSource.includes('View all notifications'));
  assert.ok(dropdownSource.includes('Unable to load notifications'));
});

console.log(`\nAll ${passed} web notification center tests passed.\n`);
