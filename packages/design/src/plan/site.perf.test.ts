import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from './commands';
import { analyseLevels } from './levels';
import { createBlankPlan } from './model';
import { buildableEnvelope, makeSite, resolveSiteRules } from './site';
import { siteFindings } from './site-checks';

/**
 * DS-018 sub-task 15 (runs only with PLAN_PERF=1): the envelope plus the site checks for a
 * 12-corner plot stay under 5 ms median of 50 runs (the prompt's proposal budget), with the plan's
 * analysis already done (the editor and `validatePlan` have it). Machine-specific; the measured
 * figure is printed and recorded.
 */
const run = process.env.PLAN_PERF === '1' ? describe : describe.skip;

// A 12-corner stepped plot about 20 m by 20 m.
const corners = [
  [0, 0],
  [20_000, 0],
  [20_000, 6_000],
  [18_000, 6_000],
  [18_000, 12_000],
  [20_000, 12_000],
  [20_000, 20_000],
  [8_000, 20_000],
  [8_000, 18_000],
  [2_000, 18_000],
  [2_000, 20_000],
  [0, 20_000],
].map(([x, y]) => ({ x_mm: x!, y_mm: y! }));

run('site envelope and checks performance (DS-018)', () => {
  it('12-corner plot: envelope plus checks under 5 ms median', () => {
    const site = {
      ...makeSite(corners, 'user'),
      road_edges: [
        {
          edge_index: 0,
          road_width_mm: {
            value_mm: 9_000,
            provenance: {
              source: 'user' as const,
              confidence: null,
              uncertainty_mm: 10,
              note: null,
            },
          },
        },
      ],
      rule_set: {
        kind: 'custom' as const,
        setbacks_mm: { front: 3_000, rear: 1_500, side: 1_000 },
        ground_coverage_pct: 60,
        far: 1.8,
        max_height_mm: 12_000,
        max_floors: 3,
      },
    };
    const plan = applyPlanCommands(createBlankPlan('Perf'), [
      { type: 'set_site', site },
      {
        type: 'add_rect_room',
        x_mm: 2_000,
        y_mm: 4_000,
        w_mm: 8_000,
        h_mm: 8_000,
        name: 'Living',
        room_type: 'living',
      },
    ]);
    const analyses = analyseLevels(plan);
    const times: number[] = [];
    for (let i = 0; i < 50; i++) {
      const t = performance.now();
      buildableEnvelope(site, resolveSiteRules(site));
      siteFindings(plan, analyses);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const median = times[25]!;
    process.stdout.write(`DS-018 site envelope + checks median ${median.toFixed(2)} ms\n`);
    expect(median).toBeLessThan(5);
  });
});
