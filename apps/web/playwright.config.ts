import { defineConfig, devices } from '@playwright/test';

/**
 * Web smoke (spec §21: Playwright for admin and the public web). Runs against a production
 * build: `pnpm --filter @tatva/web build` first. Browsers resolve *.localhost to 127.0.0.1,
 * so both hosts work locally without editing /etc/hosts.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
  webServer: {
    command: 'pnpm start',
    url: 'http://localhost:3000/healthz',
    reuseExistingServer: !process.env.CI,
    env: {
      PUBLIC_HOST: 'localhost:3000',
      ADMIN_HOST: 'admin.localhost:3000',
      APP_ENV: 'test',
      PUBLIC_INDEXING: 'off',
    },
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
