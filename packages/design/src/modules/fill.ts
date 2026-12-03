import type { CabinetModuleKind, PlanCabinetModule, PlanCabinetRun } from '@tatva/contracts';
import { splitSections } from './wardrobe';
import { CABINET_FIGURES, MODULE_LIBRARY, tierWidths, type CabinetTier } from './library';

/**
 * Scenario 2 W3.03: the run filler, a small rule solver (no general constraint solver). The fixed
 * modules of a run (sink, hob, corner, tall, housing, drawer unit, open space) keep their places;
 * the spans between them are filled with the tier's library widths plus at most two fillers per
 * span within the filler limits. A span that cannot close hands its length to the next span by
 * sliding the next fixed module (never a corner) towards the run start. Deterministic: fewest
 * fillers' width first, then fewest modules, widest first.
 */

export interface FixedModule {
  id?: string;
  kind: CabinetModuleKind;
  start_mm: number;
  width_mm: number;
}

export interface FillOutcome {
  modules: PlanCabinetModule[];
  /** Sum of widths equals the run length. */
  closed: boolean;
  /** Why the run did not close (null when it did). */
  reason: 'too_short' | 'cannot_close' | null;
  /** Length left open at the end of the run when it could not close (mm). */
  open_mm: number;
}

const STEP = 50;
const FMIN = CABINET_FIGURES.filler_min_mm.value;
const FMAX = CABINET_FIGURES.filler_max_mm.value;
const NMAX = CABINET_FIGURES.fillers_per_span_max.value;

/** Fewest modules for a length of k steps (Infinity when it cannot be made), per tier. */
const counts = new Map<CabinetTier, number[]>();
function minCounts(tier: CabinetTier, k: number): number[] {
  let c = counts.get(tier);
  if (c && c.length > k) return c;
  const steps = tierWidths(tier).map((w) => w / STEP);
  c = [0];
  for (let i = 1; i <= Math.max(k, 400); i++) {
    let best = Infinity;
    for (const s of steps) if (s <= i && c[i - s]! + 1 < best) best = c[i - s]! + 1;
    c.push(best);
  }
  counts.set(tier, c);
  return c;
}

/** Library widths adding up to `len` exactly (a multiple of 50), widest first; null if none. */
function widthsFor(tier: CabinetTier, len: number): number[] | null {
  if (len % STEP !== 0) return null;
  const k = len / STEP;
  const c = minCounts(tier, k);
  if (!Number.isFinite(c[k]!)) return null;
  const out: number[] = [];
  let i = k;
  while (i > 0) {
    const w = tierWidths(tier).find((x) => x / STEP <= i && c[i - x / STEP] === c[i]! - 1)!;
    out.push(w);
    i -= w / STEP;
  }
  return out;
}

/**
 * One free span: library widths plus fillers (each within the limits, at most two). `between`
 * says the span lies between two fixed modules, where fillers alone may close it.
 */
export function fillSpan(
  tier: CabinetTier,
  span: number,
  between = false,
): { widths: number[]; fillers: number[] } | null {
  if (span === 0) return { widths: [], fillers: [] };
  for (let f = span % STEP; f <= Math.min(span, NMAX * FMAX); f += STEP) {
    if (f > 0 && f < FMIN) continue;
    const n = f === 0 ? 0 : f <= FMAX ? 1 : 2;
    const fillers = n === 0 ? [] : n === 1 ? [f] : [Math.floor(f / 2), f - Math.floor(f / 2)];
    if (fillers.some((x) => x < FMIN || x > FMAX)) continue;
    const rest = span - f;
    if (rest === 0) {
      if (between || n === 0) return { widths: [], fillers };
      continue;
    }
    const widths = widthsFor(tier, rest);
    if (widths) return { widths, fillers };
  }
  return null;
}

/** The smallest refillable module of a tier: a run shorter than this is too short. */
export function smallestModule(tier: CabinetTier): number {
  return Math.min(...tierWidths(tier));
}

