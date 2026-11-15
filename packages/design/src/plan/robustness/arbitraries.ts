import {
  BudgetBand,
  Facing,
  HomeKind,
  PlanBrief,
  PlanExtra,
  type PlanFloorBrief,
  type PlanOpening,
  PlanPriority,
  PlanScene,
  PlanStairChoice,
  type RoomType,
} from '@tatva/contracts';
import fc from 'fast-check';
import type { PlanCommand } from '../commands';
import { planFrom, type RoomPin, type Seg } from '../fixtures/angled-plans';
import { provenance } from '../model';

/**
 * Seeded random plans for the geometry robustness suite (DS-016). Test data only.
 *
 * Every plan is built straight from wall end points with `planFrom` (no command, so no snapping)
 * and must pass `PlanScene.safeParse` before a property sees it (`parsed`). Coordinates are whole
 * millimetres, as the contract requires.
 *
 * Runs: each property names a default run count and a fixed seed (`runs`, `SEEDS`), so the default
 * test run is the same every time. `PLAN_FUZZ_RUNS=<n>` raises every property to at least n runs
 * for a long local hunt; `PLAN_FUZZ_SEED=<n>` changes the seed. Neither is set in `pnpm check`.
 */

const fuzzRuns = Number(process.env.PLAN_FUZZ_RUNS ?? 0);
const fuzzSeed = process.env.PLAN_FUZZ_SEED;

/** The run count for a property: its default, or `PLAN_FUZZ_RUNS` when that is larger. */
export function runs(defaultRuns: number): number {
  return Number.isFinite(fuzzRuns) && fuzzRuns > defaultRuns ? Math.floor(fuzzRuns) : defaultRuns;
}

/** fast-check options for one property: a fixed seed and the run count. */
export function fcOptions(seed: number, defaultRuns: number): fc.Parameters<unknown> {
  return {
    seed: fuzzSeed !== undefined ? Number(fuzzSeed) : seed,
    numRuns: runs(defaultRuns),
    // The failure prints the seed, the path, the shrunk counterexample and the error (section 12).
    verbose: 0,
    endOnFailure: false,
  };
}

/** The kind of plan a property ran on, for its failure message. */
export interface GeneratedPlan {
  family: string;
  plan: PlanScene;
}

/** Throws with the invariant in a plain sentence and the plan as JSON (test output only). */
export function failWith(sentence: string, plan: PlanScene, detail?: unknown): never {
  const extra = detail === undefined ? '' : `\nDetail: ${JSON.stringify(detail)}`;
  throw new Error(`${sentence}${extra}\nPlan: ${JSON.stringify(plan)}`);
}

/** The plan, checked against the contract: a generator bug must never pass as an engine bug. */
export function parsed(plan: PlanScene, family: string): GeneratedPlan {
  const res = PlanScene.safeParse(plan);
  if (!res.success) {
    throw new Error(
      `Generator "${family}" made a plan the contract refuses: ${res.error.issues
        .slice(0, 3)
        .map((i) => i.message)
        .join('; ')}\nPlan: ${JSON.stringify(plan)}`,
    );
  }
  return { family, plan };
}

const ROOM_TYPES: readonly RoomType[] = [
  'bedroom',
  'living',
  'kitchen',
  'bathroom',
  'dining',
  'study',
  'other',
];

/** Room pins with names and types in a fixed cycle. */
function pins(points: readonly (readonly [number, number])[]): RoomPin[] {
  return points.map((p, i) => ({
    name: `Room ${i + 1}`,
    at: [p[0], p[1]] as const,
    type: ROOM_TYPES[i % ROOM_TYPES.length]!,
  }));
}

/** Drops zero-length segments (a wall needs two different nodes). */
function solid(segs: readonly Seg[]): Seg[] {
  return segs.filter(([ax, ay, bx, by]) => ax !== bx || ay !== by);
}

// ---------------------------------------------------------------------------------------------
// Orthogonal grids: r by c cells of chosen widths and heights (2 to 12 rooms). The exact answer
// is known: one room per cell, each of area width times height.

