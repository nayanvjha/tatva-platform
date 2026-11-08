// Writes the plan generator benchmark report (DS-019 sub-task 15, D-DS-159):
//   benchmark/reports/plan-v2.json and plan-v2.md, from the built engine. Run with
//   `pnpm --filter @tatva/design bench:plan`, which builds first. The fixtures are synthetic
//   briefs: a regression set, not a measure of homeowner satisfaction. Runtimes are measured here
//   (the engine never reads a clock) and are machine-specific.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const design = require('../dist/index.js');

const reports = join(dirname(fileURLToPath(import.meta.url)), '..', 'benchmark', 'reports');
mkdirSync(reports, { recursive: true });

// One warm-up pass so the first fixture's time does not include loading the engine.
design.runPlanBenchmark({ only: ['r03-2bhk-default'], repeat: false });
const report = design.runPlanBenchmark({
  now: () => performance.now(),
  runDate: process.env.BENCHMARK_RUN_DATE ?? new Date().toISOString().slice(0, 10),
});
writeFileSync(join(reports, `${report.fixture_set}.json`), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(reports, `${report.fixture_set}.md`), design.planBenchmarkMarkdown(report));
const hard = report.targets.filter((t) => t.hard);
console.log(
  `Wrote ${report.fixture_set}: ${report.results.length} fixtures; hard targets met ${hard.filter((t) => t.met).length} of ${hard.length}`,
);
