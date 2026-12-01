import { pointInPolygon, type Point } from '../geometry';
import type { PlanAnalysis } from './analyse';
import type { FigureBasis } from './india/sources';
import { KITCHEN_FIGURES } from './india';
import type { CounterRun, KitchenCandidate, WorkPoint } from './kitchen';

/**
 * IE-M1g (Interior Design Intelligence Engine, gap 3 of `07-GEOMETRY-AND-SCENE-ENGINE.md`): the
 * base-cabinet module grid of one kitchen layout candidate (DS-052). Each counter run is cut into
 * modules: the sink and hob bases and the tall fridge unit at the candidate's work points, a blind
 * corner where two runs meet, then standard-width drawer bases, and a filler for what is left.
 * Every millimetre of every run is accounted for: the module widths of a run add up to its length
 * exactly, and nothing is stretched or shrunk to fit. Pure and deterministic; computed, never
 * stored (the plan has no kitchen fixtures yet, D-DS-282). Wall cabinets are not placed here.
 */

const assume = (reason: string): FigureBasis => ({ source_id: 'tatva-assumption', reason });

export const KITCHEN_MODULE_FIGURES = {
  /** Base-cabinet widths tried, widest first, for the space between fixed modules. */
  base_widths_mm: {
    value: [900, 750, 600, 450, 300],
    unit: 'mm',
    basis: assume(
      'a common modular-kitchen width series in 150 mm steps; no maker sheet read. Real modules come from the catalogue',
    ),
  },
} as const;

export type KitchenModuleKind =
  'sink_base' | 'hob_base' | 'fridge_tall' | 'corner_blind' | 'drawer_base' | 'filler';

export interface KitchenModule {
  kind: KitchenModuleKind;
  /** Index of the counter run in the candidate. */
  run: number;
  /** Along the run's wall face from its first corner (mm). */
  start_mm: number;
  width_mm: number;
}

export interface KitchenModuleGrid {
  modules: KitchenModule[];
  /** Per run: the run length and the sum of its module widths (always equal). */
  runs: { length_mm: number; modules_mm: number }[];
  filler_mm: number;
  /** Work modules slid off a corner or another module, and by how much (mm). */
  moved: { kind: KitchenModuleKind; run: number; moved_mm: number }[];
  /** Work modules moved to another counter because theirs was too short (to its far end). */
  relocated: { kind: KitchenModuleKind; from_run: number; to_run: number }[];
  /** Why the grid could not be made (null when it was). */
  reason: string | null;
}

const WIDTH: Record<'sink' | 'hob' | 'fridge', number> = {
  sink: KITCHEN_FIGURES.sink_width_mm.value,
  hob: KITCHEN_FIGURES.hob_width_mm.value,
  fridge: KITCHEN_FIGURES.fridge_width_mm.value,
};
const KIND: Record<WorkPoint['kind'], KitchenModuleKind> = {
  sink: 'sink_base',
  hob: 'hob_base',
  fridge: 'fridge_tall',
};

interface Axis {
  o: Point;
  dir: Point;
  inward: Point;
  len: number;
}

/** The run's wall face as an axis (poly is the wall face, then the counter front). */
function axisOf(run: CounterRun): Axis | null {
  const [a, b, c] = run.poly;
  if (!a || !b || !c) return null;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len <= 0) return null;
  const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const side = (c.x - b.x) * -dir.y + (c.y - b.y) * dir.x;
  const inward = side >= 0 ? { x: -dir.y, y: dir.x } : { x: dir.y, y: -dir.x };
  return { o: a, dir, inward, len };
}

const at = (ax: Axis, t: number, n: number): Point => ({
  x: ax.o.x + ax.dir.x * t + ax.inward.x * n,
  y: ax.o.y + ax.dir.y * t + ax.inward.y * n,
});

