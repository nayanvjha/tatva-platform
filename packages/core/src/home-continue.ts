/**
 * A1 Home rules shared by the API and the app (prompt 70.2, D-70-3, D-A1-03, D-A1-04). Plain
 * values only: the caller maps its conversations, boards and AI designs onto these shapes.
 */

/** One source of `GET /home/continue` as the rules see it. */
export type ContinueSource<T> =
  { status: 'ok'; items: readonly T[] } | { status: 'failed' } | { status: 'off' };

/**
 * D-70-3: H-11 shows when anything can be picked up. Only sources that answered count; a failed
 * or switched-off source never makes Home H-11 on its own (D-A1-04).
 */
export function hasContinuable(sources: readonly ContinueSource<unknown>[]): boolean {
  return sources.some((s) => s.status === 'ok' && s.items.length > 0);
}

/** AI run states drawn as "Generating, n of m ready" on H-11 (GenerationProgress row). */
const GENERATING = new Set(['queued', 'running', 'partial']);

export function isAiGenerating(status: string): boolean {
  return GENERATING.has(status);
}

/**
 * Which AI runs are something to pick up (D-A1-04): generating, failed ("Didn't finish. Try
 * again."), or finished with at least one kept concept. Cancelled, policy-blocked and unclear-photo
 * runs, and finished runs with nothing kept, are not.
 */
export function isContinuableAiRun(run: { status: string; kept_count: number }): boolean {
  if (isAiGenerating(run.status) || run.status === 'failed') return true;
  return run.status === 'done' && run.kept_count > 0;
}

export type ContinueKind = 'conversation' | 'board' | 'ai_design';

export interface ContinueRow<T = unknown> {
  kind: ContinueKind;
  /** ISO instant the row is sorted by: last message, last edit or creation. */
  at: string;
  /** Needs you first (70.2): an unread conversation, an AI design generating or failed. */
  needsYou: boolean;
  item: T;
}

/** H-11 caps (70.2): four rows, at most two of them conversations. */
export const CONTINUE_ROWS_MAX = 4;
export const CONTINUE_CONVERSATIONS_MAX = 2;

/**
 * D-A1-03: rows that need you first, then the most recent, across every source; ties keep the
 * order they came in. Capped at four rows with at most two conversations.
 */
export function orderContinueRows<T>(rows: readonly ContinueRow<T>[]): ContinueRow<T>[] {
  const sorted = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      if (a.row.needsYou !== b.row.needsYou) return a.row.needsYou ? -1 : 1;
      const byTime = Date.parse(b.row.at) - Date.parse(a.row.at);
      if (byTime !== 0) return byTime;
      return a.index - b.index;
    })
    .map(({ row }) => row);
  const out: ContinueRow<T>[] = [];
  let conversations = 0;
  for (const row of sorted) {
    if (out.length === CONTINUE_ROWS_MAX) break;
    if (row.kind === 'conversation') {
      if (conversations === CONTINUE_CONVERSATIONS_MAX) continue;
      conversations += 1;
    }
    out.push(row);
  }
  return out;
}
