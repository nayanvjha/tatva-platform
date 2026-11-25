import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectNoSeriousAxe, newProjectFromSample, noSidewaysScroll, openVersions, useWorkspaceStub } from './ai-workspace-helpers';

/**
 * G-12: the Studio tools in the AI workspace against the stub's `studio` scenario (TEST FIXTURES
 * only; the pictures are the stub's stand-in, never AI output). Empty, generating, a version with the
 * Studio tools, the mask drawn with its toolbar, and compare. Screenshots go to G12_SHOTS at the
 * project's width (desktop 1440 captures 1280, 768 and 375 by resizing).
 */
const SHOTS = process.env.G12_SHOTS;
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};

test('empty, generating, Studio tools on a version, mask drawn, compare', async ({ page }, info) => {
  test.skip(info.project.name !== 'ai-workspace-desktop', 'one capture run');
  test.setTimeout(150_000);
  await useWorkspaceStub(page, 'studio');
  await newProjectFromSample(page);
  await shot(page, 'empty');

  await page.locator('button[data-action]').click();
  await expect(page.getByText(/Waiting to start|Making concept/)).toBeVisible();
  await shot(page, 'generating');
  await expect(page.getByText('Your designs are ready')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Keep this design' }).click();

  await openVersions(page);
  await page.locator('#ws-context li[data-version] button').first().click();
  const tools = page.getByTestId('studio-tools');
  await expect(tools).toBeVisible();
  await expect(tools.locator('[data-tool]')).toHaveCount(4);
  await expect(tools).not.toContainText(/Send to Canvas|Animate/);
  expect(await noSidewaysScroll(page)).toBe(true);
  await expectNoSeriousAxe(page);

  await tools.getByRole('button', { name: 'Change one part' }).click();
  const canvas = page.getByTestId('mask-canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.35, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel('What should change?')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('What should change?')).toHaveCount(0);
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.35, { steps: 8 });
  await page.mouse.up();
  await page.getByLabel('What should change?').fill('A sage green wall');
  await shot(page, 'mask-drawn');
});
