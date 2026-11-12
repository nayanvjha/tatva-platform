import { defineConfig } from 'vitest/config';

/**
 * DS-003 (D-DS-004): the full parallel `pnpm check` on an 8-core, 8 GB laptop runs up to ten
 * turbo tasks at once and pushes the machine into swap. This package's slowest tests are
 * synchronous blocks of about 3 s (three `runBenchmark` calls, the TB-9 tools facade) that grow
 * past 30 s there, and a busy worker thread then misses Vitest's `onTaskUpdate` RPC. So: one
 * process per file (`forks`, a busy file cannot starve another's RPC), at most two at a time
 * (less memory beside the other packages), and the house 30 s per-test limit (as contracts, db
 * and worker). `include` matches the files Vitest found before this config (161 tests).
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // DS-016: wall-clock budgets run on demand (`pnpm --filter @tatva/design test:perf`), not in the
    // full check, where an 8 GB laptop under load slows them ten times or more (DS-003, DS-028).
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      ...(process.env.PLAN_PERF === '1' ? [] : ['src/**/*.perf.test.ts']),
    ],
    pool: 'forks',
    poolOptions: { forks: { maxForks: 2, minForks: 1 } },
    // Yield to the event loop before each test so RPC replies are read (see src/vitest.setup.ts).
    setupFiles: ['./src/vitest.setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
