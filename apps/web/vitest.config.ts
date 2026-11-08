import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // DS-003-C (D-DS-151): the house 30 s per-test limit, as contracts, db, worker and design. The
    // 5 s default timed out heavy editor tests during the full check on the 8 GB laptop, and a
    // timed-out render then broke the next tests in the same file.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
