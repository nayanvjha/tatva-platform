import {
  hitTest,
  coverageEstimate,
  decodeHitGrid,
  type EditKind,
  type MaskPart,
  type MaskSelection,
  type WorkspaceEdit,
  type WorkspaceProject,
  type WorkspaceSegment,
  type WorkspaceSegments,
  type WorkspaceUses,
} from '@tatva/contracts';
import { t, type WsKey } from './workspace-copy';
import { promptProblem, shortDate } from './workspace-model';

/**
 * ARD 09 (prompt 09, "Frontend app"): the rules of region edit mode on the phone, kept free of React
 * so they are tested directly. The phone keeps its selection as a list of operations (strokes,
 * boxes, tapped objects) in paint order and sends them as vectors (`MaskSelection`, normalised 0 to
 * 1 of the displayed picture); the server builds the mask. Words are the web's (`ws.edit.*`).
 */

// ---- the selection --------------------------------------------------------------------------------

export type Point = readonly [number, number];

/** One step of the selection, in paint order. */
export type MaskOp =
  | { type: 'stroke'; mode: 'paint' | 'erase'; width: number; points: Point[] }
  | { type: 'box'; x: number; y: number; w: number; h: number }
  | { type: 'segment'; runId: string; label: string };

/**
 * Brush sizes for a finger, as a share of the picture's short edge (contracts allow 0.002 to 0.2).
 * On a 360 point wide phone picture Small is about 14 points, Large about 50 (design proposal).
 */
export const BRUSH_SIZES = { small: 0.04, medium: 0.08, large: 0.14 } as const;
export type BrushSize = keyof typeof BRUSH_SIZES;

export const MAX_PARTS = 20;
export const MAX_STROKES_PER_PART = 200;
export const MAX_POINTS = 2000;
/** A new point closer than this (normalised) to the last one is dropped while painting. */
export const MIN_STEP = 0.003;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const round4 = (v: number) => Math.round(v * 10000) / 10000;
export const unitPoint = (x: number, y: number): Point => [round4(clamp01(x)), round4(clamp01(y))];

/** Whether a point is far enough from the last one to keep. */
export function keepPoint(last: Point | undefined, p: Point, step = MIN_STEP): boolean {
  if (!last) return true;
  return Math.hypot(p[0] - last[0], p[1] - last[1]) >= step;
}

/**
 * A stroke as the contracts take it: at least 2 points (a tap is a dot: the point twice) and at
 * most 2000 (every other point dropped until it fits; the first and last are always kept).
 */
export function finishStroke(points: readonly Point[], max = MAX_POINTS): Point[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [points[0]!, points[0]!];
  let out = [...points];
  while (out.length > max) {
    const last = out[out.length - 1]!;
    out = out.filter((_, i) => i % 2 === 0);
    if (out[out.length - 1] !== last) out.push(last);
  }
  return out;
}

/** The parts the operations make: neighbouring strokes share one brush part (up to 200 strokes). */
export function opsToParts(ops: readonly MaskOp[]): MaskPart[] {
  const parts: MaskPart[] = [];
  for (const op of ops) {
    if (op.type === 'stroke') {
      if (op.points.length < 2) continue;
      const stroke = {
        mode: op.mode,
        width: op.width,
        points: op.points.map((p) => [p[0], p[1]] as [number, number]),
      };
      const last = parts[parts.length - 1];
      if (last && last.kind === 'brush' && last.strokes.length < MAX_STROKES_PER_PART)
        last.strokes.push(stroke);
      else parts.push({ kind: 'brush', strokes: [stroke] });
    } else if (op.type === 'box') {
      parts.push({ kind: 'box', x: op.x, y: op.y, w: op.w, h: op.h, mode: 'paint' });
    } else {
      parts.push({ kind: 'segment', segment_run_id: op.runId, label: op.label });
    }
  }
  return parts;
}

/** Whether one more operation still fits in 20 parts. */
export function canAdd(ops: readonly MaskOp[], op: MaskOp): boolean {
  return opsToParts([...ops, op]).length <= MAX_PARTS;
}

/** The selection to send: one part as it is, several as a `composite` in paint order; null when none. */
export function opsToSelection(ops: readonly MaskOp[]): MaskSelection | null {
  const parts = opsToParts(ops);
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0]!;
  return { kind: 'composite', parts };
}

