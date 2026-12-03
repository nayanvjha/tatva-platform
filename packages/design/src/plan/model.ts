import {
  type Facing,
  type MeasurementState,
  PLAN_SCHEMA,
  type PlanLayer,
  PlanLayerSystemKey,
  type PlanLength,
  type PlanLevel,
  type PlanNorthSource,
  type PlanScene,
  type PlanSource,
  type PlanUnderlay,
  type PlanWall,
  type Provenance,
} from '@tatva/contracts';
import { WALL_TYPES } from './india';

/**
 * Plan model helpers (D-PS-05). The six provenance sources map onto the three measurement states
 * the room designer already uses, so readiness reads the same everywhere:
 *   user, ai_estimate, extracted -> estimated; calibrated, sensor -> calibrated;
 *   site_verified -> site_verified (only through a named review, which the API enforces).
 */

export function stateOfSource(source: PlanSource): MeasurementState {
  switch (source) {
    case 'calibrated':
    case 'sensor':
      return 'calibrated';
    case 'site_verified':
      return 'site_verified';
    default:
      return 'estimated';
  }
}

/** Default plus-or-minus, in mm, for a length of `valueMm` from `source` (ASSUMPTION values,
 * the same scale as `defaultUncertainty` in scene.ts). */
export function defaultPlanUncertainty(source: PlanSource, valueMm: number): number {
  switch (source) {
    case 'site_verified':
      return 5;
    case 'sensor':
      return 10;
    case 'calibrated':
      return Math.max(10, Math.ceil(valueMm * 0.01));
    case 'user':
      return Math.max(25, Math.ceil(valueMm * 0.02));
    case 'extracted':
      return Math.max(50, Math.ceil(valueMm * 0.05));
    default:
      return Math.ceil(valueMm * 0.1);
  }
}

/** Provenance notes that mark a length traced or checked on a plan image with no scale (DS-002-A).
 * Such a length stays `ai_estimate` until the scale is set, then becomes `calibrated`. */
export const UNSCALED_TRACED_NOTE = 'Traced on an image with no scale';
export const UNSCALED_CHECKED_NOTE = 'Checked on an image with no scale';

// ---------------------------------------------------------------------------------------------
// Levels (DS-006). A plan-2 has one or more levels; every node and room names one, a wall's level
// is its nodes' level and an opening's level is its wall's. Engine functions that read geometry
// take a level id and default to the lowest level, so a single-level plan behaves as plan-1 did.

/** The id, name and system layers that `upgradePlan` and `createBlankPlan` write (D-DS-016). */
export const DEFAULT_LEVEL_ID = 'l1';
export const DEFAULT_LEVEL_NAME = 'Ground floor';
export const SYSTEM_LAYER_NAME: Record<PlanLayerSystemKey, string> = {
  walls: 'Walls',
  openings: 'Doors and windows',
  rooms: 'Rooms',
  stairs: 'Stairs',
  furniture: 'Furniture',
  annotations: 'Notes',
  dimensions: 'Dimensions',
  underlay: 'Plan image',
};

