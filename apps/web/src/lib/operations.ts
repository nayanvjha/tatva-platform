import type {
  AdminDashboard,
  AdminPersonRecord,
  AdminUserListItem,
  ProfessionalVerificationStatus,
  SuspensionReasonCode,
  UserStatus,
} from '@tatva/contracts';
import { ageText } from '@/components/verification/age';
import { longDate, timeOfDay } from './admin-list';

/**
 * Words and rules for ADM-02 Today, ADM-04 People and ADM-25 Person record
 * (tatva-admin-operations.html; P14 7.6). Copy is the sheet's, with QA F-22 (one phone mask),
 * F-25 ("31 h ago") and F-29 (weekday on dates) applied (D-P14-35).
 */

// ---------------------------------------------------------------------------------------------
// ADM-02 Today

export type TodayQueue = 'verifications' | 'reports' | 'held_images';

export interface TodaySection {
  queue: TodayQueue;
  count: number;
  /** Seconds; null when the queue is empty. */
  oldestAge: number | null;
  /** Past 24 hours (verifications and reports only). */
  late: number;
  failed: boolean;
}

const QUEUE_NOUN: Record<TodayQueue, string> = {
  verifications: 'verification',
  reports: 'report',
  held_images: 'held image',
};

/**
 * The sections a role works, in the sheet's order. Support has no verifications (D-P7-39). The
 * data-requests line is not shown (D-P14-28), so its count is left out of the total.
 */
export function todaySections(
  d: AdminDashboard,
  role: 'ops' | 'support' | 'super_admin',
): TodaySection[] {
  const failed = new Set<string>(d.failed_sections);
  const out: TodaySection[] = [];
  if (role !== 'support') {
    const v = d.verifications;
    out.push({
      queue: 'verifications',
      count: v ? v.pending + v.re_review : 0,
      oldestAge: v?.oldest_age_s ?? null,
      late: v?.over_sla ?? 0,
      failed: failed.has('verifications') || !v,
    });
  }
  const r = d.reports;
  out.push({
    queue: 'reports',
    count: r ? r.open + r.in_review : 0,
    oldestAge: r?.oldest_age_s ?? null,
    late: r?.over_24h ?? 0,
    failed: failed.has('reports') || !r,
  });
  const h = d.held_images;
  out.push({
    queue: 'held_images',
    count: h?.count ?? 0,
    oldestAge: h?.oldest_age_s ?? null,
    late: 0,
    failed: failed.has('held_images') || !h,
  });
  return out;
}

/** "31 h", "42 min", "3 d 4 h" (ADM-02 "Sentence variants"). */
export const todayAge = (seconds: number) => ageText(seconds);

const items = (n: number) => `${n} ${n === 1 ? 'item is' : 'items are'}`;

/** The one sentence under the title (ADM-02; "at least" when a section failed, PROPOSED). */
export function todaySentence(sections: TodaySection[]): string {
  const loaded = sections.filter((s) => !s.failed);
  const partial = loaded.length < sections.length;
  const total = loaded.reduce((n, s) => n + s.count, 0);
  const oldest = loaded
    .filter((s) => s.count > 0 && s.oldestAge !== null)
    .sort((a, b) => b.oldestAge! - a.oldestAge!)[0];
  if (total === 0 && !partial) return 'All clear. Nothing is waiting on us.';
  if (!oldest) return `At least ${items(total)} waiting on us.`;
  const what = `a ${QUEUE_NOUN[oldest.queue]} from ${todayAge(oldest.oldestAge!)} ago`;
  if (partial)
    return `At least ${items(total)} waiting on us. The oldest we could load is ${what}.`;
  if (total === 1) return `1 item is waiting on us. It is ${what}.`;
  return `${items(total)} waiting on us. The oldest is ${what}.`;
}

/** The section's count line: "5 pending · oldest 31 h", "Nothing waiting". */
export function countLine(s: TodaySection): string {
  if (s.count === 0) return 'Nothing waiting';
  const word = s.queue === 'verifications' ? 'pending' : s.queue === 'reports' ? 'open' : 'held';
  return `${s.count} ${word}${s.oldestAge === null ? '' : ` · oldest ${todayAge(s.oldestAge)}`}`;
}

export const SECTION_TITLE: Record<TodayQueue, string> = {
  verifications: 'Verifications',
  reports: 'Reports',
  held_images: 'Held images',
};

export const SECTION_HREF: Record<TodayQueue, string> = {
  verifications: '/verifications',
  reports: '/reports',
  held_images: '/reports?filter=held_images',
};

