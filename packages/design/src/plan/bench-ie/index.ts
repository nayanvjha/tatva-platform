import type { PlanFinding, PlanFurniture, PlanScene, RoomType } from '@tatva/contracts';
import { analysePlan } from '../analyse';
import { kitchenLayoutCandidates } from '../kitchen';
import { kitchenModuleGrid, kitchenWallModules } from '../kitchen-modules';
import { applyPlanCommand, applyPlanCommands } from '../commands';
import { pointInPolygon } from '../../geometry';
import { doorSweeps, furnitureFindings } from '../furniture/clearance';
import { type FurnitureCommand, genericPiece, placeFurniture } from '../furniture/commands';
import { FREE_STANDING_CATEGORIES, furnishRoom } from '../furniture/furnish';
import { genericFurniture, type GenericFurnitureItem } from '../furniture/generic';
import { regressionCases } from '../benchmark/regression';
import { generateHome } from '../generate-home';
import { placeDoorBetween } from '../language';
import { createBlankPlan } from '../model';

/**
 * IE-M1 `bench-ie-v0` (TATVA-INTELLIGENCE-ENGINE/14 and 15): the ten benchmark room classes of the
 * Interior Design Intelligence Engine brief (section 13.1), as original plan fixtures, run through
 * the existing deterministic engine only: `furnishRoom`, `placeFurniture` and `furnitureFindings`.
 * No model is called. The fixtures are written for Tatva and use no licensed data. Sizes are
 * centre-line plan sizes in millimetres. The "specific product" in each room is a TEST INPUT with
 * stated sizes, not a catalogue item (the catalogue has no real rows yet).
 *
 * Expected outcomes are written only where arithmetic settles them: a product wider than every
 * wall of its room cannot stand against a wall. Everything else is measured and reported.
 */

export const BENCH_IE_SET = 'bench-ie-v0' as const;
export const BENCH_IE_LABEL = 'bench-ie-v0, original test rooms, not real projects' as const;

export interface TestProduct {
  label: string;
  category: string;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
}

export interface BenchRoomSpec {
  id: string;
  /** The brief's room class, in its words. */
  room_class: string;
  /** Rooms, centre-line rectangles in mm. One room for most fixtures. */
  rooms: { name: string; type: RoomType; x: number; y: number; w: number; h: number }[];
  /** Doors between named rooms (placed by `placeDoorBetween`). */
  doors_between?: [string, string][];
  /** Doors on an outside wall of a named room: which side and offset from that wall's start. */
  outside_doors?: { room: string; side: 'north' | 'south' | 'east' | 'west'; offset_mm: number }[];
  /** Pieces placed with `placeFurniture` after the standard set, for rooms that combine uses. */
  extra_generic?: { room: string; key: string }[];
  /** The room the specific product is tested in. */
  product_room: string;
  product: TestProduct;
  /** Set only where arithmetic settles it. */
  expect_product_fits?: false;
  /** A whole generated plan instead of `rooms` and doors (the D-RM-05 home). */
  scene?: () => PlanScene;
}

const testProduct = (
  label: string,
  category: string,
  w: number,
  d: number,
  h: number,
): TestProduct => ({
  label: `Test product: ${label}`,
  category,
  width_mm: w,
  depth_mm: d,
  height_mm: h,
});

const one = (name: string, type: RoomType, w: number, h: number) => [
  { name, type, x: 0, y: 0, w, h },
];

