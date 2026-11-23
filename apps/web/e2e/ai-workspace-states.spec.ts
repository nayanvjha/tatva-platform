import { expect, test } from '@playwright/test';
import { WORKSPACE, newProjectFromSample, useWorkspaceStub } from './ai-workspace-helpers';

const CONSENT_AGREE = 'Agree and continue';

/** ARD 04A: the refusal and failure states, each from the stub's real answer shape. */

test('not set up: calm panel, Generate disabled, settings still work', async ({ page }) => {
  await useWorkspaceStub(page, 'notsetup');
  await newProjectFromSample(page);
  await expect(
    page.getByText('Making new designs is not switched on yet.', { exact: false }).first(),
  ).toBeVisible();
  const generate = page.locator('button[data-action]');
  await expect(generate).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Not set up yet').first()).toBeVisible();
});

test('limit reached: no uses left, with the date', async ({ page }) => {
  await useWorkspaceStub(page, 'limit');
  await newProjectFromSample(page);
  await expect(page.getByText(/No uses left until \d+ Nov/).first()).toBeVisible();
  await expect(page.locator('button[data-action]')).toHaveAttribute('aria-disabled', 'true');
});

test('consent needed: the consent dialog comes first, then the photo goes in and the run starts', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await useWorkspaceStub(page, 'consent');
  await page.goto(`${WORKSPACE}?new=1`);
  await page.locator('#ws-canvas').getByRole('button', { name: 'Living room wall' }).click();
  const consent = page.getByRole('dialog', { name: 'Before we use AI' });
  await expect(consent).toBeVisible();
  await consent.getByRole('button', { name: CONSENT_AGREE }).click();
  await page.waitForURL(/\/studio\/ai\/workspace\/[0-9a-f-]{36}$/);
  const generate = page.locator('button[data-action]');
  await expect(generate).toHaveText('Generate');
  await generate.click();
  await expect(page.getByText(/Waiting to start|Making concept/)).toBeVisible();
});

test('offline: the banner and Generate disabled', async ({ page, context }) => {
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  await context.setOffline(true);
  await expect(page.getByText(/You are offline\. You can look at your design/)).toBeVisible();
  await expect(page.locator('button[data-action]')).toHaveAttribute('aria-disabled', 'true');
  await context.setOffline(false);
});

test('failure with the use returned: "Nothing was used up" and Try again', async ({ page }) => {
  test.setTimeout(60_000);
  await useWorkspaceStub(page, 'fail');
  await newProjectFromSample(page);
  await page.locator('button[data-action]').click();
  await expect(page.getByText('We could not make this design.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Nothing was used up.')).toBeVisible();
  await expect(page.locator('button[data-action]')).toHaveText('Try again');
});
