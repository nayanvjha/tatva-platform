import {
  IssueDetail,
  IssueList,
  type FixIssueBody,
  type IssueFilter,
  type IssueStatusChange,
  type PatchIssueBody,
  type ProjectIssue,
  type ProjectSide,
  type RaiseIssueBody,
} from '@tatva/contracts';
import { z } from 'zod';
import { api, ApiError } from '@/lib/api';
import { recordProblemOf } from '@/lib/project-record';
import { ISSUE } from './issue-copy';
import { todayIst } from './milestone-api';

/**
 * The snag list (Scenario 2 W4.01): the typed calls PR-05, PR-05a and the Add snag sheet make, and
 * the small pure helpers they share. Writes answer the issue as it now is (`IssueDetail`). Tatva AI
 * never raises, fixes or accepts a snag: every write here is a person's own tap.
 */

const enc = encodeURIComponent;
const NoContent = z.undefined();

/** The screen id the list reports in `X-Tatva-Screen-Id`; the snag page sends none. */
export const ISSUE_SCREEN = 'PR-05';

const base = (id: string) => `/projects/${enc(id)}/issues`;

function listPath(id: string, filter?: IssueFilter, cursor?: string | null): string {
  const q = new URLSearchParams();
  if (filter) q.set('filter', filter);
  if (cursor) q.set('cursor', cursor);
  const s = q.toString();
  return s ? `${base(id)}?${s}` : base(id);
}

export const issueApi = {
  list: (id: string, filter?: IssueFilter, cursor?: string | null) =>
    api.request(listPath(id, filter, cursor), { schema: IssueList, screenId: ISSUE_SCREEN }),
  /** The same read for another screen (PR-01's "what needs you", PR-04a's room picker). */
  peek: (id: string, filter?: IssueFilter) =>
    api.request(listPath(id, filter), { schema: IssueList }),
  get: (id: string, iid: string) => api.request(`${base(id)}/${enc(iid)}`, { schema: IssueDetail }),
  raise: (id: string, body: RaiseIssueBody) =>
    api.request(base(id), { method: 'POST', body, schema: IssueDetail }),
  patch: (id: string, iid: string, body: PatchIssueBody) =>
    api.request(`${base(id)}/${enc(iid)}`, { method: 'PATCH', body, schema: IssueDetail }),
  start: (id: string, iid: string) =>
    api.request(`${base(id)}/${enc(iid)}/start`, { method: 'POST', body: {}, schema: IssueDetail }),
  fix: (id: string, iid: string, body: FixIssueBody) =>
    api.request(`${base(id)}/${enc(iid)}/fix`, { method: 'POST', body, schema: IssueDetail }),
  accept: (id: string, iid: string) =>
    api.request(`${base(id)}/${enc(iid)}/accept`, {
      method: 'POST',
      body: {},
      schema: IssueDetail,
    }),
  reopen: (id: string, iid: string, reason: string) =>
    api.request(`${base(id)}/${enc(iid)}/reopen`, {
      method: 'POST',
      body: { reason },
      schema: IssueDetail,
    }),
  /** A reminder of one fixed snag waiting on the other side; once a day (RATE_LIMITED after). */
  nudge: (id: string, iid: string) =>
    api.request(`/projects/${enc(id)}/nudge`, {
      method: 'POST',
      body: { issue_id: iid },
      schema: NoContent,
    }),
};

/** The rule names a VALIDATION_FAILED answer carries in `details.issues`. */
export function rulesOf(err: unknown): string[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return [];
  const list = err.details.issues;
  if (!Array.isArray(list)) return [];
  return list
    .map((i: unknown) =>
      i && typeof i === 'object' && typeof (i as { rule?: unknown }).rule === 'string'
        ? (i as { rule: string }).rule
        : (i as { message?: unknown } | null)?.message,
    )
    .filter((r): r is string => typeof r === 'string');
}

/** What a failed snag write means on screen. `reload` when the page should read again. */
export function issueProblem(err: unknown): { message: string; reload: boolean } {
  const rules = rulesOf(err);
  const known = rules.map((r) => ISSUE.rule[r]).find((m): m is string => !!m);
  if (rules.length > 0) return { message: known ?? ISSUE.failed, reload: false };
  const p = recordProblemOf(err);
  switch (p.kind) {
    case 'state':
      return { message: ISSUE.stateChanged, reload: true };
    case 'rate_limited':
      return { message: ISSUE.rateLimited, reload: false };
    case 'blocked_text':
      return { message: ISSUE.blocked, reload: false };
    case 'offline':
      return { message: ISSUE.offline, reload: false };
    case 'not_found':
      return { message: ISSUE.notFoundTitle, reload: true };
    default:
      return { message: ISSUE.failed, reload: false };
  }
}

/** `YYYY-MM-DD` plus whole days. */
export function addDays(iso: string, n: number): string {
  const at = new Date(`${iso}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + n);
  return at.toISOString().slice(0, 10);
}

/** The Add snag sheet's first due date: today in India plus three days. */
export const defaultDue = (now: Date = new Date()) => addDays(todayIst(now), 3);

export const otherSide = (s: ProjectSide): ProjectSide =>
  s === 'homeowner' ? 'professional' : 'homeowner';

/** A side in words from the viewer's seat: "You", the other person's first name, or a former member. */
export function sideWords(side: ProjectSide | null, me: ProjectSide, first: string): string {
  if (side === null) return ISSUE.formerMember;
  return side === me ? ISSUE.you : first;
}

/** Where the snag is: the plan room, the typed place, or null. */
export const placeOf = (i: Pick<ProjectIssue, 'room' | 'location_note'>) =>
  i.room?.name || i.location_note || null;

/** What the viewer may do on this snag now (W4.01 rules; the server checks each again). */
export function issueActions(i: ProjectIssue, me: ProjectSide) {
  const owner = i.owner === me;
  const waiting = i.status === 'fixed' && i.fixed_by !== me;
  return {
    start: owner && (i.status === 'open' || i.status === 'reopened'),
    fix: owner && i.status === 'in_progress',
    accept: waiting,
    reopen: waiting,
    edit: i.raised_by === me && i.status === 'open',
    remind: me === 'professional' && i.status === 'fixed' && i.fixed_by === 'professional',
  };
}

/** One history row in words. */
export function historyLine(c: IssueStatusChange, me: ProjectSide, first: string): string {
  const who = c.by === null ? ISSUE.someone : sideWords(c.by, me, first);
  switch (c.kind) {
    case 'issue_raised':
      return ISSUE.history.raised(who);
    case 'milestone_issue_raised':
      return ISSUE.history.milestone(who);
    case 'issue_updated':
      return c.to === 'in_progress' ? ISSUE.history.started(who) : ISSUE.history.updated(who);
    case 'issue_fixed':
      return ISSUE.history.fixed(who);
    case 'issue_accepted':
      return ISSUE.history.accepted(who);
    case 'issue_reopened':
      return c.reason ? ISSUE.history.reopenedWhy(who, c.reason) : ISSUE.history.reopened(who);
    default:
      if (c.to === 'in_progress') return ISSUE.history.started(who);
      return ISSUE.history.updated(who);
  }
}
