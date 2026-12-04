/**
 * Push rules shared by the API, the worker and the app (P11-PLAN §3, §6, §9; 11 §1 and §4; the main
 * sheet's rule at tatva-notifications line 348: "A push says who, never what"). Android and iPhone get
 * the same title and body; only the transport fields differ (the worker's payload builder).
 *
 * Plain values only. Copy here is checked by `pushCopyProblems` in tests: no em dash, title at most
 * 50 characters, body at most 120, no "@", no "http".
 */
import { DECLINE_REASON_LABEL, ntf16Push, type DeclineReasonCode } from './messaging-notifications';

export interface PushCopy {
  title: string;
  body: string;
}

export type PushGroup = 'messages' | 'security' | 'account' | 'verification' | 'safety';
export type AndroidChannel = 'messages' | 'account' | 'general';

export const PUSH_TITLE_MAX = 50;
export const PUSH_BODY_MAX = 120;

/**
 * Every code that pushes, with its preference group and Android channel (D-P11-04, D-P11-06,
 * D-P11-23). Codes not listed never push: their in-app row is the record.
 */
export const PUSH_CODES: Readonly<Record<string, { group: PushGroup; channel: AndroidChannel }>> = {
  'NTF-10': { group: 'verification', channel: 'account' },
  'NTF-11': { group: 'verification', channel: 'account' },
  'NTF-12': { group: 'verification', channel: 'account' },
  'NTF-13': { group: 'verification', channel: 'account' },
  'NTF-15': { group: 'safety', channel: 'account' },
  'NTF-16': { group: 'messages', channel: 'messages' },
  'NTF-17': { group: 'messages', channel: 'messages' },
  'NTF-18': { group: 'messages', channel: 'messages' },
  'NTF-33': { group: 'safety', channel: 'account' },
  'NTF-34': { group: 'safety', channel: 'account' },
  'NTF-35': { group: 'safety', channel: 'account' },
  'NTF-36': { group: 'safety', channel: 'account' },
  'NTF-49': { group: 'verification', channel: 'account' },
  'NTF-50': { group: 'verification', channel: 'account' },
  'NTF-51': { group: 'verification', channel: 'account' },
  'NTF-54': { group: 'safety', channel: 'account' },
  'NTF-55': { group: 'safety', channel: 'account' },
  'NTF-70': { group: 'account', channel: 'account' },
  // Project record PR-1 (D-PR1-29): the messages group, so the Messages preference and quiet hours apply.
  'NTF-71': { group: 'messages', channel: 'messages' },
  'NTF-72': { group: 'messages', channel: 'messages' },
  'NTF-73': { group: 'messages', channel: 'messages' },
  'NTF-74': { group: 'messages', channel: 'messages' },
  'NTF-75': { group: 'messages', channel: 'messages' },
  'NTF-76': { group: 'messages', channel: 'messages' },
  // Scenario 2 W3.02: a sample to approve, and the decision on it (messages group).
  'NTF-91': { group: 'messages', channel: 'messages' },
  'NTF-92': { group: 'messages', channel: 'messages' },
  // Scenario 2 W4.04: a milestone submitted, confirmed, or its date moved (messages group).
  'NTF-93': { group: 'messages', channel: 'messages' },
  'NTF-94': { group: 'messages', channel: 'messages' },
  'NTF-95': { group: 'messages', channel: 'messages' },
  // Scenario 2 W4.01: the snag list (raised, fixed, reopened).
  'NTF-96': { group: 'messages', channel: 'messages' },
  'NTF-97': { group: 'messages', channel: 'messages' },
  'NTF-98': { group: 'messages', channel: 'messages' },
  // Scenario 2 W4.02: handover requested (to the homeowner) and the handover pack ready (to whoever asked).
  'NTF-99': { group: 'messages', channel: 'messages' },
  'NTF-40': { group: 'messages', channel: 'messages' },
  // Scenario 2 W4.03: the homeowner accepted handover and the job closed (to the professional).
  'NTF-41': { group: 'messages', channel: 'messages' },
};

/** Groups the member may turn off (C-5): only messages. Everything else keeps the account safe. */
export const OFFABLE_GROUPS: ReadonlySet<PushGroup> = new Set(['messages']);

export const isPushCode = (code: string) => Object.hasOwn(PUSH_CODES, code);