export interface GridSpec {
  widths: number[];
  heights: number[];
  /** Draw each grid line as one long wall (crossings) instead of one wall per cell side. */
  longLines: boolean;
  origin: [number, number];
}

export const gridSpec: fc.Arbitrary<GridSpec> = fc
  .tuple(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 4 }))
  .filter(([r, c]) => r * c >= 2 && r * c <= 12)
  .chain(([r, c]) =>
    fc.record({
      widths: fc.array(fc.integer({ min: 1_200, max: 6_000 }), { minLength: c, maxLength: c }),
      heights: fc.array(fc.integer({ min: 1_200, max: 6_000 }), { minLength: r, maxLength: r }),
      longLines: fc.boolean(),
      origin: fc.tuple(
        fc.integer({ min: -20_000, max: 20_000 }),
        fc.integer({ min: -20_000, max: 20_000 }),
      ),
    }),
  );

export function gridLines(spec: GridSpec): { xs: number[]; ys: number[] } {
  const xs = [spec.origin[0]];
  for (const w of spec.widths) xs.push(xs[xs.length - 1]! + w);
  const ys = [spec.origin[1]];
  for (const h of spec.heights) ys.push(ys[ys.length - 1]! + h);
  return { xs, ys };
}

export function gridPlanOf(spec: GridSpec): PlanScene {
  const { xs, ys } = gridLines(spec);
  const segs: Seg[] = [];
  if (spec.longLines) {
    for (const y of ys) segs.push([xs[0]!, y, xs[xs.length - 1]!, y]);
    for (const x of xs) segs.push([x, ys[0]!, x, ys[ys.length - 1]!]);
  } else {
    for (const y of ys)
      for (let i = 0; i + 1 < xs.length; i++) segs.push([xs[i]!, y, xs[i + 1]!, y]);
    for (const x of xs)
      for (let j = 0; j + 1 < ys.length; j++) segs.push([x, ys[j]!, x, ys[j + 1]!]);
  }
  const centres: [number, number][] = [];
  for (let j = 0; j + 1 < ys.length; j++)
    for (let i = 0; i + 1 < xs.length; i++)
      centres.push([Math.round((xs[i]! + xs[i + 1]!) / 2), Math.round((ys[j]! + ys[j + 1]!) / 2)]);
  return planFrom(segs, pins(centres), 'Grid');
}

export const gridPlanArb: fc.Arbitrary<GeneratedPlan> = gridSpec.map((s) =>
  parsed(gridPlanOf(s), 'grid'),
);

// ---------------------------------------------------------------------------------------------
// Perturbed polygons: a rectangle with corners moved, sheared or cut. Moves stay under a fifth of
// the shorter side, so the outline stays simple; the exact answer is its shoelace area.

export interface PolygonSpec {
  corners: [number, number][];
}

export const polygonSpec: fc.Arbitrary<PolygonSpec> = fc
  .record({
    x: fc.integer({ min: -10_000, max: 10_000 }),
    y: fc.integer({ min: -10_000, max: 10_000 }),
    w: fc.integer({ min: 2_000, max: 9_000 }),
    h: fc.integer({ min: 2_000, max: 9_000 }),
    mode: fc.constantFrom('move', 'shear', 'cut'),
    jitter: fc.array(
      fc.tuple(
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
      ),
      {
        minLength: 4,
        maxLength: 4,
      },
    ),
    cuts: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
    shear: fc.double({ min: -0.4, max: 0.4, noNaN: true }),
  })
  .map(({ x, y, w, h, mode, jitter, cuts, shear }) => {
    const base: [number, number][] = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
    const m = Math.min(w, h) / 5;
    if (mode === 'move') {
      return {
        corners: base.map<[number, number]>(([px, py], i) => [
          Math.round(px + jitter[i]![0] * m),
          Math.round(py + jitter[i]![1] * m),
        ]),
      };
    }
    if (mode === 'shear') {
      return {
        corners: base.map<[number, number]>(([px, py]) => [Math.round(px + (py - y) * shear), py]),
      };
    }
    // Cut corners: each chosen corner becomes two points along its sides.
    const out: [number, number][] = [];
    base.forEach((p, i) => {
      if (!cuts[i]) {
        out.push(p);
        return;
      }
      const prev = base[(i + 3) % 4]!;
      const next = base[(i + 1) % 4]!;
      const k = 0.1 + Math.abs(jitter[i]![0]) * 0.3;
      out.push([Math.round(p[0] + (prev[0] - p[0]) * k), Math.round(p[1] + (prev[1] - p[1]) * k)]);
      out.push([Math.round(p[0] + (next[0] - p[0]) * k), Math.round(p[1] + (next[1] - p[1]) * k)]);
    });
    return { corners: out };
  });

