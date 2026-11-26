import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

/**
 * ARD 04A: shared steps for the AI Redesign workspace specs. The test server has no API behind
 * `/api`, so each page's API calls are forwarded here to the stateful workspace stub in
 * `stub-api.ts`, with a cookie that picks the scenario and keeps this test's state apart.
 */
export const STUB = 'http://127.0.0.1:4100';
export const WORKSPACE = 'http://localhost:3000/studio/ai/workspace';

export type Scenario =
  | 'guest'
  | 'member'
  | 'notsetup'
  | 'limit'
  | 'consent'
  | 'fail'
  | 'refs'
  | 'edits'
  | 'editnotsetup'
  | 'chat'
  | 'scene'
  | 'welcome'
  | 'studio';

export async function useWorkspaceStub(page: Page, scenario: Scenario): Promise<string> {
  const key = `${scenario}.${randomUUID()}`;
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const response = await route.fetch({
      url: `${STUB}${u.pathname}${u.search}`,
      headers: { ...req.headers(), cookie: `e2e_ws=${key}` },
    });
    await route.fulfill({ response });
  });
  return key;
}

export const narrow = (page: Page) => (page.viewportSize()?.width ?? 1440) < 1024;

/** A new design from the first sample room: upload, check, saved room, project. */
export async function newProjectFromSample(page: Page) {
  await page.goto(`${WORKSPACE}?new=1`);
  await page.locator('#ws-canvas').getByRole('button', { name: 'Living room wall' }).click();
  await page.waitForURL(/\/studio\/ai\/workspace\/[0-9a-f-]{36}$/);
  await expect(page.locator('button[data-action]')).toBeVisible();
}

/** Below 1024 px the versions live in a drawer. */
export async function openVersions(page: Page) {
  const open = page.getByRole('button', { name: 'Open versions and chat' });
  if (await open.isVisible()) await open.click();
}

export async function closeVersions(page: Page) {
  if (!narrow(page)) return;
  await page.keyboard.press('Escape');
}

/** Zero serious or critical axe-core findings on the page as rendered. */
export async function expectNoSeriousAxe(page: Page) {
  const source = readFileSync(
    createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js'),
    'utf8',
  );
  await page.addScriptTag({ content: source });
  const found = await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            o: unknown,
          ) => Promise<{ violations: { id: string; impact: string; nodes: unknown[] }[] }>;
        };
      }
    ).axe;
    const r = await axe.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
    return r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.nodes.length})`);
  });
  expect(found).toEqual([]);
}

export const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