/** Something paints (a quick check for the button; the submit check also looks at erasing). */
export const opsPaint = (ops: readonly MaskOp[]) =>
  ops.some((o) => o.type !== 'stroke' || (o.mode === 'paint' && o.points.length >= 2));

/** A box from two corners, inside the picture. */
export function boxFrom(a: Point, b: Point): Extract<MaskOp, { type: 'box' }> {
  const x0 = clamp01(Math.min(a[0], b[0]));
  const y0 = clamp01(Math.min(a[1], b[1]));
  const x1 = clamp01(Math.max(a[0], b[0]));
  const y1 = clamp01(Math.max(a[1], b[1]));
  return { type: 'box', x: round4(x0), y: round4(y0), w: round4(x1 - x0), h: round4(y1 - y0) };
}

/** Labels of the tapped objects in the selection. */
export const selectedLabels = (ops: readonly MaskOp[]) =>
  ops.flatMap((o) => (o.type === 'segment' ? [o.label] : []));

/** Tap an object again to drop it; tap a new one to add it. */
export function toggleSegment(ops: readonly MaskOp[], runId: string, label: string): MaskOp[] {
  if (ops.some((o) => o.type === 'segment' && o.label === label))
    return ops.filter((o) => !(o.type === 'segment' && o.label === label));
  const op: MaskOp = { type: 'segment', runId, label };
  return canAdd(ops, op) ? [...ops, op] : [...ops];
}

/** Decoded hit grids, once per segment run. */
const decoded = new WeakMap<WorkspaceSegment['hit_grid'], Uint8Array>();
const bitsOf = (g: WorkspaceSegment['hit_grid']) => {
  let b = decoded.get(g);
  if (!b) {
    b = decodeHitGrid(g);
    decoded.set(g, b);
  }
  return b;
};

/**
 * The object under a tap: of every object whose hit grid covers the point, the one with the
 * smallest box (a cushion on a sofa is the cushion), else null.
 */
export function segmentAt(
  items: readonly WorkspaceSegment[],
  x: number,
  y: number,
): WorkspaceSegment | null {
  let best: WorkspaceSegment | null = null;
  let bestArea = Infinity;
  for (const s of items) {
    if (!hitTest(s.hit_grid, x, y, bitsOf(s.hit_grid))) continue;
    const area = (s.bounds.x1 - s.bounds.x0) * (s.bounds.y1 - s.bounds.y0);
    if (area < bestArea) {
      best = s;
      bestArea = area;
    }
  }
  return best;
}

/**
 * The on cells of a hit grid as one SVG path in a `w` x `h` frame: one rectangle per run of on
 * cells in a row (the tint of a tapped object).
 */
export function hitGridPath(grid: WorkspaceSegment['hit_grid'], w: number, h: number): string {
  const bits = bitsOf(grid);
  const cw = w / grid.cols;
  const ch = h / grid.rows;
  const out: string[] = [];
  for (let r = 0; r < grid.rows; r++) {
    let c = 0;
    while (c < grid.cols) {
      if (bits[r * grid.cols + c] !== 1) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < grid.cols && bits[r * grid.cols + c] === 1) c += 1;
      const x = Math.round(start * cw * 10) / 10;
      const y = Math.round(r * ch * 10) / 10;
      const ww = Math.round((c - start) * cw * 10) / 10;
      const hh = Math.round(ch * 10) / 10;
      out.push(`M${x} ${y}h${ww}v${hh}h${-ww}z`);
    }
  }
  return out.join('');
}

/**
 * Whether the selection ends up covering nothing (painted and then all erased). Sampled on a coarse
 * grid once, when "Make this change" is pressed; the server checks the real mask.
 */
export function selectionCoversNothing(
  ops: readonly MaskOp[],
  aspect: number,
  segments: readonly WorkspaceSegment[],
): boolean {
  const sel = opsToSelection(ops);
  if (!sel) return true;
  const byLabel = new Map(segments.map((s) => [s.label, s]));
  return (
    coverageEstimate(sel, {
      aspect,
      grid: 48,
      lookup: {
        hit: (part, x, y) => {
          const s = part.label ? byLabel.get(part.label) : undefined;
          return s ? hitTest(s.hit_grid, x, y, bitsOf(s.hit_grid)) : false;
        },
      },
    }) === 0
  );
}