export function polygonPlanOf(spec: PolygonSpec): PlanScene {
  const c = spec.corners;
  const segs: Seg[] = c.map((p, i) => {
    const q = c[(i + 1) % c.length]!;
    return [p[0], p[1], q[0], q[1]] as const;
  });
  const cx = Math.round(c.reduce((s, p) => s + p[0], 0) / c.length);
  const cy = Math.round(c.reduce((s, p) => s + p[1], 0) / c.length);
  return planFrom(solid(segs), pins([[cx, cy]]), 'Polygon');
}

export const polygonPlanArb: fc.Arbitrary<GeneratedPlan> = polygonSpec.map((s) =>
  parsed(polygonPlanOf(s), 'polygon'),
);

// ---------------------------------------------------------------------------------------------
// Random angled wall sets (5 to 60 walls, any angle). Ends are often snapped: a new wall starts
// or ends on an existing end point or on a point along an existing wall.

const BOX = 20_000;

interface EndChoice {
  how: 'free' | 'end' | 'on_wall';
  x: number;
  y: number;
  pick: number;
  along: number;
}

const endChoice: fc.Arbitrary<EndChoice> = fc.record({
  how: fc.constantFrom<EndChoice['how']>('free', 'free', 'end', 'on_wall'),
  x: fc.integer({ min: 0, max: BOX }),
  y: fc.integer({ min: 0, max: BOX }),
  pick: fc.nat(),
  along: fc.double({ min: 0.05, max: 0.95, noNaN: true }),
});

export function angledSegs(choices: readonly (readonly [EndChoice, EndChoice])[]): Seg[] {
  const segs: Seg[] = [];
  const endOf = (c: EndChoice): [number, number] => {
    if (c.how === 'end' && segs.length) {
      const s = segs[c.pick % segs.length]!;
      return c.pick % 2 === 0 ? [s[0], s[1]] : [s[2], s[3]];
    }
    if (c.how === 'on_wall' && segs.length) {
      const s = segs[c.pick % segs.length]!;
      return [
        Math.round(s[0] + (s[2] - s[0]) * c.along),
        Math.round(s[1] + (s[3] - s[1]) * c.along),
      ];
    }
    return [c.x, c.y];
  };
  for (const [a, b] of choices) {
    const p = endOf(a);
    const q = endOf(b);
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 100) continue;
    segs.push([p[0], p[1], q[0], q[1]]);
  }
  return segs;
}

export const angledPlanArb: fc.Arbitrary<GeneratedPlan> = fc
  .record({
    ends: fc.array(fc.tuple(endChoice, endChoice), { minLength: 5, maxLength: 60 }),
    anchors: fc.array(
      fc.tuple(fc.integer({ min: 0, max: BOX }), fc.integer({ min: 0, max: BOX })),
      { minLength: 0, maxLength: 12 },
    ),
  })
  .map(({ ends, anchors }) =>
    parsed(planFrom(angledSegs(ends), pins(anchors), 'Angled'), 'angled'),
  );

// ---------------------------------------------------------------------------------------------
// Near-degenerate sets on a base box: ends 0 to 3 mm from walls, near-parallel pairs, and many
// walls through one point.

