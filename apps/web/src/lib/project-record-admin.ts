import {
  computeTotals,
  QUOTATION_UNIT_LABEL,
  type AdminProjectEvent,
  type AdminProjectRecord,
  type Estimate,
  type EstimateLine,
  type EstimateStatus,
  type ClosureItemKind,
  type HandoverResult,
  type IssueKind,
  type IssueSeverity,
  type IssueStatus,
  type IssueStatusChange,
  type ProjectCancelCode,
  type ProjectExportStatus,
  type ProjectSide,
  type ProjectStatus,
} from '@tatva/contracts';
import { dateTime } from './operations';

/**
 * ADM-PR-01, the staff read-only project view (PR1.4, D-PR1-24, D-PR1-52 to D-PR1-58). Layout PROPOSED: not
 * drawn in PR1.0, built from the admin shell and the ADM-25 record with the PR-02 estimate content. Copy
 * rules (33-PROJECT-RECORD/02 section 3): amounts are "Estimate total" or "Agreed amount"; Tatva never
 * holds, collects or releases money and the page never says or implies it does; changes are stated as
 * facts; sentence case; no em dashes. The banned words are checked by the console test.
 */

export const PROJECT_ADMIN_COPY = {
  eyebrow: 'Records',
  crumb: 'Project',
  readOnly: 'Read only. Staff cannot change a project.',
  recorded: (reason: string) => `Opening this project was recorded with your reason: ${reason}.`,
  noMoney:
    'Amounts are what the homeowner and the professional agreed, written down. Tatva does not collect, hold or release money.',
  gone: 'Project not found',
  goneLine: 'This project does not exist, or it was removed with the conversation it belonged to.',
  loadFailed: 'This project could not be loaded',
  loadFailedLine: 'Nothing was changed. Try again.',
  versions: 'Estimate versions',
  noVersions: 'The professional has not sent an estimate yet.',
  draftWaiting: 'The professional has a draft that has not been sent. Drafts are not shown.',
  lines: 'Lines',
  totals: 'Totals',
  terms: 'Payment terms',
  noTerms: 'No payment terms were written.',
  changeReason: 'Reason for the change',
  history: 'History',
  historyCaption: 'What happened on this project, oldest first. Reasons are shown on the estimate.',
  noHistory: 'Nothing recorded yet.',
  frozen: 'One of the two has blocked the other. The project can be read but not changed.',
  conversationProjects: 'Projects in this conversation',
  conversationProjectsNone: 'No projects in this conversation.',
  conversationProjectsFailed: 'Projects could not be loaded.',
} as const;

