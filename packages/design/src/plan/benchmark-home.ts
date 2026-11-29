import { PlanScene } from '@tatva/contracts';
import { analysePlan } from './analyse';
import { planBoq } from './boq';
import expectedRaw from './fixtures/benchmark-home.expected.json';
import raw from './fixtures/benchmark-home.json';
import { validatePlan } from './validate';

/**
 * Scenario 2 W1.02 (WP-06): the fixed benchmark home (W0.07 fixture: 30x40 ft plot, 2BHK, TV wall,
 * wardrobe wall, L-shaped kitchen, one custom piece) and its known answers. The answers were made
 * by the engine at the W1.02 commit and frozen; a rule change that moves one fails the tests.
 */
export const BENCHMARK_HOME: PlanScene = PlanScene.parse(raw);

export interface BenchmarkAnswers {
  set_version: string;
  findings: { rule_id: string; severity: string; element_ids: string[] }[];
  rooms: { id: string; type: string; net_area_mm2: number }[];
}

export const BENCHMARK_EXPECTED = expectedRaw as BenchmarkAnswers;

/** The engine's answers on the benchmark home, in a stable order. */
export function benchmarkAnswers(plan: PlanScene = BENCHMARK_HOME): BenchmarkAnswers {
  const an = analysePlan(plan);
  const findings = validatePlan(plan, an)
    .map((f) => ({
      rule_id: f.rule_id,
      severity: f.severity,
      element_ids: [...f.element_ids].sort(),
    }))
    .sort((a, b) =>
      `${a.rule_id}|${a.element_ids.join(',')}`.localeCompare(
        `${b.rule_id}|${b.element_ids.join(',')}`,
      ),
    );
  const rooms = an.rooms
    .map((g) => ({ id: g.room.id, type: g.room.type, net_area_mm2: Math.round(g.net_area_mm2) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { set_version: 'benchmark-home-v1', findings, rooms };
}

export interface BenchmarkCheck {
  id: string;
  ok: boolean;
  failure: string | null;
}

/**
 * The code-scored checks of the release scorecard on the benchmark home: known answers equal,
 * the plan survives a save round trip (editable), the BOQ has lines for every room (integration),
 * and two runs agree (reliability). Pure and repeatable.
 */
export function benchmarkChecks(): BenchmarkCheck[] {
  const check = (id: string, run: () => string | null): BenchmarkCheck => {
    try {
      const failure = run();
      return { id, ok: failure === null, failure };
    } catch (e) {
      return { id, ok: false, failure: `threw ${e instanceof Error ? e.name : 'Error'}` };
    }
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return [
    check('answers', () =>
      same(benchmarkAnswers(), BENCHMARK_EXPECTED)
        ? null
        : 'findings or areas differ from the expected file',
    ),
    check('round_trip', () => {
      const again = PlanScene.safeParse(JSON.parse(JSON.stringify(BENCHMARK_HOME)));
      return again.success && same(again.data, BENCHMARK_HOME)
        ? null
        : 'the plan does not survive a save';
    }),
    check('boq', () => {
      const boq = planBoq(BENCHMARK_HOME, { generated_at: '2026-11-30T00:00:00.000Z' });
      const text = JSON.stringify(boq);
      const missing = BENCHMARK_HOME.rooms.filter((r) => !text.includes(r.id));
      return missing.length === 0 ? null : `${missing.length} rooms have no BOQ line`;
    }),
    check('repeatable', () =>
      same(benchmarkAnswers(), benchmarkAnswers()) ? null : 'two runs differ',
    ),
  ];
}
