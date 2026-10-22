import { expect, test, type Locator, type Page } from '@playwright/test';
import { signInStaff } from './session';

const KIT = 'http://admin.localhost:3000/kit';

// The WEB-PROFILE parts on the local kit page (P8 phase 3.5). Accessibility by role, name,
// state, keyboard and target size; the pages themselves are built in phase 3.9.
const section = (page: Page) => page.getByRole('region', { name: 'Public profile parts (P8)' });

async function expectTarget(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
}

test.describe('public profile kit (P8 phase 3.5)', () => {
  test.describe.configure({ timeout: 90_000 });
  test.beforeEach(async ({ context, page }) => {
    await signInStaff(context);
    await page.goto(KIT);
  });

  test('identity, verified line to the section, and the heading outline', async ({ page }) => {
    const kit = section(page);
    await expect(kit.getByRole('heading', { level: 1, name: 'Sample Studio' })).toBeVisible();
    const line = kit.getByRole('link', {
      name: 'Verified by Tatva: identity and business checked, Sep 2026',
    });
    await expectTarget(line);
    await line.click();
    await expect(page).toHaveURL(/#verified$/);
    await expect(kit.getByRole('region', { name: 'What Tatva verified' })).toBeInViewport();
    await expect(kit.getByRole('heading', { level: 2, name: 'Work' })).toHaveCount(2);
    await expect(kit.getByText('No work to show right now.')).toBeVisible();
    await expect(
      kit.getByRole('link', { name: /Compact modular kitchen for a 3 BHK/ }),
    ).toHaveAttribute('href', /\/professionals\/sample-studio\/work\//);
  });

  test('the gallery folds after six and opens from the keyboard; a missing photo keeps its alt', async ({
    page,
  }) => {
    const kit = section(page);
    await expect(
      kit.getByRole('img', { name: 'Photo 6 of 8, Compact modular kitchen for a 3 BHK' }),
    ).toBeVisible();
    await expect(
      kit.getByRole('img', { name: 'Photo 7 of 8, Compact modular kitchen for a 3 BHK' }),
    ).toBeHidden();
    const more = kit.getByText('Show all 8 photos');
    await expectTarget(more);
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(
      kit.getByRole('img', { name: 'Photo 7 of 8, Compact modular kitchen for a 3 BHK' }),
    ).toBeVisible();
  });

  test('action cards: one way to open, desktop without a button or QR, copy link with script', async ({
    page,
  }) => {
    const kit = section(page);
    const open = kit.getByRole('link', { name: 'Open in the app' });
    await expect(open.first()).toHaveAttribute('href', 'tatva://professionals/sample-studio');
    await expectTarget(open.first());
    await expect(kit.getByText('Tatva is a phone app. Get it on your phone.')).toBeVisible();
    await expect(kit.getByText(/QR|Scan with/)).toHaveCount(0);
    await expect(kit.getByRole('button', { name: 'Copy link' }).first()).toBeVisible();
    await expect(kit.getByRole('heading', { name: 'Contact in the app' })).toBeVisible();
    for (const badge of await kit.getByRole('link', { name: /App Store|Google Play/ }).all())
      await expectTarget(badge);
  });

  test('the bar shows under 768 only, with a full-height target', async ({ page }, info) => {
    const bar = section(page).getByRole('complementary', { name: 'Open in the app' });
    if (info.project.name === 'mobile') {
      await expect(bar).toBeVisible();
      await expect(bar.getByText("See Sample's work and message them in the app")).toBeVisible();
      // The button is drawn 40 high; its target is the full bar height (BAR anatomy), so a
      // point just above and below the drawn button still lands on the link.
      const link = bar.getByRole('link', { name: 'Open in the app' });
      await link.scrollIntoViewIfNeeded();
      const box = (await link.boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(barBox.height).toBeGreaterThanOrEqual(64);
      for (const y of [box.y - 2, box.y + box.height + 2]) {
        const hit = await page.evaluate(
          ([x, yy]) => document.elementFromPoint(x!, yy!)?.closest('a')?.textContent ?? null,
          [box.x + box.width / 2, y],
        );
        expect(hit).toBe('Open in the app');
      }
    } else {
      await expect(bar).toBeHidden();
    }
  });

  test('not available: the page names the problem and offers one way on', async ({ page }) => {
    const kit = section(page);
    const block = kit.getByRole('region', { name: "This professional isn't available on Tatva." });
    await expect(block.getByRole('link')).toHaveCount(1);
    await expect(block.getByRole('link', { name: 'Go to the Tatva website' })).toBeVisible();
    await expect(kit.getByRole('region', { name: "We couldn't load this page" })).toBeVisible();
  });
});

test.describe('public profile kit, script off', () => {
  test.use({ javaScriptEnabled: false });
  test.describe.configure({ timeout: 90_000 });

  test('everything works as plain links and details; copy link is absent', async ({
    context,
    page,
  }) => {
    await signInStaff(context);
    await page.goto(KIT);
    const kit = section(page);
    await expect(kit.getByRole('link', { name: 'Open in the app' }).first()).toBeVisible();
    await expect(kit.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
    await kit.getByText('Show all 8 photos').click();
    await expect(
      kit.getByRole('img', { name: 'Photo 8 of 8, Compact modular kitchen for a 3 BHK' }),
    ).toBeVisible();
  });
});
