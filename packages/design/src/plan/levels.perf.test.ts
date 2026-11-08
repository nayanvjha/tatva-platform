import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from './commands';
import { gridPlan } from './fixtures/large-plans';
import { analyseLevels } from './levels';
import { validatePlan } from './validate';

/**
 * DS-015 sub-task 20 (runs only with PLAN_PERF=1): analysing and checking a three-level plan with
 * about 100 walls per level stays under 50 ms median of 20 runs (the PS-1 4BHK budget applied per
 * plan, a proposal). Machine-specific; the measured figure is printed and recorded in DS-015.
 */
function hundredWallLevel(): PlanScene {
  const g = gridPlan(50);
  const shift = 30_000;
  const suffix = (id: string) => `${id}b`;
  return {
    ...g,
    nodes: [...g.nodes, ...g.nodes.map((n) => ({ ...n, id: suffix(n.id), x_mm: n.x_mm + shift }))],
    walls: [
      ...g.walls,
      ...g.walls.map((w) => ({ ...w, id: suffix(w.id), a: suffix(w.a), b: suffix(w.b) })),
    ],
    openings: [
      ...g.openings,
      ...g.openings
        .slice(0, 50)
        .map((o) => ({ ...o, id: suffix(o.id), wall_id: suffix(o.wall_id) })),
    ],
    rooms: [
      ...g.rooms,
      ...g.rooms.map((r) => ({
        ...r,
        id: suffix(r.id),
        anchor: { ...r.anchor, x_mm: r.anchor.x_mm + shift },
      })),
    ],
  };
}

describe('three levels perf (DS-015)', () => {
  it('analyse and check three levels of about 100 walls each in under 50 ms median of 20', () => {
    let p = hundredWallLevel();
    for (const name of ['First floor', 'Second floor'])
      p = applyPlanCommand(p, {
        type: 'add_level',
        name,
        height_mm: 3_000,
        copy_from: 'l1',
        copy: 'all',
      });
    expect(p.levels).toHaveLength(3);
    expect(p.walls.length).toBeGreaterThanOrEqual(270);
    const runs: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      const analyses = analyseLevels(p);
      validatePlan(p, analyses.get('l1'));
      runs.push(performance.now() - t);
    }
    runs.sort((a, b) => a - b);
    const median = (runs[9]! + runs[10]!) / 2;
    // The failure message prints the measured runs (as DS-016's budgets do).
    expect(
      median,
      `DS-015 three levels, ${p.walls.length} walls: median ${median.toFixed(1)} ms; runs ${runs.map((x) => x.toFixed(1)).join(', ')}`,
    ).toBeLessThan(50);
  });
});
