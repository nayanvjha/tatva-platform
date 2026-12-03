import {
  Estimate,
  EstimateDiff,
  EstimateList,
  Project,
  ProjectList,
  QUOTATION_UNIT_LABEL,
  type CancelProjectBody,
  type CreateProjectBody,
  type EstimateDraftBody,
  type EstimateLine,
  type EstimateLineInput,
  type ProjectSummary,
  type QuotationUnit,
  EstimateStaleness,
  FillFromPlanResult,
} from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { api, ApiError, NetworkError } from './api';
import { formatDay } from './dates';

/**
 * Project record, Part 1 (Track A PR-1, PR1.3): the typed calls the PR-1 screens make, the cache keys they
 * share and the small pure helpers they format with. Every call answers NOT_FOUND while
 * `features.project_record` is off, so a 404 on the list is the switch read (D-PR1-16, D-PR1-39): no
 * separate flag call. No money moves through Tatva; amounts here are what the two people agreed.
 */

const enc = encodeURIComponent;
const NoContent = z.undefined();

/** The screen id each call reports in `X-Tatva-Screen-Id` (D-PR1-18). */
export const RECORD_SCREEN = {
  home: 'PR-01',
  estimate: 'PR-02',
  changes: 'PR-03',
  start: 'PR-10',
  editor: 'PR-11',
  list: 'PR-13',
  homeList: 'PR-14',
} as const;

/** Keys for what the screens load, so a write can say what to read again. */
export const recordKeys = {
  list: (limit: number) => `record:list:${limit}`,
  project: (id: string) => `record:project:${id}`,
  estimate: (id: string, v: number) => `record:estimate:${id}:${v}`,
  diff: (id: string, v: number, against?: number) => `record:diff:${id}:${v}:${against ?? ''}`,
};

