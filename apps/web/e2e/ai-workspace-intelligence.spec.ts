import { expect, test } from '@playwright/test';
import { newProjectFromSample, useWorkspaceStub } from './ai-workspace-helpers';

/**
 * ARD 07 (prompt 07 J.8): on a 375 px wide phone the room type list shows Pooja, Balcony and Utility
 * without scrolling, and the style cards show their swatches. Then the optional Vastu panel, from
 * the stub's TEST FIXTURE answer. The stub sends the `WorkspaceStyleList` and project shapes.
 */

test.describe('375 px phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('room types: Pooja, Balcony and Utility in the first screen; style cards with swatches', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await useWorkspaceStub(page, 'member');
    await newProjectFromSample(page);
    const settingsToggle = page.getByRole('button', { name: 'Settings', exact: true });
    await expect(settingsToggle).toBeVisible();
    await settingsToggle.click();

    const rooms = page.getByRole('radiogroup', { name: 'Room type' });
    await expect(rooms).toBeVisible();
    for (const name of ['Pooja room or corner', 'Balcony', 'Utility']) {
      // Fully on screen, with nothing scrolled: the page and the settings sheet are at the top.
      await expect(rooms.getByRole('radio', { name })).toBeInViewport({ ratio: 1 });
    }
    const scrolled = await page.evaluate(() => {
      const sheet = document.getElementById('ws-settings');
      const all = sheet ? [sheet, ...sheet.querySelectorAll('*')] : [];
      return { page: window.scrollY, sheet: Math.max(0, ...all.map((el) => el.scrollTop)) };
    });
    expect(scrolled).toEqual({ page: 0, sheet: 0 });

    const styles = page.getByRole('radiogroup', { name: 'Style' });
    await styles.scrollIntoViewIfNeeded();
    await expect(styles.getByRole('radio').first()).toHaveAccessibleName('Auto');
    const swatch = styles.getByRole('img', { name: 'Ivory, teak brown, brass, teal' });
    await expect(swatch).toBeVisible();
    await expect(swatch.locator('span')).toHaveCount(4);
    await expect(styles.locator('[data-swatch]')).toHaveCount(4);
    await styles.getByRole('radio', { name: 'Japandi' }).click();
    await expect(styles.getByRole('radio', { name: 'Japandi' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});

test('Vastu guidance: off by default; on shows the labelled panel with its footer', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  const settingsToggle = page.getByRole('button', { name: 'Settings', exact: true });
  if (await settingsToggle.isVisible()) await settingsToggle.click();
  await page.getByRole('radio', { name: 'Pooja room or corner' }).click();
  await page.getByRole('button', { name: /^Fine-tune/ }).click();
  const toggle = page.getByRole('switch', { name: 'Show Vastu guidance (optional)' });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole('region', { name: 'Vastu guidance' })).toHaveCount(0);
  await toggle.check();
  const panel = page.getByRole('region', { name: 'Vastu guidance' });
  await expect(panel).toContainText('TEST FIXTURE: Commonly cited in Vastu');
  await expect(panel).toContainText('Tatva cannot tell directions from a photo');
  await expect(page.getByText('What Tatva remembers for this room')).toBeVisible();
  await expect(page.getByText('Tatva learns from the concepts you keep')).toBeVisible();
});
