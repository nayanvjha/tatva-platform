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

/**
 * Every code that may go by SMS (Scenario 2 W4.06, WP-44): only the few critical updates a person
 * away from the app must not miss, each in the off-able `messages` group. No locked-group code (a text
 * the member could not switch off), no chat notice, no marketing (D-S2-4602). Each needs its own
 * DLT-registered template (D-RM-10); a code with no template id in MSG91_NOTICE_TEMPLATES never
 * queues an SMS. `side` says whose name the text carries: the professional's business name, or the
 * homeowner's first name.
 */
export const SMS_CODES: Readonly<
  Record<string, { group: PushGroup; side: 'professional' | 'homeowner' }>
> = {
  // PR-1: a new estimate, or a change to an agreed one, to review (to the homeowner).
  'NTF-72': { group: 'messages', side: 'professional' },
  // Plan Studio: a homeowner asked the professional to measure the home on site.
  'NTF-82': { group: 'messages', side: 'homeowner' },
  // W4.04: a milestone waiting for the homeowner's confirmation.
  'NTF-93': { group: 'messages', side: 'professional' },
  // W4.02: handover requested (to the homeowner).
  'NTF-99': { group: 'messages', side: 'professional' },
  // W4.03: the homeowner accepted handover and the job closed (to the professional).
  'NTF-41': { group: 'messages', side: 'homeowner' },
};

/** The address-based channels and their code lists. */
export type NoticeChannel = 'email' | 'sms';
export const CHANNEL_CODES: Readonly<
  Record<NoticeChannel, Readonly<Record<string, { group: PushGroup }>>>
> = {
  email: EMAIL_CODES,
  sms: SMS_CODES,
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

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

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

/** Template version written on every SMS delivery row (`template_version`). */
export const SMS_TEMPLATE_VERSION = 1;
/**
 * Wait before a notice SMS goes when `notifications.channels.sms` is missing or broken (estimate,
 * D-S2-4605): shorter than email's hour, since these codes are the urgent few, but long enough for a
 * person active in the app to read the notice there first.
 */
export const SMS_DEFAULTS = { sendDelayMin: 15 } as const;
/** Notice SMS per person per 24 hours when `limits.rate.sms_notice_per_day` is missing (estimate). */
export const SMS_DAILY_CAP_DEFAULT = 3;
/** Notice SMS per job per 24 hours when `limits.rate.sms_notice_per_job_day` is missing (estimate). */
export const SMS_JOB_DAILY_CAP_DEFAULT = 4;

export interface SmsChannelSettings {
  /** The codes that may go by SMS now: SMS_CODES, narrowed by staff, never widened. */
  codes: ReadonlySet<string>;
  sendDelayMin: number;
}

/** Reads the `sms` part of `notifications.channels` (seed 116), as `emailChannelSettings` does. */
export function smsChannelSettings(raw: unknown): SmsChannelSettings {
  const sms =
    raw && typeof raw === 'object' && 'sms' in raw ? (raw as { sms?: unknown }).sms : undefined;
  const e = (sms && typeof sms === 'object' ? sms : {}) as Record<string, unknown>;
  const all = Object.keys(SMS_CODES);
  const codes = Array.isArray(e.codes)
    ? new Set(all.filter((c) => (e.codes as unknown[]).includes(c)))
    : new Set(all);
  return { codes, sendDelayMin: wholeIn(e.send_delay_min, 0, 24 * 60, SMS_DEFAULTS.sendDelayMin) };
}

/**
 * The codes that can produce an SMS row now: in SMS_CODES, kept by the staff narrowing, and with a
 * DLT template id configured (MSG91_NOTICE_TEMPLATES). Anything else never queues an SMS (AC-02).
 */
export function smsCodesNow(
  settings: SmsChannelSettings,
  templates: Readonly<Record<string, string>>,
): Set<string> {
  return new Set([...settings.codes].filter((c) => Object.hasOwn(templates, c)));
}

/** The groups that can carry at least one SMS now: the SMS rows A-19 draws. */
export function smsGroups(codes: Iterable<string>): PushGroup[] {
  const out = new Set<PushGroup>();
  for (const code of codes) {
    const entry = SMS_CODES[code];
    if (entry) out.add(entry.group);
  }
  return [...out];
}

const TEMPLATE_ID = /^[A-Za-z0-9_-]{5,64}$/;

/**
 * MSG91_NOTICE_TEMPLATES, a JSON object of NTF code to DLT template id, read by the API (the outbox
 * gate) and the worker (the send). Returns the map, or a reason it is refused: not JSON, not an
 * object, a code outside SMS_CODES, or an id that is not a short word. Unset gives an empty map, so
 * no code can queue an SMS.
 */
export function parseSmsTemplates(
  raw: string | undefined,
): { ok: true; templates: Record<string, string> } | { ok: false; reason: string } {
  if (raw === undefined || raw.trim() === '') return { ok: true, templates: {} };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'must be a JSON object of NTF code to template id' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'must be a JSON object of NTF code to template id' };
  }
  const templates: Record<string, string> = {};
  for (const [code, id] of Object.entries(value as Record<string, unknown>)) {
    if (!Object.hasOwn(SMS_CODES, code)) return { ok: false, reason: `${code} is not an SMS code` };
    if (typeof id !== 'string' || !TEMPLATE_ID.test(id)) {
      return { ok: false, reason: `the template id for ${code} is not valid` };
    }
    templates[code] = id;
  }
  return { ok: true, templates };
}

