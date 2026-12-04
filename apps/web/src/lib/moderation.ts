import type {
  AdminModerationQueueItem,
  ReportsFilter,
  AdminReportCase,
  ModerationReasonCode,
  ReportDecisionAction,
} from '@tatva/contracts';
import { ageText } from '@/components/verification/age';
import { hrefWith } from './admin-list';

/**
 * Words and rules for ADM-21 Reports and ADM-26 Report case (tatva-admin-moderation.html; P14
 * 7.7). The queue list carries no names (D-P14-50), so a row names the subject by role; the
 * case, an audited private read, names them (D-P14-67).
 */

type QueueReport = Extract<AdminModerationQueueItem, { kind: 'report' }>;
type QueueHeld = Extract<AdminModerationQueueItem, { kind: 'held_image' }>;
export type { QueueHeld, QueueReport };

export const TARGET_WORD: Record<QueueReport['target_type'], string> = {
  user: 'User',
  message: 'Message',
  portfolio_project: 'Project',
  portfolio_image: 'Photo',
  board: 'Board',
  ai_output: 'Tatva AI output',
  library_design: 'Library design',
  plan_comment: 'Plan comment',
  project: 'Job',
};

/** The thing a hide removes, for "Hide this message?". */
export const TARGET_NOUN: Record<QueueReport['target_type'], string> = {
  user: 'account',
  message: 'message',
  portfolio_project: 'project',
  portfolio_image: 'photo',
  board: 'board',
  ai_output: 'Tatva AI output',
  library_design: 'library design',
  plan_comment: 'plan comment',
  project: 'job',
};

export const REASON_WORD: Record<QueueReport['reason'], string> = {
  spam: 'Spam',
  abuse: 'Abuse',
  fake: 'Fake',
  copyright: 'Copyright',
  inappropriate: 'Inappropriate',
  other: 'Other',
};

export const ROLE_WORD = { homeowner: 'Homeowner', professional: 'Professional' } as const;

/** The Subject cell: a role, "Former member" once erased, "Tatva AI" for a self-reported AI output. */
export function subjectWord(r: QueueReport): string {
  if (r.target_type === 'ai_output' && !r.subject.user_id) return 'Tatva AI';
  if (r.target_type === 'library_design') return 'Licensed source';
  if (!r.subject.user_id) return 'Former member';
  return r.subject.role ? ROLE_WORD[r.subject.role] : 'Member';
}

const hours = (s: number) => {
  const h = Math.floor(s / 3600);
  return h < 1 ? `${Math.floor(s / 60)} minutes` : `${h} hour${h === 1 ? '' : 's'}`;
};

/** "Message, abuse, about a professional, high severity, waiting 3 hours" (mod spec). */
export function rowName(r: QueueReport): string {
  const about =
    r.target_type === 'ai_output' && !r.subject.user_id
      ? 'made by Tatva AI'
      : r.target_type === 'library_design'
        ? 'from the content library'
        : `about ${r.subject.user_id ? `a ${subjectWord(r).toLowerCase()}` : 'a former member'}`;
  return [
    TARGET_WORD[r.target_type],
    REASON_WORD[r.reason].toLowerCase(),
    about,
    ...(r.auto_hidden_at ? ['hidden pending review'] : []),
    `${r.severity} severity`,
    ...(r.open_reports_on_target > 1 ? [`${r.open_reports_on_target} reporters`] : []),
    `waiting ${hours(r.age_s)}`,
    ...(r.past_sla ? ['past 24 hours'] : []),
  ].join(', ');
}

export function heldName(h: QueueHeld): string {
  return `Held image, image check, waiting ${hours(h.age_s)}`;
}

export const waitText = (s: number) => ageText(s);

// ---------------------------------------------------------------------------------------------
// ADM-26 decision

export interface ReasonOption {
  label: string;
  code: ModerationReasonCode;
}

/**
 * The drawn reason lists (mod spec "Reason lists", labels PROPOSED) mapped to the API's
 * `moderation_reason_code` (D-P14-68). Several labels share a code; the member is told the
 * code's plain words (`reasonText` in core), and the staff note says the rest.
 */
export const DISMISS_REASONS: ReasonOption[] = [
  { label: 'No breach found', code: 'no_violation' },
  { label: 'Not enough evidence', code: 'no_violation' },
  { label: 'Duplicate report', code: 'no_violation' },
];

export const ACTION_REASONS: ReasonOption[] = [
  { label: 'Spam', code: 'spam' },
  { label: 'Harassment or threat', code: 'abuse' },
  { label: 'Hate speech', code: 'abuse' },
  { label: 'Sexual or graphic', code: 'inappropriate' },
  { label: 'Impersonation or fake', code: 'fake' },
  { label: 'Copyright upheld', code: 'copyright' },
  { label: 'Personal data exposed', code: 'other' },
  { label: 'Not home related', code: 'inappropriate' },
  { label: 'Possibly illegal', code: 'other' },
  { label: 'Other', code: 'other' },
];

export const RESTORE_REASONS: ReasonOption[] = [
  { label: 'No breach found on review', code: 'no_violation' },
  { label: 'Appeal upheld', code: 'no_violation' },
];

