/**
 * Notification copy (P11), exact from the main sheet `tatva-notifications.html` through
 * `PART-6/03-DESIGN-SOURCES.md` and the frames file `phases/.p11-design-frames.txt`. Lines no
 * frame draws are marked PROPOSED. Push text itself lives in `@tatva/core` (push.ts).
 */

export type Side = 'homeowner' | 'professional';

export const A08 = {
  title: {
    homeowner: 'Know when someone replies',
    professional: "Know when we've checked your documents",
  } as Record<Side, string>,
  reasons: {
    homeowner: [
      'A professional replies to you',
      "A professional can't take your enquiry, so you can look elsewhere",
      'Something important changes on your account',
    ],
    professional: [
      'Your verification is decided',
      'A new enquiry arrives',
      'A homeowner replies to you',
    ],
  } as Record<Side, string[]>,
  promise: 'We never send marketing notifications.',
  allow: 'Turn on notifications',
  allowing: 'Turning on',
  notNow: 'Not now',
  offline: 'Connect to the internet to turn on notifications.',
  success: 'Notifications are on',
  registerFailed: "Notifications are on for this phone, but we couldn't register it. We'll retry.",
  deniedTitle: 'Notifications are off for Tatva',
  deniedBody:
    "Turn them on in your phone's settings to hear about your verification and new enquiries.",
  openSettings: 'Open phone settings',
};

export const A13 = {
  title: 'Notifications',
  markAll: 'Mark all read',
  today: 'Today',
  earlier: 'Earlier',
  unread: 'Unread',
  rowA11y: (unread: boolean, title: string, body: string | null, time: string) =>
    [unread ? 'Unread' : null, title, body, time]
      .filter((p): p is string => Boolean(p))
      .map((p) => p.replace(/\.+$/, ''))
      .join('. '),
  empty: "You're all caught up.",
  errorTitle: "We couldn't load your notifications",
  errorBody: 'Check your connection and try again.',
  retry: 'Try again',
  markFailed: "Couldn't update. Try again.",
  offlineTitle: 'You are offline',
  offlineBody: 'You can read what is already loaded. Connect to make changes.',
  lastUpdated: (time: string) => `Last updated ${time}`,
  staleTitle: 'This item is no longer available',
  staleRow: 'The enquiry this notice was about has been removed.',
  staleScreenBody: 'It was removed or hidden after the notice was sent. Nothing else has changed.',
  backToList: 'Back to notifications',
  newPill: 'New notifications',
  loadMore: 'Load more',
  loading: 'Loading',
  pushOff: 'Notifications are off on this phone.',
  turnOn: 'Turn on',
};

export const ROLE_PROMPT = {
  title: (to: Side) =>
    `Switch to ${to === 'professional' ? 'Professional' : 'Homeowner'} to open this?`,
  body: (to: Side) =>
    `This notice belongs to your ${to === 'professional' ? 'Professional' : 'Homeowner'} role. You can switch back from the menu at any time.`,
  confirm: (to: Side) => `Switch to ${to === 'professional' ? 'Professional' : 'Homeowner'}`,
  switching: 'Switching', // PROPOSED
  cancel: 'Cancel',
  done: (to: Side) => `Switched to ${to === 'professional' ? 'Professional' : 'Homeowner'}`,
  tag: (side: Side) => (side === 'professional' ? 'Professional' : 'Homeowner'),
};

export const A19 = {
  title: 'Notifications',
  statusLabel: 'Notifications on this phone',
  on: 'On',
  off: 'Off',
  blocked: 'Blocked',
  turnOn: 'Turn on notifications',
  blockedLine:
    "Blocked in phone settings. Allow notifications for Tatva in your phone's settings, then come back.",
  openSettings: 'Open phone settings',
  youChoose: 'You choose',
  alwaysOn: 'Always on',
  messages: {
    homeowner: {
      label: 'Messages and enquiries',
      help: 'Replies from professionals and updates to your enquiries',
    },
    professional: {
      label: 'Enquiries and messages',
      help: 'Push notifications when a homeowner writes to you. They always appear in your notification centre.',
    },
  } as Record<Side, { label: string; help: string }>,
  locked: {
    security: 'Sign-in and security',
    account: 'Account status and safety',
    proStanding: "Verification and your profile's standing",
    proSecurity: 'Security and account',
    dualVerification: 'Verification and profile decisions',
  },
  lockedReason: (side: Side) =>
    `Needed to keep your account safe and to tell you about decisions on ${side === 'professional' ? 'your profile' : 'your account'}. These cannot be turned off.`,
  closing:
    'Every notice also appears in Notifications inside the app. We never send marketing notifications.',
  neverAsked: 'Turn on notifications to choose',
  pushOff: 'Turn on notifications for this phone first.',
  offline: 'Connect to make changes.',
  suspended: 'You can change this when your account is active again.',
  saved: 'Saved',
  saveFailed: "We couldn't save that change. Try again.",
  lockedToast: 'This notice keeps your account safe and cannot be turned off.',
  choiceA11y: (label: string) => `${label}, push notifications`,
  lockedA11y: (label: string) => `${label}, always on`,
  // W4.05 email. Shown only while the server has email notices on.
  email: {
    heading: 'Email',
    groups: {
      messages: 'Messages',
      security: 'Security',
      account: 'Account',
      verification: 'Verification',
      safety: 'Safety',
    } as Record<string, string>,
    rowLabel: (group: string) => `Email for ${group}`,
    noneLine: 'Add an email to get important notices by email too. We send a code to check it.',
    addressLabel: 'Email address',
    add: 'Add email',
    change: 'Change email',
    cancel: 'Cancel',
    send: 'Send code',
    pendingLine: (address: string) =>
      `We sent a code to ${address}. Enter it here, or open the link in the email.`,
    expiredLine: (address: string) =>
      `The code for ${address} has expired. Send a new one to finish adding this email.`,
    verifiedLine: (address: string) => `Notices can reach ${address}.`,
    verified: 'Verified',
    problemTitle: 'We could not deliver to this address',
    problemLine: (address: string) =>
      `Emails to ${address} came back. Check the address, or send a new code.`,
    codeLabel: 'Code from the email',
    verify: 'Verify',
    resend: 'Send a new code',
    sent: 'Code sent. Check your email.',
    verifiedToast: 'Email verified',
    verifyFirst: 'Verify your email to choose.',
    badAddress: 'Enter a valid email address.',
    badCode: 'That code is wrong or has expired. Check the latest email, or send a new code.',
    tooMany: 'Too many tries. Try again later.',
    failed: "We couldn't do that. Try again.",
    help: 'Emails carry titles only, never amounts or messages. Turn them off here at any time.',
  },
  // W4.06 text messages. Shown only while the server has SMS notices on.
  sms: {
    heading: 'Text messages',
    phoneLine: (last4: string) =>
      `A few important updates also come by text message to your phone ending ${last4}.`,
    rowLabel: (group: string) => `Text messages for ${group}`,
    help: 'Texts carry a name and the Tatva app link only, never amounts or messages. Turn them off here at any time.',
  },
};

export const BELL = {
  label: (n: number, text: string | null) =>
    n > 0 ? `Notifications, ${text} unread` : 'Notifications',
};