export const nearDegeneratePlanArb: fc.Arbitrary<GeneratedPlan> = fc
  .record({
    w: fc.integer({ min: 3_000, max: 10_000 }),
    h: fc.integer({ min: 3_000, max: 10_000 }),
    gaps: fc.array(
      fc.record({
        side: fc.integer({ min: 0, max: 3 }),
        at: fc.double({ min: 0.1, max: 0.9, noNaN: true }),
        gap: fc.integer({ min: -3, max: 3 }),
        len: fc.integer({ min: 500, max: 2_500 }),
      }),
      { maxLength: 6 },
    ),
    parallels: fc.array(
      fc.record({
        side: fc.integer({ min: 0, max: 3 }),
        off: fc.integer({ min: 0, max: 3 }),
        tilt: fc.integer({ min: -3, max: 3 }),
        from: fc.double({ min: 0, max: 0.6, noNaN: true }),
        span: fc.double({ min: 0.1, max: 0.4, noNaN: true }),
      }),
      { maxLength: 4 },
    ),
    star: fc.option(
      fc.record({
        k: fc.integer({ min: 3, max: 12 }),
        r: fc.integer({ min: 400, max: 1_400 }),
        turn: fc.double({ min: 0, max: Math.PI, noNaN: true }),
      }),
    ),
    anchors: fc.array(
      fc.tuple(
        fc.double({ min: 0.05, max: 0.95, noNaN: true }),
        fc.double({ min: 0.05, max: 0.95, noNaN: true }),
      ),
      { minLength: 1, maxLength: 6 },
    ),
  })
  .map(({ w, h, gaps, parallels, star, anchors }) => {
    const box: [number, number][] = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ];
    const segs: Seg[] = box.map((p, i) => {
      const q = box[(i + 1) % 4]!;
      return [p[0], p[1], q[0], q[1]] as const;
    });
    // Inward normals of the four sides (y down): top, right, bottom, left.
    const inward: [number, number][] = [
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 0],
    ];
    const along = (side: number, t: number): [number, number] => {
      const p = box[side]!;
      const q = box[(side + 1) % 4]!;
      return [Math.round(p[0] + (q[0] - p[0]) * t), Math.round(p[1] + (q[1] - p[1]) * t)];
    };
    for (const g of gaps) {
      const [px, py] = along(g.side, g.at);
      const [nx, ny] = inward[g.side]!;
      // A wall square to the side whose foot stops `gap` mm short of it (negative: overshoots).
      segs.push([
        px + nx * g.gap,
        py + ny * g.gap,
        px + nx * (g.gap + g.len),
        py + ny * (g.gap + g.len),
      ]);
    }
    for (const pp of parallels) {
      const a = along(pp.side, pp.from);
      const b = along(pp.side, Math.min(1, pp.from + pp.span));
      const [nx, ny] = inward[pp.side]!;
      segs.push([
        a[0] + nx * pp.off,
        a[1] + ny * pp.off,
        b[0] + nx * (pp.off + pp.tilt),
        b[1] + ny * (pp.off + pp.tilt),
      ]);
    }
    if (star) {
      const c: [number, number] = [Math.round(w / 2), Math.round(h / 2)];
      for (let i = 0; i < star.k; i++) {
        const a = star.turn + (Math.PI * i) / star.k;
        const dx = Math.round(Math.cos(a) * star.r);
        const dy = Math.round(Math.sin(a) * star.r);
        segs.push([c[0] - dx, c[1] - dy, c[0] + dx, c[1] + dy]);
      }
    }
    const pts = anchors.map(([u, v]) => [Math.round(u * w), Math.round(v * h)] as [number, number]);
    return parsed(planFrom(solid(segs), pins(pts), 'Near-degenerate'), 'near_degenerate');
  });

// ---------------------------------------------------------------------------------------------
// Openings on random walls.

