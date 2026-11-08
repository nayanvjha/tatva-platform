import { expect, type Page, test } from '@playwright/test';

// DS-030 touch script in Chromium: simulated fingers as pointer events with pointerType "touch"
// (pinch, two-finger pan, long press, double tap ending a wall chain). A real tablet is a founder
// walk (records/DS-030/tablet-walk.md). Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_TOUCH=1 pnpm --filter @tatva/web exec playwright test --project=plan-touch
// The jsdom version runs on every check (src/components/plan-studio/canvas/touch.test.tsx).
const BASE = 'http://localhost:3000';

type FingerStep = [
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  id: number,
  x: number,
  y: number,
];

/** Sends finger events at plan millimetres, using the screen matrix from before the first one. */
async function fingers(page: Page, steps: FingerStep[], pauseMs = 0) {
  await page.evaluate(
    async ([list, pause]) => {
      const svg = document.querySelector('svg[role="application"]') as SVGSVGElement;
      const m = svg.getScreenCTM()!;
      for (const [type, id, x, y] of list) {
        const clientX = m.a * x + m.c * y + m.e;
        const clientY = m.b * x + m.d * y + m.f;
        const target = document.elementFromPoint(clientX, clientY) ?? svg;
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: id === 1,
            clientX,
            clientY,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        );
        if (pause) await new Promise((r) => setTimeout(r, pause));
      }
    },
    [steps, pauseMs] as const,
  );
}

const viewBox = (page: Page) =>
  page
    .locator('svg[role="application"]')
    .getAttribute('viewBox')
    .then((v) => v!.split(' ').map(Number));

test.describe('Plan Studio touch (DS-030)', () => {
  test.skip(!process.env.PLAN_TOUCH, 'set PLAN_TOUCH=1 (and PLAN_STUDIO_E2E=on) to run');

  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/studio/plan?fixture=grid-50`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
  });

  test('pinch zooms and two fingers pan; no tool action', async ({ page }) => {
    const [, , w0] = await viewBox(page);
    await fingers(page, [
      ['pointerdown', 1, 4_000, 4_000],
      ['pointerdown', 2, 6_000, 4_000],
      ['pointermove', 1, 3_000, 4_000],
      ['pointermove', 2, 7_000, 4_000],
      ['pointerup', 1, 3_000, 4_000],
      ['pointerup', 2, 7_000, 4_000],
    ]);
    const [x1, , w1] = await viewBox(page);
    expect(w1! / w0!).toBeCloseTo(0.5, 1);
    await fingers(page, [
      ['pointerdown', 1, 4_000, 4_000],
      ['pointerdown', 2, 5_000, 4_000],
      ['pointermove', 1, 4_500, 4_000],
      ['pointermove', 2, 5_500, 4_000],
      ['pointerup', 1, 4_500, 4_000],
      ['pointerup', 2, 5_500, 4_000],
    ]);
    const [x2, , w2] = await viewBox(page);
    expect(w2).toBeCloseTo(w1!, 3);
    expect(x2).not.toBeCloseTo(x1!, 0);
  });

  test('long press opens the context menu', async ({ page }) => {
    await page.keyboard.press('v');
    await fingers(page, [['pointerdown', 1, 3_000, 3_000]]);
    await page.waitForTimeout(700);
    await expect(page.getByRole('menu')).toBeVisible();
    await fingers(page, [['pointerup', 1, 3_000, 3_000]]);
  });

  test('double tap ends a wall chain', async ({ page }) => {
    await page.keyboard.press('w');
    const before = await page.evaluate(
      () => document.querySelectorAll('[data-kind="wall"]').length,
    );
    await fingers(page, [
      ['pointerdown', 1, 20_000, 20_000],
      ['pointerup', 1, 20_000, 20_000],
    ]);
    await page.waitForTimeout(500);
    await fingers(
      page,
      [
        ['pointerdown', 1, 23_000, 20_000],
        ['pointerup', 1, 23_000, 20_000],
        ['pointerdown', 1, 23_000, 20_000],
        ['pointerup', 1, 23_000, 20_000],
      ],
      20,
    );
    await page.waitForTimeout(500);
    await fingers(page, [
      ['pointerdown', 1, 23_000, 23_000],
      ['pointerup', 1, 23_000, 23_000],
    ]);
    // One wall from the first chain; the tap after the double tap starts a new chain.
    const after = await page.evaluate(() => document.querySelectorAll('[data-kind="wall"]').length);
    expect(after).toBeGreaterThan(before);
    await expect(page.getByText('Wall chain finished')).toBeVisible();
  });
});