// ---- segments --------------------------------------------------------------------------------------

export type SegmentsView = 'off' | 'not_set_up' | 'none' | 'loading' | 'ready' | 'failed';

/** Tap-to-select for the version being edited; objects of another version count as none asked. */
export function segmentsView(
  segments: WorkspaceSegments | undefined,
  versionId: string,
): SegmentsView {
  if (!segments) return 'off';
  const { state } = segments;
  if (state === 'off' || state === 'not_set_up') return state;
  if (segments.version_id !== null && segments.version_id !== versionId) return 'none';
  return state;
}

// ---- edits on the project ------------------------------------------------------------------------

export { activeEditOf, editActive, editsBusy, editsNewestFirst } from './workspace-model';

const STAGE_KEYS: Record<string, WsKey> = {
  queued: 'ws.edit.stage.queued',
  preparing_mask: 'ws.edit.stage.preparing_mask',
  calling_provider: 'ws.edit.stage.calling_provider',
  compositing: 'ws.edit.stage.compositing',
  checking: 'ws.edit.stage.checking',
  saving: 'ws.edit.stage.saving',
};

/** The real stage line of an edit in progress (no percentage, no timer). */
export function editStageLine(e: Pick<WorkspaceEdit, 'stage'>): string {
  return t(STAGE_KEYS[e.stage] ?? 'ws.edit.stage.queued');
}

const FAILURE_KEYS: Record<string, WsKey> = {
  INPUT_REJECTED: 'ws.edit.provider_refused',
  PROVIDER_BAD_REQUEST: 'ws.edit.provider_refused',
  POLICY_BLOCKED: 'ws.edit.blocked',
  CHECK_FAILED: 'ws.edit.check_failed',
};

/** Why a finished edit made nothing (any other code reads "That took too long. Try again."). */
export function editFailureLine(e: Pick<WorkspaceEdit, 'failure_code'>): string {
  return t((e.failure_code && FAILURE_KEYS[e.failure_code]) || 'ws.edit.try_again');
}

/**
 * Whether "Nothing was used up." is added: only when the use came back and the reason line does not
 * already say so (the refused, blocked and check-failed lines end with it).
 */
export function editNothingUsed(e: Pick<WorkspaceEdit, 'failure_code' | 'use_returned'>): boolean {
  return e.use_returned && !(e.failure_code && FAILURE_KEYS[e.failure_code]);
}

export const editFailed = (e: Pick<WorkspaceEdit, 'status'>) =>
  e.status === 'failed' || e.status === 'refused' || e.status === 'cancelled';

// ---- uses and refusals -----------------------------------------------------------------------------

/** "Uses 1 of N left until <date>" from `edit_uses`; never invented. */
export function editUsesLine(uses: WorkspaceUses | null | undefined): string | null {
  if (!uses || uses.remaining === undefined || uses.remaining === 0) return null;
  return uses.reset_at
    ? t('ws.edit.uses', { remaining: uses.remaining, date: shortDate(uses.reset_at) })
    : t('ws.edit.uses_no_date', { remaining: uses.remaining });
}

export const limitLine = (resetAt: string | null) =>
  resetAt ? t('ws.edit.limit', { date: shortDate(resetAt) }) : t('ws.err.ai_limit_reached_no_date');

export type EditRefusal =
  | { kind: 'not_set_up'; text: string }
  | { kind: 'consent'; text: string }
  | { kind: 'limit'; resetAt: string | null; text: string }
  | { kind: 'busy'; text: string }
  | { kind: 'network'; text: string }
  | { kind: 'message'; text: string };

const ruleOf = (details: Record<string, unknown>): string | null => {
  for (const k of ['issues', 'fields']) {
    const list = details[k];
    if (!Array.isArray(list)) continue;
    for (const item of list as unknown[]) {
      const rule = (item as { rule?: unknown } | null)?.rule;
      if (typeof rule === 'string') return rule;
    }
  }
  return null;
};