export function withOpenings(arb: fc.Arbitrary<GeneratedPlan>): fc.Arbitrary<GeneratedPlan> {
  return arb.chain((g) => {
    if (g.plan.walls.length === 0) return fc.constant(g);
    return fc
      .array(
        fc.record({
          wall: fc.nat({ max: g.plan.walls.length - 1 }),
          kind: fc.constantFrom<PlanOpening['kind']>('door', 'door', 'window', 'opening'),
          at: fc.double({ min: 0, max: 1, noNaN: true }),
          width: fc.integer({ min: 300, max: 2_400 }),
          side: fc.constantFrom<1 | -1>(1, -1),
        }),
        { maxLength: 10 },
      )
      .map((list) => {
        const nodes = new Map(g.plan.nodes.map((n) => [n.id, n]));
        const openings: PlanOpening[] = list.map((o, i) => {
          const w = g.plan.walls[o.wall]!;
          const a = nodes.get(w.a)!;
          const b = nodes.get(w.b)!;
          const len = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
          return {
            id: `op${i + 1}`,
            wall_id: w.id,
            kind: o.kind,
            offset_mm: Math.round(o.at * len),
            width_mm: o.width,
            height_mm: o.kind === 'window' ? 1_200 : 2_100,
            sill_mm: o.kind === 'window' ? 900 : 0,
            swing: o.kind === 'door' ? 'left' : 'none',
            side: o.side,
            provenance: provenance('user', o.width),
          };
        });
        return parsed({ ...g.plan, openings }, `${g.family}+openings`);
      });
  });
}

/** Every plan family, weighted towards the awkward ones. */
export const anyPlanArb: fc.Arbitrary<GeneratedPlan> = fc.oneof(
  { arbitrary: gridPlanArb, weight: 2 },
  { arbitrary: polygonPlanArb, weight: 2 },
  { arbitrary: angledPlanArb, weight: 3 },
  { arbitrary: nearDegeneratePlanArb, weight: 3 },
);

export const anyPlanWithOpeningsArb = withOpenings(anyPlanArb);

// ---------------------------------------------------------------------------------------------
// Command sequences (10 to 50 commands from the full `PlanCommand` union). Ids are drawn from the
// plan as it stands when each command runs (`resolveCommand`), so most commands hit real elements;
// a few name missing ids on purpose.

/** A command recipe: numbers chosen up front, element ids picked against the live plan. */
export interface CommandRecipe {
  kind: CommandKind;
  picks: number[];
  nums: number[];
  flag: boolean;
}

export const COMMAND_KINDS = [
  'add_wall',
  'move_node',
  'move_wall',
  'set_wall_length',
  'set_wall',
  'set_wall_source',
  'remove_wall',
  'split_wall',
  'add_opening',
  'update_opening',
  'remove_opening',
  'add_room',
  'add_rect_room',
  'update_room',
  'move_room_anchor',
  'remove_room',
  'swap_rooms',
  'move_room_side',
  'set_plot',
  'clear_plot',
  'set_facing',
  'set_wall_height',
  'set_style',
  'set_name',
  'confirm_extracted',
  'move_elements',
  'rotate_elements',
  'duplicate_elements',
  'move_room',
  'add_dimension',
  'add_annotation',
  'set_layer',
  'move_room_edge',
  'offset_room',
  'set_wall_angle',
] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

const planSized = fc.integer({ min: -6_000, max: 12_000 });
/** Zero, one, the 100 mm wall minimum, the sheet's edge and beyond it. */
const edgeValue = fc.constantFrom(0, 1, -1, 99, 100, 199_999, 200_000, -200_000, 250_000);

/** A command recipe. With `edges`, now and then a number is an edge value. */
export const commandRecipeArbWith = (edges: boolean): fc.Arbitrary<CommandRecipe> =>
  fc.record({
    kind: fc.constantFrom(...COMMAND_KINDS),
    picks: fc.array(fc.nat(), { minLength: 3, maxLength: 3 }),
    nums: fc.array(
      edges
        ? fc.oneof({ arbitrary: planSized, weight: 12 }, { arbitrary: edgeValue, weight: 1 })
        : planSized,
      { minLength: 4, maxLength: 4 },
    ),
    flag: fc.boolean(),
  });

