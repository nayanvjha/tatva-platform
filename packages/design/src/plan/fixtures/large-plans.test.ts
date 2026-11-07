import { PlanLimits, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { GRID_PLAN_SIZES, gridPlan } from './large-plans';

describe('large test plans (DS-027)', () => {
  for (const n of GRID_PLAN_SIZES) {
    it(`builds a valid ${n}-wall plan within the limits`, { timeout: 30_000 }, () => {
      const plan = gridPlan(n);
      expect(PlanScene.safeParse(plan).success).toBe(true);
      expect(plan.walls).toHaveLength(n);
      expect(plan.nodes.length).toBeLessThanOrEqual(PlanLimits.nodes);
      expect(plan.rooms.length).toBeLessThanOrEqual(PlanLimits.rooms);
      expect(plan.openings.length).toBeLessThanOrEqual(PlanLimits.openings);
      const an = analysePlan(plan);
      expect(an.rooms.every((r) => r.polygon !== null)).toBe(true);
      expect(an.openings.every((o) => o.wall !== null && o.fits)).toBe(true);
    });
  }

  it('is deterministic', () => {
    expect(JSON.stringify(gridPlan(200))).toBe(JSON.stringify(gridPlan(200)));
  });
});
