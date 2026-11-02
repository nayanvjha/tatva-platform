import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Building the whole OpenAPI document grows with every module; under a full parallel run it
    // passed the 5 s default (TB1.2, portfolio openapi). 30 s as in db and worker.
    testTimeout: 30_000,
  },
});
