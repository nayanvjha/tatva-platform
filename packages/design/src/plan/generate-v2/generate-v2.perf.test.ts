import { describe, expect, it } from 'vitest';
import { DEFAULT_BRIEF } from '../language';
import { generatePlansV2 } from './index';
import { WORST_BRIEF, worstSite } from '../fixtures/worst-brief';

/**
 * Wall-clock budgets for generator v2, run on demand only (`PLAN_PERF=1`, DS-016 rule): the worst
 * case inside the API's 5 s limit, and a 4BHK on a rectangle (the wizard case) measured as a
 * median and 95th percentile over 10 runs. Machine-specific.
 */
describe('generator v2 time (on demand)', () => {
  it('the worst case finishes inside the 5 s API limit', () => {
    const t0 = performance.now();
    generatePlansV2({ brief: WORST_BRIEF, site: worstSite() });
    const ms = performance.now() - t0;
    process.stdout.write(`worst case: ${Math.round(ms)} ms\n`);
    expect(ms).toBeLessThan(5_000);
  });

  it('a 4BHK on a rectangle: p95 of 10 runs under 2 s (Node)', () => {
    const brief = {
      ...DEFAULT_BRIEF,
      bedrooms: 4,
      bathrooms: 4,
      plot_width_mm: 13_000,
      plot_depth_mm: 18_000,
    };
    const times: number[] = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      generatePlansV2({ brief, site: null });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    process.stdout.write(
      `4BHK rectangle: median ${Math.round(times[4]!)} ms, p95 ${Math.round(times[9]!)} ms\n`,
    );
    expect(times[9]!).toBeLessThan(2_000);
  });
});