/** The staff words for a stored code, lower case, for outcome and history lines. */
export const CODE_WORD: Record<string, string> = {
  spam: 'spam',
  abuse: 'harassment or threat',
  fake: 'impersonation or fake',
  copyright: 'copyright upheld',
  inappropriate: 'inappropriate',
  unsafe_image: 'unsafe image',
  no_violation: 'no breach found',
  fake_identity: 'fake identity',
  copyright_repeat: 'repeated copyright',
  fraud_suspected: 'suspected fraud',
  verification_revoked: 'verification revoked',
  other: 'other',
};

export const ACTION_LABEL: Record<ReportDecisionAction, string> = {
  dismiss: 'Dismiss',
  hide: 'Hide content',
  warn: 'Warn',
  suspend: 'Suspend account',
};

export const ACTION_MEANING: Record<ReportDecisionAction, string> = {
  dismiss: 'No action. The report is closed.',
  hide: 'The item is hidden from everyone except Tatva.',
  warn: 'The person receives a warning.',
  suspend: 'The person is signed out and cannot use Tatva.',
};

/** Why an action is unavailable on this case (the option's disabled line). */
export function unavailableLine(
  action: ReportDecisionAction,
  c: AdminReportCase,
  role: 'ops' | 'support' | 'super_admin',
): string | null {
  if (c.allowed_actions.includes(action)) return null;
  const subject = c.subject;
  if (action === 'suspend' && role === 'support') return 'Requires Ops role';
  if (action === 'dismiss' && role === 'support') return 'Requires Ops role';
  if (action === 'hide' && c.target.type === 'user') return 'A user report has no content to hide.';
  if (action === 'hide') return 'The item no longer exists.';
  if (!subject) {
    return c.target.type === 'ai_output' || c.target.type === 'library_design'
      ? 'No person is reported.'
      : 'This person has left Tatva.';
  }
  if (subject.status === 'deleted') return 'This person has left Tatva.';
  if (action === 'suspend' && subject.status === 'suspended') return 'Already suspended';
  return 'Not available for this report.';
}

export const REPORTER_TOOK = 'Reporter: "We reviewed your report and took action."';
export const REPORTER_NONE =
  'Reporter: "We reviewed your report and did not find a breach of our rules."';
export const STANDING_LINE =
  'The reporter is never told what action was taken or anything about the other person.';
export const DECISION_FAILED = "We couldn't save the decision. Nothing was changed. Try again.";
export const NOTE_HELP = 'Recorded in the audit log. Not shown to the reporter.';

/** "Who is told" for a decision (mod sheet 36.3; 11 NTF-32 to NTF-35). */
export function whoIsTold(action: ReportDecisionAction, subject: string | null): string[] {
  if (action === 'dismiss') return [REPORTER_NONE, 'The person reported: nothing.'];
  if (!subject) return [REPORTER_TOOK, 'No one else: no person is reported.'];
  if (action === 'hide') {
    return [
      REPORTER_TOOK,
      `${subject}: which item was hidden, the reason in plain words, and how to contact support.`,
    ];
  }
  if (action === 'warn')
    return [REPORTER_TOOK, `${subject}: a warning with the reason, by push and in the app.`];
  return [
    REPORTER_TOOK,
    `${subject}: the suspension, the reason category, and how to contact support.`,
  ];
}

/** The decided outcome line: "Hide content · harassment or threat · Meera Nair". */
export function outcomeLine(d: NonNullable<AdminReportCase['decision']>, at: string): string {
  const action = ACTION_LABEL[d.action as ReportDecisionAction] ?? d.action;
  return [
    action,
    CODE_WORD[d.reason_code] ?? d.reason_code,
    d.decided_by?.name ?? 'Tatva',
    at,
  ].join(' · ');
}

export const CASE_COPY = {
  notFound: 'This report is not available.',
  notFoundLine: 'It may have been removed, or the link is wrong. Nothing was read.',
  itemFailed: "We couldn't load the reported item.",
  itemFailedLine: 'The rest of the case is loaded. Nothing was changed.',
  read: 'You are reading part of a private conversation. This is recorded with your name and reason.',
  excerpt:
    'Showing the reported message and up to 5 messages before and 5 after. The rest of the conversation is not available to staff.',
  imageRead: 'Opening this image is recorded with your name and reason.',
  aiRead:
    'Opening this output is recorded with your name and reason. The room photo it was made from is not shown to staff.',
  noNote: 'No note from the reporter.',
  reporterHidden: "The reporter's name is never shown to the person reported.",
  copyrightRule:
    'This counts toward the copyright rule. A second upheld report suspends publishing for this professional.',
  dismissRestores: 'Dismissing makes the item visible again in the same action.',
  illegal: 'Hide it now and tell a super admin. Do not download or forward the content.',
  supportHelp: 'Add a note and leave this report open for Operations.',
  choose: 'Choose an action, a reason and a note to continue.',
  suspended: 'This account is already suspended.',
  restoreFailed: "We couldn't restore the content. Nothing was changed. Try again.",
  historyCaption: 'Warnings are recorded facts. They are not a score.',
};

/** ADM-21 URL state (never anything personal). */
export interface ReportsQuery {
  filter?: ReportsFilter;
  status?: 'actioned' | 'dismissed';
  target_type?: QueueReport['target_type'];
  reason?: QueueReport['reason'];
  cursor?: string;
}

/** The API path for a query (the URL state, never anything personal). */
export function listPath(q: ReportsQuery) {
  return hrefWith('/reports', {
    filter: q.filter && q.filter !== 'all' ? q.filter : undefined,
    status: q.status,
    target_type: q.target_type,
    reason: q.reason,
    cursor: q.cursor,
    limit: 25,
  });
}
