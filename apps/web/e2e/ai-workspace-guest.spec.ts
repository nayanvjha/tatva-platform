import { expect, test } from '@playwright/test';
import {
  WORKSPACE,
  expectNoSeriousAxe,
  noSidewaysScroll,
  useWorkspaceStub,
} from './ai-workspace-helpers';

/**
 * ARD 04A (D-ARD-14): the guest preview. Signed out, the samples and every setting show; Generate
 * asks for sign-in; the chosen sample and settings survive the sign-in (session storage).
 */
test('guest preview, sign in at Generate, draft kept', async ({ page }) => {
  test.setTimeout(90_000);
  await useWorkspaceStub(page, 'guest');
  await page.goto(WORKSPACE);
  await expect(page.getByRole('heading', { name: 'Redesign your room' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'See how it works' })).toBeVisible();
  await expectNoSeriousAxe(page);
  await page.getByRole('link', { name: 'Living room wall' }).click();
  await page.waitForURL(/sample=living-evening-window\.jpg/);
  const generate = page.locator('button[data-action]');
  await expect(generate).toHaveText('Sign in to generate');
  expect(await noSidewaysScroll(page)).toBe(true);

  const settingsToggle = page.getByRole('button', { name: 'Settings', exact: true });
  if (await settingsToggle.isVisible()) await settingsToggle.click();
  await page.getByRole('radio', { name: 'Pooja room or corner' }).click();
  await page.getByRole('radio', { name: 'Flexible' }).click();
  if (await settingsToggle.isVisible()) await page.keyboard.press('Escape');
  await expectNoSeriousAxe(page);
  await generate.click();

  await page.waitForURL(/\/sign-in\?next=/);
  await page.getByLabel('Mobile number').fill('9000000004');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6 digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.waitForURL(/\/studio\/ai\/workspace\?sample=/);
  await expect(page.locator('button[data-action]')).toHaveText('Generate');
  if (await settingsToggle.isVisible()) await settingsToggle.click();
  await expect(page.getByRole('radio', { name: 'Pooja room or corner' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('radio', { name: 'Flexible' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});