/** Fills a free span with standard widths, widest first; what is left is one filler. */
function fill(run: number, from: number, to: number, out: KitchenModule[]): number {
  let t = from;
  let left = Math.round(to - from);
  for (const w of KITCHEN_MODULE_FIGURES.base_widths_mm.value)
    while (left >= w) {
      out.push({ kind: 'drawer_base', run, start_mm: Math.round(t), width_mm: w });
      t += w;
      left -= w;
    }
  if (left > 0) out.push({ kind: 'filler', run, start_mm: Math.round(t), width_mm: left });
  return left;
}

/** The module grid of one fitting candidate. */
export function kitchenModuleGrid(candidate: KitchenCandidate): KitchenModuleGrid {
  const none = (reason: string): KitchenModuleGrid => ({
    modules: [],
    runs: [],
    filler_mm: 0,
    moved: [],
    relocated: [],
    reason,
  });
  if (!candidate.fits || candidate.runs.length === 0)
    return none('The layout does not fit this room.');
  const D = KITCHEN_FIGURES.counter_depth_mm.value;
  const axes = candidate.runs.map(axisOf);
  if (axes.some((a) => a === null)) return none('A counter run has no shape.');
  const ax = axes as Axis[];

  // Runs do not overlap: the square where two counters meet belongs to one run, and the other run
  // starts at its front. That square is a blind corner when another run lies just in front of it.
  const corner = ax.map((a, i) => {
    const inFront = (t: number) => {
      const probe = at(a, t, D + 10);
      return candidate.runs.some((r, j) => j !== i && pointInPolygon(probe, r.poly));
    };
    return { start: a.len >= D && inFront(D / 2), end: a.len >= D && inFront(a.len - D / 2) };
  });

  const modules: KitchenModule[] = [];
  const moved: KitchenModuleGrid['moved'] = [];
  const runs: KitchenModuleGrid['runs'] = [];
  let filler = 0;

  // Which counter each work point is on (wall runs: at the counter front; an island: its face).
  const assigned = candidate.points.flatMap((p) => {
    for (let i = 0; i < ax.length; i++) {
      const a = ax[i]!;
      const front = candidate.runs[i]!.wall_id === null ? 0 : D;
      const t = (p.at.x - a.o.x) * a.dir.x + (p.at.y - a.o.y) * a.dir.y;
      const n = (p.at.x - a.o.x) * a.inward.x + (p.at.y - a.o.y) * a.inward.y;
      if (t >= 0 && t <= a.len && Math.abs(n - front) <= 1) return [{ kind: p.kind, run: i, t }];
    }
    return [];
  });
  // A counter too short for its work modules gives up the fridge (else its last module) to the
  // wall counter with the most room, at that counter's far end; the move is recorded.
  const cap = ax.map((a, i) => a.len - D * ((corner[i]!.start ? 1 : 0) + (corner[i]!.end ? 1 : 0)));
  const demand = (i: number) =>
    assigned.filter((x) => x.run === i).reduce((s, x) => s + WIDTH[x.kind], 0);
  const relocated: KitchenModuleGrid['relocated'] = [];
  for (let i = 0; i < ax.length; i++) {
    while (demand(i) > cap[i]!) {
      const mine = assigned.filter((x) => x.run === i);
      const give = mine.find((x) => x.kind === 'fridge') ?? mine.at(-1);
      if (!give) break;
      const w = WIDTH[give.kind];
      let best = -1;
      for (let j = 0; j < ax.length; j++) {
        if (j === i || candidate.runs[j]!.wall_id === null) continue;
        const spare = cap[j]! - demand(j);
        if (spare >= w && (best === -1 || spare > cap[best]! - demand(best))) best = j;
      }
      if (best === -1) break;
      relocated.push({ kind: KIND[give.kind], from_run: i, to_run: best });
      give.run = best;
      give.t = ax[best]!.len - (corner[best]!.end ? D : 0) - w / 2;
    }
  }

  for (let i = 0; i < ax.length; i++) {
    const a = ax[i]!;
    const lo = 0;
    const hi = a.len;
    const fixed: KitchenModule[] = [];
    if (corner[i]!.start)
      fixed.push({ kind: 'corner_blind', run: i, start_mm: Math.round(lo), width_mm: D });
    if (corner[i]!.end)
      fixed.push({ kind: 'corner_blind', run: i, start_mm: Math.round(hi - D), width_mm: D });
    for (const p of assigned.filter((x) => x.run === i)) {
      const w = WIDTH[p.kind];
      const s = Math.min(Math.max(p.t - w / 2, lo), hi - w);
      fixed.push({ kind: KIND[p.kind], run: i, start_mm: Math.round(s), width_mm: w });
    }
    fixed.sort((x, y) => x.start_mm - y.start_mm);
    // The work points are defaults (DS-052), so a sink, hob or fridge module that lands on a
    // corner or on another module slides along its own counter to the nearest free place; the
    // distance is recorded. Corners never move. Still overlapping after both passes: refused.
    const wanted = fixed.map((f) => f.start_mm);
    const movable = (f: KitchenModule) => f.kind !== 'corner_blind';
    for (let k = 1; k < fixed.length; k++) {
      const prevEnd = fixed[k - 1]!.start_mm + fixed[k - 1]!.width_mm;
      if (fixed[k]!.start_mm < prevEnd && movable(fixed[k]!)) fixed[k]!.start_mm = prevEnd;
    }
    for (let k = fixed.length - 1; k >= 0; k--) {
      const nextStart = k + 1 < fixed.length ? fixed[k + 1]!.start_mm : Math.round(hi);
      const f = fixed[k]!;
      if (f.start_mm + f.width_mm > nextStart && movable(f)) f.start_mm = nextStart - f.width_mm;
    }
    for (let k = 0; k < fixed.length; k++) {
      const f = fixed[k]!;
      const prevEnd = k > 0 ? fixed[k - 1]!.start_mm + fixed[k - 1]!.width_mm : Math.round(lo);
      if (f.start_mm < prevEnd)
        return none(
          k > 0
            ? `The ${fixed[k - 1]!.kind.replace('_', ' ')} and the ${f.kind.replace('_', ' ')} do not both fit on one counter.`
            : `The ${f.kind.replace('_', ' ')} does not fit on its counter.`,
        );
      if (f.start_mm !== wanted[k])
        moved.push({ kind: f.kind, run: i, moved_mm: Math.abs(f.start_mm - wanted[k]!) });
    }
    let t = Math.round(lo);
    const end = Math.round(hi);
    const out: KitchenModule[] = [];
    for (const f of fixed) {
      if (f.start_mm < t || f.start_mm + f.width_mm > end)
        return none(`The ${f.kind.replace('_', ' ')} does not fit on its counter.`);
      filler += fill(i, t, f.start_mm, out);
      out.push(f);
      t = f.start_mm + f.width_mm;
    }
    filler += fill(i, t, end, out);
    modules.push(...out);
    runs.push({
      length_mm: end - Math.round(lo),
      modules_mm: out.reduce((s, m) => s + m.width_mm, 0),
    });
  }
  return { modules, runs, filler_mm: filler, moved, relocated, reason: null };
}