export const projectRecordApi = {
  list: (query: { limit?: number; cursor?: string } = {}, screenId?: string) => {
    const params = new URLSearchParams();
    if (query.limit) params.set('limit', String(query.limit));
    if (query.cursor) params.set('cursor', query.cursor);
    const qs = params.toString();
    return api.request(`/projects${qs ? `?${qs}` : ''}`, { schema: ProjectList, screenId });
  },
  get: (id: string) =>
    api.request(`/projects/${enc(id)}`, { schema: Project, screenId: RECORD_SCREEN.home }),
  create: (conversationId: string, body: CreateProjectBody) =>
    api.request(`/conversations/${enc(conversationId)}/projects`, {
      method: 'POST',
      body,
      schema: Project,
      screenId: RECORD_SCREEN.start,
    }),
  linkDesign: (id: string, designProjectId: string | null) =>
    api.request(`/projects/${enc(id)}/design`, {
      method: 'PUT',
      body: { design_project_id: designProjectId },
      schema: Project,
      screenId: RECORD_SCREEN.home,
    }),
  cancel: (id: string, body: CancelProjectBody) =>
    api.request(`/projects/${enc(id)}/cancel`, {
      method: 'POST',
      body,
      schema: Project,
      screenId: RECORD_SCREEN.home,
    }),
  estimates: (id: string) =>
    api.request(`/projects/${enc(id)}/estimates`, { schema: EstimateList }),
  estimate: (id: string, v: number, screenId?: string) =>
    api.request(`/projects/${enc(id)}/estimates/${v}`, { schema: Estimate, screenId }),
  diff: (id: string, v: number, against?: number) =>
    api.request(`/projects/${enc(id)}/estimates/${v}/diff${against ? `?against=${against}` : ''}`, {
      schema: EstimateDiff,
      screenId: RECORD_SCREEN.changes,
    }),
  accept: (id: string, v: number, totalPaise: number, screenId: string) =>
    api.request(`/projects/${enc(id)}/estimates/${v}/accept`, {
      method: 'POST',
      body: { version: v, total_paise: totalPaise },
      schema: Project,
      screenId,
    }),
  decline: (id: string, v: number, totalPaise: number) =>
    api.request(`/projects/${enc(id)}/estimates/${v}/decline`, {
      method: 'POST',
      body: { version: v, total_paise: totalPaise },
      schema: Project,
      screenId: RECORD_SCREEN.estimate,
    }),
  putDraft: (id: string, body: EstimateDraftBody) =>
    api.request(`/projects/${enc(id)}/estimates/draft`, {
      method: 'PUT',
      body,
      schema: Estimate,
      screenId: RECORD_SCREEN.editor,
    }),
  fillFromDesign: (id: string) =>
    api.request(`/projects/${enc(id)}/estimates/draft/fill-from-design`, {
      method: 'POST',
      body: {},
      schema: Estimate,
      screenId: RECORD_SCREEN.editor,
    }),
  /** Scenario 2 W3.07: has the plan changed since this version was filled from it? */
  staleness: (id: string, version: number) =>
    api.request(`/projects/${enc(id)}/estimates/${version}/staleness`, {
      schema: EstimateStaleness,
      screenId: RECORD_SCREEN.estimate,
    }),
  /** Scenario 2 W3.07: the draft's plan lines take the plan's current quantities. */
  recalculateFromPlan: (id: string) =>
    api.request(`/projects/${enc(id)}/estimates/draft/recalculate-from-plan`, {
      method: 'POST',
      body: {},
      schema: Estimate,
      screenId: RECORD_SCREEN.editor,
    }),
  /** Scenario 2 W3.06: lines from the linked plan's BOQ. */
  fillFromPlan: (id: string) =>
    api.request(`/projects/${enc(id)}/estimates/draft/fill-from-plan`, {
      method: 'POST',
      body: {},
      schema: FillFromPlanResult,
      screenId: RECORD_SCREEN.editor,
    }),
  fillFromQuotation: (id: string, documentId: string) =>
    api.request(`/projects/${enc(id)}/estimates/draft/fill-from-quotation`, {
      method: 'POST',
      body: { document_id: documentId },
      schema: Estimate,
      screenId: RECORD_SCREEN.editor,
    }),
  send: (id: string, changeReason?: string) =>
    api.request(`/projects/${enc(id)}/estimates/draft/send`, {
      method: 'POST',
      body: changeReason ? { change_reason: changeReason } : {},
      schema: Estimate,
      screenId: RECORD_SCREEN.editor,
    }),
  nudge: (id: string) =>
    api.request(`/projects/${enc(id)}/nudge`, {
      method: 'POST',
      body: {},
      schema: NoContent,
      screenId: RECORD_SCREEN.home,
    }),
};

// ---------------------------------------------------------------------------------------------
// Errors as the screens show them

/** What a failed call means for a PR-1 screen. */
export type RecordProblem =
  | { kind: 'not_found' }
  | { kind: 'offline' }
  | { kind: 'stale' }
  | { kind: 'blocked_text' }
  | { kind: 'state'; reason: string }
  | { kind: 'incomplete'; reason: 'empty' | 'unpriced' | 'change_reason'; lineNos: number[] }
  | { kind: 'rate_limited' }
  | { kind: 'failed' };

export function recordProblemOf(err: unknown): RecordProblem {
  if (err instanceof NetworkError) return { kind: 'offline' };
  if (!(err instanceof ApiError)) return { kind: 'failed' };
  const d = err.details;
  switch (err.code) {
    case 'NOT_FOUND':
      return { kind: 'not_found' };
    case 'ESTIMATE_STALE':
      return { kind: 'stale' };
    case 'BLOCKED_TEXT':
      return { kind: 'blocked_text' };
    case 'PROJECT_STATE':
      return { kind: 'state', reason: typeof d.reason === 'string' ? d.reason : 'unknown' };
    case 'ESTIMATE_INCOMPLETE': {
      const reason =
        d.reason === 'unpriced' || d.reason === 'change_reason' ? d.reason : ('empty' as const);
      const lineNos = Array.isArray(d.line_nos)
        ? d.line_nos.filter((n): n is number => typeof n === 'number')
        : [];
      return { kind: 'incomplete', reason, lineNos };
    }
    case 'RATE_LIMITED':
      return { kind: 'rate_limited' };
    default:
      return { kind: 'failed' };
  }
}

