import type { PlanScene } from '@tatva/contracts';
import type { LabelOpeningKind } from './labels';

/**
 * DS-022 benchmark layouts, in millimetres. A layout is frozen as JSON in
 * `packages/design/benchmark/recognition-v0/layouts/` when the set is generated, so later changes
 * to `generatePlans` never change the benchmark.
 */

export type Pt = [number, number];

export interface BenchLayoutWall {
  a: Pt;
  b: Pt;
  thickness_mm: number;
  exterior: boolean;
}

export interface BenchLayoutOpening {
  wall: number;
  kind: LabelOpeningKind;
  /** From the wall's `a` end to the opening's centre. */
  offset_mm: number;
  width_mm: number;
  swing: 'left' | 'right' | 'sliding' | 'none';
  side: 1 | -1;
}

export interface BenchLayout {
  id: string;
  /** Where the layout came from (generatePlans brief and variant, or hand-written). */
  source: string;
  walls: BenchLayoutWall[];
  openings: BenchLayoutOpening[];
  rooms: { name: string; at: Pt }[];
}

/** Reads a `PlanScene` (first level) into a benchmark layout. */
export function layoutFromScene(id: string, source: string, scene: PlanScene): BenchLayout {
  const level = scene.levels[0]?.id;
  const node = new Map(scene.nodes.map((n) => [n.id, n]));
  const walls: BenchLayoutWall[] = [];
  const index = new Map<string, number>();
  for (const w of scene.walls) {
    const a = node.get(w.a);
    const b = node.get(w.b);
    if (!a || !b || a.level_id !== level) continue;
    index.set(w.id, walls.length);
    walls.push({
      a: [a.x_mm, a.y_mm],
      b: [b.x_mm, b.y_mm],
      thickness_mm: w.thickness_mm,
      exterior: w.kind === 'exterior',
    });
  }
  const openings: BenchLayoutOpening[] = [];
  for (const o of scene.openings) {
    const wi = index.get(o.wall_id);
    if (wi === undefined) continue;
    openings.push({
      wall: wi,
      kind: o.kind,
      offset_mm: o.offset_mm,
      width_mm: o.width_mm,
      swing: o.swing,
      side: o.side,
    });
  }
  const rooms = scene.rooms
    .filter((r) => r.level_id === level)
    .map((r) => ({ name: r.name, at: [r.anchor.x_mm, r.anchor.y_mm] as Pt }));
  return { id, source, walls, openings, rooms };
}

/** A straight run of wall: the label unit (D-DS-075). */
export interface WallRun {
  a: Pt;
  b: Pt;
  thickness_mm: number;
  exterior: boolean;
}

export interface RunOpening {
  run: number;
  kind: LabelOpeningKind;
  centre: Pt;
  /** Distance from the run's `a` end to the centre. */
  along_mm: number;
  width_mm: number;
  swing: BenchLayoutOpening['swing'];
  side: 1 | -1;
  /** Unit normal on the opening's `side`, in layout coordinates. */
  normal: Pt;
}

/**
 * Merges collinear walls of one thickness that touch or overlap into maximal straight runs. A run
 * continues through openings and T-junctions and ends at a corner, a free end, or a change of
 * direction or thickness. Openings are moved onto the run that holds them.
 */
