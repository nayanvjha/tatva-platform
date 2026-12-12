import { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  createBlankPlan,
  GRID_PLAN_SIZES,
  type GridPlanSize,
  gridPlan,
} from '@tatva/design';

/**
 * The performance test entry (DS-027, D-DS-033): `/studio/plan?fixture=grid-400` opens a large
 * test plan without the wizard, and `?fixture=blank` an empty one (for the behaviour script). Only in local, development and test builds; in production and
 * staging the query is ignored, so it can never open there.
 */
/** AHS-P05.2: `?fixture=furnished` opens two rooms with pieces and a modelled table (parts). */
/** AHS-P05.5: `?fixture=clearance` is the same plan with a real sofa (a seat needs a path in front). */
export type PlanFixtureId = `grid-${GridPlanSize}` | 'blank' | 'furnished' | 'clearance';

const ALLOWED_ENVS = new Set(['local', 'development', 'test']);

export function planFixtureFromQuery(
  value: string | string[] | undefined,
  env: { APP_ENV?: string; PLAN_STUDIO?: string },
): PlanFixtureId | null {
  if (env.PLAN_STUDIO !== 'on' || !env.APP_ENV || !ALLOWED_ENVS.has(env.APP_ENV)) return null;
  if (typeof value !== 'string') return null;
  if (value === 'blank') return 'blank';
  if (value === 'furnished') return 'furnished';
  if (value === 'clearance') return 'clearance';
  const m = /^grid-(\d+)$/.exec(value);
  const n = m ? Number(m[1]) : NaN;
  return (GRID_PLAN_SIZES as readonly number[]).includes(n) ? (value as PlanFixtureId) : null;
}

export function fixturePlan(id: PlanFixtureId): PlanScene {
  if (id === 'blank') return createBlankPlan('Test plan, blank');
  if (id === 'furnished') return furnishedPlan();
  if (id === 'clearance') return clearancePlan();
  return gridPlan(Number(id.slice('grid-'.length)) as GridPlanSize);
}

/** A dining room with a modelled table (parts) and a living room with a sofa; a lamp outside. */
export function furnishedPlan(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Furnished'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
    {
      type: 'add_rect_room',
      x_mm: 5_000,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Living',
      room_type: 'living',
    },
  ]);
  const level = p.levels[0]!.id;
  const piece = (id: string, label: string, x: number, y: number, w: number, d: number) => ({
    id,
    level_id: level,
    item: { kind: 'generic' as const, ref: id, variant_ref: null, label },
    category: 'dining_table',
    x_mm: x,
    y_mm: y,
    rotation_deg: 0 as const,
    size: { width_mm: w, depth_mm: d, height_mm: 750, source: 'generic_standard', note: null },
    elevation_mm: 0,
    front_access: 'none' as const,
    floor_layer: false,
    layer_id: null,
    locked: false,
  });
  const base = PlanScene.parse({
    ...p,
    furniture: [
      piece('table_1', 'Table', 2_500, 2_000, 1_200, 600),
      piece('sofa_1', 'Sofa', 7_000, 2_000, 1_800, 800),
      piece('lamp_1', 'Lamp', 12_000, 2_000, 300, 300),
    ],
  });
  return applyPlanCommands(base, [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    },
  ]);
}

/**
 * AHS-P05.5: the furnished plan with `sofa_1` as a real sofa (category `sofa`, a seat), so the
 * clearance engine asks for its walking path in front (`path_width`). Where it stands, the path is
 * clear; moved towards the Living room's far wall, the path falls short. The other pieces are
 * unchanged, so the earlier 3D editor tests keep `furnished` as it is.
 */
export function clearancePlan(): PlanScene {
  const p = furnishedPlan();
  return PlanScene.parse({
    ...p,
    furniture: p.furniture.map((f) =>
      f.id === 'sofa_1' ? { ...f, category: 'sofa', front_access: 'seat' } : f,
    ),
  });
}
