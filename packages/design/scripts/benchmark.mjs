// Writes the fixture-v0 benchmark report (TB-10, D-TB-84 to D-TB-89) from the built engine:
//   benchmark/reports/fixture-v0.json and fixture-v0.md, and the fixture rooms as data in
//   benchmark/fixture-v0/<id>.json. Run with `pnpm --filter @tatva/design benchmark`, which builds
//   first. Fixture rooms are synthetic: never a baseline, never a target (24/06 §7).
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const design = require('../dist/index.js');

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'benchmark');
const reports = join(root, 'reports');
const fixtures = join(root, design.FIXTURE_SET);
mkdirSync(reports, { recursive: true });
mkdirSync(fixtures, { recursive: true });

for (const f of design.fixturesV0()) {
  writeFileSync(join(fixtures, `${f.id}.json`), `${JSON.stringify(f, null, 2)}\n`);
}

const report = design.runBenchmark({ runDate: process.env.BENCHMARK_RUN_DATE });
writeFileSync(join(reports, `${report.fixture_set}.json`), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(reports, `${report.fixture_set}.md`), design.benchmarkMarkdown(report));
console.log(
  `Wrote ${report.fixture_set}: ${report.results.length} fixtures, engine ${report.engine}, rules ${report.rules_version}`,
);