/** Plan-sized numbers only: what the editor and the assistant send. */
export const commandRecipeArb = commandRecipeArbWith(false);
/** With edge values: what a careless or hostile caller might send. */
export const edgeCommandRecipeArb = commandRecipeArbWith(true);

export const commandSequenceArb = (
  min = 10,
  max = 50,
  recipe: fc.Arbitrary<CommandRecipe> = commandRecipeArb,
): fc.Arbitrary<CommandRecipe[]> => fc.array(recipe, { minLength: min, maxLength: max });

const SOURCES = ['user', 'ai_estimate', 'extracted', 'calibrated', 'sensor'] as const;
const SIDES = ['north', 'east', 'south', 'west'] as const;
const FACINGS = ['north', 'east', 'south', 'west', null] as const;

/** Turns a recipe into a concrete command against the plan as it stands. */
export function resolveCommand(plan: PlanScene, rc: CommandRecipe): PlanCommand {
  const [p0 = 0, p1 = 0, p2 = 0] = rc.picks;
  const [n0 = 0, n1 = 0, n2 = 0, n3 = 0] = rc.nums;
  // One pick in eight names a missing element on purpose.
  const pickId = (list: readonly { id: string }[], p: number, missing: string) =>
    list.length === 0 || p % 8 === 7 ? missing : list[p % list.length]!.id;
  const wall = pickId(plan.walls, p0, 'w_missing');
  const room = pickId(plan.rooms, p1, 'room_missing');
  const node = pickId(plan.nodes, p2, 'n_missing');
  const pos = (v: number) => Math.abs(v);
  switch (rc.kind) {
    case 'add_wall':
      return {
        type: 'add_wall',
        a: { x: n0, y: n1 },
        b: { x: n2, y: n3 },
        kind: rc.flag ? 'exterior' : 'interior',
        snap_mm: p0 % 3 === 0 ? 50 : 1,
      };
    case 'move_node':
      return { type: 'move_node', id: node, x_mm: n0, y_mm: n1 };
    case 'move_wall':
      return { type: 'move_wall', id: wall, dx_mm: n0 / 10, dy_mm: n1 / 10 };
    case 'set_wall_length':
      return {
        type: 'set_wall_length',
        id: wall,
        length_mm: pos(n0),
        keep: rc.flag ? 'a' : 'b',
        source: SOURCES[p1 % SOURCES.length]!,
      };
    case 'set_wall':
      return { type: 'set_wall', id: wall, thickness_mm: 40 + (pos(n0) % 1_000) };
    case 'set_wall_source':
      return {
        type: 'set_wall_source',
        ids: [wall],
        source: rc.flag && p1 % 4 === 0 ? 'site_verified' : SOURCES[p1 % SOURCES.length]!,
      };
    case 'remove_wall':
      return { type: 'remove_wall', id: wall };
    case 'split_wall':
      return { type: 'split_wall', id: wall, at_mm: pos(n0) };
    case 'add_opening':
      return {
        type: 'add_opening',
        opening: {
          wall_id: wall,
          kind: rc.flag ? 'door' : 'window',
          offset_mm: pos(n0) % 8_000,
          width_mm: 300 + (pos(n1) % 2_000),
          height_mm: 2_100,
          sill_mm: rc.flag ? 0 : 900,
          swing: rc.flag ? 'left' : 'none',
          side: 1,
        },
      };
    case 'update_opening':
      return {
        type: 'update_opening',
        id: pickId(plan.openings, p0, 'op_missing'),
        patch: { offset_mm: pos(n0) % 8_000, width_mm: 300 + (pos(n1) % 2_000) },
      };
    case 'remove_opening':
      return { type: 'remove_opening', id: pickId(plan.openings, p0, 'op_missing') };
    case 'add_room':
      return {
        type: 'add_room',
        name: `R ${p0 % 50}`,
        room_type: ROOM_TYPES[p1 % ROOM_TYPES.length]!,
        x_mm: n0,
        y_mm: n1,
      };
    case 'add_rect_room':
      return {
        type: 'add_rect_room',
        x_mm: n0,
        y_mm: n1,
        w_mm: 500 + (pos(n2) % 6_000),
        h_mm: 500 + (pos(n3) % 6_000),
        name: 'Rect',
        room_type: ROOM_TYPES[p1 % ROOM_TYPES.length]!,
      };
    case 'update_room':
      return {
        type: 'update_room',
        id: room,
        name: rc.flag ? 'Renamed' : '  ',
        room_type: 'study',
      };
    case 'move_room_anchor':
      return { type: 'move_room_anchor', id: room, x_mm: n0, y_mm: n1 };
    case 'remove_room':
      return { type: 'remove_room', id: room };
    case 'swap_rooms':
      return { type: 'swap_rooms', a: room, b: pickId(plan.rooms, p2, 'room_missing') };
    case 'move_room_side':
      return { type: 'move_room_side', id: room, side: SIDES[p2 % 4]!, delta_mm: n0 / 10 };
    case 'set_plot':
      return {
        type: 'set_plot',
        width_mm: 3_000 + (pos(n0) % 30_000),
        depth_mm: 3_000 + (pos(n1) % 30_000),
        source: 'user',
      };
    case 'clear_plot':
      return { type: 'clear_plot' };
    case 'set_facing':
      return { type: 'set_facing', facing: FACINGS[p0 % FACINGS.length]! };
    case 'set_wall_height':
      return { type: 'set_wall_height', value_mm: 1_500 + (pos(n0) % 6_000), source: 'user' };
    case 'set_style':
      return { type: 'set_style', floor: 'marble-white' };
    case 'set_name':
      return { type: 'set_name', name: rc.flag ? 'Home' : ' ' };
    case 'confirm_extracted':
      return { type: 'confirm_extracted', ids: [wall] };
    case 'move_elements':
      return { type: 'move_elements', node_ids: [node], dx_mm: n0 / 10, dy_mm: n1 / 10 };
    case 'rotate_elements':
      return {
        type: 'rotate_elements',
        node_ids: plan.nodes.slice(0, 1 + (p0 % 6)).map((n) => n.id),
        quarter_turns: (p1 % 7) - 3,
      };
    case 'duplicate_elements':
      return { type: 'duplicate_elements', ids: [rc.flag ? room : wall], dx_mm: n0, dy_mm: n1 };
    case 'move_room':
      return { type: 'move_room', id: room, dx_mm: n0 / 10, dy_mm: n1 / 10 };
    case 'add_dimension':
      return {
        type: 'add_dimension',
        a:
          node === 'n_missing'
            ? { type: 'point', x_mm: n0, y_mm: n1 }
            : { type: 'node', node_id: node },
        b: { type: 'point', x_mm: n2, y_mm: n3 },
        offset_mm: 300,
      };
    case 'add_annotation':
      return {
        type: 'add_annotation',
        text: 'Note',
        at: { x_mm: n0, y_mm: n1 },
        target_id: rc.flag ? wall : null,
      };
    case 'set_layer':
      // Never locks: a locked layer refuses later commands, which hides the geometry ones.
      return {
        type: 'set_layer',
        layer: rc.flag ? 'annotations' : 'dimensions',
        visible: p0 % 2 === 0,
      };
    case 'move_room_edge':
      return { type: 'move_room_edge', id: room, wall_id: wall, delta_mm: n0 / 10 };
    case 'offset_room':
      return { type: 'offset_room', id: room, delta_mm: n0 / 20 };
    case 'set_wall_angle':
      return {
        type: 'set_wall_angle',
        id: wall,
        degrees: (n0 % 720) / 2,
        keep: rc.flag ? 'a' : 'b',
      };
  }
}

