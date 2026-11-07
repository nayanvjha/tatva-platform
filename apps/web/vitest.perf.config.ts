import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// DS-027 render-cost measurement only (not part of `pnpm test`): `vitest run --config
// vitest.perf.config.ts`. One file at a time, so timings are not shared with other work.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['src/**/*.perf.tsx'],
    environment: 'jsdom',
    fileParallelism: false,
  },
});