/** A new module id for the run, not yet used (`<run>-m<n>`, n from 1). */
function idMaker(runId: string, used: Set<string>): () => string {
  let n = 0;
  return () => {
    for (;;) {
      n += 1;
      const id = `${runId.slice(0, 30)}-m${n}`;
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
    }
  };
}

/**
 * Fills a run around its fixed modules. `fixed` positions are along the run from its start; a
 * fixed module may slide towards the start to let a span close (never a corner unit).
 */
export function fillModules(
  runId: string,
  tier: CabinetTier,
  length: number,
  fixed: readonly FixedModule[],
): FillOutcome {
  const first = fillPass(runId, tier, length, fixed);
  if (first.closed || first.reason === 'too_short') return first;
  // Second try: the movable fixed modules packed towards the start in order (corners stay), so
  // the free length gathers in the last span(s).
  let t = 0;
  const packed = [...fixed]
    .sort((x, y) => x.start_mm - y.start_mm)
    .map((f) => {
      const start = f.kind === 'corner_base' ? Math.max(f.start_mm, t) : t;
      t = start + f.width_mm;
      return { ...f, start_mm: start };
    });
  const second = fillPass(runId, tier, length, packed);
  return second.closed ? second : first;
}

function fillPass(
  runId: string,
  tier: CabinetTier,
  length: number,
  fixed: readonly FixedModule[],
): FillOutcome {
  const nextId = idMaker(runId, new Set(fixed.flatMap((f) => (f.id ? [f.id] : []))));
  if (fixed.length === 0 && length < smallestModule(tier))
    return { modules: [], closed: false, reason: 'too_short', open_mm: length };
  const refill: CabinetModuleKind = tier === 'wall' ? 'wall' : 'base';
  const sorted = [...fixed].sort((a, b) => a.start_mm - b.start_mm);
  const out: PlanCabinetModule[] = [];
  let t = 0;
  const place = (span: number, between: boolean): boolean => {
    const fit = fillSpan(tier, span, between);
    if (!fit) return false;
    const [first, second] = fit.fillers;
    const add = (kind: CabinetModuleKind, w: number) =>
      out.push({ id: nextId(), kind, width_mm: w });
    if (second !== undefined) add('filler', first!);
    for (const w of fit.widths) add(refill, w);
    if (second !== undefined) add('filler', second);
    else if (first !== undefined) add('filler', first);
    return true;
  };
  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i]!;
    const gap = Math.max(0, f.start_mm - t);
    // A span that cannot close: the fixed module slides to the span start, and its length joins
    // the next span (a corner unit never moves).
    if (place(gap, i > 0)) t += gap;
    else if (f.kind === 'corner_base')
      return { modules: out, closed: false, reason: 'cannot_close', open_mm: gap };
    out.push({ id: f.id ?? nextId(), kind: f.kind, width_mm: f.width_mm });
    t += f.width_mm;
  }
  const tail = length - t;
  if (tail >= 0 && place(tail, sorted.length > 0))
    return { modules: out, closed: true, reason: null, open_mm: 0 };
  return { modules: out, closed: false, reason: 'cannot_close', open_mm: tail };
}

/** The fixed modules of a stored run, at their positions (refillable kinds are left out). */
export function fixedOf(run: PlanCabinetRun): FixedModule[] {
  const out: FixedModule[] = [];
  let t = 0;
  for (const m of run.modules) {
    if (!MODULE_LIBRARY[m.kind].refillable)
      out.push({ id: m.id, kind: m.kind, start_mm: t, width_mm: m.width_mm });
    t += m.width_mm;
  }
  return out;
}

/** "Fill with modules" on a stored run: keeps its fixed modules, refills everything else. */
export function fillRun(run: PlanCabinetRun): FillOutcome & { run: PlanCabinetRun } {
  if (run.family === 'wardrobe') return splitSections(run);
  const fixed = fixedOf(run).filter((f) => f.start_mm + f.width_mm <= run.length_mm);
  const outcome = fillModules(run.id, run.tier, run.length_mm, fixed);
  return { ...outcome, run: { ...run, modules: outcome.modules } };
}