export const BENCH_IE_ROOMS: readonly BenchRoomSpec[] = [
  {
    id: 'ie-01-small-living',
    room_class: 'Small living room',
    rooms: one('Living', 'living', 3_000, 3_600),
    outside_doors: [{ room: 'Living', side: 'south', offset_mm: 600 }],
    product_room: 'Living',
    product: testProduct('L-shaped sofa', 'sofa', 2_800, 1_700, 850),
  },
  {
    id: 'ie-02-large-living',
    room_class: 'Large living room',
    rooms: one('Living', 'living', 5_400, 4_800),
    outside_doors: [{ room: 'Living', side: 'south', offset_mm: 900 }],
    product_room: 'Living',
    product: testProduct('four-seat sofa', 'sofa', 3_200, 1_000, 850),
  },
  {
    id: 'ie-03-small-bedroom',
    room_class: 'Small bedroom',
    rooms: one('Bedroom', 'bedroom', 2_700, 3_000),
    outside_doors: [{ room: 'Bedroom', side: 'south', offset_mm: 1_650 }],
    product_room: 'Bedroom',
    // 3,200 mm is longer than every wall of a 2,700 x 3,000 room: it cannot stand against a wall.
    product: testProduct('four-door wardrobe', 'wardrobe', 3_200, 600, 2_100),
    expect_product_fits: false,
  },
  {
    id: 'ie-04-master-bedroom',
    room_class: 'Master bedroom',
    rooms: one('Master bedroom', 'master_bedroom', 4_200, 3_900),
    outside_doors: [{ room: 'Master bedroom', side: 'south', offset_mm: 600 }],
    product_room: 'Master bedroom',
    product: testProduct('king bed with headboard', 'bed', 1_930, 2_130, 1_100),
  },
  {
    id: 'ie-05-modular-kitchen',
    room_class: 'Modular kitchen',
    rooms: one('Kitchen', 'kitchen', 2_400, 3_000),
    outside_doors: [{ room: 'Kitchen', side: 'south', offset_mm: 1_200 }],
    product_room: 'Kitchen',
    product: testProduct('tall pantry unit', 'kitchen_tall_module', 600, 600, 2_100),
  },
  {
    id: 'ie-06-dining',
    room_class: 'Dining room',
    rooms: one('Dining', 'dining', 3_300, 3_000),
    outside_doors: [{ room: 'Dining', side: 'east', offset_mm: 900 }],
    product_room: 'Dining',
    product: testProduct('crockery unit', 'crockery_unit', 1_500, 450, 1_800),
  },
  {
    id: 'ie-07-bathroom',
    room_class: 'Bathroom',
    rooms: one('Bathroom', 'bathroom', 1_800, 2_400),
    outside_doors: [{ room: 'Bathroom', side: 'south', offset_mm: 300 }],
    product_room: 'Bathroom',
    product: testProduct('vanity unit', 'vanity', 900, 500, 850),
  },
  {
    id: 'ie-08-home-office',
    room_class: 'Home office',
    rooms: one('Study', 'study', 2_700, 3_300),
    outside_doors: [{ room: 'Study', side: 'south', offset_mm: 600 }],
    product_room: 'Study',
    product: testProduct('corner desk', 'desk', 1_800, 1_500, 750),
  },
  {
    id: 'ie-09-indian-2bhk',
    room_class: 'Indian apartment layout (an original 2BHK, not the D-RM-05 benchmark home)',
    rooms: [
      { name: 'Living', type: 'living', x: 0, y: 0, w: 6_600, h: 4_200 },
      { name: 'Kitchen', type: 'kitchen', x: 6_600, y: 0, w: 2_400, h: 4_200 },
      { name: 'Bedroom 1', type: 'master_bedroom', x: 0, y: 4_200, w: 3_600, h: 3_600 },
      { name: 'Bathroom', type: 'bathroom', x: 3_600, y: 4_200, w: 1_800, h: 3_600 },
      { name: 'Bedroom 2', type: 'bedroom', x: 5_400, y: 4_200, w: 3_600, h: 3_600 },
    ],
    doors_between: [
      ['Living', 'Kitchen'],
      ['Living', 'Bedroom 1'],
      ['Living', 'Bathroom'],
      ['Living', 'Bedroom 2'],
    ],
    outside_doors: [{ room: 'Living', side: 'north', offset_mm: 600 }],
    product_room: 'Bedroom 2',
    product: testProduct('queen bed', 'bed', 1_620, 2_100, 900),
  },
  {
    id: 'ie-10-open-plan',
    room_class: 'Open-plan living, dining and kitchen',
    rooms: one('Living and dining', 'living', 7_800, 4_200),
    outside_doors: [{ room: 'Living and dining', side: 'south', offset_mm: 600 }],
    extra_generic: [
      { room: 'Living and dining', key: 'dining_6' },
      { room: 'Living and dining', key: 'kitchen_base_run' },
    ],
    product_room: 'Living and dining',
    product: testProduct('island counter', 'kitchen_island', 1_800, 900, 900),
  },
];

