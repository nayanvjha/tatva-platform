import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC keeps decorator metadata, which NestJS dependency injection relies on.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // The full parallel `pnpm check` (mobile, worker, web and lint beside this) slows the photo
    // set-ups several times over on an 8 GB machine; 30 s was hit there (D-P8-132).
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Integration suites create their own databases; run files one at a time for stable timing.
    fileParallelism: false,
  },
});