/** What a refused `POST .../edits` (or `.../segments`) means (the ARD 09 error table). */
export function editRefusalOf(r: {
  status: number;
  code: string;
  details: Record<string, unknown>;
}): EditRefusal {
  if (r.status === 0) return { kind: 'network', text: t('ws.err.network') };
  switch (r.code) {
    case 'AI_DISABLED':
      return { kind: 'not_set_up', text: t('ws.edit.not_set_up') };
    case 'AI_CONSENT_REQUIRED':
      return { kind: 'consent', text: t('ws.edit.consent') };
    case 'AI_LIMIT_REACHED': {
      const at = typeof r.details.reset_at === 'string' ? r.details.reset_at : null;
      return { kind: 'limit', resetAt: at, text: limitLine(at) };
    }
    case 'AI_RUN_IN_PROGRESS':
      return { kind: 'busy', text: t('ws.edit.busy') };
    case 'VALIDATION_FAILED': {
      const rule = ruleOf(r.details);
      if (rule === 'selection_required' || rule === 'mask_empty')
        return { kind: 'message', text: t('ws.edit.select_first') };
      if (rule === 'mask_size_mismatch')
        return { kind: 'message', text: t('ws.edit.mask_invalid') };
      if (rule === 'mask_too_large_for_local')
        return { kind: 'message', text: t('ws.edit.mask_too_large') };
      return { kind: 'message', text: t('ws.err.validation_failed') };
    }
    case 'NOT_FOUND':
      return { kind: 'message', text: t('ws.err.not_found') };
    default:
      return {
        kind: 'message',
        text: r.status === 404 ? t('ws.err.not_found') : t('ws.err.unknown'),
      };
  }
}

// ---- the edit bar ----------------------------------------------------------------------------------

export const EDIT_KINDS: readonly EditKind[] = [
  'material',
  'colour',
  'replace',
  'remove',
  'add',
  'lighting',
];

export interface EditBarInput {
  kind: EditKind;
  instruction: string;
  max: number;
  /** Something is selected (painted, boxed or tapped). */
  hasSelection: boolean;
  online: boolean;
  /** `edits_state` is `not_set_up`, or the server said `AI_DISABLED`. */
  notSetUp: boolean;
  /** The press is waiting for the server's answer. */
  sending: boolean;
  /** An edit of this project is queued or running, or the server said 409. */
  busy: boolean;
  /** 429, or `edit_uses.remaining` is 0. */
  limit: { resetAt: string | null } | null;
  uses: WorkspaceUses | null;
  /** The last press failed with no answer: the button resends the same press. */
  retry: boolean;
}

export interface EditBarState {
  label: string;
  disabled: boolean;
  /** The one line under the button: the reason when it cannot run, else the uses line. */
  line: string | null;
  /** The scope line: the whole picture for Lighting without a selection, else the rest is kept. */
  scope: string;
  /** The selection goes with the request (not for Lighting with nothing selected). */
  local: boolean;
}

/** "Make this change": the first rule that applies wins (as the web bar). */
export function editBarState(i: EditBarInput): EditBarState {
  const local = i.hasSelection;
  const scope = local ? t('ws.edit.rest_kept') : t('ws.edit.whole_scope');
  const label = i.sending
    ? t('ws.edit.submitting')
    : i.retry
      ? t('ws.edit.retry')
      : t('ws.edit.apply');
  const off = (line: string): EditBarState => ({ label, disabled: true, line, scope, local });
  if (!i.online) return off(t('ws.edit.offline'));
  if (i.notSetUp) return off(t('ws.edit.not_set_up'));
  if (i.sending) return off(t('ws.edit.submitting'));
  if (i.busy) return off(t('ws.edit.busy'));
  const limitAt = i.limit
    ? i.limit.resetAt
    : i.uses?.remaining === 0
      ? (i.uses.reset_at ?? null)
      : undefined;
  if (limitAt !== undefined) return off(limitLine(limitAt));
  if (!i.hasSelection && i.kind !== 'lighting') return off(t('ws.edit.select_first'));
  const text = i.instruction.trim();
  if (!text) return off(t('ws.edit.instruction'));
  const problem = promptProblem(i.instruction, i.max);
  if (problem === 'over') return off(t('ws.describe.over', { max: i.max }));
  if (problem === 'markup') return off(t('ws.err.validation_failed'));
  return { label, disabled: false, line: editUsesLine(i.uses), scope, local };
}