/** True when the centre of a door's swing lies inside the given room. */
export function sweepInsideRoom(plan: PlanScene, doorId: string, roomId: string): boolean {
  const an = analysePlan(plan);
  const sweep = doorSweeps(an).find((x) => x.id === doorId);
  const room = an.rooms.find((r) => r.room.id === roomId);
  if (!sweep || !room?.polygon) return false;
  const c = sweep.poly.reduce(
    (acc, p) => ({ x: acc.x + p.x / sweep.poly.length, y: acc.y + p.y / sweep.poly.length }),
    { x: 0, y: 0 },
  );
  return pointInPolygon(c, room.polygon);
}

/**
 * Q-IE-05, D-RM-05 recorded "as proposed" (29 Nov 2026, decided on the founder's delegation): the
 * benchmark home is a 30 x 40 ft plot with a 2BHK. Its plan is not drawn by hand: it is the first
 * option Tatva's own home generator makes for the plan regression case `medium-30x40-north`
 * (2BHK, 2 baths, road north), so no room size is invented here. It is kept beside the ten brief
 * rooms, not in place of ie-09, so every earlier result stays comparable.
 */
export const BENCH_IE_HOME_CASE = 'medium-30x40-north' as const;

export function benchHomeScene(): PlanScene {
  const c = regressionCases().find((x) => x.id === BENCH_IE_HOME_CASE);
  if (!c) throw new Error(`bench-ie: regression case ${BENCH_IE_HOME_CASE} is missing`);
  const r = generateHome(c.brief, c.site, { strict: true });
  if (!r.ok || r.options.length === 0)
    throw new Error(`bench-ie: ${BENCH_IE_HOME_CASE} no longer generates a home`);
  return r.options[0]!.scene;
}

export const BENCH_IE_HOME: BenchRoomSpec = {
  id: 'ie-09-drm05-home',
  room_class:
    'Indian apartment layout: the D-RM-05 benchmark home (30 x 40 ft plot, 2BHK, generated)',
  rooms: [],
  scene: benchHomeScene,
  product_room: 'Master bedroom',
  product: testProduct('queen bed', 'bed', 1_620, 2_100, 900),
};

/** Builds the plan for a spec: rooms, doors between rooms, doors on outside walls. Deterministic. */
export function buildBenchPlan(spec: BenchRoomSpec): PlanScene {
  if (spec.scene) return spec.scene();
  let plan = createBlankPlan(spec.room_class);
  for (const r of spec.rooms)
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: r.x,
      y_mm: r.y,
      w_mm: r.w,
      h_mm: r.h,
      name: r.name,
      room_type: r.type,
      source: 'user',
    });
  for (const [a, b] of spec.doors_between ?? []) {
    const ra = plan.rooms.find((r) => r.name === a);
    const rb = plan.rooms.find((r) => r.name === b);
    if (!ra || !rb) throw new Error(`${spec.id}: unknown room in door ${a}-${b}`);
    const placed = placeDoorBetween(plan, analysePlan(plan), ra, rb, 'door');
    if (!placed.ok) throw new Error(`${spec.id}: door ${a}-${b} ${placed.reason}`);
    plan = applyPlanCommand(plan, placed.command);
  }
  for (const d of spec.outside_doors ?? []) {
    const r = spec.rooms.find((x) => x.name === d.room);
    if (!r) throw new Error(`${spec.id}: unknown room ${d.room}`);
    const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
    // The outside wall on that side: both ends on the room's edge line, spanning the door.
    const line =
      d.side === 'north'
        ? { axis: 'y', v: r.y }
        : d.side === 'south'
          ? { axis: 'y', v: r.y + r.h }
          : d.side === 'west'
            ? { axis: 'x', v: r.x }
            : { axis: 'x', v: r.x + r.w };
    const wall = plan.walls.find((w) => {
      const a = nodes.get(w.a)!;
      const b = nodes.get(w.b)!;
      // On the room's edge line, and lying within the room's side (a shared outside wall can be
      // split at a neighbour's corner).
      return line.axis === 'y'
        ? a.y_mm === line.v &&
            b.y_mm === line.v &&
            Math.min(a.x_mm, b.x_mm) >= r.x &&
            Math.max(a.x_mm, b.x_mm) <= r.x + r.w
        : a.x_mm === line.v &&
            b.x_mm === line.v &&
            Math.min(a.y_mm, b.y_mm) >= r.y &&
            Math.max(a.y_mm, b.y_mm) <= r.y + r.h;
    });
    if (!wall) throw new Error(`${spec.id}: no ${d.side} wall for ${d.room}`);
    const doorId = `door_out_${spec.outside_doors!.indexOf(d) + 1}`;
    const roomId = plan.rooms.find((x) => x.name === d.room)!.id;
    // The swing side decides whether the door opens into the room or outside it (the existing
    // fixtures pick it from the wall direction). Try one side, keep it only if the sweep's centre
    // lies inside the named room, otherwise use the other side.
    const withSide = (side: 1 | -1) =>
      applyPlanCommands(plan, [
        {
          type: 'add_opening',
          opening: {
            id: doorId,
            wall_id: wall.id,
            kind: 'door',
            offset_mm: d.offset_mm,
            width_mm: 900,
            height_mm: 2_100,
            sill_mm: 0,
            swing: 'left',
            side,
          },
        },
      ]);
    const first = withSide(1);
    plan = sweepInsideRoom(first, doorId, roomId) ? first : withSide(-1);
  }
  return plan;
}

