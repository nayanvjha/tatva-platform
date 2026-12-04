import {
  MilestoneDetail,
  MilestoneList,
  ProjectEvidence,
  type AddEvidenceBody,
  type EstimateMilestone,
  type EstimateMilestoneInput,
  type Milestone,
  type MoveMilestoneBody,
  type SubmitMilestoneBody,
} from '@tatva/contracts';
import { MILESTONE_CONFIRM_WORDING_VERSION } from '@tatva/core';
import { z } from 'zod';
import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/config';
import { recordProblemOf } from '@/lib/project-record';
import { MILESTONE } from './milestone-copy';

/**
 * Agreed milestones (Scenario 2 W4.04): the typed calls PR-04, PR-04a and PR-12 make, and the small
 * pure helpers they share. Writes answer the milestone as it now is (`MilestoneDetail`). Tatva AI
 * never sets a date, a status or a confirm: every write here is a person's own tap.
 */

const enc = encodeURIComponent;
const NoContent = z.undefined();

/** The screen id the timeline reports in `X-Tatva-Screen-Id`; the milestone page sends none. */
export const MILESTONE_SCREEN = 'PR-04';

const base = (id: string) => `/projects/${enc(id)}/milestones`;

export const milestoneApi = {
  list: (id: string) =>
    api.request(base(id), { schema: MilestoneList, screenId: MILESTONE_SCREEN }),
  get: (id: string, mid: string) =>
    api.request(`${base(id)}/${enc(mid)}`, { schema: MilestoneDetail }),
  start: (id: string, mid: string) =>
    api.request(`${base(id)}/${enc(mid)}/start`, {
      method: 'POST',
      body: {},
      schema: MilestoneDetail,
    }),
  submit: (id: string, mid: string, body: SubmitMilestoneBody) =>
    api.request(`${base(id)}/${enc(mid)}/submit`, {
      method: 'POST',
      body,
      schema: MilestoneDetail,
    }),
  move: (id: string, mid: string, body: MoveMilestoneBody) =>
    api.request(`${base(id)}/${enc(mid)}/move`, {
      method: 'POST',
      body,
      schema: MilestoneDetail,
    }),
  /** The homeowner's confirm, with the version of the wording the sheet showed. */
  confirm: (id: string, mid: string) =>
    api.request(`${base(id)}/${enc(mid)}/confirm`, {
      method: 'POST',
      body: { wording_version: MILESTONE_CONFIRM_WORDING_VERSION },
      schema: MilestoneDetail,
    }),
  addEvidence: (id: string, body: AddEvidenceBody) =>
    api.request(`/projects/${enc(id)}/evidence`, {
      method: 'POST',
      body,
      schema: ProjectEvidence,
    }),
  /** A reminder of one submitted milestone; once per milestone a day (RATE_LIMITED after). */
  nudge: (id: string, mid: string) =>
    api.request(`/projects/${enc(id)}/nudge`, {
      method: 'POST',
      body: { milestone_id: mid },
      schema: NoContent,
    }),
};

/** What a failed milestone write means on screen. `reload` when the page should read again. */
export function milestoneProblem(err: unknown): { message: string; reload: boolean } {
  const p = recordProblemOf(err);
  switch (p.kind) {
    case 'state':
      return { message: MILESTONE.stateChanged, reload: true };
    case 'rate_limited':
      return { message: MILESTONE.rateLimited, reload: false };
    case 'blocked_text':
      return { message: MILESTONE.blocked, reload: false };
    case 'offline':
      return { message: MILESTONE.offline, reload: false };
    case 'not_found':
      return { message: MILESTONE.notFoundTitle, reload: true };
    default:
      return { message: MILESTONE.failed, reload: false };
  }
}

/** A signed API path as an image source; null while the photo is still being checked. */
export const photoSource = (path: string | null) => (path ? `${API_BASE_URL}${path}` : null);

/** Today in India time as `YYYY-MM-DD`. */
export function todayIst(now: Date = new Date()): string {
  return new Date(now.getTime() + (5 * 60 + 30) * 60_000).toISOString().slice(0, 10);
}

/** A real calendar date from its parts, as `YYYY-MM-DD`, or null. */
export function isoFromParts(day: string, month: string, year: string): string | null {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!/^\d{1,2}$/.test(day.trim()) || !/^\d{4}$/.test(year.trim())) return null;
  if (!Number.isInteger(m) || m < 1 || m > 12 || y < 2000 || y > 2100) return null;
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return at.toISOString().slice(0, 10);
}

/** A stored milestone as the draft body takes it again (drops `seq`). */
export function asMilestoneInput(
  m: EstimateMilestone | EstimateMilestoneInput,
): EstimateMilestoneInput {
  return {
    ...(m.milestone_key ? { milestone_key: m.milestone_key } : {}),
    title: m.title,
    planned_date: m.planned_date,
    agreed_condition: m.agreed_condition ?? '',
    agreed_amount_paise: m.agreed_amount_paise ?? null,
  };
}

/** Milestones in planned-date order; equal dates keep the order they had. */
export function byDate<T extends { planned_date: string }>(list: readonly T[]): T[] {
  return list
    .map((m, i) => ({ m, i }))
    .sort((a, b) =>
      a.m.planned_date === b.m.planned_date
        ? a.i - b.i
        : a.m.planned_date < b.m.planned_date
          ? -1
          : 1,
    )
    .map((x) => x.m);
}

/** The status as words, from the viewer's side. */
export function statusText(
  m: Pick<Milestone, 'status'>,
  seat: 'homeowner' | 'professional',
  first: string,
) {
  if (m.status === 'submitted')
    return seat === 'homeowner'
      ? MILESTONE.status.submittedHome
      : MILESTONE.status.submittedPro(first);
  return MILESTONE.status[m.status];
}
