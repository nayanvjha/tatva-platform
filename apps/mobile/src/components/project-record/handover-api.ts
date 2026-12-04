import {
  CloseBlockedItem,
  ProjectClosure,
  type CloseProjectBody,
  type ClosureItem,
  HandoverBlockingItem,
  HandoverLine,
  HandoverSummary,
  handoverOutstanding,
  ProjectExport,
  type CheckHandoverLineBody,
  type HandoverResult,
  type RequestHandoverBody,
} from '@tatva/contracts';
import { z } from 'zod';
import { api, ApiError } from '@/lib/api';
import { recordProblemOf } from '@/lib/project-record';
import { HANDOVER } from './handover-copy';
import { dateInWords } from './milestone-copy';

/**
 * The structured handover (Scenario 2 W4.02): the typed calls PR-06 makes and the small pure helpers
 * it shares. Request and withdraw answer with the whole `HandoverSummary`; a line check answers with
 * the one line. Tatva AI never requests, checks or accepts a handover: every write is a person's tap.
 */

const enc = encodeURIComponent;

/** The screen id PR-06 reports in `X-Tatva-Screen-Id`. */
export const HANDOVER_SCREEN = 'PR-06';

const base = (id: string) => `/projects/${enc(id)}/handover`;

export const handoverApi = {
  get: (id: string) =>
    api.request(base(id), { schema: HandoverSummary, screenId: HANDOVER_SCREEN }),
  request: (id: string, body: RequestHandoverBody) =>
    api.request(`${base(id)}/request`, {
      method: 'POST',
      body,
      schema: HandoverSummary,
      screenId: HANDOVER_SCREEN,
    }),
  withdraw: (id: string) =>
    api.request(`${base(id)}/withdraw`, {
      method: 'POST',
      body: {},
      schema: HandoverSummary,
      screenId: HANDOVER_SCREEN,
    }),
  checkLine: (id: string, lineKey: string, body: CheckHandoverLineBody) =>
    api.request(`${base(id)}/lines/${enc(lineKey)}`, {
      method: 'PUT',
      body,
      schema: HandoverLine,
      screenId: HANDOVER_SCREEN,
    }),
  /** Ask for the handover pack; an export already queued or rendering is answered again (202). */
  createExport: (id: string) =>
    api.request(`/projects/${enc(id)}/exports`, {
      method: 'POST',
      body: {},
      schema: ProjectExport,
      screenId: HANDOVER_SCREEN,
    }),
  /** Read one export; a ready one carries a fresh five-minute signed link. */
  getExport: (id: string, exportId: string) =>
    api.request(`/projects/${enc(id)}/exports/${enc(exportId)}`, { schema: ProjectExport }),
  /** W4.03: the closure list (either side). */
  closure: (id: string) =>
    api.request(`/projects/${enc(id)}/closure`, {
      schema: ProjectClosure,
      screenId: HANDOVER_SCREEN,
    }),
  /** W4.03: the homeowner accepts handover, which closes the job. */
  close: (id: string, body: CloseProjectBody) =>
    api.request(`/projects/${enc(id)}/close`, {
      method: 'POST',
      body,
      schema: ProjectClosure,
      screenId: HANDOVER_SCREEN,
    }),
};

/**
 * W4.03: the missing items of a 409 PROJECT_STATE `close_blocked` (kinds, ids and states only), or
 * null for any other error.
 */
export function closeBlockedOf(err: unknown): CloseBlockedItem[] | null {
  if (!(err instanceof ApiError) || err.code !== 'PROJECT_STATE') return null;
  if (err.details.reason !== 'close_blocked') return null;
  const parsed = z.array(CloseBlockedItem).safeParse(err.details.items);
  return parsed.success ? parsed.data : [];
}

