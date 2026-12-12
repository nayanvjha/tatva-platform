import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  comparePlanPieces,
  partChangeSummary,
  type DesignHistory,
  type DesignState,
  type PlanAnalysis,
  type PlanPieceChange,
} from '@tatva/design';
import { describeChange } from '../a11y/describe';
import type { Units } from '../format';

/**
 * AHS-P05.8 (doc 23 section 5.13): the History tab's rows, read from the editor's one design
 * history (`DesignHistory`, BF-070). Nothing is stored twice: a row is the change between two
 * neighbouring entries, worded from the plans themselves. Undone changes stay listed (until a new
 * edit drops them) so they can be redone. Pure, apart from the analysis cache below.
 */

/** Simple shows the newest 10 changes (doc 23 section 3). */
export const SIMPLE_HISTORY_ROWS = 10;

export interface HistoryRow {
  /** The change from entry `index` to entry `index + 1` of past, present and future in order. */
  index: number;
  words: string;
  /** When the change was made in this session (ms since 1970), or null when not known. */
  at: number | null;
  /** True for a change in force; false for an undone change that can be redone. */
  done: boolean;
  /**
   * Undo steps (positive) or redo steps (negative) that bring the plan to just before this
   * change (a done row) or to just after it (an undone row).
   */
  steps: number;
}

const analyses = new WeakMap<PlanScene, PlanAnalysis>();
/** One analysis per plan object (the history keeps the same objects, so this is reused). */
function analysisOf(plan: PlanScene): PlanAnalysis {
  let a = analyses.get(plan);
  if (!a) {
    a = analysePlan(plan);
    analyses.set(plan, a);
  }
  return a;
}

const sizeWords = (s: NonNullable<PlanPieceChange['size_after']>) =>
  `${s.width_mm} by ${s.depth_mm} by ${s.height_mm} mm`;

/** One piece's change in words, from the engine's piece comparison (whole mm). */
export function pieceWords(p: PlanPieceChange): string {
  if (p.change === 'added') return `${p.label} added`;
  if (p.change === 'removed') return `${p.label} removed`;
  const said: string[] = [];
  for (const c of p.changes) {
    if (c === 'size' && p.size_after) said.push(`resized to ${sizeWords(p.size_after)}`);
    if (c === 'place') said.push(`moved ${p.moved_mm} mm`);
    if (c === 'turn') said.push(`turned to ${Math.round(p.rotation_after_deg ?? 0)} degrees`);
    if (c === 'elevation') said.push('raised or lowered');
    if (c === 'lock') said.push('locked or unlocked');
  }
  return said.length ? `${p.label} ${said.join(', ')}` : `${p.label} changed`;
}

/**
 * What changed between two plans, in one short line: a modelled piece's parts (AHS-P03.6
 * `partChangeSummary`), else the pieces (`comparePlanPieces`), else the plan words the live
 * region already uses (`describeChange`).
 */
export function changeWords(prev: PlanScene, next: PlanScene, units: Units): string {
  const parts = partChangeSummary(prev, next);
  if (parts) return parts;
  const pieces = comparePlanPieces(prev, next);
  if (pieces.length === 1) return pieceWords(pieces[0]!);
  if (pieces.length > 1) return `${pieceWords(pieces[0]!)} and ${pieces.length - 1} more`;
  return describeChange(prev, next, analysisOf(prev), analysisOf(next), units) ?? 'Plan changed';
}

/**
 * The rows, newest first: undone changes (newest undone first) above the changes in force.
 * `stamps` holds when each entry became the present one. `limit` keeps the newest rows only.
 */
export function historyRows(
  h: DesignHistory,
  units: Units,
  stamps: WeakMap<DesignState, number>,
  limit = Infinity,
): HistoryRow[] {
  const states = [...h.past, h.present, ...h.future];
  const now = h.past.length;
  const rows: HistoryRow[] = [];
  for (let i = states.length - 2; i >= 0 && rows.length < limit; i--) {
    const prev = states[i]!;
    const next = states[i + 1]!;
    const done = i < now;
    rows.push({
      index: i,
      words: prev.plan === next.plan ? 'Locks changed' : changeWords(prev.plan, next.plan, units),
      at: stamps.get(next) ?? null,
      done,
      steps: done ? now - i : -(i - now + 1),
    });
  }
  return rows;
}

/** The entry just before a row's change (its "before" for compare). */
export function entryBefore(h: DesignHistory, index: number): DesignState | null {
  return [...h.past, h.present, ...h.future][index] ?? null;
}

/** Undo (positive) or redo (negative) `steps` times in one history update. */
export function stepHistory(
  h: DesignHistory,
  steps: number,
  undo: (h: DesignHistory) => DesignHistory,
  redo: (h: DesignHistory) => DesignHistory,
): DesignHistory {
  let out = h;
  for (let i = 0; i < Math.abs(steps); i++) out = steps > 0 ? undo(out) : redo(out);
  return out;
}

/** "14:05" in the person's locale, for a row's time. */
export const timeText = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
