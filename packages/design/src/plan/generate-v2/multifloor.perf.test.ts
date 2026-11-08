import { describe, expect, it } from 'vitest';
import { multiFloorFixtures } from '../benchmark/multifloor';
import { generatePlansMultiFloor } from './multifloor';

/**
 * Wall-clock budget for multi-floor generation, run on demand only (`PLAN_PERF=1`, DS-016 rule):
 * the worst G+2 brief in the benchmark (the most rooms a floor allows, every extra and priority)
 * finishes inside the API's 5 s limit (DS-019, D-DS-162). Machine-specific.
 */
describe('multi-floor generation time (on demand)', () => {
  it('the worst G+2 brief finishes inside the 5 s API limit', () => {
    const fx = multiFloorFixtures().find((f) => f.id === 'mf20-worst-g2')!;
    const t0 = performance.now();
    const r = generatePlansMultiFloor({ brief: fx.brief, site: fx.site });
    const ms = performance.now() - t0;
    process.stdout.write(`worst G+2: ${Math.round(ms)} ms, ok ${r.ok}\n`);
    expect(r.ok).toBe(true);
    expect(ms).toBeLessThan(5_000);
  });
});
