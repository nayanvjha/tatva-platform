import { expect, test } from '@playwright/test';
import {
  closeVersions,
  expectNoSeriousAxe,
  newProjectFromSample,
  noSidewaysScroll,
  openVersions,
  useWorkspaceStub,
} from './ai-workspace-helpers';

/**
 * ARD 04A: the signed-in AI Redesign workspace against the stateful stub (TEST FIXTURES only; the
 * concepts are the stub's stand-in picture, never AI output). Create from a sample, generate,
 * watch the stages, keep, restore, compare two, share and download.
 */
test('create from a sample, generate, keep, restore, compare, share and download', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  expect(await noSidewaysScroll(page)).toBe(true);
  await expectNoSeriousAxe(page);

  const generate = page.locator('button[data-action]');
  await expect(generate).toHaveText('Generate');
  await generate.click();
  await expect(page.getByText(/Waiting to start|Making concept 1 of 3/)).toBeVisible();
  await expect(page.getByText(/Making concept [23] of 3/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Your designs are ready')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('option', { name: /Concept 3/ })).toBeVisible();

  await page.getByRole('button', { name: 'Keep this design' }).click();
  await expect(page.getByText('Kept', { exact: true }).first()).toBeVisible();

  await openVersions(page);
  const context = page.locator('#ws-context');
  await expect(context.getByText('Version 2', { exact: true }).first()).toBeVisible();
  // ARD 06: every concept is a version (unkept until kept), so restore the original photo's row.
  await context.locator('li[data-version]').last().getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Restored. This is now the current version.')).toBeVisible();

  await openVersions(page);
  for (const row of await context.locator('li[data-version]').all())
    await row.getByRole('button', { name: 'Compare' }).click();
  await closeVersions(page);
  await expect(page.locator('[data-view="compare-two"]')).toBeVisible();
  await expect(page.getByText(/^Left: /)).toBeVisible();
  await page.getByRole('button', { name: 'Close compare' }).click();

  await openVersions(page);
  await context.locator('li[data-version]').first().getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share this design' });
  await share.getByRole('button', { name: 'Create a view link' }).click();
  const link = await share.locator('input[data-share-link]').inputValue();
  expect(link).toMatch(/\/shared\/room\/[A-Za-z0-9_-]{43}$/);
  expect(link).toMatch(/[A-Z]/);
  const opened = await page.request.get(link, { maxRedirects: 0 });
  expect(opened.status()).not.toBe(301);
  await share.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(share.getByRole('button', { name: 'Stop sharing' })).toHaveCount(0);
  await share.getByRole('button', { name: 'Cancel' }).click();

  await openVersions(page);
  await context
    .locator('li[data-version]')
    .first()
    .getByRole('button', { name: 'Download' })
    .click();
  const download = page.getByRole('dialog', { name: 'Download' });
  await download.getByRole('button', { name: 'Make the file' }).click();
  await expect(download.getByText('Your file is ready')).toBeVisible({ timeout: 20_000 });
  await expect(download.getByRole('link', { name: 'Save file' })).toBeVisible();
  await download.getByRole('button', { name: 'Cancel' }).click();
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('keyboard only: settings, Ctrl+Enter generates, Escape closes the drawer', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  const settingsToggle = page.getByRole('button', { name: 'Settings', exact: true });
  if (await settingsToggle.isVisible()) {
    await settingsToggle.focus();
    await page.keyboard.press('Enter');
    const living = page.getByRole('radio', { name: 'Living room' });
    await expect(living).toBeVisible();
    await page.getByRole('radio', { name: 'Auto' }).first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(living).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(settingsToggle).toBeFocused();
  } else {
    await page.getByRole('radio', { name: 'Auto' }).first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Living room' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  }
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Waiting to start|Making concept/)).toBeVisible();
});