export const PROJECT_STATUS_LABEL: Readonly<Record<ProjectStatus, string>> = {
  proposed: 'Proposed',
  active: 'Active',
  handover: 'Handover',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

export const ESTIMATE_STATUS_LABEL: Readonly<Record<EstimateStatus, string>> = {
  draft: 'Draft, not sent',
  sent: 'Sent, waiting for the homeowner',
  accepted: 'Accepted',
  declined: 'Changes asked',
  superseded: 'Replaced by a newer version',
  withdrawn: 'Replaced by a newer version',
};

const CANCEL_LABEL: Readonly<Record<ProjectCancelCode, string>> = {
  by_homeowner: 'Cancelled by the homeowner',
  by_professional: 'Cancelled by the professional',
  account_closed: 'Cancelled when an account was closed',
};
export const cancelLabel = (code: ProjectCancelCode | null) =>
  code ? CANCEL_LABEL[code] : 'Cancelled';

/** "₹1,26,378": whole rupees in the Indian grouping, paise only when not zero (as the app). */
export function inr(paise: number): string {
  const r = paise / 100;
  const whole = Number.isInteger(r);
  return `₹${r.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "12 running ft": the quantity with up to two decimals and the quotation unit label. */
export function quantityText(line: Pick<EstimateLine, 'quantity' | 'unit'>): string {
  return `${String(Number(line.quantity.toFixed(2)))} ${QUOTATION_UNIT_LABEL[line.unit]}`;
}

/** The spec as one caption line, or null. */
export function specText(spec: EstimateLine['spec']): string | null {
  if (!spec) return null;
  const sizes = [spec.width_mm, spec.depth_mm, spec.height_mm].filter(
    (n): n is number => typeof n === 'number',
  );
  const parts = [
    sizes.length > 0 ? `${sizes.join(' x ')} mm` : null,
    spec.material_label ?? null,
    spec.finish ?? null,
    spec.note ?? null,
  ].filter((p): p is string => Boolean(p && p.trim()));
  return parts.length > 0 ? parts.join('. ') : null;
}

/** "GST 18%, added to the prices" or null when no GST was set; Tatva makes no tax claim (D-PR1-08). */
export function gstText(e: Pick<Estimate, 'gst_mode' | 'gst_rate_percent'>): string | null {
  if (e.gst_mode === null || e.gst_rate_percent === null) return null;
  const rate = `${String(Number(e.gst_rate_percent.toFixed(2)))}%`;
  return e.gst_mode === 'exclusive'
    ? `GST ${rate}, added to the prices`
    : `GST ${rate}, included in the prices`;
}

/** The totals rows, as stored. "Agreed amount" on the accepted version, else "Estimate total". */
export function totalsRows(e: Estimate): [string, string][] {
  const rows: [string, string][] = [['Subtotal', inr(e.subtotal_paise)]];
  const gst = gstText(e);
  if (gst && e.gst_paise !== null) rows.push([gst, inr(e.gst_paise)]);
  rows.push([e.status === 'accepted' ? 'Agreed amount' : 'Estimate total', inr(e.total_paise)]);
  return rows;
}

/**
 * True when the stored totals equal what `computeTotals` makes from the stored lines. The service writes
 * them that way; a mismatch is shown to staff as a fact, never repaired here.
 */
export function totalsMatch(e: Estimate): boolean {
  const t = computeTotals(e.lines, e);
  return (
    t.subtotal_paise === e.subtotal_paise &&
    t.gst_paise === e.gst_paise &&
    t.total_paise === e.total_paise
  );
}

/** "Version 2": the picker label (the status is added beside it). */
export function versionLabel(e: Estimate): string {
  return `Version ${e.version}`;
}

const FIELD_WORD: Readonly<Record<string, string>> = {
  title: 'the title',
  board: 'the linked board',
  design: 'the linked design',
};

function changedText(fields: string[]): string {
  const words = fields.map((f) => FIELD_WORD[f]).filter((w): w is string => Boolean(w));
  if (words.length === 0) return 'Updated the project';
  return `Changed ${words.join(' and ')}`;
}

/** One history line: who, what, when. Facts only. */
export function eventLine(e: AdminProjectEvent): { line: string; detail: string } {
  const who = e.actor
    ? `${e.actor.display_name} (${e.actor.side === 'homeowner' ? 'homeowner' : 'professional'})`
    : 'Tatva';
  const v = e.version === null ? '' : ` version ${e.version}`;
  const what = (() => {
    switch (e.kind) {
      case 'project_proposed':
        return `Sent the estimate,${v}`;
      case 'estimate_sent':
        return `Sent the estimate,${v}`;
      case 'estimate_accepted':
        return `Accepted the estimate,${v}`;
      case 'estimate_declined':
        return `Asked for changes to the estimate,${v}`;
      case 'change_sent':
        return `Sent a change to the estimate,${v}`;
      case 'change_accepted':
        return `Accepted the change,${v}`;
      case 'project_cancelled':
        return e.cancel_code ? cancelLabel(e.cancel_code) : 'Cancelled the project';
      case 'project_updated':
        return e.fields.includes('created') ? 'Started the project' : changedText(e.fields);
      // W4.04 agreed milestones.
      case 'milestone_started':
        return 'Started a milestone';
      case 'milestone_submitted':
        return 'Submitted a milestone for confirmation';
      case 'milestone_confirmed':
        return 'Confirmed a milestone';
      case 'milestone_date_moved':
        return 'Moved the date of a milestone';
      case 'evidence_added':
        return 'Added a photo';
      // W4.01 snag list.
      case 'issue_raised':
        return 'Added a snag or issue';
      case 'issue_updated':
        return 'Changed a snag or issue';
      case 'issue_fixed':
        return 'Marked a snag or issue fixed';
      case 'issue_accepted':
        return 'Accepted the fix of a snag or issue';
      case 'issue_reopened':
        return 'Reopened a snag or issue';
      case 'milestone_issue_raised':
        return 'Raised an issue on a milestone';
      // W4.02 structured handover.
      case 'handover_requested':
        return 'Asked for handover';
      case 'handover_line_checked':
        return 'Checked a line for handover';
      case 'handover_withdrawn':
        return 'Withdrew the handover request';
      case 'handover_returned':
        return 'Added a snag, so the job is back in progress';
      // W4.03 controlled job closure.
      case 'project_closed':
        return 'Accepted handover and closed the job';
    }
  })().replace(/,$/, '');
  return { line: `${who}: ${what}`, detail: dateTime(e.created_at) };
}

/** The version shown first: the newest one. */
export const defaultVersion = (r: AdminProjectRecord): number | null =>
  r.estimates.at(-1)?.version ?? null;

/** Lines grouped by room in their stored order; lines with no room last, under "Other". */
export function byRoom(lines: EstimateLine[]): { room: string; lines: EstimateLine[] }[] {
  const groups = new Map<string, EstimateLine[]>();
  for (const l of lines) {
    const key = l.room?.trim() || '';
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const named = [...groups.entries()].filter(([k]) => k !== '');
  const other = groups.get('');
  return [
    ...named.map(([room, ls]) => ({ room, lines: ls })),
    ...(other ? [{ room: 'Other', lines: other }] : []),
  ];
}

// ---------------------------------------------------------------------------------------------
// W4.01 snag list (ADM-PR-01 Issues section and ADM-PR-02), read only. Severity and overdue are
// always words.

export const ISSUE_KIND_LABEL: Readonly<Record<IssueKind, string>> = {
  snag: 'Snag',
  issue: 'Issue',
};

export const ISSUE_SEVERITY_LABEL: Readonly<Record<IssueSeverity, string>> = {
  minor: 'Minor',
  major: 'Major',
  critical: 'Critical',
};

export const ISSUE_STATUS_LABEL: Readonly<Record<IssueStatus, string>> = {
  open: 'Open',
  in_progress: 'Being fixed',
  fixed: 'Marked fixed, waiting for the other side',
  accepted: 'Fix accepted',
  reopened: 'Reopened',
};

/** "Homeowner", "Professional" or "Former member" for a side that left Tatva. */
export const sideLabel = (side: ProjectSide | null) =>
  side === null ? 'Former member' : side === 'homeowner' ? 'Homeowner' : 'Professional';

/** "3 days overdue", or "Not overdue". */
export const overdueText = (days: number) =>
  days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} overdue` : 'Not overdue';

/** One status change of a snag in words: who, what, and the reopen reason. */
export function issueChangeLine(c: IssueStatusChange): string {
  const who = sideLabel(c.by);
  switch (c.kind) {
    case 'issue_raised':
      return `${who}: added it`;
    case 'milestone_issue_raised':
      return `${who}: raised it on a milestone`;
    case 'issue_updated':
      return c.to === 'in_progress' ? `${who}: started the fix` : `${who}: edited it`;
    case 'issue_fixed':
      return `${who}: marked it fixed`;
    case 'issue_accepted':
      return `${who}: accepted the fix`;
    case 'issue_reopened':
      return c.reason ? `${who}: reopened it. Reason: ${c.reason}` : `${who}: reopened it`;
    default:
      return `${who}: changed it`;
  }
}

// ---------------------------------------------------------------------------------------------
// W4.02 structured handover (ADM-PR-01 Handover section), read only. Results are always words.

export const HANDOVER_RESULT_LABEL: Readonly<Record<HandoverResult, string>> = {
  as_agreed: 'Done as agreed',
  changed: 'Done, changed',
  not_done: 'Not done',
};

export const EXPORT_STATUS_LABEL: Readonly<Record<ProjectExportStatus, string>> = {
  queued: 'Waiting to start',
  rendering: 'Being made',
  ready: 'Ready',
  failed: 'Could not be made',
};

/** A line's result in words, or "Not checked yet". */
export const handoverResultText = (r: HandoverResult | null) =>
  r === null ? 'Not checked yet' : HANDOVER_RESULT_LABEL[r];

/** "2 of 3 lines checked". */
export const linesCheckedText = (lines: readonly { result: HandoverResult | null }[]) =>
  `${lines.filter((l) => l.result !== null).length} of ${lines.length} lines checked`;

/** "Nothing outstanding" or "2 items outstanding". */
export const outstandingText = (n: number) =>
  n === 0 ? 'Nothing outstanding' : `${n} ${n === 1 ? 'item' : 'items'} outstanding`;

// ---------------------------------------------------------------------------------------------
// W4.03 controlled job closure (ADM-PR-01 Closure section), read only. Staff never close or reopen.

export const CLOSURE_ITEM_LABEL: Readonly<Record<ClosureItemKind, string>> = {
  handover_requested: 'Handover asked for',
  estimate_accepted: 'An estimate agreed',
  line_checked: 'Line checked',
  issue_accepted: 'Snag or issue accepted',
  milestone_confirmed: 'Milestone confirmed',
};

/** "Ready to close", "Closed" or "2 items missing". */
export const closureStateText = (
  status: string,
  closure: { ready: boolean; missing_count: number },
) =>
  status === 'closed'
    ? 'Closed'
    : closure.ready
      ? 'Ready to close'
      : `${closure.missing_count} ${closure.missing_count === 1 ? 'item' : 'items'} missing`;

/** "None" or "2 lines". */
export const notDoneText = (n: number) => (n === 0 ? 'None' : `${n} ${n === 1 ? 'line' : 'lines'}`);
