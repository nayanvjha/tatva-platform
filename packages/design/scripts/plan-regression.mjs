// Writes the plan generator regression report (BF-041, `15` section 2):
//   benchmark/reports/plan-regression.json and .md, from the built engine. Run with
//   `pnpm --filter @tatva/design bench:plan:regression`, which builds first. The cases are
//   synthetic plots and families: test inputs, not market statistics and not local rules.
//   Runtimes are measured here (the engine never reads a clock) and are machine-specific.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const design = require('../dist/index.js');

const reports = join(dirname(fileURLToPath(import.meta.url)), '..', 'benchmark', 'reports');
mkdirSync(reports, { recursive: true });

// One warm-up pass so the first case's time does not include loading the engine.
design.runRegression({ only: ['medium-30x40-north'] });
const report = design.runRegression({
  // BF-043: each case also runs without the hard check hook for the before and after table.
  compareBefore: true,
  now: () => performance.now(),
  runDate: process.env.BENCHMARK_RUN_DATE ?? new Date().toISOString().slice(0, 10),
});
writeFileSync(join(reports, 'plan-regression.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(reports, 'plan-regression.md'), design.regressionMarkdown(report));
const bad = report.results.filter((r) => (r.known_gap ? !r.as_recorded : !r.held));
console.log(
  `Wrote ${report.set}: ${report.cases} cases; held ${report.results.filter((r) => r.held).length}; known gaps ${report.results.filter((r) => r.known_gap).length}; unexpected ${bad.length}`,
);
for (const r of bad)
  console.log(`  ${r.id}: ${r.message ?? 'known gap no longer fails as recorded'}`);