export function wallRuns(layout: BenchLayout): { runs: WallRun[]; openings: RunOpening[] } {
  type Item = { wall: number; ux: number; uy: number; c: number; t0: number; t1: number };
  const items: Item[] = layout.walls.map((w, i) => {
    let dx = w.b[0] - w.a[0];
    let dy = w.b[1] - w.a[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    if (dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0)) {
      dx = -dx;
      dy = -dy;
    }
    const ta = w.a[0] * dx + w.a[1] * dy;
    const tb = w.b[0] * dx + w.b[1] * dy;
    return {
      wall: i,
      ux: dx,
      uy: dy,
      c: -dy * w.a[0] + dx * w.a[1],
      t0: Math.min(ta, tb),
      t1: Math.max(ta, tb),
    };
  });
  const groups: Item[][] = [];
  for (const it of items) {
    const w = layout.walls[it.wall]!;
    const g = groups.find((gr) => {
      const f = gr[0]!;
      const fw = layout.walls[f.wall]!;
      return (
        Math.abs(f.ux - it.ux) < 1e-6 &&
        Math.abs(f.uy - it.uy) < 1e-6 &&
        Math.abs(f.c - it.c) < 1 &&
        fw.thickness_mm === w.thickness_mm
      );
    });
    if (g) g.push(it);
    else groups.push([it]);
  }
  const runs: WallRun[] = [];
  const runOf = new Map<number, { run: number; t0: number }>();
  for (const g of groups) {
    g.sort((p, q) => p.t0 - q.t0 || p.wall - q.wall);
    let cur: { t0: number; t1: number; members: Item[] } | null = null;
    const flush = () => {
      if (!cur) return;
      const f = cur.members[0]!;
      const at = (t: number): Pt => [
        Math.round((f.ux * t - f.uy * f.c) * 1000) / 1000,
        Math.round((f.uy * t + f.ux * f.c) * 1000) / 1000,
      ];
      const w = layout.walls[f.wall]!;
      const r = runs.length;
      runs.push({
        a: at(cur.t0),
        b: at(cur.t1),
        thickness_mm: w.thickness_mm,
        exterior: cur.members.some((m) => layout.walls[m.wall]!.exterior),
      });
      for (const m of cur.members) runOf.set(m.wall, { run: r, t0: cur.t0 });
    };
    for (const it of g) {
      if (cur && it.t0 <= cur.t1 + 1) {
        cur.t1 = Math.max(cur.t1, it.t1);
        cur.members.push(it);
      } else {
        flush();
        cur = { t0: it.t0, t1: it.t1, members: [it] };
      }
    }
    flush();
  }
  const openings: RunOpening[] = [];
  for (const o of layout.openings) {
    const w = layout.walls[o.wall];
    const ro = runOf.get(o.wall);
    if (!w || !ro) continue;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    const ux = (w.b[0] - w.a[0]) / len;
    const uy = (w.b[1] - w.a[1]) / len;
    const centre: Pt = [w.a[0] + ux * o.offset_mm, w.a[1] + uy * o.offset_mm];
    const run = runs[ro.run]!;
    const along = Math.hypot(centre[0] - run.a[0], centre[1] - run.a[1]);
    // `side` 1 is left of the wall's a to b direction (DS plan model).
    const normal: Pt = [-uy * o.side, ux * o.side];
    // Swing is relative to the wall's own direction; flip it when the run points the other way.
    const runUx =
      (run.b[0] - run.a[0]) / (Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]) || 1);
    const runUy =
      (run.b[1] - run.a[1]) / (Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]) || 1);
    const flipped = ux * runUx + uy * runUy < 0;
    const swing =
      flipped && (o.swing === 'left' || o.swing === 'right')
        ? o.swing === 'left'
          ? 'right'
          : 'left'
        : o.swing;
    openings.push({
      run: ro.run,
      kind: o.kind,
      centre,
      along_mm: along,
      width_mm: o.width_mm,
      swing,
      side: o.side,
      normal,
    });
  }
  return { runs, openings };
}

const E = 230;
const I = 115;
const ext = (a: Pt, b: Pt): BenchLayoutWall => ({ a, b, thickness_mm: E, exterior: true });
const int = (a: Pt, b: Pt): BenchLayoutWall => ({ a, b, thickness_mm: I, exterior: false });
const door = (wall: number, offset_mm: number, width_mm = 900, side: 1 | -1 = 1) =>
  ({ wall, kind: 'door', offset_mm, width_mm, swing: 'left', side }) as BenchLayoutOpening;
const win = (wall: number, offset_mm: number, width_mm = 1200) =>
  ({ wall, kind: 'window', offset_mm, width_mm, swing: 'none', side: 1 }) as BenchLayoutOpening;

/**
 * Hand-written layouts with diagonal walls (the PS-1 finder only looks for horizontal and
 * vertical walls). Written by Tatva for DS-022.
 */
