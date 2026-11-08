import {
  type PlanNode,
  type PlanOpening,
  type PlanRoom,
  PlanScene,
  type PlanWall,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { allCrossingPlan, angledHundredPlan } from '../fixtures/angled-plans';
import { createBlankPlan, INTERIOR_WALL_MM, planLength, provenance } from '../model';
import { validatePlan } from '../validate';

/**
 * DS-016 sub-task 9 and section 11: timing at the plan limits.
 *
 * Figures are machine-specific. Measured on 8 Nov 2026 on the agent's laptop (Apple M1, 8 GB,
 * loaded by other sessions), this file's cases alone, three separate runs:
 * - the limit plan (3 levels, each at the per-level limits), analysis of the lowest level plus
 *   checks of all three: medians of 10 runs 199, 140 and 138 ms; the budget is the highest
 *   median times 1.5, rounded up: 300 ms (D-DS-122);
 * - 100 walls (40 angled), analysis plus checks: medians 2.9, 2.5 and 3.1 ms, against the PS-1
 *   spec's 16 ms;
 * - the adversarial plan (400 walls, each crossing every other), analysis only: best of 3 649,
 *   460 and 575 ms, against the DS-013 ceiling of 1 s (best of 3, so one run slowed by the
 *   scheduler does not fail the check; a real regression slows every run).
 * Each failure message gives the measured figures, so a slow machine shows as slow everywhere and
 * a regression shows in one place.
 */

const LIMIT_BUDGET_MS = 300;
const HUNDRED_BUDGET_MS = 16;
const ADVERSARIAL_BUDGET_MS = 1_000;

function time(fn: () => void): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

const fmt = (xs: number[]) => xs.map((x) => x.toFixed(1)).join(', ');

/**
 * A plan at the per-level limits on each of three levels (1,200 walls, 2,400 nodes, 600 openings
 * and 300 rooms in all, the plan-wide limits): per level a 10 by 10 grid of 3 m rooms with 1 m
 * gaps, every wall with its own two nodes (so coincident corners must merge), each room with a
 * door and a window.
 */
function limitPlan(levels = 3): PlanScene {
  const base = createBlankPlan('Limit plan');
  const nodes: PlanNode[] = [];
  const walls: PlanWall[] = [];
  const rooms: PlanRoom[] = [];
  const openings: PlanOpening[] = [];
  const levelList = Array.from({ length: levels }, (_, k) => ({
    ...base.levels[0]!,
    id: `l${k + 1}`,
    name: `Level ${k + 1}`,
    order: k,
    elevation:
      k === 0
        ? { value_mm: 0, provenance: null }
        : { value_mm: k * 3_200, provenance: provenance('user', k * 3_200) },
  }));
  for (const level of levelList) {
    const node = (x: number, y: number) => {
      const id = `n${nodes.length + 1}`;
      nodes.push({ id, level_id: level.id, x_mm: x, y_mm: y });
      return id;
    };
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        const [x, y] = [c * 4_000, r * 4_000];
        const corners: [number, number][] = [
          [x, y],
          [x + 3_000, y],
          [x + 3_000, y + 3_000],
          [x, y + 3_000],
        ];
        const ids = corners.map((p, i) => {
          const q = corners[(i + 1) % 4]!;
          const id = `w${walls.length + 1}`;
          walls.push({
            id,
            a: node(p[0], p[1]),
            b: node(q[0], q[1]),
            thickness_mm: INTERIOR_WALL_MM,
            kind: 'interior',
            length: provenance('user', 3_000),
          });
          return id;
        });
        for (const [wall, kind] of [
          [ids[0]!, 'door'],
          [ids[2]!, 'window'],
        ] as const) {
          openings.push({
            id: `op${openings.length + 1}`,
            wall_id: wall,
            kind,
            offset_mm: 1_500,
            width_mm: kind === 'door' ? 900 : 1_200,
            height_mm: kind === 'door' ? 2_100 : 1_200,
            sill_mm: kind === 'door' ? 0 : 900,
            swing: kind === 'door' ? 'left' : 'none',
            side: 1,
            provenance: provenance('user', 900),
          });
        }
        rooms.push({
          id: `room${rooms.length + 1}`,
          level_id: level.id,
          name: `Room ${rooms.length + 1}`,
          type: 'bedroom',
          anchor: { x_mm: x + 1_500, y_mm: y + 1_500 },
          finishes: null,
        });
      }
    }
  }
  return {
    ...base,
    wall_height: planLength(3_000, 'user'),
    levels: levelList,
    nodes,
    walls,
    openings,
    rooms,
  };
}

describe('plan engine timing at the limits (DS-016)', () => {
  it('builds a limit plan the contract accepts, at every per-level limit', () => {
    const plan = limitPlan();
    expect(PlanScene.safeParse(plan).success).toBe(true);
    expect([plan.walls.length, plan.nodes.length, plan.openings.length, plan.rooms.length]).toEqual(
      [1_200, 2_400, 600, 300],
    );
    const an = analysePlan(plan);
    expect(an.rooms.filter((g) => g.face !== null)).toHaveLength(100);
    expect(an.rooms.every((g) => g.area_mm2 === 9_000_000)).toBe(true);
  });

  it(`analyses and checks the limit plan within ${LIMIT_BUDGET_MS} ms (median of 10)`, () => {
    const plan = limitPlan();
    validatePlan(plan, analysePlan(plan)); // warm-up
    const runs = Array.from({ length: 10 }, () =>
      time(() => validatePlan(plan, analysePlan(plan))),
    );
    const m = median(runs);
    expect(m, `limit plan median ${m.toFixed(1)} ms; runs ${fmt(runs)}`).toBeLessThan(
      LIMIT_BUDGET_MS,
    );
  });

  it(`analyses and checks 100 walls within the PS-1 spec's ${HUNDRED_BUDGET_MS} ms (median of 10)`, () => {
    const plan = angledHundredPlan();
    expect(plan.walls).toHaveLength(100);
    validatePlan(plan, analysePlan(plan));
    const runs = Array.from({ length: 10 }, () =>
      time(() => validatePlan(plan, analysePlan(plan))),
    );
    const m = median(runs);
    expect(m, `100-wall median ${m.toFixed(1)} ms; runs ${fmt(runs)}`).toBeLessThan(
      HUNDRED_BUDGET_MS,
    );
  });

  it(`analyses 400 walls all crossing each other in under ${ADVERSARIAL_BUDGET_MS} ms (best of 3)`, () => {
    const plan = allCrossingPlan(400);
    expect(PlanScene.safeParse(plan).success).toBe(true);
    expect(plan.walls).toHaveLength(400);
    const runs = Array.from({ length: 3 }, () => time(() => analysePlan(plan)));
    const best = Math.min(...runs);
    expect(best, `adversarial best ${best.toFixed(1)} ms; runs ${fmt(runs)}`).toBeLessThan(
      ADVERSARIAL_BUDGET_MS,
    );
  });
});