/** `base` if it is free, else `base-2`, `base-3` and so on. */
export function freePlanId(used: ReadonlySet<string>, base: string): string {
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** The eight system layers (ids `ly-walls` and so on), visible and unlocked. */
export function systemLayers(used: ReadonlySet<string> = new Set()): PlanLayer[] {
  return PlanLayerSystemKey.options.map((key) => ({
    id: freePlanId(used, `ly-${key}`),
    name: SYSTEM_LAYER_NAME[key],
    kind: 'system',
    system_key: key,
    visible: true,
    locked: false,
  }));
}

/** The level a single-level plan is on: the ground floor at the datum. */
export function groundLevel(id: string, underlay: PlanUnderlay | null): PlanLevel {
  return {
    id,
    name: DEFAULT_LEVEL_NAME,
    order: 0,
    elevation: { value_mm: 0, provenance: null },
    wall_height: null,
    slab_mm: null,
    underlay,
  };
}

/** The level with the lowest `order`. */
export function defaultLevel(plan: Pick<PlanScene, 'levels'>): PlanLevel {
  let best = plan.levels[0]!;
  for (const l of plan.levels) if (l.order < best.order) best = l;
  return best;
}

/** The level with this id, or the lowest level when `levelId` is not given. Throws on a missing id. */
export function planLevel(plan: Pick<PlanScene, 'levels'>, levelId?: string | null): PlanLevel {
  if (levelId === undefined || levelId === null) return defaultLevel(plan);
  const level = plan.levels.find((l) => l.id === levelId);
  if (!level) throw new Error(`No level ${levelId}.`);
  return level;
}

/** The level a wall is on (its first node's level), or null for a wall with a missing node. */
export function wallLevelId(plan: Pick<PlanScene, 'nodes'>, wall: PlanWall): string | null {
  return plan.nodes.find((n) => n.id === wall.a)?.level_id ?? null;
}

/**
 * The plan seen from one level: only that level's nodes, walls, openings, rooms and (DS-014)
 * columns. Everything
 * else is kept as it is. A single-level plan comes back as the same object, so single-level
 * results cannot differ from plan-1's.
 */
export function levelView(plan: PlanScene, levelId?: string | null): PlanScene {
  const level = planLevel(plan, levelId);
  if (plan.levels.length === 1) return plan;
  const nodes = plan.nodes.filter((n) => n.level_id === level.id);
  const ids = new Set(nodes.map((n) => n.id));
  const walls = plan.walls.filter((w) => ids.has(w.a));
  const wallIds = new Set(walls.map((w) => w.id));
  return {
    ...plan,
    nodes,
    walls,
    openings: plan.openings.filter((o) => wallIds.has(o.wall_id)),
    rooms: plan.rooms.filter((r) => r.level_id === level.id),
    columns: plan.columns.filter((c) => c.level_id === level.id),
  };
}

/** The plan image under a level (the lowest level by default). */
export function levelUnderlay(
  plan: Pick<PlanScene, 'levels'>,
  levelId?: string | null,
): PlanUnderlay | null {
  return planLevel(plan, levelId).underlay;
}

/** A level's clear height: its own, or the plan's default. */
export function levelWallHeight(plan: PlanScene, levelId?: string | null): PlanLength {
  return planLevel(plan, levelId).wall_height ?? plan.wall_height;
}

/** Bearing of true north, clockwise from the top of the sheet, for each `facing` (the direction
 * the top faces). The same table `compassZone` uses. */
export const FACING_NORTH_BEARING: Record<Facing, number> = {
  north: 0,
  east: 270,
  south: 180,
  west: 90,
};

/**
 * The north reference (DS-006, D-DS-015): the stored `north` when a person set one, else one
 * derived from `facing` when read (never stored), else null.
 */
export function planNorth(
  plan: Pick<PlanScene, 'north' | 'facing'>,
): { bearing_deg: number; source: PlanNorthSource | 'from_facing' } | null {
  if (plan.north) return { bearing_deg: plan.north.bearing_deg, source: plan.north.source };
  if (plan.facing) return { bearing_deg: FACING_NORTH_BEARING[plan.facing], source: 'from_facing' };
  return null;
}

/** True when a level has an image under it whose scale is not set. */
export function isUnscaled(plan: Pick<PlanScene, 'levels'>, levelId?: string | null): boolean {
  const u = levelUnderlay(plan, levelId);
  return u !== null && u.calibrated !== true;
}

/** The source for a length a person draws now (DS-002-A): `user` with no image, `calibrated` over a
 * scaled image, and `ai_estimate` over an image with no scale. */
export function tracedSource(plan: Pick<PlanScene, 'levels'>, levelId?: string | null): PlanSource {
  const u = levelUnderlay(plan, levelId);
  if (!u) return 'user';
  return u.calibrated ? 'calibrated' : 'ai_estimate';
}

/** A length traced or checked on the unscaled image (`ai_estimate` with a marker note). */
export function isUnscaledEstimate(p: Provenance): boolean {
  return (
    p.source === 'ai_estimate' &&
    (p.note === UNSCALED_TRACED_NOTE || p.note === UNSCALED_CHECKED_NOTE)
  );
}

/** Lengths that setting the scale upgrades to `calibrated`: hand-traced `user` lengths (PS-1
 * behaviour) and the unscaled estimates above. */
export function isTracedOnUnderlay(p: Provenance): boolean {
  return p.source === 'user' || isUnscaledEstimate(p);
}

export function provenance(
  source: PlanSource,
  valueMm: number,
  options: { confidence?: number | null; note?: string | null } = {},
): Provenance {
  return {
    source,
    confidence: options.confidence ?? null,
    uncertainty_mm: Math.min(5_000, defaultPlanUncertainty(source, valueMm)),
    note: options.note ?? null,
  };
}

export function planLength(valueMm: number, source: PlanSource): PlanLength {
  const v = Math.max(1, Math.round(valueMm));
  return { value_mm: v, provenance: provenance(source, v) };
}

export const DEFAULT_WALL_HEIGHT_MM = 3_000;
/** 230 mm (9 inch) brick for outer walls and 115 mm (4.5 inch) for partitions: common Indian
 * practice, a Tatva ASSUMPTION used as the default only; every wall's thickness is editable.
 * DS-014: the values live in `WALL_TYPES` (`india.ts`); these names stay for existing imports. */
export const EXTERIOR_WALL_MM = WALL_TYPES.exterior.default_mm;
export const INTERIOR_WALL_MM = WALL_TYPES.interior.default_mm;

export function createBlankPlan(
  name: string,
  plot: { width_mm: number; depth_mm: number; source: PlanSource } | null = null,
): PlanScene {
  return {
    schema: PLAN_SCHEMA,
    units: 'mm',
    name,
    display_units: 'both',
    plot: plot
      ? {
          width: planLength(plot.width_mm, plot.source),
          depth: planLength(plot.depth_mm, plot.source),
          outline: null,
          road_sides: [],
          rule_set_id: null,
        }
      : null,
    facing: null,
    north: null,
    wall_height: planLength(DEFAULT_WALL_HEIGHT_MM, 'user'),
    levels: [groundLevel(DEFAULT_LEVEL_ID, null)],
    nodes: [],
    walls: [],
    openings: [],
    rooms: [],
    columns: [],
    stairs: [],
    voids: [],
    furniture: [],
    annotations: [],
    dimensions: [],
    layers: systemLayers(),
    brief: null,
    origin: { kind: 'blank', variant: null, seed: null, edited: false },
    style: { floor: 'tile-vitrified-ivory', wall: 'paint-ivory' },
    reviews: [],
  };
}

/** Every id in the plan, across every array (ids are unique plan-wide). */
export function planIds(plan: PlanScene): Set<string> {
  return new Set<string>(
    [
      plan.levels,
      plan.nodes,
      plan.walls,
      plan.openings,
      plan.rooms,
      plan.columns,
      plan.stairs,
      plan.voids,
      plan.furniture,
      plan.annotations,
      plan.dimensions,
      plan.layers,
      plan.section_lines ?? [],
      plan.rooms.flatMap((r) => r.ceiling_features ?? []),
      plan.cabinet_runs ?? [],
      (plan.cabinet_runs ?? []).flatMap((r) => r.modules),
      plan.panel_designs ?? [],
    ].flatMap((list: readonly { id: string }[]) => list.map((x) => x.id)),
  );
}

/** A fresh id with a prefix that is not used in the plan yet (stable, url-safe). */
export function nextPlanId(plan: PlanScene, prefix: string): string {
  const used = planIds(plan);
  let i = 1;
  while (used.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

/** Every length's provenance in the plan (walls, plot, wall height, openings, and the plan-2
 * levels, columns, stairs and voids). */
export function allProvenance(plan: PlanScene): Provenance[] {
  return [
    ...plan.walls.map((w) => w.length),
    ...plan.openings.map((o) => o.provenance),
    plan.wall_height.provenance,
    ...(plan.plot ? [plan.plot.width.provenance, plan.plot.depth.provenance] : []),
    ...plan.levels.flatMap((l) => [
      ...(l.elevation.provenance ? [l.elevation.provenance] : []),
      ...(l.wall_height ? [l.wall_height.provenance] : []),
    ]),
    ...plan.columns.map((c) => c.provenance),
    ...plan.stairs.flatMap((s) => [s.width.provenance, s.run.provenance]),
    ...plan.voids.map((v) => v.provenance),
  ];
}

/**
 * The server-side trust step (mirrors `normaliseSceneStates`, D-TB-03): a client may not claim
 * `site_verified`. Lengths marked so are downgraded to `sensor` unless a site-verification review
 * on `version` exists, and uncertainty is never below the source's default. DS-006 adds the
 * plan-2 trust fields: level elevations and heights, columns, stairs and voids as lengths; a
 * furniture size or the north reference marked `site_verified` without that review becomes
 * `user` (ADR 0008).
 */
export function normalisePlanProvenance(
  plan: PlanScene,
  version: number,
  /**
   * DS-055 item 6 (BF-141): when given, trust is per length. A wall length keeps `site_verified`
   * only when its id is in the set (walls a stored, submitted site measurement backs for this
   * version); every other `site_verified` claim (other walls, openings, heights, plot, levels,
   * columns, stairs, voids, furniture, north) is downgraded whatever the reviews say. The server
   * always passes a set (empty except on the site visit submit path).
   */
  verifiedIds?: ReadonlySet<string>,
): PlanScene {
  const verified =
    verifiedIds === undefined &&
    plan.reviews.some((r) => r.step === 'site_verified' && r.version === version);
  const fix = (p: Provenance, valueMm: number, id?: string): Provenance => {
    const keep = verified || (id !== undefined && verifiedIds?.has(id) === true);
    const source: PlanSource = p.source === 'site_verified' && !keep ? 'sensor' : p.source;
    return {
      ...p,
      source,
      uncertainty_mm: Math.max(
        p.uncertainty_mm,
        Math.min(5_000, defaultPlanUncertainty(source, valueMm)),
      ),
      confidence: source === 'extracted' || source === 'ai_estimate' ? p.confidence : null,
    };
  };
  const fixLength = <T extends PlanLength>(l: T): T => ({
    ...l,
    provenance: fix(l.provenance, l.value_mm),
  });
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  return {
    ...plan,
    walls: plan.walls.map((w) => {
      const a = nodes.get(w.a);
      const b = nodes.get(w.b);
      const len = a && b ? Math.hypot(a.x_mm - b.x_mm, a.y_mm - b.y_mm) : 1;
      return { ...w, length: fix(w.length, len, w.id) };
    }),
    openings: plan.openings.map((o) => ({ ...o, provenance: fix(o.provenance, o.width_mm) })),
    wall_height: {
      ...plan.wall_height,
      provenance: fix(plan.wall_height.provenance, plan.wall_height.value_mm),
    },
    plot: plan.plot
      ? {
          ...plan.plot,
          width: {
            ...plan.plot.width,
            provenance: fix(plan.plot.width.provenance, plan.plot.width.value_mm),
          },
          depth: {
            ...plan.plot.depth,
            provenance: fix(plan.plot.depth.provenance, plan.plot.depth.value_mm),
          },
        }
      : null,
    levels: plan.levels.map((l) => ({
      ...l,
      elevation: l.elevation.provenance
        ? {
            ...l.elevation,
            provenance: fix(l.elevation.provenance, Math.max(1, Math.abs(l.elevation.value_mm))),
          }
        : l.elevation,
      wall_height: l.wall_height ? fixLength(l.wall_height) : null,
    })),
    columns: plan.columns.map((c) => ({
      ...c,
      provenance: fix(c.provenance, Math.max(c.width_mm, c.depth_mm)),
    })),
    stairs: plan.stairs.map((st) => ({
      ...st,
      width: fixLength(st.width),
      run: fixLength(st.run),
    })),
    voids: plan.voids.map((v) => {
      const xs = v.outline.map((p) => p.x_mm);
      const ys = v.outline.map((p) => p.y_mm);
      const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      return { ...v, provenance: fix(v.provenance, Math.max(1, span)) };
    }),
    furniture: plan.furniture.map((f) =>
      f.size.source === 'site_verified' && !verified
        ? { ...f, size: { ...f.size, source: 'user' } }
        : f,
    ),
    north:
      plan.north && plan.north.source === 'site_verified' && !verified
        ? { ...plan.north, source: 'user' }
        : plan.north,
    // DS-018: plot edge lengths and road widths follow the same trust rule.
    ...(plan.site
      ? {
          site: {
            ...plan.site,
            edges: plan.site.edges.map((e, i) => {
              const n = plan.site!.plot.length;
              const a = plan.site!.plot[i]!;
              const b = plan.site!.plot[(i + 1) % n]!;
              return {
                ...e,
                length: fix(e.length, Math.max(1, Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm))),
              };
            }),
            road_edges: plan.site.road_edges.map((r) => ({
              ...r,
              road_width_mm: {
                ...r.road_width_mm,
                provenance: fix(r.road_width_mm.provenance, r.road_width_mm.value_mm),
              },
            })),
          },
        }
      : {}),
  };
}