/** The longest name an SMS variable carries (MSG91 DLT variables take 30 characters). */
export const SMS_NAME_MAX = 30;
/** The name used when the real one is missing or breaks a rule. */
export const SMS_NAME_FALLBACK = 'Your Tatva contact';

/**
 * Why SMS text breaks the channel rules (W4.06 section D): everything `emailCopyProblems` refuses
 * (dash, amount, "@", long number, bare "AI") plus any web link other than the one allowed app link.
 */
export function smsCopyProblems(text: string, appLink: string | null = null): string[] {
  const rest = appLink ? text.split(appLink).join(' ') : text;
  const out = emailCopyProblems(rest).filter((p) => p !== 'web link');
  if (/https?:|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|co|app|link|ly)\b/i.test(rest))
    out.push('web link');
  return out;
}

/**
 * The name an SMS may carry: one line, at most SMS_NAME_MAX characters, cut at a word, and only when
 * it breaks no rule (a business name is text the other person typed: no digits run, no "@", no link,
 * no amount). Anything else gives SMS_NAME_FALLBACK.
 */
export function smsSafeName(name: string | null | undefined): string {
  const one = oneLine(name ?? '');
  if (one.length === 0) return SMS_NAME_FALLBACK;
  let short = one;
  if (short.length > SMS_NAME_MAX) {
    const cut = short.slice(0, SMS_NAME_MAX + 1);
    const space = cut.lastIndexOf(' ');
    short = space > 0 ? cut.slice(0, space).trim() : '';
  }
  if (short.length === 0) return SMS_NAME_FALLBACK;
  if (/\d{3,}/.test(short) || /[<>{}#]/.test(short)) return SMS_NAME_FALLBACK;
  return smsCopyProblems(short).length > 0 ? SMS_NAME_FALLBACK : short;
}

/**
 * The fixed wording per code (template version 1), which the DLT registration under D-RM-10 must
 * match word for word: `{name}` and `{link}` are the two template variables, and nothing else ever
 * changes. No amount, no phone number, no project title, no text the other person wrote beyond a
 * name (D-S2-4603).
 */
export const SMS_TEMPLATES: Readonly<Record<string, string>> = {
  'NTF-72': '{name} sent an estimate to review on Tatva. Open the app to check it: {link}',
  'NTF-82': '{name} asked you to measure a home on site on Tatva. Open the app to check it: {link}',
  'NTF-93': '{name} asked you to confirm a milestone on Tatva. Open the app to check it: {link}',
  'NTF-99': '{name} requested handover on Tatva. Open the app to check it: {link}',
  'NTF-41': '{name} accepted handover on Tatva. The job is closed. Open the app to see it: {link}',
};

/** The app link an SMS carries: the origin of the public web address only, never a path (D-S2-4604). */
export function smsAppLink(publicWebUrl: string): string | null {
  try {
    const u = new URL(publicWebUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export interface SmsCopy {
  text: string;
  /** The DLT template variables, in the names MSG91's flow API takes. */
  vars: { name: string; link: string };
}

/** One notice SMS, or null when the code never goes by SMS. */
export function smsNoticeCopy(input: {
  code: string;
  name: string | null;
  appLink: string;
}): SmsCopy | null {
  const template = SMS_TEMPLATES[input.code];
  if (!template || !Object.hasOwn(SMS_CODES, input.code)) return null;
  const name = smsSafeName(input.name);
  const text = template.replace('{name}', name).replace('{link}', input.appLink);
  return { text, vars: { name, link: input.appLink } };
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
