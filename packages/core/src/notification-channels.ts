/**
 * Email notice rules (Scenario 2 W4.05, WP-44), shared by the API (the outbox write and the
 * preferences), the worker (the send) and the app (labels). Laid out per channel so W4.06 can put
 * SMS beside email without reshaping it: a code list per channel, one decision for every
 * address-based channel, and the staff setting `notifications.channels` that can only narrow a list.
 *
 * Plain values only. Copy is checked by `emailCopyProblems` in tests and again at render time: no
 * dash, no amount, no phone number, no "@", no web link and never a bare "AI".
 */
import { fit, OFFABLE_GROUPS, pushCopy, type PushGroup } from './push';

/** Template version written on every email delivery row (`template_version`). */
export const EMAIL_TEMPLATE_VERSION = 1;

/**
 * Every code that may go by email (W4.05 section B): job and plan events a person away from the app
 * needs, each in the off-able `messages` group. Locked groups (security, account, verification,
 * safety) are left out on purpose (0004:58 and the spec's "do not touch"): an email the member could
 * not switch off would break the per-group control. Chat notices (NTF-16 enquiry, NTF-17 message,
 * NTF-18 decline) are left out too: they are frequent, and push already covers them.
 */
export const EMAIL_CODES: Readonly<Record<string, { group: PushGroup }>> = {
  // Project record PR-1: estimates and the project's state.
  'NTF-71': { group: 'messages' },
  'NTF-72': { group: 'messages' },
  'NTF-73': { group: 'messages' },
  'NTF-74': { group: 'messages' },
  'NTF-75': { group: 'messages' },
  'NTF-76': { group: 'messages' },
  // W3.02: a physical sample to approve, and its decision.
  'NTF-91': { group: 'messages' },
  'NTF-92': { group: 'messages' },
  // W4.04: milestones.
  'NTF-93': { group: 'messages' },
  'NTF-94': { group: 'messages' },
  'NTF-95': { group: 'messages' },
  // W4.01: snags.
  'NTF-96': { group: 'messages' },
  'NTF-97': { group: 'messages' },
  'NTF-98': { group: 'messages' },
  // W4.02 and W4.03: handover and the closed job.
  'NTF-99': { group: 'messages' },
  'NTF-40': { group: 'messages' },
  'NTF-41': { group: 'messages' },
};

/** The address-based channels and their code lists. W4.06 adds `sms`. */
export type NoticeChannel = 'email';
export const CHANNEL_CODES: Readonly<
  Record<NoticeChannel, Readonly<Record<string, { group: PushGroup }>>>
> = {
  email: EMAIL_CODES,
};

/**
 * Defaults when `notifications.channels` is missing or broken. Both times are estimates
 * (D-S2-4505): an hour lets a person active in the app read the notice there first; a day is long
 * enough to open the mail, short enough that a forwarded code soon stops working.
 */
export const EMAIL_DEFAULTS = { sendDelayMin: 60, verifyTokenHours: 24 } as const;
/** Notice emails one person may get in 24 hours when `limits.rate.email_notice_per_day` is missing (estimate). */
export const EMAIL_DAILY_CAP_DEFAULT = 10;

export interface EmailChannelSettings {
  /** The codes that may go by email now: EMAIL_CODES, narrowed by staff, never widened. */
  codes: ReadonlySet<string>;
  sendDelayMin: number;
  verifyTokenHours: number;
}

const wholeIn = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;

/**
 * Reads the `email` part of `notifications.channels` (seed 115). `codes: null` (or missing) means
 * every EMAIL_CODES code; a list keeps only the codes that are also in EMAIL_CODES, so staff can
 * switch codes off but never add a locked-group or unknown code.
 */