// Wall cabinets

export type KitchenWallModuleKind = 'wall_unit' | 'chimney' | 'window_gap' | 'filler';

export interface KitchenWallModule {
  kind: KitchenWallModuleKind;
  run: number;
  start_mm: number;
  width_mm: number;
}

export interface KitchenWallGrid {
  modules: KitchenWallModule[];
  /** Per wall run: its length and the sum of its wall module widths (always equal). */
  runs: { run: number; length_mm: number; modules_mm: number }[];
  reason: string | null;
}

/**
 * IE-M1g: wall cabinets over the base grid's wall runs (an island has none). Each window on the
 * run's wall leaves a gap the width of the window, the space over the hob is the chimney (the hob
 * module's width), and the rest is filled from the same width series, with one filler per gap.
 * Widths add up to each run exactly. Needs a grid made from the same candidate.
 */
export function kitchenWallModules(
  candidate: KitchenCandidate,
  grid: KitchenModuleGrid,
  analysis: PlanAnalysis,
): KitchenWallGrid {
  if (grid.reason) return { modules: [], runs: [], reason: grid.reason };
  const modules: KitchenWallModule[] = [];
  const runs: KitchenWallGrid['runs'] = [];
  for (let i = 0; i < candidate.runs.length; i++) {
    const run = candidate.runs[i]!;
    if (run.wall_id === null) continue;
    const a = axisOf(run);
    if (!a) continue;
    const len = Math.round(a.len);
    const fixed: KitchenWallModule[] = [];
    for (const o of analysis.openings) {
      if (o.opening.kind !== 'window' || o.opening.wall_id !== run.wall_id || !o.centre) continue;
      const t = (o.centre.x - a.o.x) * a.dir.x + (o.centre.y - a.o.y) * a.dir.y;
      const s = Math.max(0, Math.round(t - o.opening.width_mm / 2));
      const e = Math.min(len, Math.round(t + o.opening.width_mm / 2));
      if (e > s) fixed.push({ kind: 'window_gap', run: i, start_mm: s, width_mm: e - s });
    }
    const hob = grid.modules.find((m) => m.run === i && m.kind === 'hob_base');
    if (hob)
      fixed.push({ kind: 'chimney', run: i, start_mm: hob.start_mm, width_mm: hob.width_mm });
    fixed.sort((x, y) => x.start_mm - y.start_mm);
    // A window and the chimney cannot share the wall space: the window wins, and the chimney is
    // dropped with the reason (a hood under a window is a design choice for the person).
    const kept: KitchenWallModule[] = [];
    for (const f of fixed) {
      const prev = kept.at(-1);
      if (prev && f.start_mm < prev.start_mm + prev.width_mm) {
        if (f.kind === 'window_gap' && prev.kind === 'window_gap') {
          prev.width_mm =
            Math.max(prev.start_mm + prev.width_mm, f.start_mm + f.width_mm) - prev.start_mm;
          continue;
        }
        if (prev.kind === 'chimney') kept.pop();
        else continue;
      }
      kept.push(f);
    }
    const out: KitchenWallModule[] = [];
    let t = 0;
    const fillWall = (to: number) => {
      const tmp: KitchenModule[] = [];
      fill(i, t, to, tmp);
      for (const m of tmp)
        out.push({
          kind: m.kind === 'filler' ? 'filler' : 'wall_unit',
          run: i,
          start_mm: m.start_mm,
          width_mm: m.width_mm,
        });
    };
    for (const f of kept) {
      fillWall(f.start_mm);
      out.push(f);
      t = f.start_mm + f.width_mm;
    }
    fillWall(len);
    modules.push(...out);
    runs.push({ run: i, length_mm: len, modules_mm: out.reduce((s, m) => s + m.width_mm, 0) });
  }
  return { modules, runs, reason: null };
}

/**
 * The plan footprint of each base module (its run's wall face to the counter front), for drawing
 * on the 2D canvas. A blind corner is the square where two counters meet.
 */
export function kitchenModuleFootprints(
  candidate: KitchenCandidate,
  grid: KitchenModuleGrid,
): { kind: KitchenModuleKind; run: number; poly: Point[] }[] {
  if (grid.reason) return [];
  const D = KITCHEN_FIGURES.counter_depth_mm.value;
  return grid.modules.flatMap((m) => {
    const run = candidate.runs[m.run];
    const a = run ? axisOf(run) : null;
    if (!a) return [];
    const s = m.start_mm;
    const e = m.start_mm + m.width_mm;
    return [
      { kind: m.kind, run: m.run, poly: [at(a, s, 0), at(a, e, 0), at(a, e, D), at(a, s, D)] },
    ];
  });
}