// ---------------------------------------------------------------------------------------------
// Formatting (sheet "Money" and "Copy" spec notes)

/** "₹1,26,378": whole rupees in the Indian grouping, paise only when not zero. */
export function inr(paise: number): string {
  const r = paise / 100;
  const whole = Number.isInteger(r);
  return `₹${r.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "+₹3,446" or "−₹1,200": a computed difference, never typed. */
export function signedInr(paise: number): string {
  if (paise === 0) return inr(0);
  return `${paise > 0 ? '+' : '-'}${inr(Math.abs(paise))}`;
}

/** "7 Nov", the sheet's date form, in India time. */
export function shortDay(iso: string): string {
  const [, day, month] = formatDay(iso).split(' ');
  return `${day} ${month}`;
}

export function unitLabel(unit: QuotationUnit): string {
  return QUOTATION_UNIT_LABEL[unit];
}

/** "12 running ft": the quantity with up to two decimals and the unit label. */
export function quantityText(line: { quantity: number; unit: QuotationUnit }): string {
  return `${String(Number(line.quantity.toFixed(2)))} ${unitLabel(line.unit)}`;
}

/** "600 x 560 x 850 mm. Laminate, matte walnut": the spec as one caption line, or null. */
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
  ].filter((p): p is string => !!p && p.trim().length > 0);
  return parts.length > 0 ? parts.join('. ') : null;
}

/** Lines grouped by room in first-seen order; a line with no room goes under "Whole job". */
export function groupByRoom<T extends { room: string | null }>(
  lines: readonly T[],
  wholeJob: string,
): { room: string; lines: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const l of lines) {
    const room = l.room?.trim() || wholeJob;
    groups.set(room, [...(groups.get(room) ?? []), l]);
  }
  return [...groups.entries()].map(([room, ls]) => ({ room, lines: ls }));
}

/** A stored line as the draft body takes it again (drops `line_no` and `amount_paise`). */
export function asLineInput(line: EstimateLine | EstimateLineInput): EstimateLineInput {
  return {
    ...(line.line_key ? { line_key: line.line_key } : {}),
    room: line.room,
    kind: line.kind,
    label: line.label,
    quantity: line.quantity,
    unit: line.unit,
    rate_paise: line.rate_paise,
    spec: line.spec,
    source: line.source,
  };
}

/** The first name of a person or business name ("Ankit" from "Ankit Mehra"). */
export function firstOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

// ---------------------------------------------------------------------------------------------
// The project list (PR-13, PR-14) with the switch read from its 404

export type ProjectsLoad =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'failed'; offline: boolean }
  | { kind: 'ready'; data: ProjectSummary[]; more: boolean };

/**
 * GET /projects for the Home sections and the list pages. A 404 means the switch is off, so the
 * section hides (D-PR1-16). `refreshKey` reads again (focus, pull to refresh).
 */
export function useProjects(limit: number, screenId: string, refreshKey = 0): ProjectsLoad {
  const [load, setLoad] = useState<ProjectsLoad>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => projectRecordApi.list({ limit }, screenId))
      .then(
        (res) => {
          if (!live) return;
          // A reply that is not a list (a test double, a proxy page) counts as a failure.
          const parsed = ProjectList.safeParse(res);
          if (!parsed.success) setLoad({ kind: 'failed', offline: false });
          else
            setLoad({
              kind: 'ready',
              data: parsed.data.data,
              more: parsed.data.next_cursor !== null,
            });
        },
        (err: unknown) => {
          if (!live) return;
          const p = recordProblemOf(err);
          setLoad(
            p.kind === 'not_found'
              ? { kind: 'off' }
              : { kind: 'failed', offline: p.kind === 'offline' },
          );
        },
      );
    return () => {
      live = false;
    };
  }, [limit, screenId, refreshKey]);
  return load;
}