export function emailChannelSettings(raw: unknown): EmailChannelSettings {
  const email =
    raw && typeof raw === 'object' && 'email' in raw
      ? (raw as { email?: unknown }).email
      : undefined;
  const e = (email && typeof email === 'object' ? email : {}) as Record<string, unknown>;
  const all = Object.keys(EMAIL_CODES);
  const codes = Array.isArray(e.codes)
    ? new Set(all.filter((c) => (e.codes as unknown[]).includes(c)))
    : new Set(all);
  return {
    codes,
    sendDelayMin: wholeIn(e.send_delay_min, 0, 24 * 60, EMAIL_DEFAULTS.sendDelayMin),
    verifyTokenHours: wholeIn(e.verify_token_hours, 1, 7 * 24, EMAIL_DEFAULTS.verifyTokenHours),
  };
}

/** The groups that can carry at least one email now: the email rows A-19 draws. */
export function emailGroups(settings: EmailChannelSettings): PushGroup[] {
  const out = new Set<PushGroup>();
  for (const code of settings.codes) {
    const entry = EMAIL_CODES[code];
    if (entry) out.add(entry.group);
  }
  return [...out];
}

export type ChannelSuppressReason =
  | 'not_on_channel'
  | 'recipient_inactive'
  | 'blocked'
  | 'preference_off'
  | 'consent_withdrawn'
  | 'address_unverified'
  | 'read_in_app'
  | 'stale'
  | 'cap_reached';

export interface ChannelContext {
  channel: NoticeChannel;
  code: string;
  /** The code is in the channel's list after the staff narrowing. */
  codeAllowed: boolean;
  recipientState: 'pending_consent' | 'active' | 'suspended' | 'deletion_pending' | 'deleted';
  blocked: boolean;
  /** No preference row of this channel turns the group off. */
  groupEnabled: boolean;
  /** The optional `notifications` purpose is still consented to (D-P11-07). */
  consented: boolean;
  /** Email: a verified address. SMS (W4.06): the account phone. */
  addressReady: boolean;
  /** Send time only: the notice was read in the app. */
  read?: boolean;
  /** Send time only: what the notice says is still true (the per-code freshness rule). */
  stillTrue?: boolean;
  /** Send time only: the person reached the channel's daily cap. */
  capReached?: boolean;
}

/**
 * Whether one email (or, from W4.06, one SMS) goes: at write (without the send-time facts) and again
 * at send. Every code on these channels is in an off-able group, so an inactive recipient, the
 * group's preference and consent always count.
 */
export function channelDecision(ctx: ChannelContext): 'send' | ChannelSuppressReason {
  const entry = CHANNEL_CODES[ctx.channel][ctx.code];
  if (!entry || !ctx.codeAllowed || !OFFABLE_GROUPS.has(entry.group)) return 'not_on_channel';
  if (ctx.recipientState !== 'active') return 'recipient_inactive';
  if (ctx.blocked) return 'blocked';
  if (!ctx.groupEnabled) return 'preference_off';
  if (!ctx.consented) return 'consent_withdrawn';
  if (!ctx.addressReady) return 'address_unverified';
  if (ctx.read) return 'read_in_app';
  if (ctx.stillTrue === false) return 'stale';
  if (ctx.capReached) return 'cap_reached';
  return 'send';
}

/** The deep link Tatva's app opens from a mail (the app scheme; no web page is involved). */
export const APP_LINK_BASE = 'tatva:/';
/** A-19, where a member turns email off or enters a verification code. */
export const EMAIL_SETTINGS_LINK = `${APP_LINK_BASE}/account/notifications`;

const GROUP_LABEL: Record<PushGroup, string> = {
  messages: 'Messages and enquiries',
  security: 'Sign-in and security',
  account: 'Account status',
  verification: 'Verification',
  safety: 'Safety',
};

export interface EmailCopy {
  subject: string;
  text: string;
}

export const EMAIL_SUBJECT_MAX = 120;

