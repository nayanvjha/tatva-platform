import { expect, test, type Page } from '@playwright/test';
import {
  expectNoSeriousAxe,
  narrow,
  newProjectFromSample,
  noSidewaysScroll,
  useWorkspaceStub,
} from './ai-workspace-helpers';

/**
 * ARD 08 (prompt 08 E.19 to E.21): "Inspiration (optional)" with the stub's `refs` scenario. The
 * pictures are TEST FIXTURE bytes; the stub reads the first one as ready, the second as showing a
 * person and fails the third (Try again then reads it). Nothing reaches a real API or AI.
 */

const picture = (n: number) => ({
  name: `inspiration-${n}.jpg`,
  mimeType: 'image/jpeg',
  buffer: Buffer.from(`TEST FIXTURE inspiration picture ${n}`),
});

async function openSettings(page: Page) {
  const settingsToggle = page.getByRole('button', { name: 'Settings', exact: true });
  if (await settingsToggle.isVisible()) await settingsToggle.click();
}

const section = (page: Page) => page.getByRole('region', { name: 'Inspiration (optional)' });

async function addPicture(page: Page, n: number) {
  await section(page).locator('input[data-input="workspace-reference"]').setInputFiles(picture(n));
}

for (const width of [1440, 375]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: width > 1000 ? 900 : 812 } });

    test('add, read, refuse, fail and try again, change role, remove, limit', async ({ page }) => {
      test.setTimeout(90_000);
      await useWorkspaceStub(page, 'refs');
      await newProjectFromSample(page);
      await openSettings(page);
      const refs = section(page);
      await refs.scrollIntoViewIfNeeded();
      await expect(refs).toContainText('Photos with people are not accepted.');
      const add = refs.locator('button[data-ref-action="add"]');
      await expect(add).toBeVisible();
      await expect(add).toHaveText('Add an inspiration photo');

      await addPicture(page, 1);
      const first = refs.getByRole('group', { name: 'Reference picture 1' });
      await expect(first).toBeVisible();
      // The note is one-time: the first upload counts as seen.
      await expect(refs).not.toContainText('Photos with people are not accepted.');
      await expect(first.locator('[data-palette]')).toBeVisible({ timeout: 20_000 });
      await expect(first).toContainText('calm, earthy, light oak');

      await addPicture(page, 2);
      const second = refs.getByRole('group', { name: 'Reference picture 2' });
      await expect(second).toContainText('Shows a person', { timeout: 20_000 });
      await expect(second.getByRole('combobox')).toHaveCount(0);

      await addPicture(page, 3);
      const third = refs.getByRole('group', { name: 'Reference picture 3' });
      await expect(third).toContainText('We could not read this picture.', { timeout: 20_000 });
      await expect(add).toHaveAttribute('aria-disabled', 'true');
      await expect(refs).toContainText('You have added 3 references.');
      await third.getByRole('button', { name: 'Try again' }).click();
      await expect(third.locator('[data-palette]')).toBeVisible({ timeout: 20_000 });

      const role = first.getByRole('combobox', { name: 'Take from it' });
      await role.selectOption('colour');
      await expect(role).toHaveValue('colour');

      await second.getByRole('button', { name: /^Remove reference/ }).click();
      await expect(refs.getByRole('group')).toHaveCount(2);
      await expect(add).not.toHaveAttribute('aria-disabled', 'true');

      expect(await noSidewaysScroll(page)).toBe(true);
      await expectNoSeriousAxe(page);
    });
  });
}

test('the generate bar says when pictures were used as words only', async ({ page }) => {
  test.setTimeout(90_000);
  await useWorkspaceStub(page, 'refs');
  await newProjectFromSample(page);
  await openSettings(page);
  await addPicture(page, 1);
  await expect(
    section(page).getByRole('group', { name: 'Reference picture 1' }).locator('[data-palette]'),
  ).toBeVisible({ timeout: 20_000 });
  // Below 1024 px the settings are a sheet over the page: close it first.
  if (narrow(page)) await page.keyboard.press('Escape');
  await page.locator('button[data-action="generate"]').click();
  await expect(page.getByText('1 reference was used as words only')).toBeVisible({
    timeout: 20_000,
  });
});

test('flag off: no Inspiration section', async ({ page }) => {
  test.setTimeout(60_000);
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  await openSettings(page);
  await expect(page.getByText('Inspiration (optional)')).toHaveCount(0);
});