/** "See all 5 in Verifications", "See the held image in Reports". */
export function seeAll(s: TodaySection): string {
  if (s.queue === 'held_images') {
    return s.count === 1 ? 'See the held image in Reports' : `See all ${s.count} in Reports`;
  }
  return `See all ${s.count} in ${SECTION_TITLE[s.queue]}`;
}

export const TODAY_COPY = {
  loadFailed: "We couldn't load today's queues.",
  loadFailedLine: 'Nothing was loaded. The rail still works.',
  refreshFailed: "We couldn't load today's queues. The numbers below may be out of date.",
  sectionFailed: (title: string) => `We couldn't load ${title.toLowerCase()}.`,
  cleared: 'Nothing waiting',
  clearedLine: 'New verifications and reports appear here.',
  maintenanceOn: 'Turn on maintenance mode?',
  maintenanceOnBody:
    'Everyone using the Tatva app will see the maintenance screen until you turn this off. Staff can keep working in this console.',
  maintenanceOff: 'Turn off maintenance mode?',
  maintenanceOffBody: 'The app becomes available to everyone straight away.',
  maintenanceFailed: "We couldn't change maintenance mode. Nothing was changed. Try again.",
  maintenanceHelp:
    'When on, people using the app see the maintenance screen. This console keeps working.',
};

/** "Updated 5:02 pm" and, after a failed refresh, "Last updated 4:47 pm". */
export const updatedAt = (iso: string, stale = false) =>
  `${stale ? 'Last updated' : 'Updated'} ${timeOfDay(iso)}`;

/**
 * Rail badges from ADM-02's counts (P14.1-3): Verifications for the roles that work them, and
 * Reports as open reports plus held images, both worked in ADM-21 (ops sheet open item 429).
 */
export function dashboardCounts(
  d: AdminDashboard,
): Record<string, { count: number; late: number }> {
  const out: Record<string, { count: number; late: number }> = {};
  const v = d.verifications;
  if (v && v.pending + v.re_review > 0) {
    out['/verifications'] = { count: v.pending + v.re_review, late: v.over_sla };
  }
  const reports =
    (d.reports ? d.reports.open + d.reports.in_review : 0) + (d.held_images?.count ?? 0);
  if (reports > 0) out['/reports'] = { count: reports, late: d.reports?.over_24h ?? 0 };
  return out;
}

// ---------------------------------------------------------------------------------------------
// People and the record

export const ROLE_WORD: Record<'homeowner' | 'professional', string> = {
  homeowner: 'Homeowner',
  professional: 'Professional',
};

export const rolesText = (roles: readonly ('homeowner' | 'professional')[]) =>
  roles.map((r) => ROLE_WORD[r]).join(', ');

export const STATUS_WORD: Record<UserStatus, string> = {
  pending_consent: 'Signing up',
  active: 'Active',
  suspended: 'Suspended',
  deletion_pending: 'Deletion scheduled',
  deleted: 'Deleted',
};

export const VERIFICATION_WORD: Record<ProfessionalVerificationStatus, string> = {
  not_started: 'Not started',
  pending: 'Pending',
  needs_more: 'Needs more',
  verified: 'Verified',
  rejected: 'Rejected',
  suspended: 'Suspended',
};

/** Staff words for a suspension reason (the Suspend dialog's Reason select). */
export const SUSPENSION_WORD: Record<SuspensionReasonCode, string> = {
  fake_identity: 'Fake identity',
  abuse: 'Abuse',
  spam: 'Spam',
  copyright_repeat: 'Repeated copyright',
  fraud_suspected: 'Suspected fraud',
  verification_revoked: 'Verification revoked',
  other: 'Other',
};

/** Staff words for any moderation reason, lower case for history lines ("harassment or threat"). */
export const REASON_WORD: Record<string, string> = {
  spam: 'spam',
  abuse: 'abuse',
  fake: 'not genuine',
  copyright: 'copyright',
  inappropriate: 'inappropriate',
  unsafe_image: 'unsafe image',
  no_violation: 'no breach found',
  fake_identity: 'fake identity',
  copyright_repeat: 'repeated copyright',
  fraud_suspected: 'suspected fraud',
  verification_revoked: 'verification revoked',
  other: 'other',
};

const TARGET_WORD: Record<string, string> = {
  user: 'user',
  message: 'message',
  portfolio_project: 'project',
  portfolio_image: 'photo',
  board: 'board',
  ai_output: 'Tatva AI design',
};

const ACTION_WORD: Record<string, string> = {
  hold: 'Hold',
  hide: 'Hide',
  restore: 'Restore',
  dismiss: 'Dismiss',
  warn: 'Warn',
  suspend: 'Suspend',
  reinstate: 'Reinstate',
  publishing_suspend: 'Pause publishing',
  publishing_reinstate: 'Restore publishing',
};