// ---------------------------------------------------------------------------------------------
// BF-030: valid structured briefs (one floor, one floor listed, G+1 or G+2, duplex), for the
// HomeRequirements round trip. Every brief passes `PlanBrief.safeParse` (filtered).

const floorArb = (kitchen: fc.Arbitrary<PlanFloorBrief['kitchen']>): fc.Arbitrary<PlanFloorBrief> =>
  fc
    .record({
      bedrooms: fc.integer({ min: 0, max: 4 }),
      bathrooms: fc.integer({ min: 0, max: 4 }),
      kitchen,
      extras: fc.uniqueArray(fc.constantFrom(...PlanExtra.options), { maxLength: 6 }),
      living: fc.option(fc.boolean(), { nil: undefined }),
      label: fc.option(fc.constantFrom('Parents', 'Rental', 'Family'), { nil: undefined }),
    })
    .map((f) => {
      const out: PlanFloorBrief = {
        bedrooms: f.bedrooms,
        bathrooms: f.bathrooms,
        kitchen: f.kitchen,
        extras: f.extras,
      };
      if (f.living !== undefined && !(f.kitchen !== 'none' && f.living === false))
        out.living = f.living;
      if (f.label !== undefined) out.label = f.label;
      return out;
    });

const withKitchen = fc.constantFrom<PlanFloorBrief['kitchen']>('closed', 'open');
const anyKitchen = fc.constantFrom<PlanFloorBrief['kitchen']>('closed', 'open', 'none');

