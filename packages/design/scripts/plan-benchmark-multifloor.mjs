// Writes the multi-floor plan generator benchmark (DS-021 sub-task 15, D-DS-182):
//   benchmark/reports/plan-v2-multifloor.json and .md, from the built engine. Run with
//   `pnpm --filter @tatva/design bench:plan:multifloor`, which builds first. It also reruns
//   DS-019's single-floor benchmark (without timing) and counts briefs whose v2 output hash matches
//   the committed plan-v2.json, so a regression shows here. The fixtures are synthetic briefs: a
//   regression set, not a measure of homeowner satisfaction. Runtimes are machine-specific.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const design = require('../dist/index.js');

const reports = join(dirname(fileURLToPath(import.meta.url)), '..', 'benchmark', 'reports');
mkdirSync(reports, { recursive: true });

// One warm-up pass so the first fixture's time does not include loading the engine.
design.runMultiFloorBenchmark({ only: ['mf01-g1-two-kitchens'], repeat: false });
const report = design.runMultiFloorBenchmark({
  now: () => performance.now(),
  runDate: process.env.BENCHMARK_RUN_DATE ?? new Date().toISOString().slice(0, 10),
});
const committed = JSON.parse(readFileSync(join(reports, 'plan-v2.json'), 'utf8'));
const single = design.runPlanBenchmark({ repeat: false });
const before = new Map(committed.results.map((r) => [r.fixture_id, r.v2.output_hash]));
report.single_floor = {
  fixtures: single.results.length,
  unchanged: single.results.filter((r) => before.get(r.fixture_id) === r.v2.output_hash).length,
};
writeFileSync(join(reports, `${report.fixture_set}.json`), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(reports, `${report.fixture_set}.md`), design.multiFloorMarkdown(report));
const hard = report.targets.filter((t) => t.hard);
console.log(
  `Wrote ${report.fixture_set}: ${report.results.length} fixtures; hard targets met ${hard.filter((t) => t.met).length} of ${hard.length}; single-floor unchanged ${report.single_floor.unchanged} of ${report.single_floor.fixtures}`,
);