export const HAND_LAYOUTS: BenchLayout[] = [
  {
    id: 'hand-chamfer-2bhk',
    source: 'hand-written (DS-022): 2BHK with a 45 degree chamfered corner',
    walls: [
      ext([0, 0], [8000, 0]),
      ext([8000, 0], [10000, 2000]),
      ext([10000, 2000], [10000, 9000]),
      ext([10000, 9000], [0, 9000]),
      ext([0, 9000], [0, 0]),
      int([4500, 0], [4500, 9000]),
      int([0, 4500], [4500, 4500]),
      int([4500, 5000], [10000, 5000]),
    ],
    openings: [
      door(3, 2000, 1000),
      win(0, 2200, 1500),
      win(1, 1414, 1200),
      win(2, 5000, 1500),
      door(5, 3500, 900, -1),
      door(5, 7000, 900, 1),
      door(6, 2500, 800),
      door(7, 2000, 900, -1),
    ],
    rooms: [
      { name: 'BEDROOM', at: [2000, 2000] },
      { name: 'KITCHEN', at: [2000, 6500] },
      { name: 'LIVING', at: [7000, 2500] },
      { name: 'BEDROOM', at: [7000, 7000] },
    ],
  },
  {
    id: 'hand-bay-3room',
    source: 'hand-written (DS-022): three rooms with a canted bay at the front',
    walls: [
      ext([0, 0], [9000, 0]),
      ext([9000, 0], [9000, 6000]),
      ext([9000, 6000], [7500, 7500]),
      ext([7500, 7500], [1500, 7500]),
      ext([1500, 7500], [0, 6000]),
      ext([0, 6000], [0, 0]),
      int([4500, 0], [4500, 7500]),
      int([0, 3500], [4500, 3500]),
    ],
    openings: [
      win(0, 2200, 1200),
      win(0, 6800, 1500),
      win(2, 1060, 900),
      door(3, 3000, 1000, -1),
      win(4, 1060, 900),
      door(6, 5500, 900, 1),
      door(7, 3000, 800, 1),
    ],
    rooms: [
      { name: 'STUDY', at: [2000, 1700] },
      { name: 'LIVING', at: [6700, 3500] },
      { name: 'BEDROOM', at: [2000, 5500] },
    ],
  },
  {
    id: 'hand-sloped-roof-edge',
    source: 'hand-written (DS-022): two rooms under a 27 degree sloping outer wall',
    walls: [
      ext([0, 0], [8000, 0]),
      ext([8000, 0], [8000, 5000]),
      ext([8000, 5000], [4000, 7000]),
      ext([4000, 7000], [0, 7000]),
      ext([0, 7000], [0, 0]),
      int([4000, 0], [4000, 7000]),
      int([0, 3000], [4000, 3000]),
    ],
    openings: [
      win(0, 2000, 1200),
      win(1, 2500, 1500),
      win(2, 2236, 1200),
      door(3, 2000, 1000, -1),
      door(5, 4500, 900, 1),
      door(6, 2000, 800, -1),
    ],
    rooms: [
      { name: 'BATH', at: [2000, 1500] },
      { name: 'HALL', at: [6000, 2500] },
      { name: 'ROOM', at: [2000, 5000] },
    ],
  },
  {
    id: 'hand-studio-diagonal',
    source: 'hand-written (DS-022): studio flat with a diagonal partition',
    walls: [
      ext([0, 0], [6000, 0]),
      ext([6000, 0], [6000, 8000]),
      ext([6000, 8000], [0, 8000]),
      ext([0, 8000], [0, 0]),
      int([0, 5000], [3000, 8000]),
      int([3000, 3000], [6000, 3000]),
      int([3000, 0], [3000, 3000]),
    ],
    openings: [
      win(0, 1500, 1200),
      win(1, 5500, 1500),
      door(2, 2000, 1000),
      win(3, 1500, 1000),
      door(5, 1500, 800, 1),
      door(6, 1500, 800, -1),
    ],
    rooms: [
      { name: 'BATH', at: [4500, 1500] },
      { name: 'STUDIO', at: [3500, 5000] },
      { name: 'KITCHEN', at: [1500, 1500] },
    ],
  },
];