/** One history line: "Hide · copyright · project · Mon 5 Oct 2026 · Tatva (automatic)". */
export function historyLine(m: AdminPersonRecord['moderation_history'][number]): string {
  return [
    ACTION_WORD[m.action] ?? m.action,
    REASON_WORD[m.reason_code] ?? m.reason_code,
    TARGET_WORD[m.target_type] ?? m.target_type,
    longDate(m.created_at),
    m.staff_name ?? 'Tatva (automatic)',
  ].join(' · ');
}

/** "ending 3210" from "+91 XXXXX X3210" (QA F-22: one mask everywhere). */
export const phoneEnding = (masked: string | null | undefined) =>
  masked ? `ending ${masked.slice(-4)}` : '';

/** "7f3a…c21": enough to read aloud, the full id goes to the copy button. */
export const shortId = (id: string) => `${id.slice(0, 4)}…${id.slice(-3)}`;

/** "Former member" for an erased account, as the sheet names it. */
export const personName = (name: string | null) => name ?? 'Former member';

/** The account line once suspended: "Suspended on Sat 3 Oct 2026 by Meera Nair: abuse." */
export function suspendedLine(r: AdminPersonRecord): string | null {
  const a = r.account;
  if (!a.suspended_at) return null;
  const by = r.moderation_history.find((m) => m.action === 'suspend' && m.target_type === 'user');
  const who = by?.staff_name ? ` by ${by.staff_name}` : '';
  const why = a.suspension_reason_code ? `: ${REASON_WORD[a.suspension_reason_code]}` : '';
  return `Suspended on ${longDate(a.suspended_at)}${who}${why}.`;
}

/** "Mon 5 Oct 2026, 2:14 pm". */
export const dateTime = (iso: string) => `${longDate(iso)}, ${timeOfDay(iso)}`;

// ---------------------------------------------------------------------------------------------
// ADM-04 search input

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The API's AdminPhoneInput rule. */
const PHONE = /^(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}$/;

