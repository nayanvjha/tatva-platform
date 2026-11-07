import type { PlanScene } from '@tatva/contracts';
import { createBlankPlan, GRID_PLAN_SIZES, type GridPlanSize, gridPlan } from '@tatva/design';

/**
 * The performance test entry (DS-027, D-DS-033): `/studio/plan?fixture=grid-400` opens a large
 * test plan without the wizard, and `?fixture=blank` an empty one (for the behaviour script). Only in local, development and test builds; in production and
 * staging the query is ignored, so it can never open there.
 */
export type PlanFixtureId = `grid-${GridPlanSize}` | 'blank';

const ALLOWED_ENVS = new Set(['local', 'development', 'test']);

export function planFixtureFromQuery(
  value: string | string[] | undefined,
  env: { APP_ENV?: string; PLAN_STUDIO?: string },
): PlanFixtureId | null {
  if (env.PLAN_STUDIO !== 'on' || !env.APP_ENV || !ALLOWED_ENVS.has(env.APP_ENV)) return null;
  if (typeof value !== 'string') return null;
  if (value === 'blank') return 'blank';
  const m = /^grid-(\d+)$/.exec(value);
  const n = m ? Number(m[1]) : NaN;
  return (GRID_PLAN_SIZES as readonly number[]).includes(n) ? (value as PlanFixtureId) : null;
}

export function fixturePlan(id: PlanFixtureId): PlanScene {
  if (id === 'blank') return createBlankPlan('Test plan, blank');
  return gridPlan(Number(id.slice('grid-'.length)) as GridPlanSize);
}