type FloorsPart = Pick<PlanBrief, 'floors' | 'stair' | 'kind'>;

const floorsPartArb: fc.Arbitrary<FloorsPart> = fc.oneof(
  fc.option(fc.constant<FloorsPart>({ kind: 'single' }), { nil: {} }),
  fc
    .tuple(floorArb(withKitchen), fc.boolean())
    .map(([f, k]): FloorsPart => (k ? { floors: [f], kind: 'single' } : { floors: [f] })),
  fc
    .tuple(
      floorArb(withKitchen),
      fc.array(floorArb(anyKitchen), { minLength: 1, maxLength: 2 }),
      fc.option(fc.constant('g_plus' as const), { nil: undefined }),
      fc.option(fc.constantFrom(...PlanStairChoice.options), { nil: undefined }),
    )
    .map(([g, rest, kind, stair]) => {
      const out: FloorsPart = { floors: [g, ...rest] };
      if (kind) out.kind = kind;
      if (stair) out.stair = stair;
      return out;
    }),
  fc
    .tuple(
      floorArb(withKitchen),
      floorArb(fc.constant('none' as const)),
      fc.option(fc.constantFrom('internal' as const, 'either' as const), { nil: undefined }),
    )
    .map(([g, up, stair]) => {
      const out: FloorsPart = { floors: [g, up], kind: 'duplex' };
      if (stair) out.stair = stair;
      return out;
    }),
);

export const planBriefArb: fc.Arbitrary<PlanBrief> = fc
  .record({
    home: fc.constantFrom(...HomeKind.options),
    plot_width_mm: fc.integer({ min: 3_000, max: 60_000 }),
    plot_depth_mm: fc.integer({ min: 3_000, max: 60_000 }),
    facing: fc.option(fc.constantFrom(...Facing.options), { nil: null }),
    bedrooms: fc.integer({ min: 1, max: 4 }),
    bathrooms: fc.integer({ min: 1, max: 4 }),
    kitchen: fc.constantFrom('closed' as const, 'open' as const),
    extras: fc.uniqueArray(fc.constantFrom(...PlanExtra.options), { maxLength: 6 }),
    priorities: fc.uniqueArray(fc.constantFrom(...PlanPriority.options), { maxLength: 6 }),
    vastu: fc.boolean(),
    vastu_preferences: fc.option(
      fc.uniqueArray(
        fc.integer({ min: 1, max: 20 }).map((n) => `PL-VASTU-${String(n).padStart(2, '0')}`),
        { maxLength: 5 },
      ),
      { nil: undefined },
    ),
    budget: fc.constantFrom(...BudgetBand.options),
    part: floorsPartArb,
  })
  .map(({ vastu_preferences, part, ...rest }) => {
    const brief: PlanBrief = { ...rest, ...part };
    if (vastu_preferences !== undefined) brief.vastu_preferences = vastu_preferences;
    return brief;
  })
  .filter((b) => PlanBrief.safeParse(b).success);