/** Why an email's words break the channel rules (W4.05 section D, D-P11-03), for tests and render. */
export function emailCopyProblems(text: string): string[] {
  const out: string[] = [];
  if (/[–—]/.test(text)) out.push('dash');
  if (/₹|\bRs\.?\s?\d|\bINR\b|\brupees?\b|\blakh\b|\bcrore\b/i.test(text)) out.push('amount');
  if (text.includes('@')) out.push('email sign');
  if (/https?:/i.test(text)) out.push('web link');
  if (/\d{6,}/.test(text.replace(/[\s-]/g, ''))) out.push('long number');
  if (/(^|[^A-Za-z])AI\b/.test(text.replace(/Tatva AI/g, ''))) out.push('bare AI');
  return out;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * One notice email, plain text (template version 1). The subject is the in-app title, which by the
 * catalogue's rule carries names and titles only; if it still breaks a rule (a long number in a
 * title, say) the fixed push title stands in. The second line is always the fixed push line, never
 * the in-app body, so no text the other person wrote beyond a title is ever mailed. The footer says
 * why the person gets it and how to stop it. Null when the code never goes by email.
 */
export function emailNoticeCopy(input: {
  code: string;
  title: string;
  deepLink: string | null;
}): EmailCopy | null {
  const entry = EMAIL_CODES[input.code];
  const fixed = pushCopy({ code: input.code });
  if (!entry || !fixed) return null;
  let subject = fit(oneLine(input.title).replace(/\.$/, ''), EMAIL_SUBJECT_MAX);
  if (subject.length === 0 || emailCopyProblems(subject).length > 0) subject = fixed.title;
  const link =
    input.deepLink && /^\/[A-Za-z0-9/_-]*$/.test(input.deepLink)
      ? `${APP_LINK_BASE}${input.deepLink}`
      : null;
  const lines = [
    `${subject}.`,
    '',
    fixed.body,
    ...(link ? ['', `Open it in the Tatva app: ${link}`] : []),
    '',
    '--',
    `You get this email because email is on for ${GROUP_LABEL[entry.group]} in your Tatva notification settings. To stop these emails, turn it off there: ${EMAIL_SETTINGS_LINK}`,
    'Please do not reply to this email; replies are not read.',
  ];
  return { subject, text: lines.join('\n') };
}

/**
 * Verification codes: 8 characters from an alphabet with no 0, O, 1 or I, so a person can type the
 * code from the mail into A-19 as easily as tap the link (D-S2-4507). About 40 bits; the verify
 * route is rate limited per person and the code expires.
 */
export const EMAIL_TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // gitleaks:allow (public alphabet)
export const EMAIL_TOKEN_LENGTH = 8;

/** The code as typed (any case, spaces or a dash) to its stored form, or null when it cannot be one. */
export function normalizeEmailToken(input: string): string | null {
  const t = input.replace(/[\s-]/g, '').toUpperCase();
  if (t.length !== EMAIL_TOKEN_LENGTH) return null;
  for (const ch of t) if (!EMAIL_TOKEN_ALPHABET.includes(ch)) return null;
  return t;
}

/** The verification mail. Never a notice: no bell row and no NTF code (D-S2-4209). */
export function emailVerificationCopy(token: string, hours: number): EmailCopy {
  const link = `${EMAIL_SETTINGS_LINK}?email_token=${token}`;
  return {
    subject: 'Confirm your email for Tatva',
    text: [
      'Confirm this email address to get Tatva notices by email.',
      '',
      `Your code: ${token}`,
      '',
      `Enter it in the Tatva app under Account, then Notifications, or open this link on your phone: ${link}`,
      '',
      `The code works for ${hours} hours.`,
      '',
      '--',
      'If you did not add this email to Tatva, ignore this message. Nothing more will be sent to it.',
      'Please do not reply to this email; replies are not read.',
    ].join('\n'),
  };
}

/**
 * Provider failures that say the address itself does not take mail (W4.05 section D): the row
 * fails, the address goes back to unverified so nothing more is sent to it, and A-19 shows "We could
 * not deliver to this address" until the person verifies it again.
 */
export const EMAIL_ADDRESS_FAILURES: ReadonlySet<string> = new Set(['invalid_address', 'bounced']);
