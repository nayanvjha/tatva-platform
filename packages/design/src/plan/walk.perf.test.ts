import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { gridPlan } from './fixtures/large-plans';
import { resolveWalkStep, walkerOverlaps, walkObstacles } from './walk';

/**
 * BF-101 section 7 item 8 (runs only with PLAN_PERF=1): on the 400-wall fixture (`gridPlan(400)`,
 * the editor's `?fixture=grid-400`), building the walk obstacles takes under 50 ms (median of 20
 * runs, with the plan's analysis already done, as the 3D view has it) and one `resolveWalkStep`
 * under 0.5 ms (median of 2,000 steps of up to 500 mm, the reduced-motion step). Both budgets are
 * estimates. Machine-specific; the measured figures are printed and recorded in BF-101.
 */
const run = process.env.PLAN_PERF === '1' ? describe : describe.skip;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

run('walk collision perf (BF-101)', () => {
  it('builds obstacles under 50 ms and resolves a step under 0.5 ms on 400 walls', () => {
    const plan = gridPlan(400);
    const an = analysePlan(plan);
    const builds: number[] = [];
    let obstacles = walkObstacles(plan, an);
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      obstacles = walkObstacles(plan, an);
      builds.push(performance.now() - t);
    }
    const xs = plan.nodes.map((n) => n.x_mm);
    const ys = plan.nodes.map((n) => n.y_mm);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    // A fixed pseudo-random walk (no Math.random, so every run measures the same steps).
    let seed = 1010;
    const rnd = () => ((seed = (seed * 16_807) % 2_147_483_647) - 1) / 2_147_483_646;
    let p = { x: x0 + 1_500, y: y0 + 1_500 };
    while (walkerOverlaps(obstacles, p, 250)) p = { x: p.x + 100, y: p.y + 37 };
    const steps: number[] = [];
    for (let i = 0; i < 2_000; i++) {
      const a = rnd() * 2 * Math.PI;
      const to = { x: p.x + 500 * Math.cos(a), y: p.y + 500 * Math.sin(a) };
      const t = performance.now();
      p = resolveWalkStep(obstacles, p, to);
      steps.push(performance.now() - t);
      expect(p.x).toBeGreaterThan(x0);
      expect(p.x).toBeLessThan(x1);
      expect(p.y).toBeGreaterThan(y0);
      expect(p.y).toBeLessThan(y1);
    }
    const build = median(builds);
    const step = median(steps);
    const worst = Math.max(...steps);
    process.stdout.write(
      `BF-101 perf: ${obstacles.length} obstacles from ${plan.walls.length} walls; build median ${build.toFixed(2)} ms; step median ${step.toFixed(4)} ms, worst ${worst.toFixed(3)} ms\n`,
    );
    expect(build).toBeLessThan(50);
    expect(step).toBeLessThan(0.5);
  });
});