/** W4.03: where a missing closure item is fixed; lines are the professional's, so they have none. */
export function closureHref(
  projectId: string,
  item: Pick<ClosureItem, 'kind' | 'id'>,
): string | null {
  if (item.kind === 'issue_accepted')
    return item.id ? `/record/${projectId}/issues/${item.id}` : `/record/${projectId}/issues`;
  if (item.kind === 'milestone_confirmed')
    return item.id
      ? `/record/${projectId}/milestones/${item.id}`
      : `/record/${projectId}/milestones`;
  if (item.kind === 'estimate_accepted') return `/record/${projectId}`;
  return null;
}

/** The `blocking` list of a 409 PROJECT_STATE `not_ready`, or null for any other failure. */
export function blockingOf(err: unknown): HandoverBlockingItem[] | null {
  if (!(err instanceof ApiError) || err.code !== 'PROJECT_STATE') return null;
  if (err.details.reason !== 'not_ready') return null;
  const parsed = z.array(HandoverBlockingItem).safeParse(err.details.blocking);
  return parsed.success ? parsed.data : [];
}

/** What a failed handover write means on screen. `reload` when the page should read again. */
export function handoverProblem(err: unknown): { message: string; reload: boolean } {
  const p = recordProblemOf(err);
  switch (p.kind) {
    case 'state':
      return { message: HANDOVER.stateChanged, reload: true };
    case 'rate_limited':
      return { message: HANDOVER.packLimited, reload: false };
    case 'blocked_text':
      return { message: HANDOVER.blocked, reload: false };
    case 'offline':
      return { message: HANDOVER.offline, reload: false };
    case 'not_found':
      return { message: HANDOVER.notFoundTitle, reload: true };
    default:
      return { message: HANDOVER.failed, reload: false };
  }
}

/** An instant as a date in words in India time: "6 November 2026". */
export function dayInWords(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return iso;
  return dateInWords(new Date(at + 330 * 60_000).toISOString().slice(0, 10));
}

/** A result in words, or "Not checked yet". */
export const resultWords = (r: HandoverResult | null) =>
  r === null ? HANDOVER.unchecked : HANDOVER.result[r];

/**
 * The summary with one line replaced by the server's answer to a check, and the counts and
 * outstanding items worked out again the way the server does (`handoverOutstanding`).
 */
export function withLine(s: HandoverSummary, line: HandoverLine): HandoverSummary {
  const rooms = s.rooms.map((r) => ({
    ...r,
    lines: r.lines.map((l) => (l.line_key === line.line_key ? line : l)),
  }));
  const lines = rooms.flatMap((r) => r.lines);
  const outstanding = handoverOutstanding({ lines, issues: s.issues, milestones: s.milestones });
  return {
    ...s,
    rooms,
    checked_count: lines.filter((l) => l.result !== null).length,
    outstanding,
    outstanding_count: outstanding.length,
    ready: outstanding.length === 0,
  };
}

/** Whether an export is still being made, so the screen keeps reading it. */
export const exportBusy = (e: ProjectExport | null) =>
  e !== null && (e.status === 'queued' || e.status === 'rendering');

/** Where an outstanding item or a blocking item opens, or null when it has no page of its own. */
export function outstandingHref(
  projectId: string,
  kind: 'issue_open' | 'milestone_open' | 'line_unchecked' | 'line_not_done',
  refId: string,
): string | null {
  if (kind === 'issue_open') return `/record/${projectId}/issues/${refId}`;
  if (kind === 'milestone_open') return `/record/${projectId}/milestones/${refId}`;
  return null;
}

/** Where a blocking item of a refused request opens; a waiting change opens its changes page. */
export function blockingHref(
  projectId: string,
  b: HandoverBlockingItem,
  sentVersion: number | null = null,
): string | null {
  switch (b.reason) {
    case 'open_issue':
      return b.ref_id ? `/record/${projectId}/issues/${b.ref_id}` : `/record/${projectId}/issues`;
    case 'change_waiting':
      return sentVersion !== null
        ? `/record/${projectId}/changes/${sentVersion}`
        : `/record/${projectId}`;
    case 'no_accepted_estimate':
      return `/record/${projectId}`;
    default:
      return null;
  }
}