export const PEOPLE_COPY = {
  before: 'Search by phone number, name or account ID.',
  invalidPhone: 'Enter a 10-digit mobile number.',
  nameIsNumber: 'That looks like a phone number. Use the phone field.',
  nameShort: 'Enter at least 2 characters.',
  phoneHelp: 'Phone searches are recorded with your reason.',
  tooMany: (minutes: string) => `Too many searches in a short time. Try again in ${minutes}.`,
  noMatchName: (q: string) => `No one matches '${q}'.`,
  noMatchNameLine: 'Check the spelling or try the phone number.',
  noMatchPhone: 'No one matches that phone number.',
  failed: "We couldn't search right now.",
  failedLine: 'Try again. Your search text is kept.',
  phoneMatch: (n: number) =>
    n === 1 ? '1 person matches that phone number.' : `${n} people match that phone number.`,
  people: (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`,
};

export type NameQuery =
  | { kind: 'user_id'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'error'; message: string };

/** The name field takes a name or an account id; ten or more digits belong in the phone field. */
export function nameQuery(raw: string): NameQuery {
  const value = raw.trim();
  if (UUID.test(value)) return { kind: 'user_id', value: value.toLowerCase() };
  if ((value.match(/\d/g) ?? []).length >= 10) {
    return { kind: 'error', message: PEOPLE_COPY.nameIsNumber };
  }
  if (value.length < 2) return { kind: 'error', message: PEOPLE_COPY.nameShort };
  return { kind: 'name', value };
}

/** Checked before any request, so an invalid number never asks for a reason. */
export const validPhone = (raw: string) => PHONE.test(raw.trim());

/** A person's row as the People table draws it. */
export interface PersonRow {
  id: string;
  name: string;
  phone: string;
  roles: string;
  status: UserStatus;
  verification: string;
  joined: string;
}

export function personRow(p: AdminUserListItem): PersonRow {
  return {
    id: p.id,
    name: personName(p.name),
    phone: phoneEnding(p.phone_masked),
    roles: rolesText(p.roles),
    status: p.status,
    verification:
      p.verification_status && p.roles.includes('professional')
        ? VERIFICATION_WORD[p.verification_status]
        : '',
    joined: longDate(p.created_at),
  };
}

// ---------------------------------------------------------------------------------------------
// ADM-25 record lines

/** The account status line, keeping both recorded facts as far as the record returns them. */
export function accountStatusLine(r: AdminPersonRecord): string {
  const a = r.account;
  if (a.status === 'suspended') return suspendedLine(r) ?? 'Suspended';
  const userRows = r.moderation_history.filter((m) => m.target_type === 'user');
  const latest = userRows[0];
  if (a.status === 'active' && latest?.action === 'reinstate') {
    const s = userRows.find((m) => m.action === 'suspend');
    const sus = s
      ? ` Suspended on ${longDate(s.created_at)}${s.staff_name ? ` by ${s.staff_name}` : ''}: ${REASON_WORD[s.reason_code] ?? s.reason_code}.`
      : '';
    const by = latest.staff_name ? ` by ${latest.staff_name}` : '';
    return `Active.${sus} Reinstated on ${longDate(latest.created_at)}${by}.`;
  }
  return STATUS_WORD[a.status];
}

/** "Professional (active role: Professional)", "Homeowner". */
export function rolesLine(r: AdminPersonRecord): string {
  const roles = rolesText(r.account.roles);
  if (r.account.roles.length < 2 || !r.account.active_role) return roles || 'None';
  return `${roles} (active role: ${ROLE_WORD[r.account.active_role]})`;
}

export const NOTICE_WORD: Record<string, string> = {
  privacy: 'Privacy notice',
  terms: 'Terms of use',
};

export const REPORT_STATUS_WORD: Record<string, string> = {
  open: 'Open',
  in_review: 'In review',
  actioned: 'Upheld',
  dismissed: 'Dismissed',
};

export const REPORT_REASON_WORD: Record<string, string> = {
  spam: 'Spam',
  abuse: 'Abuse',
  fake: 'Not genuine',
  copyright: 'Copyright',
  inappropriate: 'Inappropriate',
  other: 'Other',
};

export const PROJECT_STATUS_WORD: Record<string, string> = {
  draft: 'Draft',
  published: 'Published',
  hidden: 'Hidden',
  held_for_review: 'Held for review',
};

/** "4 published, 1 hidden, 1 held for review". */
export function projectCounts(projects: AdminPersonRecord['projects']): string {
  const n = (s: string) => projects.filter((p) => p.status === s).length;
  const parts = [
    [n('published'), 'published'],
    [n('hidden'), 'hidden'],
    [n('held_for_review'), 'held for review'],
    [n('draft'), 'draft'],
  ].filter(([c]) => (c as number) > 0);
  return parts.length ? parts.map(([c, w]) => `${c} ${w}`).join(', ') : 'None';
}

/** The first word of a name for the dialogs ("Rohit can read but not send"). */
export const firstName = (name: string | null) => (name ? name.trim().split(/\s+/)[0]! : 'They');

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The suspend dialog's "What happens", with this person's counts (ops sheet SUSWH). */
export function suspendEffects(r: AdminPersonRecord): string[] {
  const b = r.blast_radius;
  const who = firstName(r.account.name);
  const out = ['They are signed out of every device straight away.'];
  if (r.professional) {
    out.push(
      b.public_profile
        ? `Their profile and ${plural(b.published_projects, 'published project', 'published projects')} leave every public surface.`
        : 'Their profile is not public now, so nothing more leaves public view.',
    );
  }
  out.push(
    `${plural(b.open_conversations, 'open conversation stays', 'open conversations stay')} readable for the other person. ${who} can read but not send.`,
    'They cannot start or receive new enquiries.',
    'They are told by push and in the app, with the reason category and how to contact support.',
  );
  return out;
}

export const RECORD_COPY = {
  recorded: (reason: string) => `Opening this record was recorded with your reason: ${reason}.`,
  phoneShown: (reason: string) => `Shown for: ${reason}. Recorded.`,
  loadFailed: "We couldn't load this person.",
  loadFailedLine: 'Nothing was changed. Try again.',
  gone: 'This account no longer exists.',
  goneLine: 'It was erased after the deletion period.',
  failed: "We couldn't complete that. Nothing was changed. Try again.",
  noSessions: 'No active sessions.',
  opsOnly: 'Requires Ops role',
  ownSuspension: 'You suspended this account. Appeals should be decided by someone else.',
  ownAccount: "You can't act on your own member account.",
  revoked: 'Verification is revoked and reinstated from the command line at launch.',
  modCaption: 'Warnings are recorded facts. They are not a score.',
  activityCaption: 'Counts only. Message content is never shown on this record.',
  suspendHelp:
    'At least 10 characters. Recorded in the audit log. The reason category is shown to the person; this note is not.',
  reinstateMissing:
    'Add a reason. It is saved in the audit log and the reason category is shown to the person.',
  deleted: (on: string) => `Account deleted on ${on}. Only records the law requires are kept.`,
  deletion: (requested: string, erases: string) =>
    `Deletion requested on ${requested}. Personal data will be erased on ${erases} unless they sign in and restore.`,
  changed: (state: string) => `This account is already ${state}. Reload to see the current state.`,
};