/** Shortens text to `max` characters with a closing ellipsis, never cutting inside a word if avoidable. */
export function fit(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The fixed sentences (main sheet push table, SRS 10202 to 10216, D-P11-05). */
const FIXED: Readonly<Record<string, PushCopy>> = {
  'NTF-10': {
    title: 'You are verified',
    body: 'Your profile is now visible to homeowners in Gurugram.',
  },
  'NTF-11': {
    title: 'Action needed on your verification',
    body: 'Some documents need updating. See what to do.',
  },
  'NTF-12': {
    title: 'Verification not approved',
    body: 'See the reason and what you can do next.',
  },
  'NTF-13': {
    title: 'Your profile is hidden from search',
    body: 'Your verification was paused. See why.',
  },
  'NTF-33': { title: 'Some of your content was hidden', body: 'See why in Tatva.' },
  'NTF-34': { title: 'A warning on your account', body: 'See why in Tatva.' },
  'NTF-35': { title: 'Your Tatva account is suspended', body: 'See the reason and how to appeal.' },
  'NTF-36': { title: 'Your account is active again', body: 'You can use Tatva as before.' },
  'NTF-49': { title: 'Profile change approved', body: 'Your updated profile is now public.' },
  'NTF-50': { title: 'Profile change not approved', body: 'See the reason in Tatva.' },
  'NTF-51': {
    title: 'Your verification is restored',
    body: 'Your profile is visible to homeowners again.',
  },
  // P14 publishing suspension and restore (SRS NTF-54, NTF-55 at 10210 and 10211).
  'NTF-54': { title: 'Publishing paused on your profile', body: 'See why in Tatva.' },
  'NTF-55': { title: 'Publishing restored', body: 'You can publish projects again.' },
  // PROPOSED (D-P11-20): no frame draws the update notice.
  'NTF-70': {
    title: 'Update Tatva',
    body: 'A new version is ready with fixes you need. Update from the store.',
  },
  // Project record PR-1 (D-PR1-29): fixed lines with no name, no title and never an amount.
  'NTF-71': { title: 'A project estimate for you', body: 'Open Tatva to review it.' },
  'NTF-72': { title: 'An estimate was updated', body: 'Open Tatva to review it.' },
  'NTF-73': { title: 'Your estimate was accepted', body: 'Open Tatva to see the project.' },
  'NTF-74': { title: 'Changes asked on your estimate', body: 'Open Tatva to see the project.' },
  'NTF-75': { title: 'A project was cancelled', body: 'Open Tatva to see the project.' },
  'NTF-76': { title: 'An estimate is waiting for you', body: 'Open Tatva to review it.' },
  // W3.02: fixed lines with no name, no product and no photo.
  'NTF-91': {
    title: 'Sample ready for your approval',
    body: 'Screen colour is not approval. Open Tatva to see the photo.',
  },
  'NTF-92': { title: 'A sample was decided', body: 'Open Tatva to see the line.' },
  // W4.04: fixed lines; never an amount, a title or a date.
  'NTF-93': { title: 'A milestone is waiting for you', body: 'Open Tatva to confirm it.' },
  'NTF-94': { title: 'A milestone was confirmed', body: 'Open Tatva to see the timeline.' },
  'NTF-95': { title: 'A milestone date moved', body: 'Open Tatva to see the reason.' },
  'NTF-96': { title: 'A snag was added to your job', body: 'Open Tatva to see it.' },
  'NTF-97': { title: 'A snag was marked fixed', body: 'Open Tatva to check it.' },
  'NTF-98': { title: 'A snag was reopened', body: 'Open Tatva to see why.' },
  // W4.02: fixed lines; never a title, an amount or a note.
  'NTF-99': { title: 'Handover is ready for your review', body: 'Open Tatva to check each line.' },
  'NTF-40': { title: 'Your handover pack is ready', body: 'Open Tatva to download it.' },
  // W4.03: fixed lines; never a title, a name or an amount.
  'NTF-41': { title: 'Handover was accepted', body: 'Open Tatva to see the closed job.' },
};

/** The values a push may name (D-P11-03): display labels and fixed-list labels only. */
export type PushInput =
  | { code: 'NTF-16'; homeownerFirstName: string; category: string | null; locality: string | null }
  | { code: 'NTF-17'; senderLabel: string; unread: number }
  | { code: 'NTF-18'; professionalLabel: string; reason: DeclineReasonCode }
  | { code: 'NTF-15'; projectTitle: string }
  | { code: string };

/** The push for one notice, or null when its code never pushes. */
export function pushCopy(input: PushInput): PushCopy | null {
  if (!isPushCode(input.code)) return null;
  switch (input.code) {
    case 'NTF-16': {
      const i = input as Extract<PushInput, { code: 'NTF-16' }>;
      const c = ntf16Push(i.homeownerFirstName, i.category, i.locality);
      return { title: fit(c.title, PUSH_TITLE_MAX), body: fit(c.body, PUSH_BODY_MAX) };
    }
    case 'NTF-17': {
      const i = input as Extract<PushInput, { code: 'NTF-17' }>;
      return {
        title: fit(i.senderLabel || 'Former member', PUSH_TITLE_MAX),
        body: i.unread > 1 ? `Sent you ${i.unread} new messages.` : 'Sent you a message.',
      };
    }
    case 'NTF-18': {
      const i = input as Extract<PushInput, { code: 'NTF-18' }>;
      const tail = ' cannot take this on';
      return {
        title: `${fit(i.professionalLabel, PUSH_TITLE_MAX - tail.length)}${tail}`,
        body: fit(
          `Reason: ${DECLINE_REASON_LABEL[i.reason]}. Find other professionals in Discover.`,
          PUSH_BODY_MAX,
        ),
      };
    }
    case 'NTF-15': {
      const i = input as Extract<PushInput, { code: 'NTF-15' }>;
      const tail = '" is not public right now. See why.';
      return {
        title: 'A portfolio project was hidden',
        body: `"${fit(i.projectTitle, PUSH_BODY_MAX - tail.length - 1)}${tail}`,
      };
    }
    default:
      return FIXED[input.code] ?? null;
  }
}

/** Why a copy breaks the push rules, for tests over the whole catalogue. */
export function pushCopyProblems(copy: PushCopy): string[] {
  const out: string[] = [];
  const all = `${copy.title} ${copy.body}`;
  if (copy.title.length > PUSH_TITLE_MAX) out.push('title too long');
  if (copy.body.length > PUSH_BODY_MAX) out.push('body too long');
  if (/[–—]/.test(all)) out.push('dash');
  if (all.includes('@')) out.push('email sign');
  if (/https?:/i.test(all)) out.push('link');
  if (/\d{6,}/.test(all.replace(/\s/g, ''))) out.push('long number');
  return out;
}

export type SuppressReason =
  | 'not_pushable'
  | 'recipient_inactive'
  | 'blocked'
  | 'preference_off'
  | 'consent_withdrawn'
  | 'no_device'
  | 'recently_read';

export interface PushContext {
  code: string;
  recipientState: 'pending_consent' | 'active' | 'suspended' | 'deletion_pending' | 'deleted';
  /** A block either way between the actor and the recipient (NQA-06). */
  blocked: boolean;
  /** The member turned the group off (only off-able groups count). */
  groupEnabled: boolean;
  /** The optional `notifications` purpose is still consented to (D-P11-07). */
  consented: boolean;
  /** The device holds a token and permission (granted or provisional). */
  deviceReady: boolean;
  /** The recipient read the conversation in the last 20 s (D-P11-09; NTF-16 and 17). */
  recentlyRead?: boolean;
}

/**
 * Whether one device gets the push, checked at write and again at send (11 §3.1 lines 132 and 140).
 * Locked groups ignore the preference and consent; a suspended member still hears about their
 * account; a deleted one hears nothing.
 */
export function pushDecision(ctx: PushContext): 'send' | SuppressReason {
  const entry = PUSH_CODES[ctx.code];
  if (!entry) return 'not_pushable';
  if (ctx.recipientState === 'deleted') return 'recipient_inactive';
  if (ctx.blocked) return 'blocked';
  const offable = OFFABLE_GROUPS.has(entry.group);
  if (offable && ctx.recipientState !== 'active') return 'recipient_inactive';
  if (offable && !ctx.groupEnabled) return 'preference_off';
  if (offable && !ctx.consented) return 'consent_withdrawn';
  if (!ctx.deviceReady) return 'no_device';
  if ((ctx.code === 'NTF-16' || ctx.code === 'NTF-17') && ctx.recentlyRead) return 'recently_read';
  return 'send';
}

/** Badge text with a cap (D-P11-10): tab "9+", bell "99+"; null at zero (nothing drawn). */
export function badgeText(count: number, cap: 9 | 99): string | null {
  if (count <= 0) return null;
  return count > cap ? `${cap}+` : String(count);
}

/** Compares two dotted versions numerically (0.10.0 is above 0.9.0); missing parts count as 0. */
export function compareAppVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * The app routes a pushed notice may open (D-P11-14, P11.3 deep links), as Expo Router file
 * patterns under `apps/mobile/src/app`. The mobile test checks each one is a real screen; anything
 * else opens the notification centre (A-13).
 */
export const PUSH_LINK_ROUTES = [
  '/messages/[id]',
  '/pro/portfolio/[projectId]',
  '/pro/verification',
  '/app/update',
  '/notifications',
  // P14 account standing (11 NTF-34 `/account`, NTF-35 `/suspended`, NTF-36 `/home`; NTF-54 and
  // NTF-55 open P-13 `/pro/portfolio`).
  '/pro/portfolio',
  '/account',
  '/suspended',
  '/home',
  // PR-1 (PR1.3, D-PR1-38): NTF-71 to NTF-76 open the project record (PR-01).
  '/record/[id]',
  // BF-141 (DS-055): NTF-82 opens the professional's site visit on the phone.
  '/plans/visit/[visitId]',
  // BF-151 (D-BF-1518): a home plan in the read-only viewer (`tatva://plans/<id>`).
  '/plans/[id]',
] as const;

const routeRegex = (route: string) =>
  new RegExp(`^${route.replace(/\[[A-Za-z]+\]/g, '[A-Za-z0-9-]+')}$`);

/** The route pattern a stored deep link opens, or null when no route takes it. */
export function routeForLink(link: string | null): (typeof PUSH_LINK_ROUTES)[number] | null {
  if (!link) return null;
  return PUSH_LINK_ROUTES.find((r) => routeRegex(r).test(link)) ?? null;
}
