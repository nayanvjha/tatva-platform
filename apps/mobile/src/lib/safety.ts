import {
  BlockCreated,
  BlockedUserPage,
  ReportCreated,
  type CreateBlock,
  type CreateReport,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { z } from 'zod';
import type { BlockOutcome, ReportOutcome } from '@/components/safety/BlockReportSheet';
import { api, ApiError, NetworkError } from './api';
import { refreshBadge } from './inbox';

/**
 * Blocks and reports for the phone (P10, phases 5.6 and 5.7; 08 §2.13). A report never logs its
 * note; a block is silent. After a block or an unblock the screens that show the other person
 * refresh through `onSafetyChange`.
 */
export const safetyApi = {
  block: (body: CreateBlock) =>
    api.request('/blocks', { method: 'POST', body, schema: BlockCreated }),
  blocks: (cursor?: string) =>
    api.request(`/blocks${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, {
      schema: BlockedUserPage,
    }),
  unblock: (userId: string) =>
    api.request(`/blocks/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      schema: z.undefined(),
    }),
  report: (body: CreateReport, idempotencyKey: string) =>
    api.request('/reports', { method: 'POST', body, schema: ReportCreated, idempotencyKey }),
};

/** One key per sheet opening, so a retried report is never filed twice (08 §1.12, SEC-15). */
export const reportKeys = new IdempotencyKeys();

/** The A-22 state for a block answer: a repeat block is success (08 line 228). */
export function blockOutcome(err: unknown): BlockOutcome {
  if (err instanceof NetworkError || !(err instanceof ApiError)) return 'failed';
  switch (err.code) {
    case 'BLOCK_EXISTS':
      return 'ok';
    case 'NOT_FOUND':
    case 'SELF_TARGET':
      return 'gone';
    case 'RATE_LIMITED':
      return 'limit';
    default:
      return 'failed';
  }
}

/** The A-22 state for a report answer. */
export function reportOutcome(err: unknown): ReportOutcome {
  if (err instanceof NetworkError || !(err instanceof ApiError)) return 'failed';
  switch (err.code) {
    case 'REPORT_EXISTS':
      return 'already';
    case 'NOT_FOUND':
    case 'SELF_TARGET':
      return 'gone';
    case 'RATE_LIMITED':
      return 'limit';
    default:
      return 'failed';
  }
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** Screens showing a person (profile, project, thread, inbox, lists) refresh after a change. */
export function onSafetyChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed() {
  for (const l of [...listeners]) l();
  void refreshBadge();
}

/** Blocks and tells the screens. `BLOCK_EXISTS` counts as done. */
export async function blockPerson(body: CreateBlock): Promise<BlockOutcome> {
  try {
    await safetyApi.block(body);
  } catch (err) {
    const outcome = blockOutcome(err);
    if (outcome !== 'ok') return outcome;
  }
  changed();
  return 'ok';
}

export async function unblockPerson(userId: string): Promise<'ok' | 'failed'> {
  try {
    await safetyApi.unblock(userId);
  } catch (err) {
    // Already gone counts as done: the list was stale.
    if (!(err instanceof ApiError && err.code === 'NOT_FOUND')) return 'failed';
  }
  changed();
  return 'ok';
}

/** Files a report with the sheet's key; the key is dropped once the report is settled. */
export async function reportTarget(body: CreateReport, sheetKey: string): Promise<ReportOutcome> {
  const key = reportKeys.keyFor(sheetKey);
  try {
    await safetyApi.report(body, key);
    reportKeys.release(sheetKey);
    return 'ok';
  } catch (err) {
    const outcome = reportOutcome(err);
    if (outcome !== 'failed') reportKeys.release(sheetKey);
    return outcome;
  }
}
