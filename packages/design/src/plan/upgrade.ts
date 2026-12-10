import {
  PLAN_SCHEMA,
  PLAN_SCHEMA_V1,
  type PlanScene,
  type PlanSceneAny,
  type PlanSceneV1,
  type WallKindV1,
} from '@tatva/contracts';
import {
  DEFAULT_LEVEL_ID,
  DEFAULT_LEVEL_NAME,
  freePlanId,
  groundLevel,
  SYSTEM_LAYER_NAME,
  systemLayers,
} from './model';
import { upgradePlanPartSpecs } from './parts/upgrade-part-spec';

/**
 * Plan versions (DS-006, D-DS-014, D-DS-021). `upgradePlan` turns a `plan-1` into the `plan-2`
 * that means the same thing: one ground-floor level at the datum holding every node, room and the
 * underlay, the eight system layers, no new parts, `display_units: 'both'` (what PS-1 showed) and
 * no stored north (it is derived from `facing` when read, `planNorth`). `downgradePlan` is its
 * inverse for any plan that uses no plan-2 part, so `downgradePlan(upgradePlan(p))` equals `p`.
 * Both are pure: no clock, no randomness, and the input is never changed.
 */

/**
 * The plan as plan-2. A plan-2 comes back as the same object unless a part spec needs a newer
 * schema (AHS-P02.2; none does today).
 */
export function upgradePlan(scene: PlanSceneAny): PlanScene {
  if (scene.schema === PLAN_SCHEMA) return upgradePlanPartSpecs(scene);
  const used = new Set<string>(
    [...scene.nodes, ...scene.walls, ...scene.openings, ...scene.rooms].map((x) => x.id),
  );
  const levelId = freePlanId(used, DEFAULT_LEVEL_ID);
  used.add(levelId);
  return {
    schema: PLAN_SCHEMA,
    units: scene.units,
    name: scene.name,
    display_units: 'both',
    plot: scene.plot
      ? {
          width: scene.plot.width,
          depth: scene.plot.depth,
          outline: null,
          road_sides: [],
          rule_set_id: null,
        }
      : null,
    facing: scene.facing,
    north: null,
    wall_height: scene.wall_height,
    levels: [groundLevel(levelId, scene.underlay ? { ...scene.underlay } : null)],
    nodes: scene.nodes.map((n) => ({ id: n.id, level_id: levelId, x_mm: n.x_mm, y_mm: n.y_mm })),
    walls: scene.walls.map((w) => ({ ...w })),
    openings: scene.openings.map((o) => ({ ...o })),
    rooms: scene.rooms.map((r) => ({
      id: r.id,
      level_id: levelId,
      name: r.name,
      type: r.type,
      anchor: r.anchor,
      finishes: null,
    })),
    columns: [],
    stairs: [],
    voids: [],
    furniture: [],
    annotations: [],
    dimensions: [],
    layers: systemLayers(used),
    brief: scene.brief,
    origin: scene.origin,
    style: scene.style,
    reviews: scene.reviews,
  };
}

/** Why a plan-2 cannot be written as plan-1, or null when it can. */
export function plan2Parts(scene: PlanScene): string | null {
  if (scene.levels.length !== 1) return 'more than one level';
  const l = scene.levels[0]!;
  if (l.name !== DEFAULT_LEVEL_NAME || l.order !== 0) return 'a renamed or reordered level';
  if (l.elevation.value_mm !== 0 || l.elevation.provenance !== null) return 'a level elevation';
  if (l.wall_height !== null) return 'a level height';
  if (l.slab_mm !== null) return 'a slab thickness';
  if (l.underlay && ((l.underlay.source_id ?? null) !== null || (l.underlay.page ?? null) !== null))
    return 'an underlay source';
  if (scene.columns.length) return 'columns';
  if (scene.stairs.length) return 'stairs';
  if (scene.voids.length) return 'voids';
  if (scene.furniture.length) return 'furniture';
  if (scene.annotations.length) return 'annotations';
  if (scene.dimensions.length) return 'dimensions';
  if (scene.north !== null) return 'a north reference';
  if (scene.display_units !== 'both') return 'a unit preference';
  if (
    scene.layers.some(
      (x) =>
        x.kind !== 'system' ||
        !x.system_key ||
        !x.visible ||
        x.locked ||
        x.name !== SYSTEM_LAYER_NAME[x.system_key],
    )
  )
    return 'changed or user layers';
  if (scene.walls.some((w) => w.kind !== 'exterior' && w.kind !== 'interior'))
    return 'partition or glass walls';
  if (scene.rooms.some((r) => r.finishes !== null)) return 'room finishes';
  if (
    scene.plot &&
    (scene.plot.outline !== null || scene.plot.road_sides.length || scene.plot.rule_set_id !== null)
  )
    return 'plot outline or road details';
  if (scene.site) return 'a plot site';
  return null;
}

/** True when `downgradePlan` would return null. */
export function usesPlan2Parts(scene: PlanScene): boolean {
  return plan2Parts(scene) !== null;
}

/**
 * The plan as plan-1, or null when it uses anything plan-1 cannot hold. Used in tests and checks
 * only; never shown to members.
 */
export function downgradePlan(scene: PlanScene): PlanSceneV1 | null {
  if (usesPlan2Parts(scene)) return null;
  const u = scene.levels[0]!.underlay;
  return {
    schema: PLAN_SCHEMA_V1,
    units: scene.units,
    name: scene.name,
    plot: scene.plot ? { width: scene.plot.width, depth: scene.plot.depth } : null,
    facing: scene.facing,
    wall_height: scene.wall_height,
    nodes: scene.nodes.map((n) => ({ id: n.id, x_mm: n.x_mm, y_mm: n.y_mm })),
    walls: scene.walls.map((w) => ({ ...w, kind: w.kind as WallKindV1 })),
    openings: scene.openings.map((o) => ({ ...o })),
    rooms: scene.rooms.map((r) => ({ id: r.id, name: r.name, type: r.type, anchor: r.anchor })),
    underlay: u
      ? {
          file_name: u.file_name,
          width_px: u.width_px,
          height_px: u.height_px,
          mm_per_px: u.mm_per_px,
          calibrated: u.calibrated,
          opacity: u.opacity,
        }
      : null,
    brief: scene.brief,
    origin: scene.origin,
    style: scene.style,
    reviews: scene.reviews,
  };
}