export interface BenchRoomResult {
  id: string;
  room_class: string;
  rooms: number;
  furnish: {
    room: string;
    placed: string[];
    unplaced: { key: string; reason: string }[];
    no_set: string | null;
  }[];
  extra_generic: { key: string; placed: boolean; message: string | null }[];
  findings_after_furnish: Record<string, number>;
  /** The pieces that still have a walking-space warning (PL-FURN-04), by label. */
  clearance_pieces: string[];
  product: {
    label: string;
    width_mm: number;
    depth_mm: number;
    fits: boolean;
    message: string | null;
    /** Findings on the product itself once placed in the empty room (placement does not check walking space, by design D-BF-0901). */
    findings_on_product: string[];
    expected_fits: false | null;
    meets_expectation: boolean | null;
  };
  /** IE-M1g: per kitchen room, each fitting layout and its module grid (or why there is none). */
  kitchens: {
    room: string;
    layouts: {
      kind: string;
      base_modules: number;
      wall_units: number;
      filler_mm: number;
      moved: number;
      relocated: number;
      exact: boolean;
      reason: string | null;
    }[];
  }[];
}

const countByRule = (fs: readonly PlanFinding[]) =>
  fs.reduce<Record<string, number>>((acc, f) => {
    const k = `${f.rule_id} ${f.severity}`;
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

function asGeneric(p: TestProduct): GenericFurnitureItem {
  return {
    key: 'test_product',
    category: p.category,
    label: p.label,
    room_types: [],
    width_mm: p.width_mm,
    depth_mm: p.depth_mm,
    height_mm: p.height_mm,
    front_access: 'none',
    basis: { source_id: 'ie-bench', reason: 'IE-M1 test input, not a catalogue item' },
  } as GenericFurnitureItem;
}

/** Runs one fixture through the engine. Pure and deterministic. */
/** Engine options compared by the benchmark: `preferClearance` is IE-M1c (opt-in). */
export interface BenchArm {
  preferClearance?: boolean;
  /** IE-M1d (opt-in): dining and coffee tables may stand away from the walls. Needs `preferClearance`. */
  freeStanding?: boolean;
  /** IE-M1e (opt-in): bathrooms get the bathroom set. */
  sanitary?: boolean;
}

export function runBenchRoom(spec: BenchRoomSpec, arm: BenchArm = {}): BenchRoomResult {
  let plan = buildBenchPlan(spec);
  const furnish: BenchRoomResult['furnish'] = [];
  for (const r of plan.rooms) {
    const res = furnishRoom(plan, r.id, 'standard', undefined, {
      preferClearance: arm.preferClearance,
      freeStanding: arm.freeStanding,
      sanitary: arm.sanitary,
    });
    plan = applyPlanCommands(plan, res.commands);
    furnish.push({
      room: r.name,
      placed: res.placed.map((p) => p.item.key),
      unplaced: res.unplaced.map((u) => ({ key: u.item.key, reason: u.reason })),
      no_set: res.no_set,
    });
  }
  const extra: BenchRoomResult['extra_generic'] = [];
  for (const x of spec.extra_generic ?? []) {
    const room = plan.rooms.find((r) => r.name === x.room)!;
    const item = genericFurniture(x.key);
    if (!item) {
      extra.push({ key: x.key, placed: false, message: 'not in the generic library' });
      continue;
    }
    const at = placeFurniture(
      plan,
      item,
      room.id,
      undefined,
      arm.preferClearance
        ? {
            preferClearance: (spot) => genericPiece(item, '__candidate', room.level_id, spot),
            freeStanding: !!arm.freeStanding && FREE_STANDING_CATEGORIES.has(item.category),
          }
        : {},
    );
    if (!at.ok) {
      extra.push({ key: x.key, placed: false, message: at.message });
      continue;
    }
    const cmd: FurnitureCommand = {
      type: 'add_furniture',
      key: item.key,
      room_id: room.id,
      id: `bx${extra.length + 1}`,
      at: { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg },
    };
    plan = applyPlanCommands(plan, [cmd]);
    extra.push({ key: x.key, placed: true, message: null });
  }
  const findings = furnitureFindings(plan);
  // The specific product is tried in the EMPTY room (the same plan before any furniture), so the
  // result says whether the product fits the room, not whether it fits around the standard set.
  const empty = buildBenchPlan(spec);
  const room = empty.rooms.find((r) => r.name === spec.product_room)!;
  const item = asGeneric(spec.product);
  const at = placeFurniture(
    empty,
    item,
    room.id,
    undefined,
    arm.preferClearance
      ? { preferClearance: (spot) => genericPiece(item, 'bench_product', room.level_id, spot) }
      : {},
  );
  let findingsOnProduct: string[] = [];
  if (at.ok) {
    const piece: PlanFurniture = {
      ...genericPiece(item, 'bench_product', room.level_id, at),
      size: {
        width_mm: spec.product.width_mm,
        depth_mm: spec.product.depth_mm,
        height_mm: spec.product.height_mm,
        source: 'user',
        note: 'IE-M1 test input',
      },
    };
    findingsOnProduct = furnitureFindings({ ...empty, furniture: [piece] })
      .filter((f) => f.element_ids.includes('bench_product'))
      .map((f) => `${f.rule_id} ${f.severity}`);
  }
  const expected = spec.expect_product_fits ?? null;
  const built = buildBenchPlan(spec);
  const kan = analysePlan(built);
  const kitchens: BenchRoomResult['kitchens'] = built.rooms
    .filter((r) => r.type === 'kitchen')
    .map((r) => ({
      room: r.name,
      layouts: kitchenLayoutCandidates(built, kan, r.id)
        .candidates.filter((c) => c.fits)
        .map((c) => {
          const g = kitchenModuleGrid(c);
          const w = kitchenWallModules(c, g, kan);
          return {
            kind: c.kind,
            base_modules: g.modules.filter((m) => m.kind !== 'filler').length,
            wall_units: w.modules.filter((m) => m.kind === 'wall_unit').length,
            filler_mm: g.filler_mm,
            moved: g.moved.length,
            relocated: g.relocated.length,
            exact:
              !g.reason &&
              g.runs.every((x) => x.modules_mm === x.length_mm) &&
              w.runs.every((x) => x.modules_mm === x.length_mm),
            reason: g.reason,
          };
        }),
    }));
  return {
    id: spec.id,
    room_class: spec.room_class,
    rooms: plan.rooms.length,
    furnish,
    extra_generic: extra,
    findings_after_furnish: countByRule(findings),
    clearance_pieces: findings
      .filter((f) => f.rule_id === 'PL-FURN-04')
      .flatMap((f) => f.element_ids)
      .map((id) => plan.furniture.find((x) => x.id === id)?.item.label ?? id),
    product: {
      label: spec.product.label,
      width_mm: spec.product.width_mm,
      depth_mm: spec.product.depth_mm,
      fits: at.ok,
      message: at.ok ? null : at.message,
      findings_on_product: findingsOnProduct,
      expected_fits: expected,
      meets_expectation: expected === null ? null : at.ok === expected,
    },
    kitchens,
  };
}

export interface BenchIeReport {
  set: typeof BENCH_IE_SET;
  label: typeof BENCH_IE_LABEL;
  engine_note: string;
  arm: BenchArm;
  rooms: BenchRoomResult[];
  summary: {
    fixtures: number;
    pieces_requested: number;
    pieces_placed: number;
    pieces_unplaced_with_reason: number;
    rooms_without_a_set: string[];
    findings_after_furnish_total: Record<string, number>;
    products_fit: number;
    products_fit_with_clearance_warning: number;
    products_not_fit: number;
    expectations_met: string;
    /** IE-M1g: fitting kitchen layouts, and how many got an exact module grid. */
    kitchen_layouts_fitting: number;
    kitchen_grids_exact: number;
    kitchen_grids_refused: string[];
  };
}

/** Runs every fixture. The same input gives the same report (asserted in the tests). */
export function runBenchIe(
  specs: readonly BenchRoomSpec[] = BENCH_IE_ROOMS,
  arm: BenchArm = {},
): BenchIeReport {
  const rooms = specs.map((s) => runBenchRoom(s, arm));
  const total: Record<string, number> = {};
  for (const r of rooms)
    for (const [k, v] of Object.entries(r.findings_after_furnish)) total[k] = (total[k] ?? 0) + v;
  const placed = rooms.reduce(
    (n, r) =>
      n +
      r.furnish.reduce((m, f) => m + f.placed.length, 0) +
      r.extra_generic.filter((x) => x.placed).length,
    0,
  );
  const unplaced = rooms.reduce(
    (n, r) =>
      n +
      r.furnish.reduce((m, f) => m + f.unplaced.length, 0) +
      r.extra_generic.filter((x) => !x.placed).length,
    0,
  );
  const withExpect = rooms.filter((r) => r.product.expected_fits !== null);
  return {
    set: BENCH_IE_SET,
    label: BENCH_IE_LABEL,
    arm,
    engine_note:
      'furnishRoom (standard sets), placeFurniture, furnitureFindings (PL-FURN-01..04) on main; clearance values are unverified assumptions (rules.ts)',
    rooms,
    summary: {
      fixtures: rooms.length,
      pieces_requested: placed + unplaced,
      pieces_placed: placed,
      pieces_unplaced_with_reason: rooms.reduce(
        (n, r) =>
          n +
          r.furnish.reduce((m, f) => m + f.unplaced.filter((u) => u.reason.length > 10).length, 0),
        0,
      ),
      rooms_without_a_set: rooms.flatMap((r) =>
        r.furnish.filter((f) => f.no_set).map((f) => `${r.id}: ${f.room}`),
      ),
      findings_after_furnish_total: total,
      products_fit: rooms.filter((r) => r.product.fits).length,
      products_fit_with_clearance_warning: rooms.filter(
        (r) => r.product.fits && r.product.findings_on_product.length > 0,
      ).length,
      products_not_fit: rooms.filter((r) => !r.product.fits).length,
      expectations_met: `${withExpect.filter((r) => r.product.meets_expectation).length} of ${withExpect.length}`,
      kitchen_layouts_fitting: rooms.reduce(
        (n, r) => n + r.kitchens.reduce((m, k) => m + k.layouts.length, 0),
        0,
      ),
      kitchen_grids_exact: rooms.reduce(
        (n, r) => n + r.kitchens.reduce((m, k) => m + k.layouts.filter((l) => l.exact).length, 0),
        0,
      ),
      kitchen_grids_refused: rooms.flatMap((r) =>
        r.kitchens.flatMap((k) =>
          k.layouts.filter((l) => l.reason).map((l) => `${r.id} ${k.room} ${l.kind}: ${l.reason}`),
        ),
      ),
    },
  };
}
